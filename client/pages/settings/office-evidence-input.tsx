import { Plus, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';

import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type { CheckId } from '../../../server/providers/crm/office-check-contract.js';
import {
  evidenceText,
  type EvidenceText,
} from '../../locales/office-evidence-input.js';
import { EvidenceDisclosure } from './office-evidence-disclosure.js';

import {
  EvidenceDate,
  EvidenceDocument,
  EvidenceInstant,
  EvidenceZone,
} from './office-evidence-controls.js';
import {
  choice,
  complete,
  emptyValue,
  instantParts,
  isObject,
  readEvidenceSource,
  shapes,
  type Field,
  type Group,
  type List,
  type Value,
} from './office-evidence-source.js';

type Edit = {
  field: Field;
  value: Value | undefined;
  change: (value: Value) => void;
  label: string;
  copy: EvidenceText;
  invalid: boolean;
  path: readonly string[];
};

function Fields({
  field,
  value,
  change,
  copy,
  invalid,
  path,
}: Omit<Edit, 'label' | 'field'> & { field: Group }) {
  const record = isObject(value) ? value : {};
  const candidates = Object.entries(field.fields).flatMap(([key, child]) =>
    typeof child === 'object' &&
    'optional' in child &&
    !Object.hasOwn(record, key)
      ? [[key, child.optional] as const]
      : [],
  );
  return (
    <div className='grid min-w-0 gap-3'>
      {Object.entries(field.fields).map(([key, child]) => {
        const isOptional = typeof child === 'object' && 'optional' in child;
        if (isOptional && !Object.hasOwn(record, key)) return null;
        const fieldPath = [...path, key];
        const label = copy.field(key, fieldPath);
        return (
          <div key={key} className='grid min-w-0 gap-1'>
            <Editor
              field={isOptional ? child.optional : child}
              value={record[key]}
              change={(entry) => change({ ...record, [key]: entry })}
              label={label}
              copy={copy}
              invalid={invalid}
              path={fieldPath}
            />
            {isOptional && (
              <Button
                type='button'
                variant='ghost'
                className='min-h-[var(--office-touch-target,2.75rem)] justify-self-start'
                aria-label={copy.remove(label)}
                onClick={() => {
                  const next = { ...record };
                  delete next[key];
                  change(next);
                }}
              >
                <X aria-hidden='true' /> {copy.label('remove')}
              </Button>
            )}
          </div>
        );
      })}
      {!!candidates.length && (
        <OfficeSelect
          label={copy.label('optionalField')}
          options={candidates.map(([id]) => ({
            id,
            name: copy.field(id, [...path, id]),
          }))}
          placeholder={copy.label('choose')}

          value=''
          onChange={(next) => {
            const candidate = candidates.find(([key]) => key === next);
            if (candidate)
              change({ ...record, [candidate[0]]: emptyValue(candidate[1]) });
          }}
        />
      )}
    </div>
  );
}

function itemSummary(
  entry: Value,
  copy: EvidenceText,
  path: readonly string[],
) {
  if (
    path.at(-1) === 'travel' &&
    isObject(entry) &&
    typeof entry.from === 'string' &&
    typeof entry.to === 'string' &&
    entry.from &&
    entry.to
  )
    return entry.from + ' → ' + entry.to;
  if (!isObject(entry)) return typeof entry === 'string' ? entry : undefined;
  const keys = [
    'role',
    'number',
    'field',
    'kind',
    'messageId',
    'lineId',
    'article',
    'id',
    'ref',
    'reference',
  ];
  for (const key of keys) {
    const value = entry[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    return key === 'field' || key === 'kind' ? copy.option(value) : value;
  }
}

const captionFields: Record<string, readonly string[]> = {
  'demometal-employer.roles': ['from', 'until'],
  'demometal-employer.messages': ['date'],
  'demometal-project.projects': ['date', 'revision'],
  'demometal-follow-up.messages': ['date'],
  'demometal-potenzial.claims': ['value', 'grade'],
  'akquise-ruecklauf.replies': ['confirmed'],
  'np-calloff.lines': ['quantity', 'unit', 'confirmedDate'],
  'np-calloff.documents': ['id', 'received', 'version'],
  'np-visit-change.following': ['location', 'start'],
  'np-visit-change.travel': ['minutes'],
  'np-visit-change.freeWindows': ['location', 'start', 'end'],
  'np-batch.documents': ['version'],
  'np-batch.documents.rows': ['batch', 'location'],
  'np-antwort.offers': ['version', 'from', 'until'],
  'np-antwort.offers.offer.conditions': ['description'],
};

function itemCaption(
  entry: Value,
  copy: EvidenceText,
  path: readonly string[],
) {
  if (!isObject(entry)) return;
  const keys = captionFields[path.join('.')] ?? [];
  return keys
    .flatMap((key) => {
      const value = entry[key];
      if ((key === 'start' || key === 'end') && isObject(value))
        return [value.day, value.time, value.zone].filter(
          (part): part is string => typeof part === 'string' && !!part,
        );
      if (typeof value === 'boolean')
        return [
          copy.field(key, [...path, key]) + ' · ' + copy.option(String(value)),
        ];
      if (typeof value === 'number')
        return [
          key === 'minutes'
            ? copy.field(key, [...path, key]) + ' · ' + String(value)
            : String(value),
        ];
      if (typeof value !== 'string' || !value.trim()) return [];
      if (complete('instant', value)) {
        const { day, time, offset } = instantParts(value);
        return [day + ' ' + time + ' ' + (offset === 'Z' ? 'UTC' : offset)];
      }
      return [value];
    })
    .join(' · ');
}

function entryName(
  entry: Value,
  index: number,
  copy: EvidenceText,
  path: readonly string[],
) {
  return [copy.row(index + 1), itemSummary(entry, copy, path)]
    .filter(Boolean)
    .join(' · ');
}

function EvidenceList({
  field,
  value,
  change,
  label,
  copy,
  invalid,
  path,
}: Edit & { field: List }) {
  const entries = Array.isArray(value) ? value : [];
  const prefix = useId();
  const keyAt = (index: number) => prefix + 'entry-' + index;
  const [keys, setKeys] = useState(() =>
    entries.map((_, index) => keyAt(index)),
  );
  const serial = useRef(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const added = useRef<string>(undefined);
  const rowKeys = entries.map((_, index) => keys[index] ?? keyAt(index));
  useLayoutEffect(() => {
    if (added.current) {
      const row = document.getElementById(added.current);
      row
        ?.querySelector<HTMLElement>(
          '[data-slot=collapsible-content] :is(input, textarea, button)',
        )
        ?.focus();
      added.current = undefined;
    }
  }, [keys]);
  return (
    <fieldset className='min-w-0 space-y-2 border-bs pt-2'>
      <legend className='font-medium wrap-anywhere'>{label}</legend>
      {entries.map((entry, index) => {
        const itemLabel = copy.row(index + 1);
        const key = rowKeys[index];
        return (
          <EvidenceDisclosure
            key={key}
            id={key}
            defaultOpen={key.startsWith(prefix + 'added-')}
            name={entryName(entry, index, copy, path)}
            caption={itemCaption(entry, copy, path)}
            invalid={invalid && !complete(field.item, entry)}
            retain
          >
            <Editor
              field={field.item}
              value={entry}
              label={itemLabel}
              copy={copy}
              invalid={invalid}
              path={path}
              change={(next) =>
                change(
                  entries.map((item, offset) =>
                    offset === index ? next : item,
                  ),
                )
              }
            />
            <Button
              type='button'
              variant='ghost'
              className='min-h-[var(--office-touch-target,2.75rem)]'
              aria-label={copy.remove(`${label} · ${itemLabel}`)}
              onClick={() => {
                setKeys(rowKeys.filter((_, offset) => offset !== index));
                change(entries.filter((_, offset) => offset !== index));
                addButton.current?.focus();
              }}
            >
              <X aria-hidden='true' /> {copy.label('remove')}
            </Button>
          </EvidenceDisclosure>
        );
      })}
      <Button
        ref={addButton}
        type='button'
        variant='outline'
        className='min-h-[var(--office-touch-target,2.75rem)]'
        aria-label={copy.add(label)}
        aria-invalid={(invalid && entries.length < field.minimum) || undefined}
        onClick={() => {
          const next = prefix + 'added-' + serial.current++;
          added.current = next;
          setKeys([...rowKeys, next]);
          change([...entries, emptyValue(field.item)]);
        }}
      >
        <Plus aria-hidden='true' /> {copy.label('add')}
      </Button>
      {!!field.minimum && entries.length < field.minimum && (
        <p
          className={
            invalid
              ? 'text-sm text-destructive'
              : 'text-sm text-muted-foreground'
          }
        >
          {copy.label('minimumRow')}
        </p>
      )}
    </fieldset>
  );
}

function Editor({ field, value, change, label, copy, invalid, path }: Edit) {
  const id = useId();
  const error = invalid && !complete(field, value);
  if (typeof field === 'object') {
    if ('fields' in field)
      return (
        <fieldset className='min-w-0 space-y-2 border-bs pt-2'>
          <legend className='font-medium wrap-anywhere'>{label}</legend>
          <Fields
            field={field}
            value={value}
            change={change}
            copy={copy}
            invalid={invalid}
            path={path}
          />
        </fieldset>
      );
    if ('item' in field)
      return (
        <EvidenceList
          field={field}
          value={value}
          change={change}
          label={label}
          copy={copy}
          invalid={invalid}
          path={path}
        />
      );
    if ('variants' in field) {
      const claim = isObject(value) ? value : {};
      const kind =
        typeof claim.field === 'string' &&
        Object.hasOwn(field.variants, claim.field)
          ? claim.field
          : '';
      return (
        <fieldset className='min-w-0 space-y-2'>
          <legend className='font-medium'>{label}</legend>
          <Editor
            field={choice(...Object.keys(field.variants))}
            label={copy.field('field')}
            value={kind}
            copy={copy}
            invalid={invalid}
            path={[...path, 'field']}
            change={(next) => {
              if (
                typeof next !== 'string' ||
                !Object.hasOwn(field.variants, next)
              ) {
                change({});
                return;
              }
              const fields = field.variants[next].fields;
              change({
                ...Object.fromEntries(
                  Object.entries(claim).filter(
                    ([key]) => key !== 'value' && Object.hasOwn(fields, key),
                  ),
                ),
                field: next,
              });
            }}
          />
          {kind && (
            <Fields
              field={field.variants[kind]}
              value={claim}
              change={change}
              copy={copy}
              invalid={invalid}
              path={path}
            />
          )}
        </fieldset>
      );
    }
  }

  const control = {
    id,
    'aria-invalid': error || undefined,
    'aria-required': true as const,
  };
  const string = typeof value === 'string' ? value : '';
  const key = path.at(-1) ?? '';
  const hint =
    field === 'decimal'
      ? copy.label('decimalFormat')
      : field === 'currency'
        ? copy.label('currencyFormat')
        : key === 'ref' || key === 'reference' || key.endsWith('Id')
          ? copy.label('evidenceLink')
          : undefined;
  let input;
  if (
    field === 'boolean' ||
    (typeof field === 'object' && 'options' in field)
  ) {
    const options = field === 'boolean' ? ['true', 'false'] : field.options;
    return (
      <OfficeSelect
        label={label}
        options={options.map((id) => ({ id, name: copy.option(id) }))}
        placeholder={copy.label('choose')}
        id={id}
        required
        clearable
        aria-invalid={error || undefined}
        value={
          field === 'boolean' && typeof value === 'boolean'
            ? String(value)
            : string
        }
        onChange={(next) => {
          const option = next;
          change(field === 'boolean' && option ? option === 'true' : option);
        }}
      />
    );
  } else if (field === 'date' || field === 'nullableDate') {
    return (
      <div className='grid min-w-0 gap-1'>
        <EvidenceDate
          id={id}
          copy={copy}
          label={label}
          value={string}
          change={change}
          error={error}
        />
        {field === 'nullableDate' && (
          <Button
            type='button'
            variant='ghost'
            className='min-h-[var(--office-touch-target,2.75rem)] justify-self-start'
            aria-pressed={value === null}
            onClick={() => change(value === null ? '' : null)}
          >
            {copy.label('unknownDate')}
          </Button>
        )}
      </div>
    );
  } else if (field === 'instant') {
    return (
      <EvidenceInstant
        id={id}
        copy={copy}
        label={label}
        value={string}
        change={change}
        error={error}
      />
    );
  } else if (field === 'zone') {
    return (
      <EvidenceZone
        id={id}
        copy={copy}
        label={label}
        value={string}
        change={change}
        error={error}
      />
    );
  } else if (field === 'documentRows') {
    return (
      <EvidenceDocument
        id={id}
        copy={copy}
        label={label}
        value={string}
        change={change}
        error={error}
      />
    );
  } else {
    input = (
      <Input
        {...control}
        type={
          field === 'number' ? 'number' : field === 'time' ? 'time' : 'text'
        }
        step={field === 'number' ? 'any' : undefined}
        value={field === 'number' && typeof value === 'number' ? value : string}
        aria-describedby={hint ? id + '-hint' : undefined}
        className='min-h-[var(--office-touch-target,2.75rem)]'
        autoCapitalize={field === 'currency' ? 'characters' : undefined}
        inputMode={field === 'decimal' ? 'decimal' : undefined}
        maxLength={field === 'currency' ? 3 : undefined}
        onChange={(event) =>
          change(
            field === 'number' &&
              Number.isFinite(event.currentTarget.valueAsNumber)
              ? event.currentTarget.valueAsNumber
              : field === 'decimal'
                ? event.currentTarget.value.replace(',', '.')
                : field === 'currency'
                  ? event.currentTarget.value.toUpperCase()
                  : event.currentTarget.value,
          )
        }
      />
    );
  }
  return (
    <div className='grid min-w-0 gap-1'>
      <label htmlFor={id} className='text-sm wrap-anywhere'>
        {label}
      </label>
      {input}
      {hint && (
        <p id={id + '-hint'} className='text-xs text-muted-foreground'>
          {hint}
        </p>
      )}
    </div>
  );
}

export function OfficeEvidenceInput({
  check,
  source,
  onChange,
  language,
  invalid = false,
}: {
  check: CheckId;
  source: string;
  onChange: (value: string) => void;
  language: string;
  invalid?: boolean;
}) {
  return (
    <Fields
      field={shapes[check]}
      value={readEvidenceSource(source)}
      copy={evidenceText(language)}
      change={(value) => onChange(JSON.stringify(value))}
      invalid={invalid}
      path={[check]}
    />
  );
}

function ReadableEvidence({
  value,
  copy,
  field,
  path,
  compact,
}: {
  value: Value;
  copy: EvidenceText;
  field?: Field;
  path: readonly string[];
  compact: boolean;
}) {
  if (Array.isArray(value)) {
    const item =
      field && typeof field === 'object' && 'item' in field
        ? field.item
        : undefined;
    const occurrences = new Map<string, number>();
    if (!value.length) {
      return (
        <p
          data-office-cluster='muted'
          className='text-sm text-muted-foreground'
        >
          {copy.label('emptyList')}
        </p>
      );
    }
    function renderRows(offset: number, rows: Value[]) {
      return (
        <ol start={offset + 1} className='grid min-w-0 gap-1.5'>
          {rows.map((entry, index) => {
            const serialized = JSON.stringify(entry);
            const occurrence = (occurrences.get(serialized) ?? 0) + 1;
            occurrences.set(serialized, occurrence);
            const content = (
              <ReadableEvidence
                value={entry}
                copy={copy}
                field={item}
                path={path}
                compact={compact}
              />
            );
            return (
              <li key={serialized + ':' + occurrence} className='min-w-0'>
                {isObject(entry) || Array.isArray(entry) ? (
                  <EvidenceDisclosure
                    framed={!compact}
                    name={entryName(entry, offset + index, copy, path)}
                    caption={itemCaption(entry, copy, path)}
                  >
                    {content}
                  </EvidenceDisclosure>
                ) : (
                  content
                )}
              </li>
            );
          })}
        </ol>
      );
    }
    const groupSize = 8;
    if (!compact || value.length <= groupSize) return renderRows(0, value);
    return (
      <div className='grid min-w-0 gap-1'>
        {Array.from(
          { length: Math.ceil(value.length / groupSize) },
          (_, index) => {
            const offset = index * groupSize;
            const rows = value.slice(offset, offset + groupSize);
            const number = new Intl.NumberFormat(copy.language);
            return (
              <EvidenceDisclosure
                key={offset}
                framed={false}
                name={copy
                  .label('entryRange')
                  .replace('{first}', number.format(offset + 1))
                  .replace('{last}', number.format(offset + rows.length))}
              >
                {renderRows(offset, rows)}
              </EvidenceDisclosure>
            );
          },
        )}
      </div>
    );
  }
  if (isObject(value)) {
    let group: Group | undefined;
    if (field && typeof field === 'object') {
      if ('fields' in field) group = field;
      if (
        'variants' in field &&
        typeof value.field === 'string' &&
        Object.hasOwn(field.variants, value.field)
      )
        group = field.variants[value.field];
    }
    return (
      <dl className='grid min-w-0 gap-x-4 gap-y-3 sm:grid-cols-2'>
        {Object.entries(value).map(([key, child]) => {
          const pathToChild = [...path, key];
          const shape = group?.fields[key];
          const childField =
            shape && typeof shape === 'object' && 'optional' in shape
              ? shape.optional
              : shape;
          const nested = isObject(child) || Array.isArray(child);
          const fullWidth = nested || childField === 'documentRows';
          const title = copy.field(key, pathToChild);
          if (compact && Array.isArray(child) && child.length) {
            return (
              <div key={key} className='col-span-full min-w-0'>
                <dt className='sr-only'>{title}</dt>
                <dd>
                  <EvidenceDisclosure
                    framed={false}
                    name={
                      title +
                      ' · ' +
                      new Intl.NumberFormat(copy.language).format(child.length)
                    }
                  >
                    <ReadableEvidence
                      value={child}
                      copy={copy}
                      field={childField}
                      path={pathToChild}
                      compact
                    />
                  </EvidenceDisclosure>
                </dd>
              </div>
            );
          }
          return (
            <div
              key={key}
              className={
                fullWidth
                  ? 'col-span-full min-w-0 space-y-1.5'
                  : 'min-w-0 space-y-1'
              }
            >
              <dt
                className={
                  nested
                    ? 'font-semibold wrap-anywhere'
                    : 'text-sm font-medium text-muted-foreground wrap-anywhere'
                }
              >
                {title}
              </dt>
              <dd
                className={
                  isObject(child) && !compact
                    ? 'min-w-0 rounded-lg border p-3'
                    : 'min-w-0'
                }
              >
                <ReadableEvidence
                  value={child}
                  copy={copy}
                  field={childField}
                  path={pathToChild}
                  compact={compact}
                />
              </dd>
            </div>
          );
        })}
      </dl>
    );
  }
  const key = path.at(-1);
  let display =
    value === null
      ? copy.label('unknownDate')
      : typeof value === 'boolean'
        ? copy.option(String(value))
        : value;
  if (typeof value === 'string') {
    if (
      (field && typeof field === 'object' && 'options' in field) ||
      key === 'field'
    )
      display = copy.option(value);
    if (field === 'instant' && complete(field, value)) {
      const { day, time, offset } = instantParts(value);
      display = `${day} ${time} ${offset === 'Z' ? 'UTC' : offset}`;
    }
    if (field === 'decimal' && copy.language === 'de')
      display = value.replace('.', ',');
  }
  if (field === 'documentRows')
    return (
      <pre
        dir='auto'
        className='min-w-0 rounded-lg border bg-muted/30 p-2 text-xs whitespace-pre-wrap wrap-anywhere'
      >
        {display}
      </pre>
    );
  return (
    <bdi
      data-office-cluster='field'
      className='whitespace-pre-wrap wrap-anywhere'
    >
      {display}
    </bdi>
  );
}

export function OfficeEvidenceReadback({
  source,
  language,
  check,
  compact = false,
}: {
  source?: string;
  language: string;
  check?: CheckId;
  compact?: boolean;
}) {
  const value = readEvidenceSource(source);
  return value ? (
    <div data-office-cluster='panel' className='min-w-0'>
      <ReadableEvidence
        value={value}
        copy={evidenceText(language)}
        field={check ? shapes[check] : undefined}
        path={check ? [check] : []}
        compact={compact}
      />
    </div>
  ) : null;
}
