import {shortRecordIds} from './office-record-identities.js';
import { PageControls } from './office-record-pages.js';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { ArrowDownRight, ChevronDown } from 'lucide-react';
import { Button } from '#components/ui/button';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '#components/ui/combobox';
import { Field, FieldLabel } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { useId, useMemo, useRef, useState, type RefObject } from 'react';
import type { officeBusinessRecordText } from '../../locales/office-business-records.js';

import type { RelationOptions } from './office-business-relation-options.js';

type Text = ReturnType<typeof officeBusinessRecordText>;
type RecordOption = RelationOptions['targets'][number] & {
  count?: number;
  defaults?: number;
};
const matchPageSize = 40;
const reviewPageSize = 10;

function normalizeSearch(value: string) {
  return value.trim().toLocaleLowerCase();
}

function matchesRecord(record: RecordOption, term: string) {
  return (
    normalizeSearch(record.name).includes(term) ||
    record.id.toLowerCase().includes(term)
  );
}

function namesById(records: RecordOption[]) {
  const count = new Map<string, number>();
  for (const { name } of records) count.set(name, (count.get(name) ?? 0) + 1);
  return new Map(
    records.map(({ id, name }) => [
      id,
      (count.get(name) ?? 0) > 1 ? `${name} · ${id}` : name,
    ]),
  );
}

