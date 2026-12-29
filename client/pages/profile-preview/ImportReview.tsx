import { useId, useLayoutEffect, useRef, useState } from 'react';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { Checkbox } from '#components/ui/checkbox';
import { Label } from '#components/ui/label';
import { StatusBadge } from '#components/status-badge';

import type { Profile } from '../../c-contract.js';
import { importChanges, type ImportRow } from '../../c-import.js';
import type { ImportText } from '../../locales/c-import.js';

const pageSize = 25;
const actionClass =
  'h-auto min-h-[var(--office-touch-target,2.75rem)] max-w-full py-2 whitespace-normal';
const profileFields = {
  companyId: 'companies',
  contactId: 'contacts',
  domain: 'domains',
} as const;
const tones = {
  new: 'info',
  existing: 'neutral',
  conflict: 'warning',
  invalid: 'warning',
  blocked: 'warning',
} as const;

// A catalog refresh can change an email's resolution without changing
// its source row. An explicit selection must stay bound to the reviewed IDs.
function reviewedIds(row: ImportRow) {
  return JSON.stringify(row.matches?.map(({ field, id }) => [field, id]));
}

function fingerprint(row: ImportRow) {
  return JSON.stringify([
    row.changes,
    reviewedIds(row),
    row.clarification?.chosen,
  ]);
}

