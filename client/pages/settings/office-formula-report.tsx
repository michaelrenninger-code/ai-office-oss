import { LinkedRecordLink } from '#components/crm/linked-record-drawer';
import { recordLinkClass } from '#components/crm/record-link-style';
import { ReadingDisclosure } from './office-reading-disclosure.js';
import { PendingButton } from '#components/pending-button';
import { Button, buttonVariants } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { ArrowLeft } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router';
import type { output } from 'zod';
import type { directoryEntry } from '../../../server/providers/crm/office-directory.js';
import type { formulaReport } from '../../../server/providers/crm/office-formula-report.js';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  useCrmAccessRevision,
  useCrmApi,
  useEvidenceQuery,
} from '../../components/crm/api.js';
import { Loading, ReadFailure } from '../../components/crm/common.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { officeFormulaText } from '../../locales/office-formula.js';
import { PageControls } from './office-record-pages.js';
import { BusinessRecords } from './office-business-records.js';
import { FormulaValue } from './office-formula-field.js';
import { allFormulaUnits, formulaUnitName } from './office-formula-model.js';
import { useTrialAccess } from './office-trial-access.js';

type Text = ReturnType<typeof officeFormulaText>;
type Report = output<typeof formulaReport>;
type RecordReport = {
  allowedTables?: readonly string[];
  recordId?: string;
  recordName?: string;
  recordRevision?: number;
  applied?: ReportPosition;
  remember?: (filters: ReportPosition) => void;
  revision: number;
  recordLink: (id: string, field?: string, sourceTable?: string) => string;
};
type DirectoryEntry = Pick<
  output<typeof directoryEntry>,
  'profileId' | 'name' | 'inactive'
>;
type Source = {
  profileId: string;
  tableId?: string;
  locale?: string;
} & (
  | {
      standalone?: false;
      tableId: string;
      revision: number;
      fieldIds: readonly string[];
      fieldId?: never;
      initialSearch?: never;
      accessGeneration?: never;
      records?: never;
    }
  | {
      standalone: true;
      revision?: never;
      fieldIds?: never;
      fieldId?: string;
      initialSearch?: string;
      accessGeneration: RefObject<number>;
      records?: RecordReport;
    }
);

const comparisons = ['lt', 'lte', 'eq', 'gte', 'gt'] as const;
const initialFilters = {
  search: '',
  unit: '',
  comparison: 'lt',
  threshold: '',
  order: '',
};
const resultsPerPage = 25;
type ReportPosition = { filters: typeof initialFilters; anchor?: string };
function resultKey(row: Report['rows'][number]) {
  return JSON.stringify([
    row.tableId,
    row.recordId,
    row.recordRevision,
    row.fieldId,
    row.native?.entity,
    row.native?.id,
  ]);
}
function reportFilterHistory() {
  const filters = new Map<string, ReportPosition>();
  return {
    clear: () => filters.clear(),
    get: (key: string) => filters.get(key),
    remember(key: string, value: ReportPosition) {
      filters.set(key, value);
      if (filters.size > 16) filters.delete(filters.keys().next().value ?? '');
    },
  };
}
const thresholdValue = /^-?\d{1,36}(?:[.,]\d{1,12})?$/u;

