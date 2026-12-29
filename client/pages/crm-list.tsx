import { CrmProfileSelect } from '#components/crm/crm-profile-select';
import { ReportReturnLink } from '#components/crm/report-return-link';
import { CalendarVisitAction } from './settings/office-calendar-visit.js';
import { timedVisitAnchor } from './settings/office-original-calendar-anchor.js';
import { Workplace } from './settings/office-workplace.js';
import { OfficeRecipientEntry } from '#components/crm/office-recipient-entry';
import {RotateCcw} from 'lucide-react';
import {ProfileMark} from '#components/crm/profile-mark';
import {useDirectory} from '#components/crm/directory-data';
import {WorkInsights} from '../components/crm/work-insights.js';
import {ruleFor,workRules} from '../../server/providers/crm/work-insights.js';
import {facetValues} from '../../server/providers/crm/reach.js';
import {unpack,virtualFields,parseSets,updateSet,selectableColumns} from '../../server/providers/crm/column-sets.js';
import {RecordValueFilter} from '#components/crm/value-filter';
import { DirectoryTotals, DirectoryHistory } from '../components/crm/directory-workspace.js';
import { TabRow } from '../components/crm/tab-row.js';
import { tabClass } from '../components/crm/tab-class.js';
import { ArrowLeft, History, LayoutDashboard, ArrowUpRight, X as CloseNotice } from 'lucide-react';
import { CompanyInfo, CompanyPeople, ContactReach, MailScale, ReachTags } from '../components/crm/demometal-directory.js';
import { ColumnFilter } from '../components/crm/column-filter.js';
import { fieldsFor } from '../../server/providers/crm/schema.js';
import { exactFields } from '../../server/providers/crm/view-filters.js';
import { appliedListViewState } from '../components/crm/applied-list-view.js';
import { appliedListViewText } from '../locales/crm-applied-list-view.js';
import { useCountryLabel } from '../components/crm/use-country-label.js';
import { ViewOptions } from '../components/crm/view-options.js';
import { applyView, companyColumnOrder, monthQuery, taskRange, visibleColumns } from '../components/crm/view-state.js';
import { calendarWeek } from '../components/crm/task-calendar.js';
import { useDragPan } from '../components/crm/drag-pan.js';
import { AiStateTag } from '../components/crm/ai-state-tag.js';
import {
  isEndOfDay,
  DEFAULT_TIME_ZONE,
} from '../../server/providers/crm/zone-time.js';
import { OpportunityCaptureDialog } from '../components/crm/opportunity-capture.js';
import { CompanyCaptureDialog } from '../components/crm/company-capture.js';
import {
  PAGE_SIZE,
  useCrmScopeKey,
  useRefresh,
} from '../components/crm/api.js';
import { recordTitle } from '../components/crm/lookups.js';
import { fieldLabelKey, profileFacetLabel, mayEditField, toText } from '../components/crm/api.js';
import { approvalDropDecision, type ApprovalDecision } from '../components/crm/board-transitions.js';
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback, useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  RecordDrawerContext,
  useRecordDrawerState,
} from '../components/crm/record-drawer.js';
import { useLocation, useNavigate } from 'react-router';
import { useTranslation } from '@nocobase/i18n/client';
import { type FilterDimension, FilterMenu } from '#components/filter-menu';
import { listNavigation, listSort, scopes } from '../components/crm/list-navigation.js';
import { useUrlSearch } from '#hooks/use-url-search';
import { openOnRowClick } from '../components/crm/row-open.js';
import { MonthPicker } from '../components/crm/month-picker.js';
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {
  Plus,
  Download,
  Upload,
  LayoutList,
  Columns3,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  User,
  Clock,

  Ban,
  CircleCheck,
  GripVertical as Hand,
} from 'lucide-react';
import { Button } from '../components/ui/button.js';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.js';
import { KindTag } from '../components/crm/kind-tag.js';
import { FieldIcon } from '../components/crm/field-icons.js';


import { StatusBadge } from '#components/status-badge';
import { Card, CardContent } from '../components/ui/card.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table.js';
import {
  useCrmApi,
  useCrmText,
  useMetadata,
  type Entity,
  type CrmRecord,
  type ListData,
  type Data,
  useCrmQuery,
  localTime,
} from '../components/crm/api.js';
import {
  CrmFrame,
  ErrorNotice,
  ReadFailure,
  Loading,
  RecordLink,
  Status,
  Value,
} from '../components/crm/common.js';
import { RecordForm } from '../components/crm/form.js';
import { ReasonDialog } from '../components/crm/reasons.js';
import { reasonFor } from '../components/crm/reason-rules.js';
import { ImportDialog } from '../components/crm/import-export.js';
import {
  CaptureTabs,
  LeadCaptureDialog,
} from '../components/crm/lead-capture.js';
import { downloadCsv } from '../components/crm/csv.js';
import { SortableHead } from '../components/crm/sortable-table.js';
import {
  CrmListFeedback,
  ListFeedbackActions,
} from '../components/crm/list-feedback.js';
import {
  listStateShowsData,
  queryListState,
} from '../components/crm/list-state.js';
import { AutoLoadMore } from '../components/crm/auto-load.js';
import { TaskList } from '../components/crm/task-list.js';
import { ClaimButton } from '../components/crm/lead-pool.js';
import { canClaim, inPool } from '../components/crm/lead-pool-rules.js';

const BoardApprovalActions = lazy(() => import('../components/crm/approval-actions.js').then((module) => ({ default: module.ApprovalActions })));

// A calendar cell lists this many before asking to show the rest.
const CALENDAR_DAY_LIMIT = 5;
// A list's column header; its band, height and padding are every table's
// (client/styles.css), as the template draws them.
const HEAD = 'text-sm';

// "2026-09" ± n months, staying in the yyyy-mm shape the calendar keys on.
function shiftMonth(month: string, by: number): string {
  const d = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1),
  );
  return d.toISOString().slice(0, 7);
}

// The filter a card on the overview or the reports opens is named as that
// card is, where the metric's own name differs: the same leads are "New
// leads" on the card and in the filter, and each object's stalled records
// are named for the object.
const METRIC_TITLES: Partial<Record<string, string>> = {
  'leads.uncontacted': 'uncontactedCard',
  'leads.stale': 'staleLeads',
  'leads.pool': 'pooledLeads',
  'leads.newThisMonth': 'newLeads',
  'companies.stale': 'staleCompanies',
  'opportunities.open': 'pipeline',
  'opportunities.stale': 'staleOpportunities',
};
// The records a list opens over itself (those its rows, cards and tasks link
// to, never the row's own), in the detail page's drawer; its code loads only when a record is first
// opened, and stays mounted after, so closing animates.
const RecordDrawer = lazy(() =>
  import('./crm-detail.js').then((module) => ({
    default: module.RecordDrawer,
  })),
);
function DrawerHost({ children }: { children: ReactNode }): ReactElement {
  const drawer = useRecordDrawerState();
  const [loaded, setLoaded] = useState(false);
  if (drawer.opened && !loaded) setLoaded(true);
  return (
    <RecordDrawerContext.Provider
      value={{ open: drawer.open, close: drawer.close, inDrawer: false }}
    >
      {children}
      {loaded && (
        <Suspense fallback={null}>
          <RecordDrawer
            target={drawer.opened}
            open={drawer.open}
            close={drawer.close}
          />
        </Suspense>
      )}
    </RecordDrawerContext.Provider>
  );
}

