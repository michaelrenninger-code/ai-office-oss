import { useId, useRef, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { measurementText } from '../../locales/office-measurement.js';
import {
  compareFields,
  compatibleUnits,
  quantities,
  validMeasurement,
  type Unit,
  type MeasuredField,
} from '../../../server/providers/crm/office-measure.js';
import type { FieldOptions, Column } from './use-office-profile.js';

function useUnits() {
  const { i18n } = useTranslation('crm');
  const label = measurementText(i18n.language);
  const unit = (id: Unit) => (id === 'piece' ? label('piece') : id);
  const value = (item: { value: string; unit: Unit; rounded?: boolean }) => {
    const decimal = i18n.language.startsWith('de')
      ? item.value.replace('.', ',')
      : item.value;
    return (
      [decimal, unit(item.unit)].join(' ') +
      (item.rounded ? ' · ' + label('rounded') : '')
    );
  };
  return { label, unit, value };
}

export function MeasureOptions({
  type,
  options,
  originalLocked,
  change,
}: {
  type: string;
  options: FieldOptions;
  originalLocked: boolean;
  change: (options: FieldOptions) => void;
}) {
  const { label, unit, value } = useUnits();
  const originalHint = useId();
  const m = options.measure;
  const raw = (
    options.recordValue || (options.legacy ? options.initial : '')
  ).trim();
  const valid =
    !m || validMeasurement(type, m, [options.recordValue, options.initial]);
  const preview = m && valid && raw ? quantities(m, [raw]).rows[0] : undefined;
  const available = compatibleUnits();
  return (
    <>
      <div className='grid min-w-0 gap-1'>
        <OfficeSelect
          label={label('original')}
          placeholder={label('none')}
          disabled={originalLocked}
          aria-describedby={originalLocked ? originalHint : undefined}
          value={m?.original ?? ''}
          onChange={(value) => {
            const original = available.find((id) => id === value);
            change({
              ...options,
              measure: original
                ? {
                    version: 1,
                    original,
                    display: original,
                    precision: m?.precision ?? 3,
                  }
                : undefined,
            });
          }}
          options={available.map((id) => ({ id, name: unit(id) }))}
        />
        {originalLocked && <small id={originalHint}>{label('locked')}</small>}
      </div>
      {m && (
        <>
          <OfficeSelect
            label={label('display')}
            placeholder={label('display')}
            clearable={false}
            value={m.display}
            onChange={(value) => {
              const display = compatibleUnits(m.original).find(
                (id) => id === value,
              );
              if (display) change({ ...options, measure: { ...m, display } });
            }}
            options={compatibleUnits(m.original).map((id) => ({
              id,
              name: unit(id),
            }))}
          />
          <OfficeSelect
            label={label('precision')}
            placeholder={label('precision')}
            clearable={false}
            value={String(m.precision)}
            onChange={(value) =>
              change({
                ...options,
                measure: { ...m, precision: Number(value) },
              })
            }
            options={Array.from({ length: 13 }, (_, index) => {
              const id = String(index);
              return { id, name: id };
            })}
          />
          {!valid && <p role='alert'>{label('invalid')}</p>}
          {preview && (
            <p role='status' className='wrap-anywhere tabular-nums'>
              {label('preview')} · {value(preview.original)} →{' '}
              {value(preview.display)}
            </p>
          )}
        </>
      )}
    </>
  );
}

export function MeasuredTable({ columns }: { columns: Column[] }) {
  const { label, unit, value } = useUnits();
  const [chosen, setChosen] = useState('');
  const [threshold, setThreshold] = useState<{
    id: string;
    unit: Unit;
    value: string;
  }>();
  const [selected, setSelected] = useState<string[]>([]);
  const minimumInput = useRef<HTMLInputElement>(null);
  const fields: MeasuredField[] = columns.flatMap((f) => {
    const o = f.options;
    const source = o?.recordValue.trim();
    if (
      !f.read ||
      f.protected ||
      f.archived ||
      !source ||
      !o?.measure ||
      !validMeasurement(f.type, o.measure, [source])
    )
      return [];
    return [{ id: f.id, name: f.name, config: o.measure, value: source }];
  });
  const basis = fields.find((f) => f.id === chosen) ?? fields[0];
  if (!basis) return null;
  const choices = compatibleUnits(basis.config.original);
  const minimum =
    threshold?.id === basis.id && choices.includes(threshold.unit)
      ? threshold
      : undefined;
  const group = fields.filter((f) => choices.includes(f.config.original));
  let result;
  try {
    result = compareFields(
      group,
      basis.config,
      minimum?.value.trim()
        ? { unit: minimum.unit, value: minimum.value.trim() }
        : undefined,
    );
  } catch {
    result = undefined;
  }
  const included = group.filter(
    (f) =>
      selected.includes(f.id) && result?.rows.some((row) => row.id === f.id),
  );
  const total = included.length
    ? compareFields(included, basis.config).total
    : undefined;
  return (
    <ReadingDisclosure
      data-office-cluster='info'
      label={label('compare') + ' · ' + fields.length}
    >
      <div className='grid min-w-0 gap-3 wrap-anywhere tabular-nums'>
        <OfficeSelect
          label={label('basis')}
          placeholder={label('basis')}
          clearable={false}
          value={basis.id}
          onChange={(value) => {
            setChosen(value);
            setThreshold(undefined);
            setSelected([]);
          }}
          options={fields.map((field) => ({
            id: field.id,
            name: field.name + ' · ' + unit(field.config.display),
          }))}
        />
        <label className='grid min-w-0 gap-1'>
          {label('minimum')} · {unit(minimum?.unit ?? basis.config.display)}
          <Input
            ref={minimumInput}
            className='min-h-11'
            inputMode='decimal'
            maxLength={50}
            value={minimum?.value ?? ''}
            onChange={(e) =>
              setThreshold(
                e.target.value
                  ? {
                      id: basis.id,
                      value: e.target.value,
                      unit: minimum?.unit ?? basis.config.display,
                    }
                  : undefined,
              )
            }
          />
        </label>
        {minimum && (
          <Button
            type='button'
            variant='ghost'
            className='min-h-11 justify-self-start whitespace-normal'
            onClick={() => {
              setThreshold(undefined);
              minimumInput.current?.focus();
            }}
          >
            {label('clear')}
          </Button>
        )}
        {!result ? (
          <p role='alert'>{label('invalid')}</p>
        ) : !result.rows.length ? (
          <p role='status'>{label('empty')}</p>
        ) : (
          result.rows.map((row) => (
            <label
              key={row.id}
              className='flex min-h-11 min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2'
            >
              <Checkbox
                className='shrink-0'
                checked={selected.includes(row.id)}
                onCheckedChange={(checked) =>
                  setSelected((old) =>
                    checked
                      ? [...old, row.id]
                      : old.filter((id) => id !== row.id),
                  )
                }
              />
              <span className='min-w-0 wrap-anywhere'>
                {row.name} · {value(row.original)} → {value(row.display)}
              </span>
            </label>
          ))
        )}
        {total && (
          <strong role='status'>
            {label('total')} ({included.length}) · {value(total)}
          </strong>
        )}
      </div>
    </ReadingDisclosure>
  );
}