function download(report: Report) {
  const href = URL.createObjectURL(
    new Blob([JSON.stringify(report)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = href;
  link.download = 'formula-results.json';
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
}

export function PersonalFormulaReports({ locale }: { locale?: string }) {
  const text = officeFormulaText(locale);
  const recordsText = officeBusinessRecordText(locale);
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const profileId = params.get('formulaProfile') ?? '';
  const tableId = params.get('formulaTable') || undefined;
  const fieldId = params.get('formulaField') || undefined;
  const acrossTables = params.get('formulaView') === 'allRecords';
  const records = acrossTables || params.get('formulaView') === 'records';
  const businessTableId = params.get('formulaBusinessTable') || undefined;
  const recordId = params.get('formulaRecord') || undefined;
  const initialSearch = params.get('formulaSearch')?.trim().slice(0, 180);
  const directory = useEvidenceQuery<DirectoryEntry[]>(
    'systemSettings/officeDirectory',
  );
  const profiles = directory.data?.filter((entry) => !entry.inactive) ?? [];
  const selected = profiles.some((entry) => entry.profileId === profileId);
  const profileAccess = useCrmAccessRevision(selected, profileId);
  const { refetch } = directory;
  const { refetch: refetchProfileAccess } = profileAccess;
  const hasProfileCheck = Boolean(profileAccess.stamp || profileAccess.error);
  // Keep only successfully applied list filters, scoped to this mounted
  // report and its grants. Never place thresholds or result rows in history.
  const applied = useMemo(() => reportFilterHistory(), []);
  const [generation, setGeneration] = useState(0);
  const [rechecking, setRechecking] = useState(false);
  // Fence responses immediately, including a download that resolves before React unmounts the report.
  const accessGeneration = useRef(0);

  const recheck = useCallback(() => {
    const current = ++accessGeneration.current;
    applied.clear();
    setGeneration(current);
    if (document.hidden) return;
    setRechecking(true);
    void Promise.allSettled([
      refetch({ cancelRefetch: false }),
      hasProfileCheck
        ? refetchProfileAccess({ cancelRefetch: false })
        : undefined,
    ]).then(() => {
      if (accessGeneration.current === current) setRechecking(false);
    });
  }, [refetch, refetchProfileAccess, hasProfileCheck, applied]);
  useTrialAccess(profileId, recheck);
  useLayoutEffect(() => {
    const show = () => {
      if (!document.hidden) recheck();
    };
    window.addEventListener('focus', recheck);
    window.addEventListener('online', recheck);
    window.addEventListener('offline', recheck);
    document.addEventListener('visibilitychange', show);
    return () => {
      window.removeEventListener('focus', recheck);
      window.removeEventListener('online', recheck);
      window.removeEventListener('offline', recheck);
      document.removeEventListener('visibilitychange', show);
    };
  }, [recheck]);

  if (directory.isFetching || directory.isPaused) return <Loading />;
  if (directory.isError) return <ReadFailure query={directory} />;
  if (!directory.data || !directory.accessScope || directory.isPlaceholderData)
    return <Loading />;

  if (!profiles.length) return <p role='status'>{text('reportNoProfile')}</p>;
  // Never infer a broader view from a truncated or ambiguous detail link.
  // Only pagination in an already scoped, single-table list may fall back
  // to page one. Never carry duplicate page keys into a detail link.
  const fixedList =
    records && !acrossTables && !!businessTableId && !recordId && !fieldId;
  const ambiguous = [
    'formulaView',
    'formulaTable',
    'formulaField',
    'formulaProfile',
    'formulaBusinessTable',
    'formulaRecord',
    'formulaSearch',
    'formulaListSearch',
    ...(fixedList ? [] : ['formulaPage']),
    'formulaIncomingPage',
  ].some((key) => params.getAll(key).length > 1);
  const invalidSource =
    (params.has('formulaView') &&
      !records &&
      params.get('formulaView') !== 'profile') ||
    (records
      ? params.has('formulaTable')
      : params.has('formulaRecord') || params.has('formulaBusinessTable')) ||
    [
      'formulaBusinessTable',
      'formulaRecord',
      'formulaTable',
      'formulaField',
    ].some((key) => params.has(key) && !params.get(key)?.trim());
  const incomplete =
    records &&
    ((!!recordId && !businessTableId) ||
      (!!fieldId && !recordId) ||
      (acrossTables && !!businessTableId && !recordId));
  if (ambiguous || incomplete || invalidSource)
    return <p role='alert'>{recordsText('unavailable')}</p>;
  const allFormulas = new URLSearchParams(params);
  allFormulas.delete('formulaTable');
  allFormulas.delete('formulaField');

  function recordLink(id?: string, field?: string, sourceTable?: string) {
    const next = new URLSearchParams(params);
    if (fixedList && next.getAll('formulaPage').length > 1)
      next.delete('formulaPage');
    next.delete('formulaIncomingPage');
    next.delete('formulaField');
    if (acrossTables) {
      if (id && sourceTable) next.set('formulaBusinessTable', sourceTable);
      if (!id) next.delete('formulaBusinessTable');
    }
    if (id && field) next.set('formulaField', field);
    if (id) next.set('formulaRecord', id);
    else next.delete('formulaRecord');
    return `?${next}${hash}`;
  }
  function selectBusinessTable(id: string) {
    applied.clear();
    const next = new URLSearchParams(params);
    next.delete('formulaSearch');
    next.delete('formulaField');
    next.set('formulaView', id === 'all' ? 'allRecords' : 'records');
    if (id && id !== 'all') next.set('formulaBusinessTable', id);
    else next.delete('formulaBusinessTable');
    next.delete('formulaRecord');
    next.delete('formulaPage');
    next.delete('formulaIncomingPage');
    next.delete('formulaListSearch');
    setParams(next);
  }
  const accessKey = JSON.stringify([
    directory.accessScope,
    profileAccess.stamp?.scope,
    generation,
    profileId,
  ]);

  return (
    <section aria-label={text('report')} className='grid min-w-0 gap-4'>
      <OfficeSelect
        className='max-w-sm'
        label={text('profile')}
        placeholder={text('chooseProfile')}
        value={selected ? profileId : ''}
        onChange={(value) => {
          applied.clear();
          const next = new URLSearchParams(allFormulas);
          if (value) next.set('formulaProfile', value);
          else next.delete('formulaProfile');
          next.delete('formulaSearch');
          next.delete('formulaBusinessTable');
          next.delete('formulaPage');
          next.delete('formulaIncomingPage');
          next.delete('formulaListSearch');
          next.delete('formulaRecord');
          setParams(next);
        }}
        options={profiles.map(({ profileId: id, name }) => ({ id, name }))}
      />
      {profileId && !selected && <p role='status'>{text('reportNoProfile')}</p>}
      {selected && (
        <OfficeSelect
          className='max-w-sm'
          label={recordsText('source')}
          placeholder={recordsText('source')}
          clearable={false}
          value={records ? 'records' : 'profile'}
          onChange={(value) => {
            applied.clear();
            const next = new URLSearchParams(allFormulas);
            if (value === 'records') next.set('formulaView', 'records');
            else next.delete('formulaView');
            next.delete('formulaBusinessTable');
            next.delete('formulaPage');
            next.delete('formulaIncomingPage');
            next.delete('formulaListSearch');
            next.delete('formulaRecord');
            next.delete('formulaSearch');
            setParams(next);
          }}
          options={[
            { id: 'profile', name: recordsText('profile') },
            { id: 'records', name: recordsText('business') },
          ]}
        />
      )}
      {selected && (records ? recordId && fieldId : tableId || fieldId) && (
        <div>
          <Link
            to={`?${allFormulas}${hash}`}
            className={buttonVariants({
              variant: 'outline',
              className: 'min-h-11 max-w-full whitespace-normal',
            })}
          >
            <ArrowLeft aria-hidden='true' />
            {text(records ? 'reportRecordFormulas' : 'reportAllFormulas')}
          </Link>
        </div>
      )}
      {selected && !records && fieldId && !tableId ? (
        <p role='alert'>{text('reportLoadFailed')}</p>
      ) : selected && profileAccess.error ? (
        <ReadFailure
          query={{
            error: profileAccess.error,
            isFetching: rechecking,
            refetch: () => refetchProfileAccess(),
          }}
        />
      ) : selected && (rechecking || !profileAccess.stamp) ? (
        <Loading />
      ) : selected && !document.hidden && records ? (
        <BusinessRecords
          key={accessKey}
          profileId={profileId}
          user={profileAccess.user}
          acrossTables={acrossTables}
          tableId={acrossTables && !recordId ? undefined : businessTableId}
          recordId={recordId}
          locale={locale}
          selectTable={selectBusinessTable}
          recordLink={recordLink}
          accessGeneration={accessGeneration}
          renderReport={({
            allowedTables,
            tableId,
            recordId,
            recordName,
            recordRevision,
            revision,
            refresh,
          }) => {
            const scope = JSON.stringify([
              accessKey,
              tableId,
              revision,
              initialSearch,
            ]);
            return (
              <FormulaReport
                key={JSON.stringify([
                  accessKey,
                  tableId,
                  recordId,
                  recordRevision,
                  fieldId,
                  revision,
                  refresh,
                  initialSearch,
                ])}
                standalone
                profileId={profileId}
                tableId={allowedTables ? undefined : tableId}
                fieldId={recordId ? fieldId : undefined}
                initialSearch={recordId ? undefined : initialSearch}
                accessGeneration={accessGeneration}
                locale={locale}
                records={{
                  allowedTables,
                  recordId,
                  recordName,
                  recordRevision,
                  revision,
                  recordLink,
                  ...(!recordId && {
                    applied: applied.get(scope),
                    remember: (filters: ReportPosition) => {
                      applied.remember(scope, filters);
                    },
                  }),
                }}
              />
            );
          }}
        />
      ) : selected && !document.hidden ? (
        <FormulaReport
          key={JSON.stringify([accessKey, tableId, fieldId, initialSearch])}
          standalone
          profileId={profileId}
          tableId={tableId}
          fieldId={fieldId}
          initialSearch={initialSearch}
          accessGeneration={accessGeneration}
          locale={locale}
        />
      ) : null}
    </section>
  );
}

export function FormulaReport({
  profileId,
  tableId,
  revision,
  fieldIds,
  fieldId,
  standalone,
  initialSearch,
  accessGeneration,
  records,
  locale,
}: Source) {
  const api = useCrmApi();
  const text = officeFormulaText(locale);
  const recordsText = officeBusinessRecordText(locale);
  const errorId = useId();
  const active = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState(() => ({
    ...initialFilters,
    search: initialSearch ?? '',
    ...records?.applied?.filters,
  }));
  const [report, setReport] = useState<Report>();
  const [resultPage, setResultPage] = useState(0);
  const position = useRef(records?.applied?.anchor);
  const list = useRef<HTMLDListElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const thresholdInput = useRef<HTMLInputElement>(null);
  const unitInput = useRef<HTMLButtonElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const restore = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!report || !restore.current) return;
    const target = restore.current;
    restore.current = undefined;
    if (target === 'summary') {
      summary.current?.focus();
      return;
    }
    const match =
      target === 'page'
        ? undefined
        : Array.from(
            list.current?.querySelectorAll<HTMLAnchorElement>('a[data-result-key]') ?? [],
          ).find((link) => link.getAttribute('data-result-key') === target);
    (match ?? (report.rows.length ? list.current : summary.current))?.focus();
  }, [report, resultPage]);
  function display(data: Report, focusResults = false) {
    const anchor = position.current;
    position.current = undefined;
    const index = anchor
      ? data.rows.findIndex((row) => resultKey(row) === anchor)
      : -1;
    const activeElement = document.activeElement;
    restore.current =
      index >= 0
        ? anchor
        : anchor ||
            (focusResults &&
              (activeElement === runButton.current ||
                activeElement === document.body))
          ? 'summary'
          : undefined;
    setResultPage(index < 0 ? 0 : Math.floor(index / resultsPerPage));
    records?.remember?.({ filters });
    setReport(data);
  }
  const [pending, setPending] = useState<'read' | 'export'>();
  const [error, setError] = useState<Parameters<Text>[0]>();
  const [exported, setExported] = useState(false);
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  function invalidate() {
    position.current = undefined;
    active.current?.abort();
    active.current = null;
    setPending(undefined);
    setReport(undefined);
    setError(undefined);
    setExported(false);
  }

  function change(key: keyof typeof initialFilters, value: string) {
    invalidate();
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  async function run(purpose: 'read' | 'export', focusResults = false) {
    if (
      (!open && !standalone) ||
      (records && !tableId && !records.allowedTables?.length) ||
      active.current ||
      (purpose === 'export' && !report?.canExport)
    )
      return;
    const threshold = filters.threshold.trim();
    if (threshold && (!filters.unit || !thresholdValue.test(threshold))) {
      setError(
        !filters.unit ? 'reportThresholdUnit' : 'reportThresholdInvalid',
      );
      (filters.unit ? thresholdInput.current : unitInput.current)?.focus();
      return;
    }

    const query = new URLSearchParams({ profileId });
    if (tableId) query.set('tableId', tableId);
    if (records) {
      query.set('view', records.allowedTables ? 'allRecords' : 'records');
      if (records.recordId) query.set('recordId', records.recordId);
    }
    if (fieldId) query.set('fieldId', fieldId);
    const search = filters.search.trim();
    if (search) query.set('search', search);
    if (filters.unit) query.set('unit', filters.unit);
    if (filters.order) query.set('order', filters.order);
    if (threshold) {
      query.set('comparison', filters.comparison);
      query.set('threshold', threshold.replace(',', '.'));
    }
    if (purpose === 'export') query.set('purpose', 'export');

    const request = new AbortController();
    const generation = accessGeneration?.current;
    const obsolete = () =>
      request.signal.aborted || generation !== accessGeneration?.current;
    active.current = request;
    setPending(purpose);
    setError(undefined);
    setExported(false);
    if (purpose === 'read' || standalone) setReport(undefined);
    try {
      const { data } = await api<{ data: Report }>(
        `systemSettings/officeProfile/formulaResults?${query}`,
        'GET',
        undefined,
        undefined,
        request.signal,
      );
      if (obsolete()) return;
      if (
        data.profileId !== profileId ||
        (revision !== undefined && data.revision !== revision) ||
        (records && data.revision !== records.revision) ||
        data.rows.some(
          (row) =>
            (records?.allowedTables &&
              !records.allowedTables.includes(row.tableId)) ||
            (tableId !== undefined && row.tableId !== tableId) ||
            (fieldId !== undefined && row.fieldId !== fieldId) ||
            (records &&
              (!row.recordId ||
                !row.recordName ||
                row.recordRevision === undefined ||
                (records.recordId &&
                  (row.recordId !== records.recordId ||
                    (records.recordRevision !== undefined &&
                      row.recordRevision !== records.recordRevision) ||
                    (records.recordName !== undefined &&
                      row.recordName !== records.recordName))))) ||
            (fieldIds !== undefined && !fieldIds.includes(row.fieldId)),
        )
      ) {
        setReport(undefined);
        setError(standalone ? 'reportLoadFailed' : 'reportContextChanged');
      } else if (purpose === 'read') {
        display(data, focusResults);
      } else if (data.canExport) {
        download(data);
        display(data);
        setExported(true);
      } else {
        setReport(undefined);
        setError('reportExportFailed');
      }
    } catch {
      if (obsolete()) return;
      setReport(undefined);
      setError(purpose === 'read' ? 'reportLoadFailed' : 'reportExportFailed');
    } finally {
      if (active.current === request) {
        active.current = null;
        if (!obsolete()) setPending(undefined);
      }
    }
  }

  const readInitial = useEffectEvent(() => void run('read'));
  useEffect(() => {
    if (!standalone) return;
    let closed = false;
    queueMicrotask(() => {
      if (!closed) readInitial();
    });
    return () => {
      closed = true;
    };
  }, [standalone]);

  const invalidThreshold =
    error === 'reportThresholdInvalid' || error === 'reportThresholdUnit';

  const content = (
    <>
      {records?.recordName && (
        <p className='mb-3 font-medium wrap-anywhere'>{records.recordName}</p>
      )}
      <form
        className='grid min-w-0 gap-3'
        onSubmit={(event) => {
          event.preventDefault();
          void run('read', true);
        }}
      >
        <div
          className='grid min-w-0 grid-cols-2 items-end gap-3 [&>:first-child]:col-span-full sm:grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] sm:[&>:first-child]:col-auto'
          data-office-cluster='field'
        >
          <label className='grid min-w-0 gap-1'>
            {records ? recordsText('searchReport') : text('reportSearch')}
            <Input
              ref={searchInput}
              type='search'
              className='min-h-11'
              maxLength={180}
              placeholder={text('quantitySearchHint')}
              value={filters.search}
              onChange={(event) => change('search', event.currentTarget.value)}
            />
          </label>
          <OfficeSelect
            triggerRef={unitInput}
            label={text('unit')}
            placeholder={text('reportAnyUnit')}
            value={filters.unit}
            aria-invalid={error === 'reportThresholdUnit' || undefined}
            aria-describedby={
              error === 'reportThresholdUnit' ? errorId : undefined
            }
            onChange={(value) => change('unit', value)}
            options={allFormulaUnits.map((id) => ({
              id,
              name: formulaUnitName(id, text),
            }))}
          />
          <OfficeSelect
            label={text('reportComparison')}
            placeholder={text('reportComparison')}
            clearable={false}
            value={filters.comparison}
            onChange={(value) => change('comparison', value)}
            options={comparisons.map((id) => ({ id, name: text(id) }))}
          />
          <label className='grid min-w-0 gap-1'>
            {text('reportThreshold')}
            <Input
              ref={thresholdInput}
              type='text'
              inputMode='decimal'
              className='min-h-11'
              value={filters.threshold}
              aria-invalid={invalidThreshold || undefined}
              aria-describedby={invalidThreshold ? errorId : undefined}
              onChange={(event) =>
                change('threshold', event.currentTarget.value)
              }
            />
          </label>
          <OfficeSelect
            label={text('reportOrder')}
            placeholder={text('reportDefaultOrder')}
            value={filters.order}
            onChange={(value) => change('order', value)}
            options={[
              { id: 'asc', name: text('reportAsc') },
              { id: 'desc', name: text('reportDesc') },
            ]}
          />
        </div>
        <div
          className='flex flex-wrap gap-2'
          data-office-cluster='toolbar'
          data-office-region='actions'
        >
          <PendingButton
            ref={runButton}
            type='submit'
            className='min-h-11 max-w-full whitespace-normal'
            busy={pending === 'read'}
            disabled={pending === 'export'}
            pendingLabel={text('reportLoading')}
            longWaitLabel={text('reportLongWait')}
          >
            {text('reportRun')}
          </PendingButton>
          {Object.keys(initialFilters).some((key) => {
            const filter = key as keyof typeof initialFilters;
            return initialFilters[filter] !== filters[filter];
          }) && (
            <Button
              type='button'
              variant='outline'
              className='min-h-11 max-w-full whitespace-normal'
              onClick={() => {
                invalidate();
                setFilters(initialFilters);
                records?.remember?.({ filters: initialFilters });
                searchInput.current?.focus();
              }}
            >
              {text('reportReset')}
            </Button>
          )}
          {(report?.canExport || pending === 'export') && (
            <PendingButton
              type='button'
              variant='outline'
              className='min-h-11 max-w-full whitespace-normal'
              busy={pending === 'export'}
              pendingLabel={text('reportExporting')}
              longWaitLabel={text('reportLongWait')}
              onClick={() => void run('export')}
            >
              {text('reportExport')}
            </PendingButton>
          )}
        </div>
      </form>
      {error && (
        <p
          id={errorId}
          role='alert'
          className='min-w-0 rounded-md bg-muted/40 p-3 wrap-anywhere'
        >
          {text(error)}
        </p>
      )}
      {exported && <p role='status'>{text('reportExported')}</p>}
      {report && (
        <section
          aria-label={text('results')}
          className='grid min-w-0 gap-3 py-2 wrap-anywhere'
        >
          <div className='flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-2'>
            <p
              ref={summary}
              tabIndex={-1}
              role='status'
              className='font-semibold focus-visible:outline-2 focus-visible:outline-ring'
            >
              {report.count
                ? text('reportCount').replace('{count}', String(report.count))
                : text('reportEmpty')}
            </p>
            {report.groups.length > 0 && (
              <ul
                aria-label={text('reportGroups')}
                className='flex flex-wrap gap-2'
              >
                {report.groups.map(({ unit, count }) => (
                  <li key={unit} className='rounded-md bg-muted px-2 py-1 text-sm tabular-nums'>
                    {formulaUnitName(unit, text)} · {count}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <dl
            ref={list}
            tabIndex={-1}
            className='grid min-w-0 divide-y divide-border rounded-lg bg-card text-card-foreground empty:hidden focus-visible:outline-2 focus-visible:outline-ring'
          >
            {report.rows
              .slice(
                resultPage * resultsPerPage,
                (resultPage + 1) * resultsPerPage,
              )
              .map((row) => (
                <div
                  key={resultKey(row)}
                  data-office-record-anchor=''
                  className='grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] items-start gap-3 px-4 py-3 transition-colors first:rounded-t-lg last:rounded-b-lg focus-within:bg-hover hover:bg-hover motion-reduce:transition-none'
                >
                  <dt className='min-w-0 font-medium wrap-anywhere'>
                    {row.fieldName}
                    {standalone && (
                      <span className='block text-sm font-normal text-muted-foreground'>
                        {records && row.recordId && !records.recordId ? (
                          <Link
                            className={recordLinkClass}
                            data-result-key={resultKey(row)}
                            onClick={(event) => {
                              if (
                                !event.defaultPrevented &&
                                event.button === 0 &&
                                !event.altKey &&
                                !event.ctrlKey &&
                                !event.shiftKey &&
                                !event.metaKey
                              )
                                records.remember?.({
                                  filters,
                                  anchor: resultKey(row),
                                });
                            }}
                            to={records.recordLink(
                              row.recordId,
                              row.fieldId,
                              row.tableId,
                            )}
                          >
                            {records.allowedTables
                              ? row.tableName + ' · ' + row.recordName
                              : row.recordName}
                          </Link>
                        ) : (
                          row.tableName
                        )}
                      </span>
                    )}
                  </dt>
                  <dd className='grid min-w-0 gap-2 tabular-nums [&>output]:text-lg'>
                    <FormulaValue result={row.result} locale={locale} />
                    {records && !records.recordId && row.native && (
                      <div className='min-w-0'>
                        <LinkedRecordLink
                          directHref
                          entity={row.native.entity}
                          id={row.native.id}
                          className={recordLinkClass}
                          label={
                            recordsText('nativeOriginal') +
                            ' · ' +
                            row.native.name
                          }
                        >
                          {row.native.name}
                        </LinkedRecordLink>
                      </div>
                    )}
                  </dd>
                </div>
              ))}
          </dl>
          {report.rows.length > resultsPerPage && (
            <PageControls
              current={resultPage}
              size={resultsPerPage}
              count={report.rows.length}
              last={Math.ceil(report.rows.length / resultsPerPage) - 1}
              text={recordsText}
              onPage={(index) => {
                restore.current = 'page';
                setResultPage(index);
              }}
            />
          )}
        </section>
      )}
    </>
  );

  if (standalone) return <div className='min-w-0'>{content}</div>;

  return (
    <ReadingDisclosure
      data-office-cluster='info'
      label={text('report')}
      onOpenChange={(next) => {
        if (!next) invalidate();
        setOpen(next);
      }}
    >
      {content}
    </ReadingDisclosure>
  );
}