function ReviewPages({
  pairs,
  disabled,
  onEdit,
  text,
}: {
  pairs: { source: string; label: string; targetId: string; target: string }[];
  disabled: boolean;
  onEdit: (id: string) => void;
  text: Text;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const term = normalizeSearch(query);
  const matches = term
    ? pairs.filter(({ source, label, targetId, target }) =>
        [source, label, targetId, target].some((value) =>
          normalizeSearch(value).includes(term),
        ),
      )
    : pairs;
  const last = Math.max(0, Math.ceil(matches.length / reviewPageSize) - 1);
  const current = Math.min(page, last);
  const start = current * reviewPageSize;
  const end = Math.min(start + reviewPageSize, matches.length);
  return (
    <Disclosure className='min-w-0 rounded-lg border border-border p-3'>
      <CollapsibleTrigger className='r-row flex min-h-11 w-full items-center justify-between gap-2 text-start'>
        <span>
          {text('mappingReview').replace('{count}', String(pairs.length))}
        </span>
        <ChevronDown className='shrink-0' aria-hidden='true' />
      </CollapsibleTrigger>
      <CollapsibleContent className='grid min-w-0 gap-3 pt-3'>
        <Field>
          <FieldLabel htmlFor={id}>{text('mappingReviewSearch')}</FieldLabel>
          <Input
            id={id}
            className='min-h-11'
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setPage(0);
            }}
          />
        </Field>
        {matches.length > 0 ? (
          <ul className='divide-y'>
            {matches.slice(start, end).map(({ source, label, target }) => (
              <li
                key={source}
                className='flex min-w-0 flex-wrap items-start justify-between gap-3 py-3'
              >
                <dl className='grid min-w-0 flex-[1_1_15rem] gap-1 wrap-anywhere'>
                  <div>
                    <dt className='sr-only'>{text('mappingSource')}</dt>
                    <dd className='font-medium'>{label}</dd>
                  </div>
                  <div>
                    <dt className='sr-only'>{text('mappingTarget')}</dt>
                    <dd className='flex min-w-0 items-start gap-1 text-sm text-muted-foreground'>
                      <ArrowDownRight
                        className='size-4 shrink-0'
                        aria-hidden='true'
                      />
                      <span className='min-w-0 wrap-anywhere'>{target}</span>
                    </dd>
                  </div>
                </dl>
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-11 max-w-full whitespace-normal'
                  aria-label={text('mappingEditNamed').replace(
                    '{name}',
                    () => label,
                  )}
                  disabled={disabled}
                  onClick={() => onEdit(source)}
                >
                  {text('mappingEdit')}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p role='status'>{text('noMatches')}</p>
        )}
        {last > 0 && (
          <PageControls
            current={current}
            last={last}
            size={reviewPageSize}
            count={matches.length}
            onPage={setPage}
            text={text}
          />
        )}
      </CollapsibleContent>
    </Disclosure>
  );
}

function RecordChoice({
  label,
  rows,
  labels,
  inputRef,
  value,
  onChange,
  used,
  mapped,
  disabled,
  text,
}: {
  label: string;
  rows: RecordOption[];
  labels: ReadonlyMap<string, string>;
  inputRef?: RefObject<HTMLInputElement | null>;
  value: RecordOption | null;
  onChange: (value: RecordOption | null) => void;
  used?: ReadonlySet<string>;
  mapped?: ReadonlyMap<string, string>;
  disabled: boolean;
  text: Text;
}) {
  const id = useId();
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const labelFor = (record: RecordOption) =>
    labels.get(record.id) ?? record.name;
  const shortId = useMemo(()=>shortRecordIds(rows),[rows]);
  const selectedIdentity =
    value && labelFor(value) !== value.name ? value.id : undefined;
  const term = normalizeSearch(input);
  const matches = useMemo(
    () => (term ? rows.filter((record) => matchesRecord(record, term)) : rows),
    [rows, term],
  );
  const last = Math.max(0, Math.ceil(matches.length / matchPageSize) - 1);
  const current = Math.min(page, last);
  const start = current * matchPageSize;
  const end = Math.min(start + matchPageSize, matches.length);
  function goTo(next: number) {
    setPage(Math.min(last, Math.max(0, next)));
    (inputRef ?? picker).current?.focus();
    if (list.current) list.current.scrollTop = 0;
  }
  return (
    <Field className='min-w-0'>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Combobox<RecordOption>
        items={matches.slice(start, end)}
        value={value}
        disabled={disabled}
        open={open && !disabled}
        filter={null}
        itemToStringLabel={labelFor}
        isItemEqualToValue={(item, current) => item.id === current.id}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setInput('');
            setPage(0);
          }
        }}
        onInputValueChange={(next) => {
          setInput(value && next === labelFor(value) ? '' : next);
          setPage(0);
        }}
        onValueChange={(next) => onChange(next)}
      >
        <ComboboxInput
          ref={inputRef ?? picker}
          id={id}
          disabled={disabled}
          aria-keyshortcuts={last > 0 ? 'PageUp PageDown' : undefined}
          aria-describedby={selectedIdentity ? id + '-identity' : undefined}
          onKeyDown={(event) => {
            if (
              !open ||
              !last ||
              (event.key !== 'PageUp' && event.key !== 'PageDown')
            )
              return;
            event.preventDefault();
            goTo(current + (event.key === 'PageDown' ? 1 : -1));
          }}
          placeholder={text('chooseRecord')}
          title={value ? labelFor(value) : undefined}
          className='min-h-11 w-full'
        />
        <ComboboxContent className='flex min-w-0 flex-col'>
          <ComboboxEmpty className='p-2'>{text('noMatches')}</ComboboxEmpty>
          <ComboboxList ref={list} className='min-h-0 flex-1'>
            {(record: RecordOption) => (
              <ComboboxItem
                key={record.id}
                value={record}
                disabled={used?.has(record.id)}
                className='min-h-11 items-start'
              >
                <span className='grid min-w-0 gap-1 wrap-anywhere'>
                  <span className='sr-only'>{labelFor(record)}</span>
                  <span aria-hidden='true' className='font-medium'>
                    {record.name}
                  </span>
                  {labelFor(record) !== record.name && (
                    <span
                      aria-hidden='true'
                      className='text-xs text-muted-foreground tabular-nums'
                    >
                      {shortId(record.id)}
                    </span>
                  )}
                  {Boolean(record.count) && (
                    <span className='text-xs text-muted-foreground'>
                      {text('mappingReferences').replace(
                        '{count}',
                        String(record.count),
                      )}
                    </span>
                  )}
                  {record.defaults && (
                    <span className='text-xs text-muted-foreground'>
                      {text('mappingDefaults').replace(
                        '{count}',
                        String(record.defaults),
                      )}
                    </span>
                  )}
                  {(used?.has(record.id) || mapped?.has(record.id)) && (
                    <span className='text-xs'>{text('mappingUsed')}</span>
                  )}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
          {last > 0 && (
            <PageControls
              current={current}
              last={last}
              size={matchPageSize}
              count={matches.length}
              onPage={goTo}
              text={text}
              inPicker
            />
          )}
        </ComboboxContent>
      </Combobox>
      {selectedIdentity && (
        <Disclosure key={selectedIdentity} className='min-w-0'>
          <CollapsibleTrigger
            id={id + '-identity'}
            className='flex min-h-11 w-full min-w-0 items-center justify-between gap-2 text-start text-sm text-muted-foreground'
          >
            <span className='min-w-0 wrap-anywhere tabular-nums'>
              {text('stableId')} · {shortId(selectedIdentity)}
            </span>
            <ChevronDown className='size-4 shrink-0' aria-hidden='true' />
          </CollapsibleTrigger>
          <CollapsibleContent className='grid min-w-0 gap-1 rounded-md bg-muted p-3 text-sm wrap-anywhere'>
            <p className='font-medium'>{value?.name}</p>
            <p className='text-muted-foreground tabular-nums'>
              {selectedIdentity}
            </p>
          </CollapsibleContent>
        </Disclosure>
      )}
    </Field>
  );
}

export function BusinessRelationCorrection({
  targets,
  value,
  disabled,
  text,
  onChange,
}: {
  targets: RelationOptions['targets'];
  value?: string;
  disabled: boolean;
  text: Text;
  onChange: (id: string | undefined) => void;
}) {
  const labels = useMemo(() => namesById(targets), [targets]);
  return (
    <RecordChoice
      label={text('schemaRepairRelationTarget')}
      rows={targets}
      labels={labels}
      value={targets.find(({ id }) => id === value) ?? null}
      onChange={(record) => onChange(record?.id)}
      disabled={disabled}
      text={text}
    />
  );
}

export function BusinessRelationMapping({
  options,
  mapping,
  candidate,
  disabled,
  onChoose,
  onMap,
  text,
}: {
  options: RelationOptions;
  mapping: ReadonlyMap<string, string>;
  candidate?: { from: string; to: string };
  onChoose: (candidate?: { from: string; to: string }) => void;
  disabled: boolean;
  onMap: (from: string, to?: string) => void;
  text: Text;
}) {
  const [sourceId, setSourceId] = useState(candidate?.from ?? '');
  const source = options.sources.find(({ id }) => id === sourceId) ?? null;
  const saved = mapping.get(sourceId);
  const targetId = candidate?.from === sourceId ? candidate.to : saved;
  const target = options.targets.find(({ id }) => id === targetId) ?? null;
  const used = useMemo(
    () =>
      new Set(
        [...mapping].filter(([from]) => from !== sourceId).map(([, to]) => to),
      ),
    [mapping, sourceId],
  );
  const targetInput = useRef<HTMLInputElement>(null);
  const sourceLabels = useMemo(
    () => namesById(options.sources),
    [options.sources],
  );
  const targetLabels = useMemo(
    () => namesById(options.targets),
    [options.targets],
  );
  const pending = options.sources.filter(({ id }) => !mapping.has(id));
  const sources = [
    ...pending,
    ...options.sources.filter(({ id }) => mapping.has(id)),
  ];
  const sourceIndex = options.sources.findIndex(({ id }) => id === sourceId);
  const next =
    options.sources.slice(sourceIndex + 1).find(({ id }) => !mapping.has(id)) ??
    pending.find(({ id }) => id !== sourceId);
  const review = options.sources.flatMap(({ id, name }) => {
    const targetId = mapping.get(id);
    const targetName = targetId && targetLabels.get(targetId);
    return targetId && targetName
      ? [
          {
            source: id,
            label: sourceLabels.get(id) ?? name,
            targetId,
            target: targetName,
          },
        ]
      : [];
  });
  function focusTarget() {
    requestAnimationFrame(() => {
      const input = targetInput.current;
      if (!input || input.disabled) return;
      input.focus({ preventScroll: true });
      const { left, top, width, height } = input.getBoundingClientRect();
      // A focused input may still sit behind the sticky report navigation.
      if (
        width > 0 &&
        height > 0 &&
        !input.contains(
          document.elementFromPoint(left + width / 2, top + height / 2),
        )
      )
        input.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }
  function focusPair(id: string) {
    onChoose();
    setSourceId(id);
    focusTarget();
  }
  return (
    <div className='grid min-w-0 gap-4'>
      <p className='text-sm text-muted-foreground wrap-anywhere'>
        {text(options.sources.length ? 'mappingHint' : 'mappingEmpty')}
      </p>
      <p role='status' className='font-medium'>
        {text('mappingProgress')
          .replace('{done}', String(mapping.size))
          .replace('{total}', String(options.sources.length))}
      </p>
      {options.sources.length > 0 && (
        <>
          <div className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3'>
            <RecordChoice
              text={text}
              label={text('mappingSource')}
              rows={sources}
              labels={sourceLabels}
              mapped={mapping}
              value={source}
              onChange={(record) => {
                setSourceId(record?.id ?? '');
                onChoose();
              }}
              disabled={disabled}
            />
            <RecordChoice
              key={sourceId}
              text={text}
              label={text('mappingTarget')}
              rows={options.targets}
              labels={targetLabels}
              inputRef={targetInput}
              value={target}
              onChange={(record) => {
                if (source && record && !used.has(record.id))
                  onChoose(
                    record.id === saved
                      ? undefined
                      : { from: source.id, to: record.id },
                  );
              }}
              used={used}
              disabled={disabled || !source}
            />
          </div>
          <div className='flex flex-wrap gap-2' data-office-region='actions'>
            <Button
              type='button'
              variant='outline'
              className='min-h-11 max-w-full whitespace-normal'
              disabled={
                disabled ||
                !source ||
                !target ||
                target.id === saved ||
                used.has(target.id)
              }
              onClick={() => {
                if (source && target && !used.has(target.id)) {
                  onMap(source.id, target.id);
                  focusTarget();
                }
              }}
            >
              {text('mappingApply')}
            </Button>
            {next && (
              <Button
                type='button'
                variant='outline'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={disabled || Boolean(candidate)}
                onClick={() => focusPair(next.id)}
              >
                {text('mappingNextSource')}
              </Button>
            )}
            {candidate && source && (
              <Button
                type='button'
                variant='ghost'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={disabled}
                onClick={() => {
                  onChoose();
                  focusTarget();
                }}
              >
                {text('mappingDiscard')}
              </Button>
            )}
            {saved && source && (
              <Button
                type='button'
                variant='ghost'
                className='min-h-11 max-w-full whitespace-normal'
                disabled={disabled}
                onClick={() => {
                  onMap(source.id);
                  focusTarget();
                }}
              >
                {text('mappingRemove')}
              </Button>
            )}
          </div>
          {review.length > 0 && (
            <ReviewPages
              pairs={review}
              disabled={disabled || Boolean(candidate)}
              onEdit={focusPair}
              text={text}
            />
          )}
        </>
      )}
    </div>
  );
}
