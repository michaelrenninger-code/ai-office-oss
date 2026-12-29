import { format, parseISO } from 'date-fns';
import { enUS, de, zhCN } from 'date-fns/locale';
import { Plus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { DatePicker } from '#components/date-picker';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';

import { EvidenceDisclosure } from './office-evidence-disclosure.js';
import type { EvidenceText } from '../../locales/office-evidence-input.js';
import {
  complete,
  evidenceDocumentRows,
  instantParts,
  replaceDocumentRow,
} from './office-evidence-source.js';

type EditText = {
  id: string;
  label: string;
  copy: EvidenceText;
  value: string;
  change: (value: string) => void;
  error: boolean;
};

export function EvidenceDate({
  id,
  label,
  copy,
  value,
  change,
  error,
}: EditText) {
  const parsed = parseISO(value);
  return (
    <div data-office-cluster='field' className='grid min-w-0 gap-1'>
      <label htmlFor={id} className='text-sm wrap-anywhere'>
        {label}
      </label>
      <div
        data-office-cluster='control'
        className='flex min-w-0 flex-wrap gap-2'
      >
        <Input
          id={id}
          className='min-h-[var(--office-touch-target,2.75rem)] flex-1'
          placeholder={copy.label('dateFormat')}
          aria-invalid={error || undefined}
          aria-required='true'
          value={value}
          onChange={(event) => change(event.currentTarget.value)}
        />
        <DatePicker
          aria-label={`${copy.label('chooseDate')} · ${label}`}
          className='min-h-[var(--office-touch-target,2.75rem)]'
          locale={
            copy.language === 'de' ? de : copy.language === 'zh' ? zhCN : enUS
          }
          value={Number.isFinite(parsed.getTime()) ? parsed : undefined}
          onChange={(day) => change(day ? format(day, 'yyyy-MM-dd') : '')}
          placeholder={copy.label('chooseDate')}
          display={copy.label('chooseDate')}
        />
      </div>
    </div>
  );
}

export function EvidenceInstant({
  id,
  value,
  copy,
  error,
  label,
  change,
}: EditText) {
  const parts = instantParts(value);
  const inputOffset = parts.offset === 'Z' ? 'UTC' : parts.offset;
  const set = (key: keyof typeof parts, next: string) => {
    const changed = { ...parts };
    changed[key] = next;
    const { day, time, offset } = changed;
    const suffix = offset.toUpperCase() === 'UTC' ? 'Z' : offset;
    change(
      day || time || offset
        ? day +
            'T' +
            time +
            (/^[Z+-]/u.test(suffix) || !suffix ? suffix : '|' + suffix)
        : '',
    );
  };
  return (
    <fieldset className='min-w-0 space-y-2 border-bs pt-2'>
      <legend className='font-medium'>{label}</legend>
      <EvidenceDate
        id={id}
        label={copy.field('date')}
        copy={copy}
        value={parts.day}
        error={error}
        change={(day) => set('day', day)}
      />
      <div className='grid min-w-0 gap-2 sm:grid-cols-2'>
        <div data-office-cluster='field' className='grid min-w-0 gap-1'>
          <label htmlFor={id + '-time'} className='text-sm'>
            {copy.field('time')}
          </label>
          <Input
            id={id + '-time'}
            className='min-h-[var(--office-touch-target,2.75rem)]'
            placeholder='HH:mm'
            value={parts.time}
            aria-invalid={error || undefined}
            aria-required='true'
            onChange={(event) => set('time', event.currentTarget.value)}
          />
        </div>
        <div data-office-cluster='field' className='grid min-w-0 gap-1'>
          <label htmlFor={id + '-offset'} className='text-sm'>
            {copy.label('utcOffset')}
          </label>
          <Input
            id={id + '-offset'}
            className='min-h-[var(--office-touch-target,2.75rem)]'
            aria-describedby={id + '-offset-hint'}
            aria-invalid={error || undefined}
            aria-required='true'
            value={inputOffset}
            onChange={(event) => set('offset', event.currentTarget.value)}
          />
          <p id={id + '-offset-hint'} className='text-xs text-muted-foreground'>
            {copy.label('offsetHint')}
          </p>
        </div>
      </div>
    </fieldset>
  );
}

const zones = ['UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])];

export function EvidenceZone({
  id,
  label,
  copy,
  value,
  change,
  error,
}: EditText) {
  const input = useRef<HTMLInputElement>(null);
  const focusAfterChoice = useRef(false);
  useEffect(() => {
    if (!focusAfterChoice.current) return;
    focusAfterChoice.current = false;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [value]);
  const search = value.trim().toLowerCase().replace(/ /gu, '_');
  const suggestions =
    search.length >= 2 && !complete('zone', value)
      ? zones.filter((zone) => zone.toLowerCase().includes(search)).slice(0, 12)
      : [];
  return (
    <div data-office-cluster='field' className='grid min-w-0 gap-1'>
      <label htmlFor={id} className='text-sm wrap-anywhere'>
        {label}
      </label>
      <Input
        ref={input}
        id={id}
        className='min-h-[var(--office-touch-target,2.75rem)]'
        value={value}
        aria-invalid={error || undefined}
        aria-required='true'
        placeholder={copy.label('findZone')}
        onChange={(event) => change(event.currentTarget.value)}
      />
      {!!suggestions.length && (
        <OfficeSelect
          label={copy.label('chooseZone')}
          value=''
          options={suggestions.map((zone) => ({ id: zone, name: zone }))}
          placeholder={copy.label('choose')}
          clearable={false}
          onChange={(zone) => {
            focusAfterChoice.current = true;
            change(zone);
          }}
        />
      )}
    </div>
  );
}

const columns = ['lineId', 'quantity', 'unit', 'date'] as const;

export function EvidenceDocument({
  id,
  label,
  copy,
  value,
  change,
  error,
}: EditText) {
  const rows = evidenceDocumentRows(value);
  const [original, setOriginal] = useState(!rows);
  const add = useRef<HTMLButtonElement>(null);
  const newPosition = useRef<number>(undefined);
  const uid = useId();
  const nextRow = useRef(0);
  const [keys, setKeys] = useState<string[]>([]);
  const rowKeys =
    rows?.map((_, index) => keys[index] ?? `${uid}-source-${index}`) ?? [];
  return (
    <fieldset className='min-w-0 space-y-2'>
      <legend className='font-medium'>{label}</legend>
      <p className='text-sm text-muted-foreground'>
        {copy.label(original ? 'originalFormat' : 'originalRows')}
      </p>
      <Button
        type='button'
        variant='ghost'
        disabled={original && !rows}
        onClick={() => setOriginal(!original)}
      >
        {copy.label(original ? 'useRows' : 'useOriginal')}
      </Button>
      {original ? (
        <Textarea
          id={id}
          aria-label={label}
          aria-invalid={error || undefined}
          aria-required='true'
          value={value}
          rows={4}
          onChange={(event) => {
            setKeys([]);
            change(event.currentTarget.value);
          }}
        />
      ) : (
        <>
          {rows?.map((row, index) => (
            <EvidenceDisclosure
              key={rowKeys[index]}
              name={[copy.row(index + 1), row[0]].filter(Boolean).join(' · ')}
              caption={[
                row[1] && [row[1], row[2]].filter(Boolean).join(' '),
                row[3],
              ]
                .filter(Boolean)
                .join(' · ')}
              defaultOpen={rowKeys[index].startsWith(`${uid}-added-`)}
              invalid={error && row.some((cell) => !cell.trim())}
              retain
            >
              <fieldset className='min-w-0 space-y-2'>
                <legend className='sr-only'>{copy.row(index + 1)}</legend>
                <div className='grid min-w-0 gap-2 min-[48rem]:grid-cols-2'>
                  {columns.map((column, offset) => {
                    const inputId = `${rowKeys[index]}-${column}`;
                    return (
                      <div className='grid min-w-0 gap-1' key={column}>
                        <label className='text-sm' htmlFor={inputId}>
                          {copy.field(column)}
                        </label>
                        <Input
                          ref={
                            offset === 0
                              ? (node) => {
                                  if (node && newPosition.current === index) {
                                    newPosition.current = undefined;
                                    node.focus();
                                  }
                                }
                              : undefined
                          }
                          id={inputId}
                          className='min-h-[var(--office-touch-target,2.75rem)]'
                          value={row[offset]}
                          aria-required='true'
                          aria-invalid={error || undefined}
                          placeholder={
                            column === 'date'
                              ? copy.label('dateFormat')
                              : undefined
                          }
                          inputMode={
                            column === 'quantity' ? 'decimal' : undefined
                          }
                          onChange={(event) => {
                            const next = event.currentTarget.value;
                            change(
                              replaceDocumentRow(
                                value,
                                index,
                                row.map((cell, cellIndex) =>
                                  cellIndex === offset
                                    ? column === 'quantity'
                                      ? next.replace(',', '.')
                                      : next
                                    : cell,
                                ),
                              ),
                            );
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                <Button
                  type='button'
                  variant='ghost'
                  aria-label={copy.remove(copy.row(index + 1))}
                  onClick={() => {
                    setKeys(rowKeys.filter((_, offset) => offset !== index));
                    change(replaceDocumentRow(value, index));
                    add.current?.focus();
                  }}
                >
                  <X aria-hidden='true' /> {copy.label('remove')}
                </Button>
              </fieldset>
            </EvidenceDisclosure>
          ))}
          <Button
            ref={add}
            type='button'
            variant='outline'
            aria-label={copy.add(label)}
            aria-invalid={(error && !rows?.length) || undefined}
            onClick={() => {
              const index = rows?.length ?? 0;
              newPosition.current = index;
              setKeys([...rowKeys, `${uid}-added-${nextRow.current++}`]);
              change(replaceDocumentRow(value, index, ['', '', '', '']));
            }}
          >
            <Plus aria-hidden='true' /> {copy.label('add')}
          </Button>
        </>
      )}
    </fieldset>
  );
}
