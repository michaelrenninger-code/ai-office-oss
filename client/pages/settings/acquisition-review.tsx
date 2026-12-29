import { useMemo, useState } from 'react';
import { Input } from '#components/ui/input';
import { Checkbox } from '#components/ui/checkbox';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Button } from '#components/ui/button';
import { fieldLabelKey, useCrmText } from '#components/crm/api';
import type { Bundle } from '../../../server/providers/crm/acquisition-model.js';
import type { ReviewRow } from '../../../server/providers/crm/acquisition.js';
import { acquisitionReviewText } from '../../locales/acquisition-review.js';
import { importIssue, subset } from './acquisition-sources.js';

export function Review({
  bundle,
  rows,
  change,
  disabled,
  dirty,
  invalidate,
  changedRows = [],
}: {
  changedRows?: number[];
  dirty: boolean;
  invalidate: () => void;
  bundle: Bundle;
  rows: ReviewRow[];
  change: (next: Bundle, excluded: ReadonlySet<number>) => void;
  disabled: boolean;
}) {
  const { text, language } = useCrmText();
  const focusChanges =
    changedRows.length > 0 && changedRows.length < rows.length;
  const [excluded, setExcluded] = useState(new Set<number>());
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<'all' | 'issues' | 'changed'>(
    focusChanges ? 'changed' : 'all',
  );
  const [draft, setDraft] = useState(bundle);
  // The picker edits only CRM targets. Source keys and event dependencies
  // change only when the user changes which rows to include.
  const selection = useMemo(() => {
    const kept = subset(bundle, excluded);
    const events = (bundle.events?.length ?? 0) - (kept.events?.length ?? 0);
    const participants = (value: Bundle) =>
      value.events?.reduce((sum, event) => sum + event.people.length, 0) ?? 0;
    return {
      companies: kept.companies.length,
      keptEvents: kept.events?.length ?? 0,
      omitted: events
        ? { events, people: participants(bundle) - participants(kept) }
        : null,
    };
  }, [bundle, excluded]);

  function differences(
    entity: 'companies' | 'contacts',
    list: ReviewRow['differences'],
  ) {
    return list.map(({ field, current, incoming }) => (
      <p key={field}>
        {text(fieldLabelKey(entity, field, text))} ·{' '}
        {text('importDifference', {
          current:
            field === 'industry' && current
              ? text(`options.${current}`, { defaultValue: current })
              : current,
          incoming,
        })}
      </p>
    ));
  }
  function choose(index: number, id: string, contact?: number) {
    const next = { ...draft, companies: draft.companies.slice() };
    const company = { ...next.companies[index] };
    next.companies[index] = company;
    if (contact !== undefined) {
      company.contacts = company.contacts.slice();
      company.contacts[contact] = { ...company.contacts[contact] };
    }
    if (contact === undefined) {
      if (id) company.companyId = id;
      else delete company.companyId;
    } else if (id) company.contacts[contact].contactId = id;
    else delete company.contacts[contact].contactId;
    invalidate();
    setDraft(next);
  }
  const size = 20;
  // Selection and contact corrections always use the source positions,
  // even when a filtered page contains only one row from a large file.
  const positions = rows.map((_, index) => index);
  const issues = positions.filter((index) => {
    const row = rows[index];
    return (
      row.code === 'ambiguous' ||
      row.code === 'blocked' ||
      row.issues.length > 0
    );
  });
  const visible =
    filter === 'changed'
      ? changedRows
      : filter === 'issues'
        ? issues
        : positions;
  function toggle(next: 'issues' | 'changed') {
    setFilter(filter === next ? 'all' : next);
    setPage(0);
  }
  return (
    <section className='office-acquisition-review min-w-0 space-y-3'>
      {(focusChanges || (issues.length > 0 && issues.length < rows.length)) && (
        <div className='flex flex-wrap gap-2'>
          {focusChanges && (
            <Button
              type='button'
              variant={filter === 'changed' ? 'secondary' : 'outline'}
              className='h-auto min-h-10 max-w-full whitespace-normal py-2'
              aria-pressed={filter === 'changed'}
              disabled={disabled}
              onClick={() => toggle('changed')}
            >
              {acquisitionReviewText(language)} ({changedRows.length})
            </Button>
          )}
          {issues.length > 0 && issues.length < rows.length && (
            <Button
              type='button'
              variant={filter === 'issues' ? 'secondary' : 'outline'}
              className='h-auto min-h-10 max-w-full whitespace-normal py-2'
              aria-pressed={filter === 'issues'}
              disabled={disabled}
              onClick={() => toggle('issues')}
            >
              {text('importIssuesOnly')} ({issues.length})
            </Button>
          )}
        </div>
      )}
      {visible.slice(page * size, (page + 1) * size).map((index) => {
        const row = rows[index];
        const company = draft.companies[index];
        // Only clear links supplied in this draft. Never detach an existing
        // membership or reveal a target outside the reviewer's access.
        const clearLink = (name: string, contact?: number) => (
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={disabled || excluded.has(index)}
            aria-label={text('importClearLink') + ' · ' + name}
            onClick={() => choose(index, '', contact)}
          >
            {text('importClearLink')}
          </Button>
        );
        const picker = (
          review: Pick<
            ReviewRow,
            'candidates' | 'moreCandidates' | 'externalId'
          >,
          name: string,
          contact?: number,
        ) => {
          if (!review.candidates.length) return null;
          const selectedId =
            (contact === undefined
              ? company.companyId
              : company.contacts[contact].contactId) ?? '';
          const listed = review.candidates.some(
            (option) => option.id === selectedId,
          );
          const label = name + ' · ' + review.externalId;
          const locked = disabled || excluded.has(index);
          return (
            <>
              <OfficeSelect
                label={label}
                hideLabel
                disabled={locked}
                value={listed ? selectedId : ''}
                placeholder={text('importPick')}
                options={review.candidates.map((c) => ({
                  id: c.id,
                  name: [c.name, c.city, c.country, c.jobTitle, c.website, c.id]
                    .filter(Boolean)
                    .join(' · '),
                }))}
                onChange={(id) => choose(index, id, contact)}
              />
              {review.moreCandidates && (
                <label className='grid gap-1 text-xs text-muted-foreground'>
                  {text('importOtherTarget')} · {label}
                  <Input
                    disabled={locked}
                    maxLength={128}
                    autoComplete='off'
                    value={selectedId}
                    onChange={(event) =>
                      choose(index, event.target.value.trim(), contact)
                    }
                  />
                </label>
              )}
            </>
          );
        };
        return (
          <div
            key={index}
            className='office-acquisition-review-row min-w-0 space-y-2 border-b py-3 wrap-anywhere'
          >
            <label className='flex min-h-11 flex-wrap items-center gap-2'>
              <Checkbox
                disabled={disabled}
                checked={!excluded.has(index)}
                onCheckedChange={(checked) => {
                  const next = new Set(excluded);
                  if (checked) next.delete(index);
                  else next.add(index);
                  invalidate();
                  setExcluded(next);
                }}
              />
              <span className='min-w-0 flex-1 basis-44 font-semibold'>
                {company.name}
              </span>
              <span className='rounded-md bg-muted px-2 py-1 text-xs font-medium'>
                {text('import_' + row.code)}
              </span>
            </label>
            <p className='text-xs text-muted-foreground'>
              {[
                row.externalId,
                row.companyId,
                row.source,
                company.website,
                company.industry,
                company.country,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {picker(row, company.name)}
            {company.companyId &&
              !row.candidates.length &&
              clearLink(company.name)}
            {differences('companies', row.differences)}
            {row.contacts.map((person, i) => (
              <div key={JSON.stringify([person.externalId, i])}>
                {company.contacts[i].name} · {person.externalId} ·{' '}
                {text('import_' + person.code)} {person.contactId}{' '}
                {company.contacts[i].country}
                {differences('contacts', person.differences ?? [])}
                {picker(person, company.contacts[i].name, i)}
                {company.contacts[i].contactId &&
                  !person.candidates.length &&
                  clearLink(company.contacts[i].name, i)}
              </div>
            ))}
            {Array.from(new Set(row.issues)).map((issue) => (
              <p key={issue} className='text-destructive'>
                {importIssue(issue, text)}
              </p>
            ))}
          </div>
        );
      })}
      {visible.length > size && (
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            {text('importPrevious')}
          </Button>
          {page + 1} / {Math.ceil(visible.length / size)}
          <Button
            type='button'
            variant='outline'
            disabled={(page + 1) * size >= visible.length}
            onClick={() => setPage(page + 1)}
          >
            {text('importNext')}
          </Button>
        </div>
      )}
      {dirty && selection.omitted && (
        <p role='status' className='text-sm font-medium'>
          {text('importExcludedEvents', selection.omitted)}
        </p>
      )}
      {dirty && (
        <Button
          type='button'
          className='h-auto min-h-10 max-w-full whitespace-normal py-2'
          variant='outline'
          disabled={disabled || !selection.companies}
          onClick={() => change(subset(draft, excluded), excluded)}
        >
          {text('importRecheck', {
            companies: selection.companies,
            events: selection.keptEvents,
          })}
        </Button>
      )}
    </section>
  );
}