export default function CrmListPage(): ReactElement {
  const location = useLocation();
  // The path's first segment: on the way to a record page this component
  // can render once more with the new location, and the last segment would
  // then be an id.
  const entity = location.pathname.split('/').filter(Boolean)[0] as Entity;
  return (
    // Its filters live in the address (?search=, ?status=, ?ownerId=…), so
    // a link, a reload or Back opens the list as it was left.
    <EntityList key={entity} entity={entity} />
  );
}
function EntityList({ entity }: { entity: Entity }): ReactElement {
  const navigate = useNavigate();
  const { text, language } = useCrmText();
  const { t } = useTranslation();
  const countryLabel = useCountryLabel();
  const metadata = useMetadata();
  const { data: meta, error: metadataError } = metadata;
  const directoryQuery = useDirectory(entity==='contacts'||entity==='companies');
  const directory = directoryQuery.data;
  const api = useCrmApi();
  const scopeKey = useCrmScopeKey();
  // The list's filters, kept in the address: the keyword (?search=, which
  // the global search's "All N" opens with), the menu's conditions, and a
  // statistic card's records (?metric=) or the global search's found ones
  // (?ids=a,b&found=title). A value the list does not offer is ignored.
  const {
    searchParams,
    search,
    inputProps: keywordInput,
    updateParams,
    clear,
  } = useUrlSearch({ param: 'search', resetParams: ['page'] });
  const param = (name: string): string => searchParams.get(name) ?? '';
  const { scope, defaultScope, view, cardLayout, page, ownedMetric } =
    listNavigation(entity, searchParams);
  const directoryPage = entity === 'companies' || entity === 'contacts' || entity === 'leads';
  const panel = view === 'board' ? 'board' : param('panel') === 'history' ? 'history' : param('panel') === 'list' ? 'list' : 'overview';
  const setPage = useCallback((value: number): void =>
    updateParams((next) => {
      if (value > 1) next.set('page', String(value));
      else next.delete('page');
    }),[updateParams]);
  // A workspace card opens the list already filtered to its members: the
  // statistics endpoint names them when the page opens with a metric. The
  // global search's found records come in as one, named by the AI (`title`).
  const foundIds = param('ids');
  const metricKey = param('metric');
  const metricOwner = ownedMetric ? meta?.userId : undefined;
  const metricQuery = metricOwner ? 'ownerId=' + encodeURIComponent(metricOwner) : '';
  const coverageMetric=!foundIds&&((entity==='companies'&&metricKey==='noContacts')||(entity==='contacts'&&metricKey==='missingContact'));
  const selectedMonth = param('month');
  // The chosen day and expanded cells stay in the address. The visit
  // review belongs to one visible task and the current calendar scope.
  const expandedDays = new Set(searchParams.getAll('expandedDay'));
  const pickedDay = param('day');
  const [pickedVisit, setPickedVisit] = useState<{
    taskId: string;
    start: string;
    large: boolean;
    scope: string;
  }>();
  const setMonth = (value: string): void => {
    if (value !== selectedMonth) setPickedVisit(undefined);
    updateParams((next) => next.set('month', value));
  };
  const pickCalendarDay = (day: string): void => {
    if (day !== pickedDay) setPickedVisit(undefined);
    updateParams((next) => {
      next.set('month', day.slice(0, 7));
      next.set('day', day);
    });
  };
  // Where a swipe across the phone's calendar started.
  const swipeStartRef = useRef<number | undefined>(undefined);
  // Today's date in the business timezone, the key the calendar cells use.
  // Read once on mount: a page open across midnight is rare enough.
  // oxlint-disable-next-line react/hook-use-state -- Keep the initial value for this mount.
  const [now] = useState(() => new Date());
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: meta?.settings.timeZone ?? DEFAULT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  // Until a month is chosen, follow the business date even when metadata
  // arrives after the first render, across midnight and year boundaries.
  const month = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(selectedMonth) ? selectedMonth : today.slice(0, 7);
  const [form, setForm] = useState<{ id?: string; input: Data }>();
  const newRecordButton = useRef<HTMLButtonElement>(null);
  // New lead with the AI first, when the assistant is on (lead-capture.tsx).
  const [capturing, setCapturing] = useState(false);
  // The pasted text survives a switch to the form and back; closing either
  // dialog drops it.
  const [draft, setDraft] = useState('');
  // New company with the AI: the name and what was added, kept likewise.
  const [companyDraft, setCompanyDraft] = useState({ name: '', note: '' });
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<unknown>();
  const refresh = useRefresh();
  // A card dropped on a closing status waits here until its reason is given;
  // the server refuses the status without one, and rightly so.
  const [invalidating, setInvalidating] = useState<{
    record: CrmRecord;
    stage: string;
  }>();
  const [moveError,setMoveError]=useState<{id:string;cause:unknown}>();
  const [moving, setMoving] = useState(false);
  // The card being dragged, dimmed in its column while it is in the air.
  const [dragging, setDragging] = useState<string>();
  const [boardDrag, setBoardDrag] = useState<CrmRecord>();
  const [approvalDrag, setApprovalDrag] = useState<CrmRecord>();
  const [approvalDrop, setApprovalDrop] = useState<{ record: CrmRecord; decision: ApprovalDecision }>();
  // The board moved sideways by dragging its empty space.
  const boardPan = useDragPan();
  // The card that just landed in a column, marked for a moment so the eye
  // finds it among the others; the mark clears on its own.
  const [landed, setLanded] = useState<string>();
  useEffect(() => {
    if (!landed) return;
    const timer = setTimeout(() => setLanded(undefined), 2000);
    return () => clearTimeout(timer);
  }, [landed]);
  useEffect(() => {
    const done = (): void => {
      setDragging(undefined);
      setBoardDrag(undefined);
      setApprovalDrag(undefined);
    };
    window.addEventListener('dragend', done);
    window.addEventListener('drop', done);
    return () => {
      window.removeEventListener('dragend', done);
      window.removeEventListener('drop', done);
    };
  }, []);
  const client = useQueryClient();
  const definition = meta?.definitions[entity];
  const users = meta?.users ?? [];
  const hasField = (key: string): boolean =>
    Boolean(definition?.fields.some((f) => f.key === key));
  const offered = (name: string, values: readonly string[]): string => {
    const value = param(name);
    return values.includes(value) ? value : '';
  };
  const status = offered('status', definition?.statuses ?? []);
  const canMoveBoardRecord = (record: CrmRecord): boolean =>
    !moving && !status && Boolean(definition?.statusField && record.status !== 'converted'
      && mayEditField(meta, entity, record, definition.statusField));
  const ownerId = offered(
    'ownerId',
    users.map((u) => u.id),
  );
  const participantId =
    entity === 'tasks'
      ? offered(
          'participantId',
          users.filter((u) => !u.disabled).map((u) => u.id),
        )
      : '';
  const topicOptions =
    definition?.fields.find((f) => f.key === 'topic')?.options ?? [];
  const topic = entity === 'approvals' ? offered('topic', topicOptions) : '';
  const approverId =
    entity === 'approvals'
      ? offered(
          'approverId',
          users.filter((u) => u.canApprove).map((u) => u.id),
        )
      : '';
  const employed = hasField('employed')
    ? offered('employed', ['true', 'false'])
    : '';
  const sourceOptions = meta?.settings.options.source ?? [];
  const source = hasField('source') ? offered('source', sourceOptions) : '';
  const read = meta?.permissions[entity]?.read;
  const readable = (key: string) => Boolean(read && (read.fields === '*' || read.fields.includes(key)));
  const relations: [string, Entity][] = [];
  for (const field of definition?.fields ?? []) {
    const target = field.relation;
    if (target && target !== 'users' && ['companyId', 'leadId', 'opportunityId'].includes(field.key)
      && readable(field.key) && meta?.permissions[target]?.read)
      relations.push([field.key, target]);
  }
  const filters = new URLSearchParams();
  for (const [key] of relations) if (param(key)) filters.set(key, param(key));
  for (const key of [...exactFields, 'primary']) {
    if (param(key) && readable(key) && hasField(key)) filters.set(key, param(key));
  }
  if (filters.has('currency') && readable(entity === 'opportunities' ? 'amount' : 'annualRevenue')) {
    for (const key of ['minimum','maximum']) {
      const value = param(key).replace(/\.$/, '').replace(/^(-?)0+(?=\d)/, '$1');
      if (/^-?\d{1,16}(?:\.\d{1,2})?$/.test(value)) filters.set(key, value);
    }
  }
  if (entity === 'opportunities' && readable('expectedCloseAt')) {
    for (const key of ['closeFrom','closeTo']) if (param(key)) filters.set(key, param(key));
  }
  if(entity==='leads'||entity==='opportunities'){
    const dates=new URLSearchParams({dueStart:param('contactStart'),dueEnd:param('contactEnd')});
    const range=taskRange(dates,meta?.settings.timeZone??DEFAULT_TIME_ZONE);
    if(range.dueFrom) filters.set('contactFrom',range.dueFrom);
    if(range.dueTo) filters.set('contactTo',range.dueTo);
    if(param('nextAction')) filters.set('nextAction',param('nextAction'));
  }
  if (entity === 'tasks' && readable('dueAt')) {
    const range = taskRange(searchParams, meta?.settings.timeZone ?? DEFAULT_TIME_ZONE);
    if (range.dueFrom) filters.set('dueFrom', range.dueFrom);
    if (range.dueTo) filters.set('dueTo', range.dueTo);
  }
  const sets=parseSets(param('columnSets'))??{};
  if(param('columnSets'))filters.set('columnSets',param('columnSets'));
  const workFocus=param('workFocus');
  if(workFocus&&ruleFor(entity,workFocus))filters.set('columnSets',JSON.stringify({...sets,work:[workFocus]}));
  const changeSet=(field:string,values:string[])=>updateParams(next=>{
    next.delete('page');
    updateSet(next,field,values);
    if(field==='country')updateSet(next,'state',[]);
    if(field==='currency'){next.delete('minimum');next.delete('maximum')}
  });
  const filtering = Boolean(
    filters.size ||
    search ||
    status ||
    ownerId ||
    source ||
    employed ||
    topic ||
    approverId ||
    participantId,
  );
  const setFilter = (name: string, value: string | null): void =>
    updateParams((next) => {
      next.delete('page');
      if (name === 'ownerId' && value && scope === 'mine') next.set('scope', 'all');
      if (name === 'country') updateSet(next,'state',[]);
      if(sets[name]||name==='status'&&sets.stage)updateSet(next,name==='status'&&sets.stage?'stage':name,[]);
      if (name === 'currency') { next.delete('minimum'); next.delete('maximum'); }
      if (value) next.set(name, value);
      else next.delete(name);
    });
  // A drop moves the card between the two columns' cached pages at once,
  // so it lands where it was dropped before the server has answered; the
  // refresh afterwards makes the columns exact, and a failure reloads them.
  const moveInCache = (record: CrmRecord, stage: string): void => {
    const statusField = definition?.statusField;
    if (!statusField) return;
    const prefix = [...scopeKey, `${toText(entity)}/board`];
    const columns = client.getQueriesData<InfiniteData<ListData>>({
      queryKey: prefix,
    });
    const from = toText(record[statusField]);
    const full =
      columns
        .flatMap(([, data]) => data?.pages.flatMap((p) => p.data) ?? [])
        .find((r) => r.id === record.id) ?? record;
    for (const [queryKey, data] of columns) {
      if (!data) continue;
      const column = toText(queryKey[prefix.length]);
      if (column === from)
        client.setQueryData<InfiniteData<ListData>>(queryKey, {
          ...data,
          pages: data.pages.map((p) => ({
            ...p,
            data: p.data.filter((r) => r.id !== record.id),
            meta: { ...p.meta, total: Math.max(0, p.meta.total - 1) },
          })),
        });
      else if (column === stage)
        client.setQueryData<InfiniteData<ListData>>(queryKey, {
          ...data,
          pages: data.pages.map((p, i) => ({
            ...p,
            data:
              i === 0 ? [{ ...full, [statusField]: stage }, ...p.data] : p.data,
            meta: { ...p.meta, total: p.meta.total + 1 },
          })),
        });
    }
  };
  const move = async (record: CrmRecord, patch: Data): Promise<void> => {
    setMoving(true);
    setMoveError(undefined);
    setError(undefined);
    const stage = definition?.statusField
      ? patch[definition.statusField]
      : undefined;
    if (typeof stage === 'string') {
      moveInCache(record, stage);
      setLanded(toText(record.id));
    }
    try {
      await api(`${toText(entity)}/${toText(record.id)}`, 'PATCH', patch);
      setInvalidating(undefined);
      await refresh();
    } catch (e) {
      if(view==='board') setMoveError({id:record.id,cause:e});
      else setError(e);
      await refresh();
    } finally {
      setMoving(false);
    }
  };
  // A choice this object does not offer (the page kept from another
  // object's) reads as everyone's.
  const whose = scope;
  // A lead's name cell carries "name / company", so the company column would
  // repeat it.
  const baseColumns = definition?.columns ?? [];
  // The list endpoint already returns permission-filtered native fields.
  // City exists on companies, not on contacts; no extra query or relation.
  const presentationColumns =
    entity === 'companies'
      ? ['name', 'source', ...baseColumns.filter((key) => key !== 'name' && key !== 'source' && !(key === 'city' && baseColumns.includes('country'))).flatMap((key) => key === 'country' && definition?.fields.some((field) => field.key === 'city') ? ['country', 'city'] : [key])]
      : baseColumns;
  const defaults = (entity==='companies' && meta?.demometalDirectory
    ? ['name','industry','status','ownerId','updatedAt'] : presentationColumns).filter(
    (key) =>
      key!=='ownerId' && key!=='employed' && read &&
      (read.fields === '*' || read.fields.includes(key)) &&
      !(entity === 'leads' && key === 'company'),
  );
  const extras = ['website','country','state','city','industry','employees','annualRevenue','currency',
    'email','phone','jobTitle','status','stage','amount','type','businessType','source','updatedAt','priority','followUp','primary','expectedCloseAt','leadId','opportunityId'];
  const available = [...new Set([...defaults, ...extras.filter(key => readable(key) && (hasField(key)||key==='updatedAt'))])];
  const columns = entity === 'tasks' || entity === 'approvals'
    ? defaults : visibleColumns(param('columns'), defaults, available);
  const projectedColumns = entity==='companies' && meta?.demometalDirectory
    ? columns.filter(k=>!['country','website'].includes(k) && (k!=='industry'||!columns.includes('name'))).flatMap(k=>k==='name'?[k,...(columns.includes('industry')?['industry']:[]),'region','demometalProfile','demometalContacts','age']:[k]) : entity==='contacts'&&meta?.demometalDirectory?columns.filter(k=>k!=='phone'||!columns.includes('email')).flatMap(k=>k==='name'?[k,'sector','region']:k==='jobTitle'?[k,'level']:k==='email'?[k,'age']:[k]):columns;
  const tableColumns = entity==='companies'?companyColumnOrder(projectedColumns):projectedColumns;
  // Board cards summarize what matters without duplicating their column's
  // status. Explicitly selected fields remain visible; unchanged defaults do
  // not repeat the technical "last updated" clock on every card.
  const boardFields = (record: CrmRecord, titles: Record<string, string>) => {
    const title = recordTitle(entity, record, titles);
    const populated = (key: string) => columns.includes(key) && record[key] != null && record[key] !== '';
    const selected = columns.filter((key) => populated(key) &&
      !['name', 'status', 'stage', 'ownerId', 'country', 'city'].includes(key) &&
      (key !== 'updatedAt' || Boolean(param('columns'))) &&
      !(key === 'companyId' && titles[toText(record[key])] && title.includes(titles[toText(record[key])])));
    const classification = selected.filter((key) =>
      definition?.fields.find((field) => field.key === key)?.type === 'select');
    const prominent: string[] = selected.filter((key) => key === 'amount' || key === 'annualRevenue');
    const secondary = selected.filter((key) => !classification.includes(key) && !prominent.includes(key));
    const value = (key: string) => key==='email'?<ReachTags tags={[record.email?'mailPresent':'mailMissing']}/>:<Value record={record}
      field={definition?.fields.find((field) => field.key === key) ?? { key }}
      lookup={titles} />;
    return (
      <div className='ai-office-board-summary'>
        {entity==='companies' && directory?.companies[record.id] && <>
          <ProfileMark field='region' value={directory.companies[record.id].country}/><CompanyInfo company={directory.companies[record.id]} compact/>
          <CompanyPeople directory={directory} id={record.id}/><MailScale directory={directory} entity={entity} id={record.id}/>
        </>}
        {prominent.map((key) => <div key={key} className='ai-office-board-amount' title={text(fieldLabelKey(entity,key, text))}>{value(key)}</div>)}
        {classification.length > 0 && <div className='ai-office-board-chips'>
          {classification.map((key) => <span key={key} title={text(fieldLabelKey(entity,key, text))}>{value(key)}</span>)}
        </div>}
        {secondary.map((key) => <div key={key} className='ai-office-board-meta' title={text(fieldLabelKey(entity,key, text))+': '+(titles[toText(record[key])]??toText(record[key]))}>
          <FieldIcon field={key} /><span className='min-w-0 flex-1 truncate'>{value(key)}</span>
        </div>)}
        {(populated('country') || populated('city')) && <div className='ai-office-board-meta' title={text(fieldLabelKey(entity,'country', text))+' / '+text(fieldLabelKey(entity,'city', text))}>
          <FieldIcon field='country' /><span className='min-w-0 flex-1 truncate'>{populated('city')&&value('city')}{populated('city')&&populated('country')?' · ':null}{populated('country')&&value('country')}</span>
        </div>}

      </div>
    );
  };
  const sort = listSort(param('sort')||((entity==='companies'||entity==='contacts')&&meta?.demometalDirectory?'name':''), available);
  const params = new URLSearchParams({
    q: search,
    status,
    ownerId: whose === 'mine' ? toText(meta?.userId) : ownerId,
    source,
    employed,
    topic,
    approverId,
    participantId: entity === 'tasks' ? participantId : '',
    involvedId: whose === 'involved' ? toText(meta?.userId) : '',
    pool: whose === 'pool' ? 'true' : '',
    page: toText(page),
    pageSize: String(PAGE_SIZE),
  });
  filters.forEach((value, key) => params.set(key, value));
  if (sort) params.set('orderBy', sort.direction === 'desc' ? '-' + sort.key : sort.key);
  const taskRead = meta?.permissions.tasks?.read;
  const taskFields = new Set(
    !taskRead ? [] : taskRead.fields === '*' ? fieldsFor('tasks') : taskRead.fields,
  );
  const viewState = appliedListViewState({
    entity,
    url: searchParams,
    request: params,
    fields: new Set(definition ? fieldsFor(entity).filter(readable) : []),
    relations: relations.map(([key]) => key),
    columns: available,
    taskFields,
    directory: directory ? 'ready' :
      meta?.demometalDirectory && directoryQuery.isPending &&
      (entity === 'contacts' || entity === 'companies') ? 'pending' : 'unavailable',
  });
  const canLoadView = Boolean(definition && read) && viewState === 'ready';
  const members = useCrmQuery<{ members?: Record<string, string[]> }>(
    `${toText(entity)}/statistics?${metricQuery}`,
    canLoadView && !coverageMetric && Boolean(metricKey) && !foundIds && (!ownedMetric || Boolean(metricOwner)),
  );
  const candidateIds = members.data?.members?.[metricKey];
  const metricIds = coverageMetric ? [] : Array.isArray(candidateIds) ? candidateIds : undefined;
  const awaitingMetric = Boolean(metricKey && !foundIds && !metricIds);
  const activeMetric:
    { key: string; ids: string[]; title?: string } | undefined = foundIds
    ? {
        key: 'found',
        ids: foundIds.split(',').filter(Boolean),
        // Plain text from the address, cut as the search cuts it.
        title: param('found').slice(0, 60),
      }
    : metricKey && metricIds
      ? { key: metricKey, ids: metricIds }
      : undefined;
  if(coverageMetric){params.set('memberMetric',metricKey);if(ownedMetric)params.set('memberMine','1')}else if (activeMetric) params.set('ids', activeMetric.ids.join(','));
  // Each board column pages its own status through the list endpoint, so it
  // takes the filters without page, size or status.
  const columnParams = new URLSearchParams(params);
  for (const key of ['page', 'pageSize', 'status']) columnParams.delete(key);
  const listParams = new URLSearchParams(params);
  if (!sort && entity === 'tasks') listParams.set('orderBy', 'dueAt');
  else if (!sort && whose === 'pool') listParams.set('orderBy', '-pooledAt');
  if(directoryPage && panel==='history' && (entity==='leads'||!meta?.demometalDirectory) && readable('updatedAt')) listParams.set('orderBy','-updatedAt');
  const path = `${toText(entity)}?${listParams.toString()}`;
  const query = useQuery({
    queryKey: [...scopeKey, path],
    queryFn: ({ signal }) => api<ListData>(path, 'GET', undefined, undefined, signal),
    // The task list reads its own sections (TaskList).
    enabled: canLoadView && !awaitingMetric && (view === 'list' || (directoryPage && !!meta?.demometalDirectory)) && entity !== 'tasks',
    // While the AI works on a row here, look again every few seconds.
    refetchInterval: (q) =>
      canLoadView && Object.values(q.state.data?.meta.ai ?? {}).includes('running')
        ? 5000
        : false,
  });
  // The last row on a later page can disappear after editing or deleting
  // a record. The empty state has no pager, so return to a valid page.
  const total = query.data?.meta.total;
  useEffect(() => {
    if (!canLoadView || view !== 'list' || awaitingMetric || total === undefined || query.isFetching || query.isError || query.isPlaceholderData) return;
    const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > lastPage) setPage(lastPage);
  }, [canLoadView, view, awaitingMetric, total, page, query.isFetching, query.isError, query.isPlaceholderData, setPage]);
  // The calendar reads one month from the server, by when tasks
  // happen, with the same filters as the list. The range is widened by a
  // day either side so every business timezone's month is covered; the
  // cells only draw the days they own. Pages are read until the month is
  // complete: a month's tasks are bounded, and a cell needs them all
  // to say how many it hides.
  const monthStart = Date.UTC(
    Number(month.slice(0, 4)),
    Number(month.slice(5)) - 1,
    1,
  );
  const monthEnd = Date.UTC(
    Number(month.slice(0, 4)),
    Number(month.slice(5)),
    1,
  );
  const calendarParams = monthQuery(params, monthStart, monthEnd);
  const calendarPath = `${toText(entity)}?${calendarParams.toString()}`;
  const calendar = useQuery({
    queryKey: [...scopeKey, calendarPath],
    queryFn: async ({ signal }) => {
      const all = new Map<string, CrmRecord>();
      let lastPage = 1;
      for (let page = 1; page <= lastPage; page++) {
        signal.throwIfAborted();
        const result = await api<ListData>(
          `${calendarPath}&page=${toText(page)}`,
          'GET', undefined, undefined, signal,
        );
        if (page === 1)
          lastPage = Math.ceil(result.meta.total / Math.max(1, result.meta.pageSize));
        for (const row of result.data) all.set(toText(row.id), row);
        if (!result.data.length) break;
      }
      return [...all.values()];
    },
    enabled: canLoadView && !awaitingMetric && view === 'calendar',
  });
  // The list and the calendar as the template's list feedback reads them
  // (components/crm/list-feedback.tsx): a statistic chip, or another choice
  // of whose records than the page opens on, narrows them as a filter does.
  const narrowed = filtering || Boolean(activeMetric) || whose !== defaultScope;
  // The unfiltered workspace total is misleading on a filtered result.
  const showTotal = !filtering && !activeMetric && !awaitingMetric && scope === 'all';
  const totals = useQuery({
    queryKey: [...scopeKey, `${toText(entity)}?pageSize=1`],
    queryFn: () => api<ListData>(`${toText(entity)}?pageSize=1`),
    enabled: showTotal && canLoadView,
  });
  const workspaceTotal = showTotal ? totals.data?.meta.total : undefined;
  const listState = queryListState(
    query,
    query.data?.data.length ?? 0,
    narrowed,
  );
  const calendarState = queryListState(
    calendar,
    calendar.data?.length ?? 0,
    narrowed,
  );
  const filtered = calendar.data ?? [];
  const calendarTimeZone = meta?.settings.timeZone ?? DEFAULT_TIME_ZONE;
  // The month's tasks by the day they start on in the business time
  // zone, morning first, the way a day is read.
  const byDay = new Map<string, CrmRecord[]>();
  for (const r of sort ? filtered : [...filtered].sort((a, b) =>
    toText(a.dueAt).localeCompare(toText(b.dueAt)),
  )) {
    if (!r.dueAt) continue;
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: calendarTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(toText(r.dueAt)));
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const monthDays = Array.from(
    {
      length: new Date(
        Number(month.slice(0, 4)),
        Number(month.slice(5)),
        0,
      ).getDate(),
    },
    (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
  );
  const monthTitle = new Intl.DateTimeFormat(language, {
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(
    new Date(
      Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1),
    ),
  );
  // Whole weeks for a phone's month: the days before the 1st and after the
  // last come from the neighbouring months, drawn faint.
  const week = calendarWeek(monthStart, language);
  const calendarWeeks = (() => {
    const first = monthStart;
    const lead = week.leading;
    const cells = Math.ceil((lead + monthDays.length) / 7) * 7;
    return Array.from({ length: cells }, (_, i) => {
      const day = new Date(first + (i - lead) * 86400000)
        .toISOString()
        .slice(0, 10);
      return { day, inMonth: day.startsWith(month) };
    });
  })();
  const shownDay = calendarWeeks.some(({ day, inMonth }) => inMonth && day === pickedDay)
    ? pickedDay
    : today.startsWith(month)
      ? today
      : `${month}-01`;
  // A task on the calendar: its title, then the clock time and owner,
  // the way the workspace's agenda cards read; the date is the cell's or the
  // heading's; under a phone's month it is a full-size card.
  const visitScope = JSON.stringify([scopeKey, month, shownDay, calendarTimeZone]);
  const calendarVisitAction = (r: CrmRecord, large: boolean): ReactElement | null => {
    if (
      !meta?.settingsAccess ||
      calendar.isError ||
      calendar.isPaused ||
      calendar.isPlaceholderData ||
      r.status !== 'open'
    )
      return null;
    const visit = timedVisitAnchor(r.id, r.dueAt, calendarTimeZone);
    if (!visit) return null;
    const open = pickedVisit?.taskId === visit.taskId &&
      pickedVisit.start === visit.start &&
      pickedVisit.large === large &&
      pickedVisit.scope === visitScope;
    return (
      <CalendarVisitAction
        visit={visit}
        title={recordTitle(entity, r)}
        zone={calendarTimeZone}
        language={language}
        open={open}
        toggle={() => setPickedVisit(open ? undefined : { ...visit, large, scope: visitScope })}
      />
    );
  };
  const calendarCard = (r: CrmRecord, large = false): ReactElement => (
    <div
      key={r.id}
      // The whole card opens the task: its link stretched over it, and it
      // shades under the pointer.
      className={`relative min-w-0 cursor-pointer rounded-lg focus-within:ring-2 focus-within:ring-ring [&_a]:after:absolute [&_a]:after:inset-0 [&_a]:after:content-[''] ${toText(
        large
          ? 'border border-border bg-card p-3 text-sm shadow-xs transition-[translate,box-shadow,background-color] duration-200 ease-out hover:-translate-y-0.5 hover:bg-hover hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0'
          : // On the hover grey, in the white of the month's grid.
            'bg-hover p-2 text-xs transition-colors hover:bg-muted',
      )} ${
        // Done or cancelled: struck through and faded, marked by its kind,
        // so what is still to do stands out on the day.
        r.status && r.status !== 'open' ? 'opacity-60' : ''
      }`}
    >
      <span
        className={`flex min-w-0 items-center gap-1 [overflow-wrap:anywhere] ${toText(
          r.status && r.status !== 'open'
            ? 'text-muted-foreground line-through'
            : '',
        )}`}
      >
        {r.status === 'completed' && (
          <CircleCheck className='size-3 shrink-0 text-success' />
        )}
        {r.status === 'cancelled' && <Ban className='size-3 shrink-0' />}
        <RecordLink entity={entity} record={r} lines={large ? 'all' : 2} />
      </span>
      {[r.priority,r.followUp].filter(Boolean).map(v=><span key={toText(v)} className='mr-1 text-xs text-muted-foreground'>{text('options.'+toText(v),{defaultValue:toText(v)})}</span>)}
      {/* The time and the owner, a line each. */}
      <p className='mt-1 flex flex-col gap-0.5 text-xs text-muted-foreground'>
        {/* A task due on a date alone has no time to show. */}
        {!isEndOfDay(new Date(toText(r.dueAt)), calendarTimeZone) && (
          <span className='inline-flex items-center gap-1 tabular-nums'>
            <Clock className='size-3 shrink-0' aria-hidden='true' />
            <time dateTime={toText(r.dueAt)}>{localTime(r.dueAt, calendarTimeZone)}</time>
          </span>
        )}
        <span className='inline-flex min-w-0 items-center gap-1'>
          <User className='size-3 shrink-0' aria-hidden='true' />
          <span className={large ? 'min-w-0 wrap-anywhere' : 'truncate'}>
            <bdi>{meta?.users.find((u) => u.id === r.ownerId)?.name}</bdi>
          </span>
        </span>
      </p>
      {calendarVisitAction(r, large)}
    </div>
  );
  const writable = Boolean(meta?.permissions[entity]?.create);
  // New with the AI: the assistant on and the form capture switched on,
  // and for this form (its page under Agents).
  const capture = meta?.agents?.capture;
  const captureOffered =
    meta?.assistant === true &&
    capture?.enabled !== false &&
    capture?.triggers[toText(entity)] !== false;
  const lookup = query.data?.meta.titles ?? {};
  const columnWidth = (key: string): string => {
    if (key === 'name') return 'ai-office-record-name';
    if (entity !== 'contacts') return '';
    switch (key) {
      case 'companyId': return 'ai-office-contact-company';
      case 'jobTitle': return 'ai-office-contact-job';
      case 'email': return 'ai-office-contact-email';
      case 'phone': return 'ai-office-contact-phone';
      default: return '';
    }
  };
  // A header click sorts by its column: numbers and dates start from the
  // largest and latest, the rest from A; a second click reverses it and a
  // third returns to the default order.
  const firstDirection = (key: string): 'asc' | 'desc' => {
    const type = definition?.fields.find((field) => field.key === key)?.type;
    return type === 'number' ||
      type === 'date' ||
      type === 'datetime' ||
      (!type && key.endsWith('At'))
      ? 'desc'
      : 'asc';
  };
  const sortBy = (key: string): void => {
    const first = firstDirection(key);
    updateParams((next) => {
      next.delete('page');
      if (sort?.key === key && sort.direction !== first) {
        next.delete('sort');
        return;
      }
      const descending = sort?.key === key ? first === 'asc' : first === 'desc';
      next.set('sort', descending ? '-' + key : key);
    });
  };
  const newButton = (
    <>
      {writable && (
        <Button
          ref={newRecordButton}
          variant='contrast'
          onClick={() =>
            // A new lead, opportunity or company starts with the AI while
            // the assistant is on and the form capture switched on; the
            // form is a tab away.
            (entity === 'leads' ||
              entity === 'opportunities' ||
              entity === 'companies') &&
            captureOffered
              ? setCapturing(true)
              : setForm({ input: {} })
          }
        >
          <Plus />
          {text('newRecord', { entity: text(`entity.${toText(entity)}`) })}
        </Button>
      )}
    </>
  );
  // Clear filters: every condition and the statistic card's records gone,
  // whose records back to what the page opens on, the sorting kept.
  const clearFilters = (): void => {
    clear((next) => {
      for (const name of [
        'status',
        'ownerId',
        'source',
        'employed',
        'topic',
        'approverId',
        'participantId',
        'companyId', 'opportunityId', 'leadId', 'dueStart', 'dueEnd','contactStart','contactEnd','nextAction',
        ...exactFields, 'primary','columnSets','workFocus','focusPage',
        'currency', 'minimum', 'maximum', 'closeFrom', 'closeTo',
        'metric',
        'scope',
        'ids',
        'found',
      ])
        next.delete(name);
    });
  };
  const exportRequest = useRef<AbortController | undefined>(undefined);
  const exportScope = JSON.stringify([
    scopeKey, path, meta?.userId, meta?.export, read, canLoadView, awaitingMetric,
  ]);
  useLayoutEffect(() => () => exportRequest.current?.abort(), [exportScope]);

  if (metadataError && !meta)
    return (
      <CrmFrame title={text(`entities.${toText(entity)}`)}>
        <ReadFailure query={metadata} />
      </CrmFrame>
    );
  if (!meta) return <Loading />;
  if (!definition || !read) {
    return (
      <CrmFrame title={text(`entities.${toText(entity)}`)} back='/'>
        <CrmListFeedback state='forbidden' />
      </CrmFrame>
    );
  }
  if (viewState === 'pending') return <Loading />;
  if (viewState === 'unavailable') {
    const messages = appliedListViewText(language);
    return (
      <CrmFrame title={text(`entities.${toText(entity)}`)} back='/'>
        <p role='alert' className='text-muted-foreground'>{messages.unavailable}</p>
        <Button variant='outline' onClick={() => clear((next) => applyView(next, ''))}>
          {messages.reset}
        </Button>
      </CrmFrame>
    );
  }
  if (awaitingMetric) {
    if (members.isPending) return <Loading />;
    return (
      <CrmFrame title={text(`entities.${toText(entity)}`)} back='/'>
        {members.error ? <ReadFailure query={members} /> : <CrmListFeedback state='no-results' />}
        <Button variant='outline' onClick={clearFilters}>{t('listFeedback.clear')}</Button>
      </CrmFrame>
    );
  }
  // The view switch, the task scope, the search toggle and the CSV
  // actions sit in the header beside the create button, not on a row of
  // their own.
  const views: [string, typeof LayoutList][] = [
    ['list', LayoutList],
    ...(['leads', 'companies', 'opportunities', 'tasks', 'approvals'].includes(entity)
      ? [['board', Columns3] as [string, typeof LayoutList]]
      : []),
    ...(entity === 'tasks'
      ? [['calendar', CalendarDays] as [string, typeof LayoutList]]
      : []),
  ];
  // Group only the page the native approval list already returned; the
  // existing footer still pages the same results. No additional read or
  // transition is made, and only authorized list columns are shown.
  const approvalCards = (data: ListData): ReactElement => {
    const canSeeStatus = columns.includes('status');
    const stages = canSeeStatus
      ? Array.from(
          new Set([
            ...(status ? [status] : definition.statuses),
            ...data.data.map((record) => toText(record.status ?? '')),
          ]),
        )
      : [''];
    return (
      <div className='min-w-0 space-y-2'>
        <p className='text-xs text-muted-foreground'>
          {text('page', {
            page,
            pages: Math.max(1, Math.ceil(data.meta.total / PAGE_SIZE)),
          })}
        </p>
        <div className='ai-office-scroll-board scroll-shown flex items-start gap-2 overflow-auto px-1 pb-2'>
          {stages.map((stage) => {
            const rows = canSeeStatus
              ? data.data.filter((record) => toText(record.status ?? '') === stage)
              : data.data;
            return (
              <section key={stage}
                data-ai-office-board-column=''
                data-ai-office-group={stage || 'all'}
                data-ai-office-drop-target={canSeeStatus && approvalDrag && approvalDropDecision(approvalDrag, meta, stage) ? 'true' : undefined}
                className='min-w-52 flex-1 basis-0 rounded-xl border border-border p-2'
                onDragOver={(event) => {
                  if (!canSeeStatus || !approvalDrag || !approvalDropDecision(approvalDrag, meta, stage) || !event.dataTransfer.types.includes('application/x-ai-office-approval')) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(event) => {
                  if (!canSeeStatus || !approvalDrag || event.dataTransfer.getData('application/x-ai-office-approval') !== toText(approvalDrag.id)) return;
                  const decision = approvalDropDecision(approvalDrag, meta, stage);
                  if (!decision) return;
                  event.preventDefault();
                  setApprovalDrop({ record: approvalDrag, decision });
                  setApprovalDrag(undefined);
                }}
              >
                <header data-ai-office-group={stage || 'all'} className='ai-office-group-head flex min-h-7 items-center justify-between gap-2 rounded-md px-2'>
                  {stage ? <Status value={stage} /> : <span className='text-xs font-medium'>{text('list')}</span>}
                  <span className='text-xs tabular-nums text-muted-foreground'>{rows.length}</span>
                </header>
                <div data-ai-office-board-cards='' className='space-y-2'>
                {rows.map((record) => {
                  const canDrag = canSeeStatus && stages.some((target) => Boolean(approvalDropDecision(record, meta, target)));
                  return (
                  <Card
                    key={record.id}
                    data-board-card=''
                    draggable={canDrag}
                    onDragStart={(event) => {
                      if (!canDrag) { event.preventDefault(); return; }
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('application/x-ai-office-approval', toText(record.id));
                      event.dataTransfer.setData('text/plain', toText(record.name));
                      setApprovalDrag(record);
                    }}
                    onDragEnd={() => setApprovalDrag(undefined)}
                    className='relative cursor-pointer gap-0 border border-border py-2 shadow-xs ring-0 hover:bg-hover'
                    onClick={openOnRowClick(
                      `/${entity}/${toText(record.id)}`,
                      (path) => void navigate(path),
                    )}
                  >
                    <CardContent className='space-y-2 px-3'>
                      <div data-ai-office-board-title=''>
                      <RecordDrawerContext.Provider value={undefined}>
                        <RecordLink
                          entity={entity}
                          record={{
                            id: record.id,
                            name: columns.includes('name')
                              ? recordTitle(entity, record, data.meta.titles)
                              : toText(text('entities.approvals')),
                          }}
                          lines={2}
                        />
                      </RecordDrawerContext.Provider>
                      </div>
                      <div className='flex flex-wrap gap-1 empty:hidden'>
                        <AiRowMark state={data.meta.ai?.[toText(record.id)]} review />
                        {canSeeStatus && columns.includes('approverId') &&
                          record.status === 'pending' && record.approverId === meta.userId && (
                            <StatusBadge tone='warning'>{text('yourDecision')}</StatusBadge>
                          )}
                      </div>
                      {boardFields(record, data.meta.titles)}
                      {canDrag ? <span draggable aria-hidden className='ai-office-drag-handle' title={text('board')}><Hand className='size-4' /></span> : null}
                    </CardContent>
                  </Card>
                  );
                })}
                </div>
              </section>
            );
          })}
        </div>
        {approvalDrop ? <Suspense fallback={<Loading />}><BoardApprovalActions
          key={`${toText(approvalDrop.record.id)}:${approvalDrop.decision}`}
          approval={approvalDrop.record} names={data.meta.titles}
          initialDecision={approvalDrop.decision} dialogOnly
          onClose={() => setApprovalDrop(undefined)}
        /></Suspense> : null}
      </div>
    );
  };
  const feedbackQuery =
    view === 'calendar'
      ? { state: calendarState, query: calendar }
      : view === 'list' && entity !== 'tasks'
        ? { state: listState, query }
        : undefined;
  const people = (list: typeof users) =>
    list.map((u) => ({ value: u.id, label: u.name }));
  const personSearch = { placeholder: t('listToolbar.searchPeople') };
  const ownerLabel = toText(
    text(fieldLabelKey(entity, 'ownerId', text, entity === 'approvals' ? 'fields.applicant' : 'owner')),
  );
  // The menu's conditions, those this object has; a statistic card's or the
  // global search's records show as a chip of their own.
  // A contact's sector is projected from the linked company's industry.
  const columnLabel = (field: string) => {
    if (virtualFields.includes(field)) return profileFacetLabel(field, text);
    return text(fieldLabelKey(entity, field, text));
  };
  const filterDimensions: FilterDimension[] = [
    ...Object.entries(sets).map(([field,values])=>({
      key:'set-'+field,label:columnLabel(field),options:[],value:field,
      valueLabel:(unpack(values).without?text('deskWithout')+' ':'')+(field.endsWith('Id')?String(unpack(values).values.length):unpack(values).values.map(v=>field==='reach'||field==='age'||field==='insight'||v==='desk_unknown'?text(v):text('options.'+v,{defaultValue:v})).join(' '+text(unpack(values).all?'deskAnd':'deskOr')+' ')),chipOnly:true,onChange:()=>changeSet(field,[])
    })),
    ...(activeMetric
      ? [
          {
            key: 'metric',
            label: toText(text('showing')),
            options: [],
            value: activeMetric.key,
            valueLabel: toText(
              activeMetric.title !== undefined
                ? text('globalSearch.foundChip', {
                    title: activeMetric.title,
                  })
                : text(
                    METRIC_TITLES[`${toText(entity)}.${activeMetric.key}`] ??
                      activeMetric.key,
                  ),
            ),
            onChange: () =>
              updateParams((next) => {
                if (ownedMetric) next.delete('scope');
                for (const name of ['metric', 'ids', 'found', 'page'])
                  next.delete(name);
              }),
            chipOnly: true,
          },
        ]
      : []),
    ...(definition.statuses.length
      ? [
          {
            key: 'status',
            label: toText(text(fieldLabelKey(entity, definition.statusField ?? 'status', text, 'fields.status'))),
            options: definition.statuses.map((v) => ({
              value: v,
              label: toText(text(`options.${toText(v)}`)),
            })),
            value: status || null,
            onChange: (value: string | null) => setFilter('status', value),
          },
        ]
      : []),
    {
      key: 'ownerId',
      label: ownerLabel,
      options: people(users),
      value: ownerId || null,
      onChange: (value) => setFilter('ownerId', value),
      search: personSearch,
    },
    ...(entity === 'tasks'
      ? [
          {
            key: 'participantId',
            label: toText(text(fieldLabelKey(entity, 'internalParticipants', text))),
            options: people(users.filter((u) => !u.disabled)),
            value: participantId || null,
            onChange: (value: string | null) =>
              setFilter('participantId', value),
            search: personSearch,
          },
        ]
      : []),
    ...(entity === 'approvals'
      ? [
          {
            key: 'topic',
            label: toText(text(fieldLabelKey(entity, 'topic', text))),
            options: topicOptions.map((v) => ({
              value: v,
              label: toText(text(`options.${toText(v)}`)),
            })),
            value: topic || null,
            onChange: (value: string | null) => setFilter('topic', value),
          },
          {
            key: 'approverId',
            label: toText(text(fieldLabelKey(entity, 'approverId', text))),
            options: people(users.filter((u) => u.canApprove)),
            value: approverId || null,
            onChange: (value: string | null) => setFilter('approverId', value),
            search: personSearch,
          },
        ]
      : []),
    // Keep a removable chip for previously saved employment filters.
    ...(employed ? [{key:'employed',label:text(fieldLabelKey(entity, 'employed', text)),options:[],value:employed,
      valueLabel:text(employed==='true'?'yes':'no'),chipOnly:true,onChange:()=>setFilter('employed',null)}] : []),
    ...(hasField('source')
      ? [
          {
            key: 'source',
            label: toText(text(fieldLabelKey(entity, 'source', text))),
            options: sourceOptions.map((v) => ({
              value: v,
              label: toText(text(`options.${toText(v)}`, { defaultValue: v })),
            })),
            value: source || null,
            onChange: (value: string | null) => setFilter('source', value),
          },
        ]
      : []),
    ...[...filters.entries()].filter(([key]) =>
      key !== 'minimum' && key !== 'maximum' && key !== 'closeFrom' && key !== 'closeTo' && readable(key) && hasField(key)
    ).map(([key, value]) => ({
      key,
      label: text(fieldLabelKey(entity, key, text)),
      options: [],
      value,
      valueLabel: key === 'country' ? countryLabel(value) : text('options.' + value, {defaultValue: value}),
      onChange: () => setFilter(key, null),
      chipOnly: true,
    })),
  ];
  const toolbar = (
    <>
      <CrmProfileSelect profiles={meta?.recordProfiles} />
      {/* The calendar's month, left of the view switch: its own stepper
          rather than <input type="month">, whose native control speaks the
          browser's language, not the app's. On a phone the calendar card
          carries its own. */}
      {entity === 'tasks' && view === 'calendar' && (
        <div className='hidden items-center gap-1 lg:flex'>
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={text('previousMonth')}
            onClick={() => setMonth(shiftMonth(month, -1))}
          >
            <ChevronLeft />
          </Button>
          {/* The month opens a picker of months, this month among them. */}
          <MonthPicker
            month={month}
            current={today.slice(0, 7)}
            title={monthTitle}
            onChange={setMonth}
          />
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={text('nextMonth')}
            onClick={() => setMonth(shiftMonth(month, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
      {/* Whose records: everyone's or the ones I own, and the tasks I take
          part in or the approvals I ask for or decide, for every view alike. */}
      {scopes[entity] && (
        <Tabs
          value={whose}
          onValueChange={(next) => {
            updateParams((params) => {
              params.delete('page');
              if (next === 'mine') params.delete('ownerId');
              params.set('scope', String(next));
            });
          }}
        >
          <TabsList aria-label={text('listScope')}>
            {scopes[entity].map((value) => (
              <TabsTrigger key={value} value={value}>
                {text(
                  value === 'all'
                    ? 'team'
                    : value === 'pool'
                      ? 'pool.tab'
                      : value,
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {/* A switch with one position says nothing: an object with only the
          list (contacts, approvals) shows none. */}
      {!directoryPage && views.length > 1 && (
        // The same segmented control as the task list's tabs, icons alone,
        // each named for screen readers and on hover.
        <Tabs
          value={view === 'list' && cardLayout ? 'board' : view}
          onValueChange={(next) => {
            updateParams((params) => {
              params.set('view', String(next));
              params.delete('page');
            });
          }}
        >
          <TabsList>
            {views.map(([name, Icon]) => (
              <TabsTrigger
                key={name}
                value={name}
                className='px-2'
                aria-label={text(name)}
                title={text(name)}
              >
                <Icon />
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {/* Retry a list or month that failed, or clear filters that leave
          nothing; the task list and the board's columns offer their own. */}
      {feedbackQuery && (
        <ListFeedbackActions
          state={feedbackQuery.state}
          onClear={clearFilters}
          onRetry={() => void feedbackQuery.query.refetch()}
          busy={feedbackQuery.query.isFetching}
        />
      )}
      {/* Tasks are not imported or exported. */}
      {entity !== 'tasks' && (
        <div className='flex gap-2'>
          {writable && (
            <Button
              variant='ghost'
              size='icon'
              aria-label={text('import')}
              title={text('import')}
              onClick={() => setImporting(true)}
            >
              <Upload />
            </Button>
          )}
          {/* Export is a manager's action; the server refuses it otherwise. */}
          {meta?.export && (
            <Button
              variant='ghost'
              size='icon'
              aria-label={text('export')}
              title={text('export')}
              onClick={() => {
                exportRequest.current?.abort();
                const request = new AbortController();
                exportRequest.current = request;
                void (async () => {
                  try {
                    const response = await api<{ data: CrmRecord[] }>(
                      `${toText(entity)}/export?${listParams.toString()}`,
                      'GET', undefined, undefined, request.signal,
                    );
                    if (request.signal.aborted) return;
                    downloadCsv(
                      `${toText(entity)}.csv`,
                      definition?.fields
                        .map((f) => f.key)
                        .filter(
                          (key) =>
                            read &&
                            (read.fields === '*' || read.fields.includes(key)),
                        ) ?? [],
                      response.data,
                    );
                  } catch (e) {
                    if (!request.signal.aborted) setError(e);
                  }
                })();
              }}
            >
              <Download />
            </Button>
          )}
        </div>
      )}
    </>
  );
  const workspaceViews: [string, string, typeof LayoutList][] = [
    ['overview','deskOverview', LayoutDashboard], ['history','historyTab',History],
    ...views.map(([key, Icon]): [string,string,typeof LayoutList] => [key,key,Icon]),
  ];
  const valueFields=[
    ...selectableColumns.filter(field=>!virtualFields.includes(field)&&readable(field)&&hasField(field)
      &&(field!=='companyId'||relations.some(([k])=>k===field))
      &&(field!=='name'||['companies','contacts'].includes(entity))
      &&!(field==='status'&&entity==='tasks')),
    ...(directory&&entity==='contacts'?['reach','level','age','sector','region','continent']:directory&&entity==='companies'?['reach','region','continent','age']:[])
  ];
  const valueMenus=valueFields.length?<div className="desk-board-filters">{valueFields.map(field=>
    <RecordValueFilter key={field} entity={entity} params={listParams} field={field}
      label={columnLabel(field)}
      value={sets[field]??[param(field==='stage'?'status':field)].filter(Boolean)} onChange={v=>changeSet(field,v)}
      getValues={virtualFields.includes(field)&&directory?id=>facetValues(directory,entity,id,field):undefined}/>
  )}</div>:null;
  const displayedCount = (view === 'list' && entity !== 'tasks' || directoryPage ? query.data?.meta.total : undefined) ?? workspaceTotal;
  return (
    <CrmFrame
      // The board takes the viewport height with each column scrolling on
      // its own, so its horizontal scrollbar stays in view at the bottom
      // rather than below a page-long column.
      fill={view === 'board'}
      workspaceToolbar
      workspaceCount={displayedCount}
      title={
        displayedCount !== undefined ? (
          <>
            {text(`entities.${toText(entity)}`)}
            <span className='ml-2 align-middle text-base font-normal text-muted-foreground tabular-nums'>
              {toText(displayedCount)}
            </span>
          </>
        ) : (
          text(`entities.${toText(entity)}`)
        )
      }
      // No line under the heading: the menu and the records say what the page holds.
      actions={
        <>
          <ReportReturnLink />
          {toolbar}
          {meta?.settingsAccess && entity === 'companies' && <Workplace place="companies" />}
          {meta?.settingsAccess && entity === 'tasks' && view === 'calendar' && <Workplace place="calendar" />}
          {entity==='contacts' && view==='list' && panel!=='history' && !awaitingMetric && !query.isError && !query.isPlaceholderData && !!query.data?.data.length && (
            <OfficeRecipientEntry entry="crm" contactIds={query.data.data.map(row=>row.id)} />
          )}
          {(filtering||activeMetric)&&<Button size="sm" variant="ghost" aria-label={text('desk_reset')} title={text('desk_reset')} onClick={clearFilters}><RotateCcw/></Button>}
          {workRules[entity] && !awaitingMetric && definition?.statusField && readable(definition.statusField) &&
            <WorkInsights entity={entity} params={listParams} readable={readable}
              rows={view==='calendar'?[...byDay].filter(([day])=>day.startsWith(month+'-')).flatMap(([,items])=>items):undefined}
              focus={workFocus} onFocusChange={value=>{
                const next=new URLSearchParams(searchParams);
                if(value){next.set('workFocus',value);next.set('focusPage',param('page')||'1');next.delete('page')}
                else{next.delete('workFocus');next.set('page',param('focusPage')||'1');next.delete('focusPage')}
                void navigate({pathname:'/'+entity,search:next.toString()});
              }}/>}
          {/* The filters, then the primary action on the right. The keyword
              is a filter of this list, apart from the global search (⌘K). */}
          {meta?.userId && entity !== 'approvals' && (
            <ViewOptions valueMenus={valueMenus} key={JSON.stringify([entity, meta.userId])} user={meta.userId}
              entity={entity} columns={columns} available={available}
              relations={relations} params={searchParams} update={updateParams}
              fields={definition.fields.filter(field => readable(field.key))}
              canPlan={Boolean(meta.permissions.tasks?.read)} options={meta.settings.options} count={filters.size-(filters.has('columnSets')?1:0)} />
          )}
          <FilterMenu
            dimensions={filterDimensions}
            keyword={{
              applied: search,
              inputProps: keywordInput,
              onClear: () => clear(),
              placeholder: toText(
                text('filterIn', { list: text(`entities.${toText(entity)}`) }),
              ),
            }}
            onClear={clearFilters}
            slashOpens
          />
          {newButton}
        </>
      }
      // No list page carries the generic assistant button: the global entry
      // and the record pages' own shortcuts cover it.
    >
      {directoryPage && <div className='office-crm-list-navigation desk-nav-row'>
        {activeMetric&&<Button variant="outline" aria-label={text('back')} onClick={()=>void navigate(-1)}><ArrowLeft/>{text('back')}</Button>}
        <TabRow label={text('entities.'+entity)} selected={panel} tabCount={workspaceViews.length}>
        {workspaceViews.map(([key,label,Icon]) => <Button type='button' key={key} variant='ghost' role='tab'
          aria-selected={panel===key} tabIndex={panel===key?0:-1} className={tabClass(panel===key)}
          onClick={()=>updateParams(next=>{
            next.set('view',key==='board'?'board':'list');
            if(key==='overview'||key==='board') next.delete('panel'); else next.set('panel',key);
            if(key==='board'||view==='board') next.delete('page');
          })}><Icon className='size-4'/>{text(label)}</Button>)}
      </TabRow>
      {meta.demometalDirectory && entity!=='leads' && <Button variant='outline' type='button' aria-label={text('deskProspecting')} title={text('deskProspecting')} onClick={()=>void navigate('/kaltakquise')}><span className='hidden sm:inline'>{text('deskProspecting')}</span><ArrowUpRight/></Button>}
      </div>}
      <ErrorNotice entity={entity} error={error} />
      {directoryPage && panel!=='history' && query.data && !awaitingMetric && (directory||entity==='leads') &&
        <DirectoryTotals onSegment={(key,value)=>changeSet(key,[value])} focus={sets.insight?.[0]} onFocusChange={value=>{
          const next=new URLSearchParams(searchParams);
          updateSet(next,'insight',value?[value]:[]);
          if(value){next.set('focusPage',param('page')||'1');next.delete('page');}
          else {if(param('focusPage')&&param('focusPage')!=='1')next.set('page',param('focusPage'));else next.delete('page');next.delete('focusPage');}
          void navigate({pathname:'/'+entity,search:next.toString()});
        }} entity={entity} directory={entity==='leads'?undefined:directory}
          rows={query.data.data} params={listParams} total={query.data.meta.total} scoped={narrowed}/>}
      {entity === 'tasks' && view === 'list' ? (
        // Tasks read as a to-do list, not a table; the records they concern
        // open in a drawer over it.
        <DrawerHost>
          <TaskList
            params={params}
            status={status}
            filtered={narrowed}
            onClear={clearFilters}
            cardLayout={cardLayout}
          />
        </DrawerHost>
      ) : view === 'list' ? (
        // Its rows, or in their place the list's feedback (loading, nothing
        // yet, no results, denied, failed), the create button staying in the
        // header.
        <CrmListFeedback state={listState} empty={text('emptyDescription')}>
          {query.data && (
            <>
              {directoryPage && panel==='history' ? <DirectoryHistory key={path} entity={entity} rows={query.data.data}
                titles={query.data.meta.titles} zone={calendarTimeZone} demometal={Boolean(meta.demometalDirectory)}
                scoped={narrowed} params={listParams} total={query.data.meta.total}/> : <>
              {/* A list's table in the template's frame, as the task list's is;
                the records its rows link to open in a drawer over it. */}
              <DrawerHost>
                {entity === 'approvals' && cardLayout ? approvalCards(query.data) : (
                <>
                {directoryQuery.isError && <p role="alert" className="p-2 text-sm text-destructive">DEMOMETAL-Daten konnten nicht geladen werden. <Button variant="ghost" onClick={()=>void directoryQuery.refetch()}>Erneut laden</Button></p>}
                <div className='office-crm-list-table min-w-0 rounded-lg border' role='region' aria-label={text(`entities.${entity}`)} tabIndex={0}>
                  <Table className={entity === 'contacts' ? 'desk-table ai-office-contacts-table' : 'desk-table'}>
                    {/* A quiet header: small muted words on the hover grey. */}
                    <TableHeader>
                      <TableRow className='border-border hover:bg-transparent'>
                        {tableColumns.map((key) => {
                          if(key==='demometalProfile')return <TableHead className={HEAD} key={key}>{text(fieldLabelKey('companies','website',text,'desk_website'))}</TableHead>;
                          const special=['age','region','level','sector'].includes(key)?key:key==='demometalContacts'||key==='email'&&entity==='contacts'&&meta.demometalDirectory?'reach':null;
                          if(special)return <TableHead className={HEAD} key={key}>{columnLabel(special)} {special==='region'&&directory&&<RecordValueFilter entity={entity} params={listParams} field="continent" label={text('desk_continent')} value={sets.continent??[]} getValues={id=>facetValues(directory,entity,id,'continent')} onChange={values=>changeSet('continent',values)}/>} {directory&&<RecordValueFilter entity={entity} params={listParams} field={special} label={columnLabel(special)} value={sets[special]??[]} getValues={id=>facetValues(directory,entity,id,special)} onChange={values=>changeSet(special,values)}/>}</TableHead>;
                          const title =
                            key === 'name' && entity === 'leads'
                              ? text(fieldLabelKey('leads', 'name', text, 'leadTitle'))
                              : text(fieldLabelKey(entity, toText(key), text));
                          return (
                            <SortableHead
                              className={`${HEAD} ${columnWidth(key)}`}
                              key={key}
                              title={title}
                              direction={sort && sort.key === key ? sort.direction : false}
                              onClick={() => sortBy(key)}
                              filter={readable(key) && selectableColumns.includes(key) && (key!=='companyId'||relations.some(([k])=>k===key)) && (key!=='name'||entity==='companies'||entity==='contacts') ? (
                                <RecordValueFilter entity={entity} params={listParams} field={key} label={toText(title)}
                                  value={sets[key]??[param(key==='stage'?'status':key)].filter(Boolean)} onChange={values=>changeSet(key,values)}/>
                              ) : readable(key) ? (
                                <ColumnFilter
                                  label={toText(title)}
                                  field={definition.fields.find((field) => field.key === key)}
                                  dimension={filterDimensions.find((dimension) => dimension.key === key && !dimension.chipOnly)}
                                  relation={relations.find(([field]) => field === key)?.[1]}
                                  values={meta.settings.options}
                                  value={param(key)}
                                  country={param('country')}
                                  onChange={(value) => setFilter(key, value || null)}
                                />
                              ) : undefined}
                            />
                          );
                        })}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {query.data.data.map((record) => (
                        <Fragment key={record.id}>
                          {/* Ruled as the card is framed. */}
                          {/* Its empty space opens the record too. */}
                          <TableRow
                            className='cursor-pointer border-border'
                            onClick={openOnRowClick(
                              `/${entity}/${toText(record.id)}`,
                              (path) => void navigate(path),
                            )}
                          >
                            {tableColumns.map((key) => key==='age'?<TableCell key={key}><MailScale directory={directory} entity={entity} id={record.id}/></TableCell>:['level','region','sector'].includes(key)?<TableCell key={key}>{directory&&<ProfileMark field={key} value={facetValues(directory,entity,record.id,key)[0]}/>}</TableCell>:key==='demometalProfile'||key==='demometalContacts' ? (
                              <TableCell key={key} className="demometal-company-cell">
                                {directoryQuery.isPending?'Laden …':!directory?.companies[record.id]?'—':
                                  key==='demometalProfile'?<CompanyInfo company={directory.companies[record.id]} compact/>:
                                  <CompanyPeople directory={directory} id={record.id}/>}
                              </TableCell>
                            ):(
                              <TableCell
                                // Every value, the name included, is cut with an
                                // ellipsis, so a cell never runs over the next one,
                                // which on a phone put two columns' text on top of
                                // each other.
                                className={`max-w-72 ${key === 'name' || key === 'companyId' ? 'whitespace-normal wrap-anywhere' : 'truncate'} ${columnWidth(key)}`}
                                key={key}
                              >
                                {key === 'name' ? (
                                  <span className='flex min-w-0 flex-col items-start gap-1'>
                                    {/* The row's own record: its page, outside
                                    the drawer the records it links to open
                                    in. */}
                                    <RecordDrawerContext.Provider
                                      value={undefined}
                                    >
                                      <RecordLink
                                        lines={2}
                                        entity={entity}
                                        record={{
                                          id: record.id,
                                          // A contact's company is its own column
                                          // here, so the link is the bare name.
                                          name:
                                            entity === 'contacts'
                                              ? toText(record.name)
                                              : recordTitle(
                                                  entity,
                                                  record,
                                                  lookup,
                                                ),
                                        }}
                                      />
                                    </RecordDrawerContext.Provider>
                                    {/* Under the name: the AI at work on the
                                  row, or its suggestion waiting, as on
                                  the board. */}
                                    <AiRowMark
                                      state={
                                        query.data.meta.ai?.[toText(record.id)]
                                      }
                                      review={entity === 'approvals'}
                                    />
                                  </span>
                                ) : (entity==='contacts'||entity==='companies') && key==='email' ? (
                                  entity==='contacts'&&directory?.contacts[record.id]?<ContactReach person={directory.contacts[record.id]} directory={directory} id={record.id}/>:<ReachTags tags={[record.email?'mailPresent':'mailMissing']}/>
                                ) : entity==='contacts' && key==='phone'?<ReachTags tags={[record.phone?'phonePresent':'phoneMissing']}/>:entity==='contacts' && (key==='companyId'&&(record.employed===false||record.employed===0)) ? (
                                  null
                                ) : entity === 'approvals' &&
                                  key === 'topic' ? (
                                  record[key] ? (
                                    <KindTag value={record[key]} />
                                  ) : (
                                    '—'
                                  )
                                ) : key === 'status' &&
                                  entity === 'approvals' &&
                                  record.status === 'pending' &&
                                  record.approverId === meta?.userId ? (
                                  // The reader's own queue, marked as on the page.
                                  <span className='flex flex-wrap items-center gap-2'>
                                    <Status value={record.status} />
                                    <StatusBadge tone='info'>
                                      {text('yourDecision')}
                                    </StatusBadge>
                                  </span>
                                ) : key === 'ownerId' &&
                                  entity === 'leads' &&
                                  inPool(record) ? (
                                  // No owner, and the claim.
                                  <span className='flex items-center gap-2'>
                                    <span className='text-muted-foreground'>
                                      {text('pool.unassigned')}
                                    </span>
                                    {canClaim(meta) && (
                                      <ClaimButton
                                        leadId={toText(record.id)}
                                        size='xs'
                                      />
                                    )}
                                  </span>
                                ) : (
                                  <Value
                                    record={record}
                                    field={
                                      definition.fields.find(
                                        (f) => f.key === key,
                                      ) ?? {
                                        key,
                                      }
                                    }
                                    lookup={lookup}
                                    wrap={key === 'companyId'}
                                  />
                                )}
                              </TableCell>
                            ))}
                          </TableRow>
                        </Fragment>
                      ))}
                    </TableBody>
                  </Table>
                </div></>
                )}
              </DrawerHost>
              </>}
              {!(directoryPage && panel==='history' && meta.demometalDirectory && entity!=='leads') && <div className='office-crm-list-pagination flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground'>
                <span>
                  {text('page', {
                    page,
                    pages: Math.max(
                      1,
                      Math.ceil(query.data.meta.total / PAGE_SIZE),
                    ),
                  })}
                </span>
                <div className='flex gap-2'>
                  <Button
                    variant='outline'
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                  >
                    {text('previous')}
                  </Button>
                  <Button
                    variant='outline'
                    disabled={page * PAGE_SIZE >= query.data.meta.total}
                    onClick={() => setPage(page + 1)}
                  >
                    {text('next')}
                  </Button>
                </div>
              </div>}
            </>
          )}
        </CrmListFeedback>
      ) : view === 'board' ? (
        // Moved sideways by its bar, which always shows (scroll-shown), or
        // by holding its empty space and dragging (useDragPan), as a mouse
        // without a sideways wheel needs on a board wider than the page.
        // The records its cards link to open in a drawer over it.
        <DrawerHost>
          <div
            className='ai-office-record-board scroll-shown -mx-1 -mt-1 flex min-h-0 flex-1 cursor-grab gap-2 overflow-x-auto px-1 pt-1 pb-2 data-[panning]:cursor-grabbing data-[panning]:select-none'
            {...boardPan}
            onPointerCancel={boardPan.onPointerUp}
          >
            {(status ? [status] : definition.statuses).map((stage) => (
              <BoardColumn
                key={stage}
                entity={entity}
                stage={stage}
                params={columnParams}
                droppable={Boolean(!status && boardDrag && stage !== 'converted' && boardDrag[definition.statusField!] !== stage && canMoveBoardRecord(boardDrag))}
                onDrop={(id) => {
                  const dragged = boardDrag;
                  setBoardDrag(undefined);
                  // The card is about to be re-rendered in another column, so
                  // its own dragend never reaches the element that started the
                  // drag; the drop is where the dimming ends.
                  setDragging(undefined);
                  if (
                    !dragged || toText(dragged.id) !== id ||
                    dragged.status === 'converted' || stage === 'converted' ||
                    dragged[definition.statusField!] === stage ||
                    !canMoveBoardRecord(dragged)
                  )
                    return;
                  // Dragging is the whole gesture: the status changes on drop.
                  // A closing status that must carry a reason asks for it first.
                  if (reasonFor(entity, stage))
                    setInvalidating({ record: dragged, stage });
                  else void move(dragged, { [definition.statusField!]: stage });
                }}
                renderCard={(record, titles, ai) => (
                  <Card
                    key={record.id}
                    // Framed as the UI Library kanban's card: rounded-lg, a
                    // faint ring and the lightest shadow, its spacing 3 units;
                    // under the pointer it lifts as the template's cards do, on
                    // the hover grey with a firmer shadow, and its empty space
                    // opens the record as a list row's does.
                    className={`relative cursor-pointer gap-0 rounded-lg shadow-xs ring-1 ring-foreground/5 dark:ring-border [--card-spacing:--spacing(2)] transition-[opacity,translate,box-shadow,background-color] duration-700 hover:-translate-y-0.5 hover:bg-hover hover:shadow-md hover:duration-150 motion-reduce:hover:translate-y-0 ${toText(
                      dragging === record.id ? 'opacity-40' : '',
                    )} ${toText(
                      landed === record.id
                        ? 'bg-primary/15 ring-2 ring-primary/60'
                        : '',
                    )} ${toText(
                      canMoveBoardRecord(record)
                        ? 'active:cursor-grabbing'
                        : '',
                    )}`}
                    data-board-card=''
                    onClick={openOnRowClick(
                      `/${entity}/${toText(record.id)}`,
                      (path) => void navigate(path),
                    )}
                    draggable={canMoveBoardRecord(record)}
                    onDragEnd={() => { setDragging(undefined); setBoardDrag(undefined); }}
                    // The card carries what the drop needs, since the target
                    // column does not hold the source column's records.
                    onDragStart={(e) => {
                      if (!canMoveBoardRecord(record)) { e.preventDefault(); return; }
                      e.dataTransfer.effectAllowed = 'move';
                      setDragging(toText(record.id));
                      setBoardDrag(record);
                      e.dataTransfer.setData('application/x-ai-office-record', toText(record.id));
                      e.dataTransfer.setData('text/plain', toText(record.name));
                    }}
                  >
                    {moveError?.id===record.id && <div className='desk-card-error' onClick={e=>e.stopPropagation()}>
                      <ErrorNotice entity={entity} error={moveError.cause}/>
                      <Button type='button' size='icon-sm' variant='ghost' aria-label={text('close')} onClick={()=>setMoveError(undefined)}><CloseNotice/></Button>
                    </div>}
                    {/* A pooled lead: a thick bar in the primary along
                      the card's top, so the column shows at a glance which
                      of its leads nobody has. */}
                    {entity === 'leads' && inPool(record) && (
                      <span
                        aria-hidden
                        className='absolute inset-x-0 top-0 h-[2.5px] bg-primary'
                      />
                    )}
                    {canMoveBoardRecord(record) && (
                      <span draggable aria-hidden className='ai-office-drag-handle absolute end-2 top-2' title={text('board')}>
                        <Hand className='size-4' />
                      </span>
                    )}
                    <CardContent className='space-y-1 px-3'>
                      <div data-ai-office-board-title=''>
                        <RecordDrawerContext.Provider value={undefined}>
                          <RecordLink entity={entity} record={{ id: record.id, name: recordTitle(entity, record, titles) }} lines={2} />
                        </RecordDrawerContext.Provider>
                      </div>
                      <AiStateTag state={ai} work='followUp' />
                      {boardFields(record, titles)}
                    </CardContent>
                  </Card>
                )}
              />
            ))}
          </div>
        </DrawerHost>
      ) : calendarState !== 'empty' &&
        calendarState !== 'no-results' &&
        !listStateShowsData(calendarState) ? (
        // A month not read yet, or refused: its feedback in place of the
        // grid. An empty month is still a month, so it keeps its grid.
        <CrmListFeedback state={calendarState} />
      ) : (
        <section className='space-y-4'>
          {calendarState === 'refresh-failed' && (
            <CrmListFeedback state={calendarState} />
          )}
          {/* The month grid needs about 110px a day, which a phone or a tablet
              beside the sidebar does not have: below 1024px the month is a
              grid of dates, and the tasks of the date picked show under
              it. */}
          <div className='space-y-4 lg:hidden'>
            <div
              className='rounded-xl border border-border bg-card p-3 shadow-xs'
              // A sideways swipe turns the month, the way a phone's own
              // calendar does.
              onTouchStart={(event) => {
                swipeStartRef.current = event.touches[0]?.clientX;
              }}
              onTouchEnd={(event) => {
                const from = swipeStartRef.current;
                const to = event.changedTouches[0]?.clientX;
                swipeStartRef.current = undefined;
                if (from === undefined || to === undefined) return;
                if (Math.abs(to - from) > 60)
                  setMonth(shiftMonth(month, to < from ? 1 : -1));
              }}
            >
              <div className='mb-2 flex items-center gap-1 px-1'>
                <span className='flex-1 text-base font-semibold tabular-nums'>
                  {monthTitle}
                </span>
                {!today.startsWith(month) && (
                  <Button
                    variant='ghost'
                    size='sm'
                    className='h-7 text-xs'
                    onClick={() => pickCalendarDay(today)}
                  >
                    {text('todayButton')}
                  </Button>
                )}
                <Button
                  variant='ghost'
                  size='icon-sm'
                  aria-label={text('previousMonth')}
                  onClick={() => setMonth(shiftMonth(month, -1))}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant='ghost'
                  size='icon-sm'
                  aria-label={text('nextMonth')}
                  onClick={() => setMonth(shiftMonth(month, 1))}
                >
                  <ChevronRight />
                </Button>
              </div>
              <div className='grid grid-cols-7 text-center'>
                {week.days.map((i) => (
                  <div
                    key={`weekday-${String(i)}`}
                    className={`pb-1 text-xs font-medium ${toText(
                      i === 0 || i === 6
                        ? 'text-muted-foreground/60'
                        : 'text-muted-foreground',
                    )}`}
                  >
                    {new Intl.DateTimeFormat(language, {
                      weekday: 'narrow',
                      timeZone: 'UTC',
                    }).format(new Date(Date.UTC(2026, 8, 6 + i)))}
                  </div>
                ))}
                {calendarWeeks.map(({ day, inMonth }) => {
                  const count = inMonth ? (byDay.get(day)?.length ?? 0) : 0;
                  const isToday = day === today;
                  const picked = inMonth && day === shownDay;
                  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
                  const quiet =
                    !picked &&
                    !isToday &&
                    (day < today || weekday === 0 || weekday === 6);
                  return (
                    <Button
                      key={day}
                      variant='ghost'
                      aria-pressed={picked}
                      aria-current={isToday ? 'date' : undefined}
                      aria-label={`${day}${count ? ` · ${String(count)}` : ''}`}
                      className='h-12 flex-col gap-0.5 p-0 hover:bg-transparent'
                      onClick={() => pickCalendarDay(day)}
                    >
                      <span
                        className={`flex size-9 items-center justify-center rounded-full text-sm tabular-nums transition-colors ${toText(
                          picked
                            ? 'bg-primary font-semibold text-primary-foreground'
                            : isToday
                              ? 'font-semibold text-foreground ring-1 ring-foreground/40'
                              : !inMonth
                                ? 'text-muted-foreground/35'
                                : quiet
                                  ? 'text-muted-foreground'
                                  : 'text-foreground',
                        )}`}
                      >
                        {Number(day.slice(8))}
                      </span>
                      {/* Up to three dots for how busy the day is, kept in
                          place on days without, so the rows stay level. */}
                      <span aria-hidden className='flex h-1 gap-0.5'>
                        {Array.from({ length: Math.min(count, 3) }, (_, i) => (
                          <span
                            key={i}
                            className={`size-1 rounded-full ${toText(
                              'bg-primary/50',
                            )}`}
                          />
                        ))}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className='space-y-2'>
              <h2 className='flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1 px-1 text-sm font-medium'>
                <time dateTime={shownDay} className='min-w-0 wrap-anywhere'>
                  {new Intl.DateTimeFormat(language, {
                    dateStyle: 'full',
                    timeZone: 'UTC',
                  }).format(new Date(`${shownDay}T00:00:00Z`))}
                </time>
                {(byDay.get(shownDay) ?? []).length > 0 && (
                  <span className='text-xs font-normal text-muted-foreground'>
                    {text('dayTotal', {
                      count: (byDay.get(shownDay) ?? []).length,
                    })}
                  </span>
                )}
              </h2>
              {(byDay.get(shownDay) ?? []).length ? (
                (byDay.get(shownDay) ?? []).map((r) => calendarCard(r, true))
              ) : (
                <p className='rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground'>
                  {text('noTasksOnDay')}
                </p>
              )}
            </div>
          </div>
          <div className='hidden gap-px overflow-hidden rounded-xl border border-border bg-border shadow-xs lg:grid lg:grid-cols-7'>
            {week.days.map((i) => (
              // The weekdays as a list's header reads: small muted words on
              // the hover grey.
              <div
                key={i + 1}
                className='hidden bg-hover px-3 py-2 text-sm font-medium text-muted-foreground lg:block'
              >
                {new Intl.DateTimeFormat(language, {
                  weekday: 'short',
                  timeZone: 'UTC',
                }).format(new Date(Date.UTC(2026, 8, 6 + i)))}
              </div>
            ))}
            {Array.from(
              { length: week.leading },
              (_, i) => (
                <div
                  key={i + 100}
                  aria-hidden
                  className='hidden bg-muted lg:block'
                />
              ),
            )}
            {Array.from(
              {
                length: new Date(
                  Number(month.slice(0, 4)),
                  Number(month.slice(5)),
                  0,
                ).getDate(),
              },
              (_, i) => {
                const day = `${toText(month)}-${toText(toText(i + 1).padStart(2, '0'))}`;
                const items = byDay.get(day) ?? [];
                const isToday = day === today;
                return (
                  <div
                    key={day}
                    className='min-h-36 space-y-2 bg-card p-3'
                    aria-current={isToday ? 'date' : undefined}
                  >
                    {/* Today is the date on a small dark pill, as calendars
                        mark it; the cell itself stays as every other. */}
                    <p
                      className={`flex text-sm font-medium ${toText(
                        isToday ? '' : 'text-muted-foreground',
                      )}`}
                    >
                      <span
                        className={
                          isToday
                            ? 'rounded-full bg-primary px-2 text-primary-foreground'
                            : ''
                        }
                      >
                        {new Intl.DateTimeFormat(language, {
                          month: 'numeric',
                          day: 'numeric',
                          timeZone: 'UTC',
                        }).format(new Date(`${day}T00:00:00Z`))}
                      </span>
                    </p>
                    {/* A cell shows a handful; a busy day reveals the rest
                        on demand rather than stretching the whole row. */}
                    {(expandedDays.has(day)
                      ? items
                      : items.slice(0, CALENDAR_DAY_LIMIT)
                    ).map((r) => calendarCard(r))}
                    {!expandedDays.has(day) &&
                      items.length > CALENDAR_DAY_LIMIT && (
                        <Button
                          variant='ghost'
                          size='sm'
                          className='h-7 w-full text-xs'
                          onClick={() =>
                            updateParams((next) => {
                              if (!next.getAll('expandedDay').includes(day)) next.append('expandedDay', day);
                            })
                          }
                        >
                          {text('loadMore')}
                          <span className='ml-1 tabular-nums text-muted-foreground'>
                            {items.length - CALENDAR_DAY_LIMIT}
                          </span>
                        </Button>
                      )}
                  </div>
                );
              },
            )}
          </div>
        </section>
      )}
      {capturing && entity === 'opportunities' && (
        <OpportunityCaptureDialog
          draft={draft}
          onDraft={setDraft}
          onClose={() => {
            setCapturing(false);
            setDraft('');
          }}
          onForm={() => {
            setCapturing(false);
            setForm({ input: {} });
          }}
        />
      )}
      {capturing && entity === 'companies' && (
        <CompanyCaptureDialog
          draft={companyDraft}
          onDraft={setCompanyDraft}
          onClose={() => {
            setCapturing(false);
            setCompanyDraft({ name: '', note: '' });
          }}
          onForm={() => {
            setCapturing(false);
            // The name typed carries over into the form.
            setForm({
              input: companyDraft.name.trim()
                ? { name: companyDraft.name.trim() }
                : {},
            });
          }}
        />
      )}
      {capturing && entity === 'leads' && (
        <LeadCaptureDialog
          draft={draft}
          onDraft={setDraft}
          onClose={() => {
            setCapturing(false);
            setDraft('');
          }}
          onForm={() => {
            setCapturing(false);
            setForm({ input: {} });
          }}
        />
      )}
      {form && (
        <RecordForm
          entity={entity}
          initial={form.input}
          id={form.id}
          titles={lookup}
          tabs={
            (entity === 'leads' ||
              entity === 'opportunities' ||
              entity === 'companies') &&
            !form.id &&
            captureOffered ? (
              <CaptureTabs
                current='form'
                onSwitch={() => {
                  setForm(undefined);
                  setCapturing(true);
                }}
              />
            ) : undefined
          }
          onClose={() => {
            setForm(undefined);
            setDraft('');
            setCompanyDraft({ name: '', note: '' });
            // The form is mounted without a DialogTrigger. Restore the list
            // action after the portal releases its focus trap.
            requestAnimationFrame(() =>
              newRecordButton.current?.focus({ preventScroll: true }),
            );
          }}
          andThen={
            entity === 'approvals'
              ? {
                  label: text('saveAndSubmit'),
                  run: async (r) => {
                    await api(`approvals/${toText(r.id)}/submit`, 'POST', {
                      comment: '',
                    });
                  },
                }
              : undefined
          }
        />
      )}
      {importing && (
        <ImportDialog entity={entity} onClose={() => setImporting(false)} />
      )}
      {invalidating && definition && (
        <ReasonDialog
          entity={entity}
          stage={invalidating.stage}
          title={recordTitle(entity, invalidating.record, lookup)}
          busy={moving}
          onCancel={() => setInvalidating(undefined)}
          onConfirm={(reasons) =>
            void move(invalidating.record, {
              [definition.statusField!]: invalidating.stage,
              ...reasons,
            })
          }
        />
      )}
    </CrmFrame>
  );
}

// One board column, paging its own status through the list endpoint so the
// board never loads every record. The header count is the server's total for
// the column's filter, not the number of cards loaded so far.
function BoardColumn({
  entity,
  stage,
  params,
  droppable,
  onDrop,
  renderCard,
}: {
  entity: Entity;
  stage: string;
  params: URLSearchParams;
  droppable: boolean;
  onDrop: (id: string) => void;
  renderCard: (
    record: CrmRecord,
    titles: Record<string, string>,
    ai: 'running' | 'pending' | undefined,
  ) => ReactElement;
}): ReactElement {
  const api = useCrmApi();
  const scopeKey = useCrmScopeKey();
  const base = new URLSearchParams(params);
  base.set('status', stage);
  base.set('pageSize', String(PAGE_SIZE));
  // Most recently touched first: a card dropped here was just touched, so
  // it stays at the top where it landed, and a column reads as recent work.
  if (!base.has('orderBy')) base.set('orderBy', '-updatedAt');
  const query = useInfiniteQuery({
    queryKey: [...scopeKey, `${toText(entity)}/board`, stage, base.toString()],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams(base);
      p.set('page', String(pageParam));
      return api<ListData>(`${toText(entity)}?${p.toString()}`);
    },
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.meta.page * last.meta.pageSize < last.meta.total
        ? last.meta.page + 1
        : undefined,
    // While the AI works on a card here, look again every few seconds.
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) =>
        Object.values(p.meta.ai ?? {}).includes('running'),
      )
        ? 5000
        : false,
  });
  const items = query.data?.pages.flatMap((p) => p.data) ?? [];
  const ai = (query.data?.pages ?? []).reduce<
    Record<string, 'running' | 'pending'>
  >((all, p) => ({ ...all, ...p.meta.ai }), {});
  const total = query.data?.pages[0]?.meta.total ?? 0;
  // The column's own read: loading, refused or failed it says so in place of
  // its cards, with a retry under the line; an empty column stays empty,
  // as a stage nothing has reached is part of the board.
  const state = queryListState(query, items.length, false);
  const titles = (query.data?.pages ?? []).reduce<Record<string, string>>(
    (all, p) => ({ ...all, ...p.meta.titles }),
    {},
  );
  // Whether a card is held over this column: counted, because entering a
  // child fires leave on the parent, and the highlight must not flicker.
  const [overCount, setOverCount] = useState(0);
  if (!droppable && overCount) setOverCount(0);
  const over = droppable && overCount > 0;
  return (
    // The columns share the board's width, so a wide screen shows the board
    // whole with roomier cards; each keeps at least its former width (the
    // board scrolls sideways when they do not fit) and at most 24rem. A
    // column has no border of its own, only its tint; a card held over it
    // marks it as a focused field is marked (as the UI Library kanban does),
    // a half-strength line of the ring colour and a faint halo, drawn as a
    // shadow so the column does not shift when it appears.
    // ui-component-exception: a focus-ring outline drawn as a shadow (two rings), so the column does not shift when it shows
    <section
      data-ai-office-board-column=''
      data-ai-office-group={stage}
      data-ai-office-drop-target={droppable ? 'true' : undefined}
      className={`flex max-w-[22rem] min-w-52 md:min-w-56 flex-1 basis-0 flex-col rounded-xl bg-muted/70 p-2 transition-shadow dark:bg-muted/40 dark:ring-1 dark:ring-border ${toText(
        over
          ? 'shadow-[0_0_0_1px_color-mix(in_oklch,var(--ring)_50%,transparent),0_0_0_3px_color-mix(in_oklch,var(--ring)_20%,transparent)]'
          : '',
      )}`}
      // A non-droppable column (converted, reached only through the
      // conversion flow) never calls preventDefault, so the cursor says no
      // before the user lets go instead of the drop silently doing nothing.
      onDragOver={
        droppable
          ? (e) => {
              if (!e.dataTransfer.types.includes('application/x-ai-office-record')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }
          : undefined
      }
      onDragEnter={droppable ? () => setOverCount((n) => n + 1) : undefined}
      onDragLeave={
        droppable ? () => setOverCount((n) => Math.max(0, n - 1)) : undefined
      }
      onDrop={(e) => {
        const id = e.dataTransfer.getData('application/x-ai-office-record');
        if (!droppable || !id) return;
        e.preventDefault();
        setOverCount(0);
        onDrop(id);
      }}
    >
      <div data-ai-office-group={stage} className='ai-office-group-head mb-2 flex min-h-8 shrink-0 items-center justify-between rounded-md px-2'>
        <Status value={stage} />
        <span className='text-sm tabular-nums text-muted-foreground'>
          {total}
        </span>
      </div>
      {/* The cards scroll inside the column; the padding keeps a landed
          card's ring from being clipped at the edges, and lets the last card
          scroll above the assistant's dock (pb-24). */}
      <div data-ai-office-board-cards='' className='min-h-0 flex-1 space-y-1.5 overflow-y-auto p-1 pb-24'>
        {state !== 'empty' && state !== 'ready' && (
          <div className='flex flex-col items-center gap-2'>
            <CrmListFeedback state={state} />
            <ListFeedbackActions
              state={state}
              onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}
              busy={query.isFetching}
            />
          </div>
        )}
        {listStateShowsData(state) &&
          items.map((record) =>
            renderCard(record, titles, ai[toText(record.id)]),
          )}
        <AutoLoadMore
          hasMore={Boolean(query.hasNextPage && !query.isError)}
          loading={query.isFetchingNextPage}
          onLoad={() => void query.fetchNextPage()}
        />
      </div>
    </section>
  );
}

// The AI's state on a list row: following the record up (or, on an
// approval, writing its review), or its suggestion waiting.
function AiRowMark({
  state,
  review,
}: {
  state: 'running' | 'pending' | undefined;
  review: boolean;
}): ReactElement | null {
  return (
    <AiStateTag
      state={state}
      work={review ? 'review' : 'followUp'}
      className='shrink-0'
    />
  );
}

