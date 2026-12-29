import { ApiClientError } from '@nocobase/app-client';
import {
  CaseSource,
  type ReadOriginal,
} from '../profile-preview/CaseSource.js';
import { useTranslation } from '@nocobase/i18n/client';
import {
  RotateCcwIcon,
  CalendarDaysIcon,
  ChevronDownIcon,
  FileTextIcon,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { StatusBadge } from '#components/status-badge';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type { CaseRow } from '../../../server/providers/crm/office-fall-profile.js';
import {
  caseCopyProof,
  caseCopyReference,
  caseCopySearchSize,
  type CaseCopySearchProof,
} from '../../../shared/office-case-copy-search.js';
import type { ModuleView, ModuleQuery } from '../../c-modules.js';
import { caseDayText } from '../../locales/office-case-day.js';
import {
  copySearchCounts,
  officeCaseFiltersText,
} from '../../locales/office-case-filters.js';
import { caseDay } from './office-case-day.js';
import { ClaimDetails } from './office-claim-details.js';
import { caseSearch, type CaseFilters } from './office-case-search.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { PageControls } from './office-record-pages.js';

const filterFields = ['contact', 'day', 'type', 'due'] as const;
const historyPageSize = 10;

type CopySearch = (
  request: NonNullable<ModuleQuery['caseSearch']>,
  signal?: AbortSignal,
) => Promise<NonNullable<ModuleView['caseMatches']>>;

type CopySearchScope = {
  scope: CaseRow[];
  query: string;
  today: string;
  prices: boolean;
  search: CopySearch;
};
type ConfirmedCopySearch = CopySearchScope & {
  status: 'complete';
  hits: ReadonlySet<string>;
  checked: number;
  total: number;
  offset: number;
  proofs?: ReadonlyMap<string, CaseCopySearchProof>;
};
type CopySearchAttempt =
  | ConfirmedCopySearch
  | (CopySearchScope & {
      status: 'pending' | 'failed';
      retained?: ConfirmedCopySearch;
    });

export function CaseBriefing({
  scope,
  today,
  prices,
  readOriginal,
  searchCopies,
  defaultOpen = false,
}: {
  scope: CaseRow[];
  today: string;
  prices: boolean;
  readOriginal?: ReadOriginal;
  searchCopies?: CopySearch;
  defaultOpen?: boolean;
}) {
  const { t, i18n } = useTranslation('crm');
  const locale = i18n.language || 'de-DE';
  const language = locale.split('-')[0];
  const labels =
    language === 'de'
      ? caseDayText.de
      : language === 'zh'
        ? caseDayText.zh
        : caseDayText.en;
  const text = (key: keyof typeof labels) =>
    i18n.exists?.('crm.caseDay.' + key, { ns: 'crm' })
      ? t('crm.caseDay.' + key, { ns: 'crm' })
      : labels[key];
  const searchInput = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [details, setDetails] = useState<CaseFilters>({});
  const [historyPage, setHistoryPage] = useState(0);
  const historyRegion = useRef<HTMLDivElement>(null);
  const focusHistory = useRef(false);
  const [copySearch, setCopySearch] = useState<CopySearchAttempt>();
  const copyRequest = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      copyRequest.current?.abort();
      copyRequest.current = null;
    },
    [scope, query, today, prices, searchCopies],
  );
  const { history, missing, items } = caseDay(scope, today, prices);
  const term = query.trim();
  const copies =
    searchCopies && term.length >= 1 && term.length <= 140
      ? history.filter(
          (row) =>
            row.source.startsWith('archive:') &&
            row.proof &&
            row.copyDigest &&
            !row.evidenceIssue,
        )
      : [];
  const archiveRows =
    searchCopies && term.length >= 1 && term.length <= 140
      ? history.flatMap((row) => {
          if (
            !row.source.startsWith('archive:') ||
            (row.evidenceIssue
              ? row.evidenceIssue !== 'pending'
              : !row.proof || !row.copyDigest) ||
            row.finance ||
            row.position
          )
            return [];
          const ref = caseCopyReference.safeParse({
            rowId: row.id,
            fileId: row.source.slice('archive:'.length),
            version: row.version,
            digest: row.copyDigest,
          });
          return ref.success ? [ref.data] : [];
        })
      : [];
  const copyResult =
    (copies.length || archiveRows.length) &&
    copySearch?.scope === scope &&
    copySearch.today === today &&
    copySearch.prices === prices &&
    copySearch.query === query &&
    copySearch.search === searchCopies
      ? copySearch
      : undefined;
  if (copySearch && !copyResult) setCopySearch(undefined);

  const confirmed =
    copyResult?.status === 'complete' ? copyResult : copyResult?.retained;
  const previous =
    confirmed && confirmed.offset < archiveRows.length ? confirmed : undefined;
  function stopCopySearch() {
    copyRequest.current?.abort();
    copyRequest.current = null;
    setCopySearch((current) =>
      current?.status === 'pending' ? current.retained : current,
    );
    requestAnimationFrame(() => searchTrigger.current?.focus());
  }
  async function findCopyMatches() {
    const rowId = archiveRows[0]?.rowId ?? copies[0]?.id;
    if (!searchCopies || !rowId || copyRequest.current) return;
    const controller = new AbortController();
    copyRequest.current = controller;
    const offset = previous?.offset ?? 0;
    const batch = archiveRows.slice(offset, offset + caseCopySearchSize);
    const requestScope: CopySearchScope = {
      scope,
      query,
      today,
      prices,
      search: searchCopies,
    };
    const pending: CopySearchAttempt = {
      ...requestScope,
      status: 'pending',
      retained: previous,
    };
    setCopySearch(pending);
    let received = false;
    try {
      const result = await searchCopies(
        {
          rowId,
          query: term,
          ...(batch.length && { batch }),
        },
        controller.signal,
      );
      received = true;
      if (controller.signal.aborted) return;
      if (
        !result ||
        !Array.isArray(result.hits) ||
        result.hits.some((id) => typeof id !== 'string' || !id) ||
        !Number.isSafeInteger(result.checked) ||
        result.checked < 0 ||
        !Number.isSafeInteger(result.total) ||
        result.total < result.checked
      )
        throw new Error('Unconfirmed attachment match');
      const proofs = new Map(previous?.proofs);
      const hits = new Set(previous?.hits);
      if (batch.length) {
        const parsed = caseCopyProof.array().safeParse(result.proofs);
        if (
          !parsed.success ||
          result.checked < parsed.data.length ||
          result.checked > batch.length ||
          (previous && result.total !== previous.total) ||
          parsed.data.length !== result.hits.length ||
          new Set(parsed.data.map(({ rowId }) => rowId)).size !==
            parsed.data.length ||
          parsed.data.some(({ rowId }) => !result.hits.includes(rowId))
        )
          throw new Error('Unconfirmed attachment match');
        const requested = new Map(
          batch.map((reference) => [reference.rowId, reference]),
        );
        for (const proof of parsed.data) {
          const ref = requested.get(proof.rowId);
          if (
            !ref ||
            ref.fileId !== proof.fileId ||
            ref.version !== proof.version ||
            (ref.digest && ref.digest !== proof.digest)
          )
            throw new Error('Changed attachment match');
          proofs.set(ref.rowId, proof);
          hits.add(ref.rowId);
        }
      } else {
        const permittedIds = new Set(copies.map((row) => row.id));
        for (const id of result.hits) if (permittedIds.has(id)) hits.add(id);
        if (hits.size > result.checked)
          throw new Error('Unconfirmed attachment match');
      }
      setCopySearch((current) =>
        current === pending
          ? {
              ...requestScope,
              hits,
              checked: (previous?.checked ?? 0) + result.checked,
              total: result.total,
              offset: offset + batch.length,
              proofs,
              status: 'complete',
            }
          : current,
      );
    } catch (reason) {
      if (controller.signal.aborted) return;
      const interrupted =
        !received &&
        (reason instanceof TypeError ||
          (reason instanceof ApiClientError &&
            (reason.status === 0 || reason.status >= 500)));
      setCopySearch((current) =>
        current === pending
          ? {
              ...requestScope,
              status: 'failed',
              retained: interrupted ? previous : undefined,
            }
          : current,
      );
    } finally {
      if (copyRequest.current === controller) copyRequest.current = null;
    }
  }
  const initial = items.length ? 'open' : 'history';
  const view = filter || initial;
  const filterText = officeCaseFiltersText(language);
  const matchedProofs = confirmed?.proofs;
  const enriched = new Map(
    history.flatMap((row) => {
      const proof = matchedProofs?.get(row.id);
      return proof
        ? [
            [
              row,
              {
                ...row,
                evidenceIssue: undefined,
                copyDigest: proof.digest,
                proof: { name: proof.name, pages: proof.pages },
              },
            ] as const,
          ]
        : [];
    }),
  );
  const shown = (row: CaseRow) => enriched.get(row) ?? row;
  const { matches: matched, choices } = caseSearch(
    history.map(shown),
    query,
    details,
    confirmed?.hits,
  );
  const matches = (row: CaseRow) => matched(shown(row));
  const active = filterFields.filter((key) => details[key]);
  const permitted = active.filter((key) =>
    choices[key].includes(details[key] ?? ''),
  );
  if (active.length !== permitted.length)
    setDetails(Object.fromEntries(permitted.map((key) => [key, details[key]])));
  const results = items.filter(
    (item) =>
      (view === 'all' ||
        (view === 'open'
          ? item.status !== 'paid' && item.status !== 'done'
          : item.status === view)) &&
      item.rows.some(matches),
  );
  const events = history.filter(matches);
  const lastHistoryPage = Math.max(
    0,
    Math.ceil(events.length / historyPageSize) - 1,
  );
  const currentHistoryPage = Math.min(historyPage, lastHistoryPage);
  const historyStart = currentHistoryPage * historyPageSize;
  if (historyPage !== currentHistoryPage) setHistoryPage(currentHistoryPage);
  useLayoutEffect(() => {
    if (focusHistory.current) {
      focusHistory.current = false;
      historyRegion.current?.focus();
    }
  }, [currentHistoryPage]);
  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });
  const day = (value: string) => (
    <time dateTime={value}>{dateFormat.format(Date.parse(value))}</time>
  );
  function amount(minor: number, currency: string) {
    const money = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    });
    const scale = 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2);
    return minor <= Number.MAX_SAFE_INTEGER / 2
      ? money.format(minor / scale)
      : [minor, currency, text('minor')].join(' ');
  }
  function evidence(record: CaseRow, index: number) {
    const row = shown(record);
    const f = row.finance;
    return (
      <div
        data-office-cluster='info'
        key={JSON.stringify([
          row.id,
          row.source,
          row.version,
          row.section,
          row.copyDigest,
          index,
        ])}
        className='grid min-w-0 gap-2 text-sm wrap-anywhere'
      >
        <div className='flex flex-wrap items-center gap-2'>
          <FileTextIcon aria-hidden className='size-4 shrink-0' />
          {day(row.day)}
          <strong>{f ? text(f.kind) : row.type}</strong>
        </div>
        <div>
          {row.proof ? (
            <div>
              {row.proof.name}
              {!!row.proof.pages.length && (
                <>
                  {' '}
                  · {text('pages')} {row.proof.pages.join(', ')}
                </>
              )}
              {row.deadline?.day && !row.evidenceIssue && (
                <> · {text('matched')}</>
              )}
            </div>
          ) : (
            row.deadline &&
            !row.source.startsWith('archive:') && <div>{text('manual')}</div>
          )}
          {row.source} · {row.section} · {text('version')} {row.version}
        </div>
        <Disclosure className='order-last min-w-0'>
          <CollapsibleTrigger className='group flex min-h-11 w-full items-center justify-between gap-2 text-sm text-muted-foreground'>
            {text('details')}
            <ChevronDownIcon className='size-4 shrink-0 group-aria-expanded:rotate-180' aria-hidden />
          </CollapsibleTrigger>
          <CollapsibleContent className='grid min-w-0 gap-1 rounded-md bg-muted p-3 wrap-anywhere'>
            <p>{row.id}</p>
            {row.position && <p>{row.position.document} · {row.position.line}</p>}
          </CollapsibleContent>
        </Disclosure>
        {row.correspondent && !row.evidenceIssue && (
          <div className='wrap-anywhere'>
            {row.correspondent}
            {row.participantRole && ' · ' + row.participantRole}
          </div>
        )}
        {row.hint && !row.evidenceIssue && (
          <div>
            {text(row.statement ?? 'statement')} · {row.hint}
          </div>
        )}
        {row.deadline && !row.evidenceIssue && (
          <div>
            {text('due')} · {row.deadline.id}{' '}
            {row.deadline.day && day(row.deadline.day)}{' '}
            {row.deadline.zone && ' · ' + row.deadline.zone}
            {row.deadline.origin && ' · ' + text(row.deadline.origin)}
            {row.deadline.gap && ' · ' + text(row.deadline.gap)}
            {row.deadline.basis && (
              <p>
                {text('basis')} · {row.deadline.basis}
              </p>
            )}
            {items.some(
              (item) => item.status === 'review' && item.rows.includes(row),
            )
              ? text('review')
              : row.deadline.state && text(row.deadline.state)}
          </div>
        )}
        {row.evidenceIssue ? (
          <strong>
            {text(
              row.evidenceIssue === 'missing' ? 'absent' : row.evidenceIssue,
            )}
          </strong>
        ) : (
          f && (
            <>
              {f.reference && (
                <div>
                  {text('reference')} · {f.reference}
                </div>
              )}
              {f.minor !== undefined && (
                <div>
                  {text(f.kind)} · {amount(f.minor, f.currency)}
                </div>
              )}
              {f.dueDay && (
                <div>
                  {text('due')} · {day(f.dueDay)}
                </div>
              )}
              {f.disputed === '1' && <strong>{text('disputed')}</strong>}
              {(!f.reference || f.assigned !== '1') && (
                <strong>{text('unverified')}</strong>
              )}
            </>
          )
        )}
        <ClaimDetails
          row={row}
          language={language}
          data-office-cluster='info'
        />
        <CaseSource
          context={{ scope: history, today }}
          read={row.evidenceIssue ? undefined : readOriginal}
          row={row}
          language={language}
        />
      </div>
    );
  }
  const options = [
    'open',
    'overdue',
    'today',
    'upcoming',
    'undated',
    'review',
    'paid',
    'done',
    'all',
    'history',
  ] as const;
  return (
    <Disclosure
      data-office-desk=''
      defaultOpen={defaultOpen}
      className='office-island my-3 min-w-0 shrink-0 rounded-lg bg-card text-sm text-card-foreground [overflow-wrap:anywhere]'
    >
      <CollapsibleTrigger className='group flex min-h-11 cursor-pointer rounded-lg hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring w-full items-center gap-2 px-3 py-2 text-start'>
        <CalendarDaysIcon aria-hidden className='size-4 shrink-0' />
        <span className='flex min-w-0 flex-wrap items-baseline gap-x-2'>
          <strong data-office-cluster='heading'>{text('title')}</strong>
          <span data-office-cluster='muted'>{day(today)}</span>
        </span>
        <ChevronDownIcon
          aria-hidden
          className='ms-auto size-4 shrink-0 group-aria-expanded:rotate-180'
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className='grid min-w-0 gap-3 p-3'>
          <p data-office-cluster='muted'>{text('scope')}</p>
          {missing.length > 0 && (
            <div>
              <strong>{text('missing')}</strong> · {missing.join(' · ')}
            </div>
          )}
          <div
            data-office-cluster='toolbar'
            className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md pb-3'
          >
            <OfficeSelect
              clearable={false}
              options={options.map((o) => ({
                id: o,
                name:
                  text(o) +
                  ' (' +
                  (o === 'history'
                    ? history.length
                    : o === 'all'
                      ? items.length
                      : items.filter((i) =>
                          o === 'open'
                            ? i.status !== 'paid' && i.status !== 'done'
                            : i.status === o,
                        ).length) +
                  ')',
              }))}
              placeholder={''}

              hideLabel
              label={text('filter')}
              value={view}
              onChange={(next) => {
                setFilter(next);
                setHistoryPage(0);
              }}
            />
            <Button
              type='button'
              variant='ghost'
              aria-label={text('clear')}
              title={text('clear')}
              size='icon'
              disabled={!query && view === initial && !active.length}
              className='col-start-2 row-start-1 size-10'
              onClick={() => {
                searchInput.current?.focus({ preventScroll: true });
                setFilter('');
                setQuery('');
                setDetails({});
                setCopySearch(undefined);
                setHistoryPage(0);
              }}
            >
              <RotateCcwIcon aria-hidden />
            </Button>
            <Input
              ref={searchInput}
              className='col-span-full row-start-2 min-w-0'
              type='search'
              aria-label={text('search')}
              placeholder={text('shortSearch')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCopySearch(undefined);
                setHistoryPage(0);
              }}
            />
            {(copies.length > 0 || archiveRows.length > 0) && (
              <>
                <Button
                  ref={searchTrigger}
                  type='button'
                  variant='outline'
                  className='col-span-full h-auto min-h-11 max-w-full justify-self-start whitespace-normal text-start'
                  focusableWhenDisabled
                  aria-busy={copyResult?.status === 'pending'}
                  disabled={copyResult?.status === 'pending'}
                  onClick={() => void findCopyMatches()}
                >
                  {filterText(previous ? 'searchMoreCopies' : 'searchCopies')}
                </Button>
                {copyResult?.status === 'pending' && (
                  <div className='col-span-full flex min-w-0 flex-wrap items-center gap-2'>
                    <p role='status'>{filterText('searchingCopies')}</p>
                    <Button
                      type='button'
                      variant='outline'
                      className='min-h-11'
                      onClick={stopCopySearch}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          stopCopySearch();
                        }
                      }}
                    >
                      {filterText('stopCopySearch')}
                    </Button>
                  </div>
                )}
                {copyResult?.status === 'failed' && (
                  <p role='alert' className='col-span-full'>
                    {filterText(
                      confirmed ? 'copySearchInterrupted' : 'copySearchFailed',
                    )}
                  </p>
                )}
                {confirmed && (
                  <p role='status' className='col-span-full'>
                    {copySearchCounts(
                      locale,
                      confirmed.checked,
                      confirmed.total,
                      confirmed.hits.size,
                    ).join(' · ')}
                  </p>
                )}
              </>
            )}
          </div>
          {filterFields.some((key) => choices[key].length > 0) && (
            <Disclosure
              data-office-cluster='toolbar'
              className='min-w-0 rounded-lg bg-muted/40'
            >
              <CollapsibleTrigger
                render={<Button type='button' variant='ghost' />}
                className='group h-auto min-h-11 w-full min-w-0 justify-start gap-2 whitespace-normal text-start'
              >
                <span>{filterText('title')}</span>
                {active.length > 0 && (
                  <span className='tabular-nums text-muted-foreground'>
                    ({active.length})
                  </span>
                )}
                <ChevronDownIcon
                  aria-hidden
                  className='ms-auto size-4 shrink-0 group-aria-expanded:rotate-180'
                />
              </CollapsibleTrigger>
              <CollapsibleContent className='grid min-w-0 gap-2 p-2 sm:grid-cols-2'>
                {filterFields.map((key) => (
                  <OfficeSelect
                    label={filterText(key)}
                    key={key}
                    options={choices[key].map((id) => ({ id, name: id }))}
                    placeholder={filterText('all')}

                    disabled={!choices[key].length}
                    value={details[key] ?? ''}
                    onChange={(next) => {
                      const value = next;
                      setDetails((previous) => ({
                        ...previous,
                        [key]: value || undefined,
                      }));
                      setHistoryPage(0);
                    }}
                  />
                ))}
              </CollapsibleContent>
            </Disclosure>
          )}
          {view === 'history' ? (
            <>
              {events.length > 0 && (
                <div
                  ref={historyRegion}
                  role='group'
                  aria-label={text('history')}
                  tabIndex={-1}
                  className='grid min-w-0 gap-3'
                >
                  {events
                    .slice(historyStart, historyStart + historyPageSize)
                    .map((row, index) => evidence(row, historyStart + index))}
                </div>
              )}
              {lastHistoryPage > 0 && (
                <PageControls
                  current={currentHistoryPage}
                  last={lastHistoryPage}
                  size={historyPageSize}
                  count={events.length}
                  text={officeBusinessRecordText(locale)}
                  onPage={(page) => {
                    focusHistory.current = true;
                    setHistoryPage(page);
                  }}
                />
              )}
            </>
          ) : (
            <>
              {results.map((item) => (
                <Disclosure
                  data-office-cluster='panel'
                  className='min-w-0 rounded-lg bg-muted/40'
                  key={JSON.stringify([
                    item.key,
                    item.rows.map((row) => [
                      row.id,
                      row.source,
                      row.version,
                      row.section,
                      row.copyDigest,
                      row.expires,
                      row.evidenceIssue,
                    ]),
                  ])}
                >
                  <CollapsibleTrigger className='group grid min-h-11 cursor-pointer rounded-lg hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring w-full min-w-0 gap-2 p-3 text-start'>
                    <span className='flex min-w-0 flex-wrap items-center gap-2'>
                      <StatusBadge
                        tone={
                          ['review', 'overdue', 'today'].includes(item.status)
                            ? 'warning'
                            : item.status === 'upcoming'
                              ? 'info'
                              : 'neutral'
                        }
                      >
                        {text(item.status)}
                      </StatusBadge>
                      {item.due && day(item.due)}
                      <strong className='min-w-0'>{item.id}</strong>
                    </span>
                    {item.reason ? (
                      <span>{text(item.reason)}</span>
                    ) : (
                      item.remaining != null && (
                        <strong className='tabular-nums'>
                          {text('remaining')} ·{' '}
                          {amount(item.remaining, item.currency)}
                        </strong>
                      )
                    )}
                    <span
                      data-office-cluster='muted'
                      className='flex flex-wrap items-center gap-1'
                    >
                      {item.scenario ??
                        text(
                          item.rows[0].deadline ? 'deadline' : 'details',
                        )}{' '}
                      · {text('sources')} ({item.rows.length})
                      <ChevronDownIcon
                        aria-hidden
                        className='ms-auto size-4 shrink-0 group-aria-expanded:rotate-180'
                      />
                    </span>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className='grid min-w-0 gap-3 divide-y divide-border px-3 pb-3'>
                      {item.rows.map(evidence)}
                    </div>
                  </CollapsibleContent>
                </Disclosure>
              ))}
            </>
          )}
          {!(view === 'history' ? events.length : results.length) && (
            <p role='status'>{text('empty')}</p>
          )}
        </div>
      </CollapsibleContent>
    </Disclosure>
  );
}