export function ImportReview({
  copy,
  rows,
  backToMapping,
  profile,
  patch,
  disabled,
  clarify,
  omit,
}: {
  copy: ImportText;
  rows: ImportRow[];
  backToMapping: () => void;
  profile: Profile;
  patch: (change: Partial<Profile>) => void;
  disabled: boolean;
  omit: (number: number) => void;
  clarify: (number: number, id: string) => void;
}) {
  const rowPrefix = useId();
  const pagePosition = useRef<HTMLParagraphElement>(null);
  const moveFocus = useRef(false);
  const applyButton = useRef<HTMLButtonElement>(null);
  const receiptMessage = useRef<HTMLParagraphElement>(null);
  const focusReceipt = useRef(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Map<number, string>());
  const [receipt, setReceipt] = useState(new Map<number, string>());
  const ready = rows.filter((row) => row.status === 'new');
  const approved = new Set(
    ready
      .filter((row) => selected.get(row.number) === fingerprint(row))
      .map((row) => row.number),
  );
  // Drop invalid approvals permanently. A row can become available again
  // after editing exclusions or removing a reference from the draft.
  if (approved.size !== selected.size)
    setSelected(
      new Map([...selected].filter(([number]) => approved.has(number))),
    );

  const completed = new Set(
    rows
      .filter(
        (row) =>
          receipt.has(row.number) &&
          row.status === 'existing' &&
          receipt.get(row.number) === reviewedIds(row) &&
          row.matches?.every(({ field, id }) =>
            profile[profileFields[field]].includes(id),
          ),
      )
      .map((row) => row.number),
  );
  if (completed.size !== receipt.size)
    setReceipt(
      new Map([...receipt].filter(([number]) => completed.has(number))),
    );

  const currentPage = Math.min(
    page,
    Math.max(0, Math.ceil(rows.length / pageSize) - 1),
  );
  const visible = rows.slice(
    currentPage * pageSize,
    (currentPage + 1) * pageSize,
  );
  useLayoutEffect(() => {
    if (moveFocus.current) {
      moveFocus.current = false;
      pagePosition.current?.focus();
    }
  }, [currentPage]);
  useLayoutEffect(() => {
    if (focusReceipt.current) {
      focusReceipt.current = false;
      receiptMessage.current?.focus();
    }
  }, [receipt]);

  function goToPage(next: number) {
    moveFocus.current = true;
    setPage(next);
  }

  const counts = { new: 0, existing: 0, conflict: 0, invalid: 0, blocked: 0 };
  for (const row of rows) counts[row.status]++;

  if (!rows.length)
    return <p className='text-sm text-muted-foreground'>{copy.empty}</p>;
  return (
    <section
      className='office-profile-import-review min-w-0 space-y-3'
      aria-label={copy.inspect}
    >
      <ul
        aria-live='polite'
        className='office-profile-import-summary flex flex-wrap gap-2 text-sm'
      >
        {(Object.keys(counts) as (keyof typeof counts)[]).map((status) => (
          <li key={status}>
            <StatusBadge tone={tones[status]}>
              {copy[status]} {counts[status]}
            </StatusBadge>
          </li>
        ))}
      </ul>
      <div className='flex flex-wrap gap-2'>
        <Button
          type='button'
          variant='outline'
          className={actionClass}
          disabled={disabled || !ready.length || approved.size === ready.length}
          onClick={() =>
            setSelected(
              new Map(ready.map((row) => [row.number, fingerprint(row)])),
            )
          }
        >
          {copy.selectAll}
        </Button>
        <Button
          type='button'
          variant='outline'
          className={actionClass}
          disabled={disabled || !selected.size}
          onClick={() => setSelected(new Map())}
        >
          {copy.clear}
        </Button>
        <Button
          type='button'
          variant='ghost'
          className={actionClass}
          disabled={disabled}
          onClick={backToMapping}
        >
          {copy.backToMapping}
        </Button>
      </div>
      {rows.length > pageSize && (
        <p
          ref={pagePosition}
          tabIndex={-1}
          className='scroll-mt-4 rounded-sm text-sm focus-visible:ring-2 focus-visible:ring-ring'
        >
          {copy.pageRows
            .replace('{first}', String(visible[0].number))
            .replace('{last}', String(visible[visible.length - 1].number))}
        </p>
      )}
      <ul className='office-profile-import-rows min-w-0 divide-y rounded-lg border'>
        {visible.map((row) => (
          <li
            key={row.number}
            className='office-profile-import-row flex min-w-0 items-start gap-3 p-3'
          >
            <Checkbox
              id={rowPrefix + row.number}
              className='mt-3.5'
              disabled={disabled || row.status !== 'new'}
              checked={approved.has(row.number)}
              onCheckedChange={(checked) =>
                setSelected((previous) => {
                  const next = new Map(previous);
                  if (checked) next.set(row.number, fingerprint(row));
                  else next.delete(row.number);
                  return next;
                })
              }
            />
            <div className='min-w-0 flex-1 space-y-1 text-sm'>
              <div className='flex flex-wrap items-center gap-2'>
                <Label
                  htmlFor={rowPrefix + row.number}
                  className='min-h-(--office-touch-target) min-w-0 wrap-anywhere'
                >
                  <span aria-hidden='true'>
                    {copy.row} {row.number}
                  </span>
                  <span className='sr-only'>
                    {copy.select} {row.number}
                  </span>
                </Label>
                {completed.has(row.number) ? (
                  <StatusBadge tone='success'>{copy.added}</StatusBadge>
                ) : (
                  <StatusBadge tone={tones[row.status]}>
                    {copy[row.status]}
                  </StatusBadge>
                )}
              </div>
              {row.clarification && (
                <OfficeSelect
                  disabled={disabled}
                  label={copy.clarify + ' · ' + copy.row + ' ' + row.number}
                  placeholder={copy.unresolved}
                  value={row.clarification.chosen}
                  options={row.clarification.options}
                  onChange={(id) => {
                    setSelected((previous) => {
                      const next = new Map(previous);
                      next.delete(row.number);
                      return next;
                    });
                    clarify(row.number, id);
                  }}
                />
              )}
              {row.matches?.map(({ name, id, field }) => (
                <p className='wrap-anywhere' key={field}>
                  {name}
                  {name !== id && (
                    <span className='text-muted-foreground'> · {id}</span>
                  )}
                </p>
              ))}
              <p className='text-muted-foreground'>{copy[row.issue]}</p>
              {(row.status === 'new' ||
                row.status === 'conflict' ||
                row.issue === 'omitted') && (
                <Button
                  type='button'
                  variant='ghost'
                  className={actionClass}
                  size='sm'
                  disabled={disabled}
                  onClick={() => {
                    setSelected((previous) => {
                      const next = new Map(previous);
                      next.delete(row.number);
                      return next;
                    });
                    omit(row.number);
                  }}
                >
                  {row.issue === 'omitted' ? copy.restore : copy.omit}{' '}
                  {row.number}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {rows.length > pageSize && (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            className={actionClass}
            disabled={disabled || currentPage === 0}
            onClick={() => goToPage(currentPage - 1)}
          >
            {copy.previous}
          </Button>
          <Button
            type='button'
            variant='outline'
            className={actionClass}
            disabled={disabled || (currentPage + 1) * pageSize >= rows.length}
            onClick={() => goToPage(currentPage + 1)}
          >
            {copy.next}
          </Button>
        </div>
      )}
      <Button
        type='button'
        ref={applyButton}
        variant='secondary'
        className={actionClass}
        disabled={disabled || !approved.size}
        onClick={() => {
          if (disabled || !approved.size) return;
          const change = importChanges(rows, approved, profile);
          if (!Object.keys(change).length) return;
          focusReceipt.current =
            applyButton.current?.ownerDocument.activeElement ===
            applyButton.current;
          patch(change);
          setReceipt(
            (completed) =>
              new Map([
                ...completed,
                ...ready
                  .filter((row) => approved.has(row.number))
                  .map((row) => [row.number, reviewedIds(row)] as const),
              ]),
          );
          setSelected(new Map());
        }}
      >
        {copy.apply} ({approved.size})
      </Button>
      {completed.size > 0 && (
        <p
          ref={receiptMessage}
          tabIndex={-1}
          role='status'
          className='rounded-sm text-sm focus-visible:ring-2 focus-visible:ring-ring'
        >
          {copy.added} · {completed.size}. {copy.saveHint}
        </p>
      )}
    </section>
  );
}
