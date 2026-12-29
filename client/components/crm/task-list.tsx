import { RecordDrawerContext } from './record-drawer.js';
import { useNavigate } from 'react-router';
import { openOnRowClick } from './row-open.js';
import { AiStateTag } from './ai-state-tag.js';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  Ban,
  Building2,
  ChevronDown,
  Clock,
  Handshake,
  GripVertical as Hand,
  Radar,
  Users,
} from 'lucide-react';
import { Fragment, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Button } from '../ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog.js';
import { TaskAdoption } from './task-adoption.js';
import { TaskTimeField } from './task-time-field.js';
import { taskBoardCanEdit, taskBoardDropAllowed } from './board-transitions.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table.js';
import { Checkbox } from '../ui/checkbox.js';
import {
  dueText,
  toText,
  useCrmApi,
  useCrmScopeKey,
  fieldLabelKey,
  useCrmText,
  useMetadata,
  useRefresh,
  type CrmRecord,
  type ListData,
} from './api.js';
import { AutoLoadMore } from './auto-load.js';
import { ErrorNotice, RecordLink, Status } from './common.js';
import { CrmListFeedback, ListFeedbackActions } from './list-feedback.js';
import { queryListState, type ListState } from './list-state.js';
import { RecordOutcomeDialog } from './outcome.js';
import { DEFAULT_TIME_ZONE, taskBoardDate } from '../../../server/providers/crm/zone-time.js';

// The task list: on its page a table as the other list pages have
// (TaskTable), on a record's Tasks tab a card of rows (TaskCards); either
// way a box to tick, the task, and what it concerns, when it is and whose
// it is. Open tasks, soonest first and untimed last, and what is done or
// cancelled, latest first, are a tab each, the tabs left of the view switch
// (TaskTabs). With a status picked in the filters, only that status is
// listed, without tabs.

const PAGE_SIZE = 50;

type TaskPages = ReturnType<typeof useTaskPages>;

function useTaskPages(
  params: URLSearchParams,
  set: Record<string, string>,
  enabled = true,
): {
  rows: CrmRecord[];
  titles: Record<string, string>;
  // Each task whose AI preparation is being written or waits, for the
  // people doing it.
  ai: Record<string, 'running' | 'pending'>;
  total: number;
  loading: boolean;
  // The read as the list feedback reads it (list-state.ts), and its retry.
  state: ListState;
  retry: () => void;
  fetching: boolean;
  more: (() => void) | undefined;
  fetchingMore: boolean;
} {
  const api = useCrmApi();
  const scopeKey = useCrmScopeKey();
  const base = new URLSearchParams(params);
  for (const key of ['page', 'pageSize', 'status', 'orderBy']) base.delete(key);
  for (const [key, value] of Object.entries(set)) base.set(key, value);
  base.set('pageSize', String(PAGE_SIZE));
  const query = useInfiniteQuery({
    queryKey: [...scopeKey, 'tasks/list', base.toString()],
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams(base);
      p.set('page', String(pageParam));
      return api<ListData>(`tasks?${p.toString()}`, 'GET', undefined, undefined, signal);
    },
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.meta.page * last.meta.pageSize < last.meta.total
        ? last.meta.page + 1
        : undefined,
    enabled,
  });
  const pages = query.data?.pages ?? [];
  return {
    rows: pages.flatMap((p) => p.data),
    titles: pages.reduce<Record<string, string>>(
      (all, p) => ({ ...all, ...p.meta.titles }),
      {},
    ),
    ai: pages.reduce<Record<string, 'running' | 'pending'>>(
      (all, p) => ({ ...all, ...p.meta.ai }),
      {},
    ),
    total: pages[0]?.meta.total ?? 0,
    loading: query.isLoading,
    state: queryListState(
      query,
      pages.reduce((n, p) => n + p.data.length, 0),
      false,
    ),
    retry: () => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch()),
    fetching: query.isFetching,
    more: query.hasNextPage && !query.isError ? () => void query.fetchNextPage() : undefined,
    fetchingMore: query.isFetchingNextPage,
  };
}

// The open tasks and, unless a status is picked, the completed and
// cancelled ones.
function useTaskSets(
  params: URLSearchParams,
  status: string,
  sorted: boolean,
): { open: TaskPages; done: TaskPages } {
  const open = useTaskPages(params, {
    status: sorted ? status : status || 'open',
    orderBy: params.get('orderBy') || ((status || 'open') === 'open' ? 'dueAt' : '-updatedAt'),
  });
  const done = useTaskPages(
    params,
    { excludeStatus: 'open', orderBy: params.get('orderBy') || '-updatedAt' },
    !status && !sorted,
  );
  return { open, done };
}

export function TaskList({
  params,
  status,
  filtered,
  onClear,
  cardLayout = false,
}: {
  // The list's filters (search, owner, scope); status and paging are the
  // list's own.
  params: URLSearchParams;
  // A status picked in the filters, or '' for every task.
  status: string;
  // Whether the reader narrowed the list, and how to undo it: nothing left
  // then is "no results", with Clear filters.
  filtered: boolean;
  onClear: () => void;
  cardLayout?: boolean;
}): ReactElement {
  const { text } = useCrmText();
  const scope = useCrmScopeKey();
  // A chosen order spans all matches. Due bins still define the board.
  const sorted = !cardLayout && Boolean(params.get('orderBy'));
  const { open, done } = useTaskSets(params, status, sorted);
  // The list's two reads as one (list-state.ts): a refusal or a failure of
  // either says so in place of the table, with its retry; so does either
  // still loading.
  const reads = status || sorted ? [open] : [open, done];
  const blocking = (
    ['unauthenticated', 'forbidden', 'failed', 'loading'] as const
  ).find((state) => reads.some((read) => read.state === state));
  if (blocking) {
    return (
      <div className='flex flex-col items-center gap-2'>
        <div className='w-full'>
          <CrmListFeedback state={blocking} />
        </div>
        <ListFeedbackActions
          state={blocking}
          onRetry={() => {
            // Every read that did not answer is read again.
            for (const read of reads)
              if (read.state !== 'ready' && read.state !== 'empty')
                read.retry();
          }}
          busy={reads.some((read) => read.fetching)}
        />
      </div>
    );
  }
  const stale = reads.filter((read) => read.state === 'refresh-failed');
  if (!open.total && (status || sorted || !done.total) && !stale.length) {
    const state = filtered ? 'no-results' : 'empty';
    return (
      <div className='flex flex-col items-center gap-2'>
        <div className='w-full'>
          <CrmListFeedback state={state} empty={text('emptyDescription')} />
        </div>
        <ListFeedbackActions state={state} onClear={onClear} />
      </div>
    );
  }
  return (
    <>
      {stale.length ? (
        <div className='flex flex-wrap items-center gap-2'>
          <CrmListFeedback state='refresh-failed' />
          <ListFeedbackActions
            state='refresh-failed'
            onRetry={() => stale.forEach((read) => read.retry())}
            busy={stale.some((read) => read.fetching)}
          />
        </div>
      ) : null}
      <TaskTable
        key={JSON.stringify([scope, params.toString(), status, cardLayout])}
        revealResults={filtered}
        pages={open}
        closed={status || sorted ? undefined : done}
        grouped={!status && !sorted}
        cardLayout={cardLayout}
        emptyText={text('taskList.nothingOpen')}
      />
    </>
  );
}

// Tasks as the task list draws them, for the list and a record's Tasks tab:
// a card of rows, the next page loading as its end scrolls into view. On a
// record's tab, the record itself is not named on each row.
export function TaskCards({
  rows,
  titles,
  hasMore,
  loading,
  onLoad,
  emptyText,
  recordId,
  ai = {},
}: {
  rows: CrmRecord[];
  titles: Record<string, string>;
  hasMore: boolean;
  loading: boolean;
  onLoad: () => void;
  emptyText?: ReactNode;
  // The record whose tab this is.
  recordId?: string;
  // The AI's preparation of each task, at work or waiting (the task list's).
  ai?: Record<string, 'running' | 'pending'>;
}): ReactElement {
  const { text } = useCrmText();
  const scope = useCrmScopeKey();
  // The open ones first, as they came (soonest first); then, under their
  // heading, the completed and cancelled ones, the latest closed first.
  const open = rows.filter((task) => toText(task.status) === 'open');
  const closed = rows
    .filter((task) => toText(task.status) !== 'open')
    .sort(
      (a, b) =>
        new Date(toText(b.updatedAt ?? b.dueAt ?? '')).getTime() -
        new Date(toText(a.updatedAt ?? a.dueAt ?? '')).getTime(),
    );
  const card = (list: CrmRecord[]): ReactElement => (
    <div className='divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-xs'>
      {list.map((task) => (
        <TaskRow
          key={JSON.stringify([scope, recordId, task.id])}
          task={task}
          titles={titles}
          recordId={recordId}
          aiState={ai[toText(task.id)]}
        />
      ))}
    </div>
  );
  return rows.length ? (
    // Rows lay their particulars beside the title once the card is wide
    // enough, whatever the page beside it takes.
    <div className='@container grid gap-3'>
      {open.length ? card(open) : null}
      {closed.length ? (
        <>
          {open.length ? (
            <p className='pt-1 text-xs font-medium text-muted-foreground'>
              {text('taskList.done')}
            </p>
          ) : null}
          {card(closed)}
        </>
      ) : null}
      <AutoLoadMore hasMore={hasMore} loading={loading} onLoad={onLoad} />
    </div>
  ) : (
    <p className='rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground'>
      {emptyText}
    </p>
  );
}

function TaskRow({
  task,
  titles,
  recordId,
  aiState,
  ownPage = false,
  boardCard = false,
}: {
  task: CrmRecord;
  titles: Record<string, string>;
  recordId?: string;
  aiState?: 'running' | 'pending';
  ownPage?: boolean;
  boardCard?: boolean;
}): ReactElement {
  const { text } = useCrmText();
  const state = useTaskRow(task, titles, recordId);
  const {
    timeZone,
    finished,
    overdue,
    linked,
    participants,
    error,
    recording,
    closeOutcome,
  } = state;
  const linkedId = linked?.id ?? '';
  const linkedEntity = linked?.entity ?? 'companies';
  const LinkedIcon = linked?.Icon ?? Building2;
  return (
    <div className={boardCard ? 'px-2 py-2 ai-office-task-card' : 'px-3 py-2.5 md:px-3 md:py-2'}>
      <div className={boardCard ? 'flex items-start gap-1.5' : 'flex items-start gap-3'}>
        <span className='flex h-5 shrink-0 items-center'>
          <TaskCheck state={state} />
        </span>
        {/* One line from 32rem (the title cut short, whole on hover, its
            particulars at the right), as a record's Tasks tab is wide;
            narrower, the particulars go under the title. */}
        <div className='flex min-w-0 flex-1 flex-col gap-1.5 @lg:flex-row @lg:flex-wrap @lg:items-start @lg:gap-x-3'>
          <span
            className={`flex min-w-0 flex-1 flex-wrap gap-1.5 text-sm ${boardCard ? 'flex-col items-start' : 'items-start'} ${finished ? 'text-muted-foreground line-through' : ''}`}
          >
            <span data-ai-office-board-title={boardCard ? '' : undefined} className={boardCard ? 'w-full min-w-0' : 'min-w-0'}>
              {ownPage ? (
                <RecordDrawerContext.Provider value={undefined}>
                  <RecordLink entity='tasks' record={{ id: toText(task.id), name: toText(task.name) }} lines={2} />
                </RecordDrawerContext.Provider>
              ) : (
                <RecordLink
                  entity='tasks'
                  record={{ id: toText(task.id), name: toText(task.name) }}
                />
              )}
            </span>
            {/* The AI preparing it, or its preparation waiting, as a
                lead's row shows its follow-up. */}
            {(['priority','followUp'] as const).filter(key=>Boolean(task[key])).map(key=><span key={key} data-classification={toText(task[key])} data-classification-field={key} className='ai-office-board-label rounded px-1 text-xs'>{text('options.'+toText(task[key]),{defaultValue:toText(task[key])})}</span>)}
<AiStateTag state={aiState} work='prep' className='shrink-0' />
          </span>
          <span className='flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-snug text-muted-foreground'>
            {linkedId && (
              <span className='inline-flex max-w-56 min-w-0 items-center gap-1'>
                <LinkedIcon className='size-3.5 shrink-0' />
                <RecordLink
                  entity={linkedEntity}
                  lines={1}
                  record={{ id: linkedId, name: titles[linkedId] }}
                />
              </span>
            )}

{Boolean(task.dueAt) && (
              <span
                className={`inline-flex items-center gap-1 tabular-nums ${overdue ? 'text-destructive' : ''}`}
              >
                <Clock className='size-3.5 shrink-0' />
                {dueText(task, timeZone)}
              </span>
            )}
            {participants > 0 && (
              <span
                className='inline-flex items-center gap-1 tabular-nums'
                title={toText(text(fieldLabelKey('tasks', 'internalParticipants', text, 'fields.internalParticipants')))}
              >
                <Users className='size-3.5 shrink-0' />
                {participants}
              </span>
            )}
          </span>
          <TaskAdoption task={task} meta={state.meta} />
        </div>
      </div>
      {Boolean(error) && (
        <div className='mt-2'>
          <ErrorNotice error={error} />
        </div>
      )}
      {recording && state.editable && !finished && (
        <RecordOutcomeDialog task={task} onClose={closeOutcome} />
      )}
    </div>
  );
}

// What a task's row, in the list's cards or its table, shows and does.
function useTaskRow(task: CrmRecord, titles: Record<string, string>, recordId?: string) {
  const { text } = useCrmText();
  const { data: meta } = useMetadata();
  const api = useCrmApi();
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const checkbox = useRef<HTMLElement>(null);
  // When the row was drawn: what counts as overdue.
  // oxlint-disable-next-line react/hook-use-state -- Keep the initial value for this mount.
  const [now] = useState(() => Date.now());
  const timeZone = meta?.settings.timeZone ?? DEFAULT_TIME_ZONE;
  const status = toText(task.status);
  const finished = status !== 'open';
  // Ticked by whoever may edit it: their own, or everyone's with the right.
  const editable =
    taskBoardCanEdit(task, meta, 'status');
  const overdue =
    !finished && Boolean(task.dueAt) && +new Date(toText(task.dueAt)) < now;
  const candidates = [
    { id: toText(task.opportunityId), entity: 'opportunities', Icon: Handshake },
    { id: toText(task.leadId), entity: 'leads', Icon: Radar },
    { id: toText(task.companyId), entity: 'companies', Icon: Building2 },
  ] as const;
  const linked = candidates.find((candidate) =>
    candidate.id && candidate.id !== recordId && Object.hasOwn(titles, candidate.id) &&
    titles[candidate.id] && meta?.permissions[candidate.entity]?.read,
  );
  const participants = Array.isArray(task.internalParticipants)
    ? task.internalParticipants.length
    : 0;

  // Ticking opens the dialog that completes it with what came of it, as the
  // task page's Complete does (and has the AI follow its record up);
  // unticking opens it again at once.
  const [recording, setRecording] = useState(false);
  if (recording && (!editable || finished)) setRecording(false);
  const closeOutcome = (): void => {
    setRecording(false);
    const source = checkbox.current;
    requestAnimationFrame(() => {
      if (source?.isConnected && !source.matches(':disabled,[data-disabled]')) source.focus();
    });
  };
  const toggle = async (): Promise<void> => {
    if (!editable || busy) return;
    if (!finished) {
      setRecording(true);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await api(`tasks/${toText(task.id)}`, 'PATCH', {
        status: 'open',
      });
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return {
    meta,
    text,
    timeZone,
    status,
    finished,
    editable,
    overdue,
    linked,
    participants,
    busy,
    error,
    recording,
    closeOutcome,
    checkbox,
    toggle,
  };
}

// The box that ticks a task off, or the mark of a cancelled one.
function TaskCheck({
  state,
}: {
  state: ReturnType<typeof useTaskRow>;
}): ReactElement {
  const { text, status, finished, editable, busy, toggle } = state;
  return status === 'cancelled' ? (
    // A cancelled task is not ticked off; it is set aside.
    <span
      className='flex size-4 items-center justify-center text-destructive/70'
      title={text('options.cancelled', { defaultValue: 'cancelled' })}
    >
      <Ban className='size-3.5' />
    </span>
  ) : (
    // Coloured as the statuses are: done in the success colour, the box to
    // tick a shade firmer, turning green on hover. Sized in whole pixels:
    // the compact scale's 14.4px put its 1px border on half pixels, drawn
    // thicker on some sides than others.
    <Checkbox
      ref={state.checkbox}
      className='size-[14px] border-muted-foreground/40 hover:border-success data-checked:border-success data-checked:bg-success data-checked:text-background'
      checked={status === 'completed'}
      disabled={!editable || busy}
      aria-label={toText(
        text(finished ? 'taskList.reopen' : 'taskList.complete'),
      )}
      onCheckedChange={() => void toggle()}
    />
  );
}

// The task list's page draws its tasks as the other list pages draw their
// records: a table on the card, under the same quiet header, its columns
// aligned (title, the record it concerns, when, whose, who takes part).
// The tasks to do are grouped by when they are due, in the business time
// zone: overdue, today, tomorrow, later this week, later, and untimed;
// those closed, or one status picked in the filters, are one table.
type DueGroup =
  'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'noTime' | 'later' | 'closed';

function dueGroups(
  rows: readonly CrmRecord[],
  timeZone: string,
): { group: DueGroup; rows: CrmRecord[] }[] {
  const day = (value: Date): number => {
    const key = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(value);
    return Date.parse(`${key}T00:00:00Z`) / 86400000;
  };
  const now = new Date();
  const today = day(now);
  // Days left in this week, Monday its first.
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  }).format(now);
  const left =
    6 - ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday);
  const groups = new Map<DueGroup, CrmRecord[]>();
  for (const task of rows) {
    const due = task.dueAt ? new Date(toText(task.dueAt)) : undefined;
    const group: DueGroup = !due
      ? 'noTime'
      : due.getTime() < now.getTime()
        ? 'overdue'
        : day(due) === today
          ? 'today'
          : day(due) === today + 1
            ? 'tomorrow'
            : day(due) <= today + left
              ? 'thisWeek'
              : 'later';
    groups.set(group, [...(groups.get(group) ?? []), task]);
  }
  return (
    // Untimed before later, so what is closed follows later directly.
    (['overdue', 'today', 'tomorrow', 'thisWeek', 'noTime', 'later'] as const)
      .filter((group) => groups.has(group))
      .map((group) => ({ group, rows: groups.get(group) ?? [] }))
  );
}

// A drop on a date column is a date edit, not an arbitrary timestamp.
// Validate with the very same grouping function the board uses.
function taskDueGroup(task: CrmRecord, timeZone: string): DueGroup {
  return dueGroups([task], timeZone)[0]?.group ?? 'noTime';
}
function TaskBoardMoveDialog({
  task, group, timeZone, onClose,
}: {
  task: CrmRecord;
  group: Exclude<DueGroup, 'closed'>;
  timeZone: string;
  onClose: () => void;
}): ReactElement {
  const { text, language } = useCrmText();
  const { data: meta } = useMetadata();
  const api = useCrmApi();
  const refresh = useRefresh();
  const [dueAt, setDueAt] = useState<string | null>(
    group === 'noTime' ? null : toText(task.dueAt) || null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const reopening = task.status === 'completed';
  const dateChanged = dueAt !== (toText(task.dueAt) || null);
  const validDate = !dueAt || Number.isFinite(Date.parse(dueAt));
  const matches = validDate && taskDueGroup({ ...task, dueAt }, timeZone) === group;
  const allowed = (task.status === 'open' || reopening)
    && (!reopening || taskBoardCanEdit(task, meta, 'status'))
    && (!dateChanged || taskBoardCanEdit(task, meta, 'dueAt'));
  const de = language.startsWith('de');
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{toText(task.name)}</DialogTitle>
          <DialogDescription>
            {de ? 'Zielspalte: ' : 'Destination: '}{text(`taskList.groups.${group}`)}
            {' — '}{de ? 'Fälligkeit prüfen und speichern.' : 'Check the due date and save.'}
          </DialogDescription>
        </DialogHeader>
        {reopening ? <p className='text-sm font-medium'>{text('taskList.reopen')}</p> : null}
        {group !== 'noTime' && taskBoardCanEdit(task, meta, 'dueAt') ? (
          <TaskTimeField value={{ dueAt }} onChange={(value) => setDueAt(value.dueAt)} />
        ) : <p className='text-sm text-muted-foreground'>{dueAt ? dueText({ ...task, dueAt }, timeZone) : text('taskList.groups.noTime')}</p>}
        {!matches ? <p className='text-xs text-warning'>{de ? 'Bitte eine Fälligkeit wählen, die zur Zielspalte passt.' : 'Choose a due date that belongs to the destination column.'}</p> : null}
        <ErrorNotice error={error} />
        <DialogFooter>
          <Button variant='outline' disabled={busy} onClick={onClose}>{text('cancel')}</Button>
          <Button disabled={busy || !matches || !allowed || (!dateChanged && !reopening)} onClick={() => {
            if (busy || !matches || !allowed) return;
            setBusy(true);
            setError(undefined);
            void api(`tasks/${toText(task.id)}`, 'PATCH', {
              ...(dateChanged ? { dueAt } : {}),
              ...(reopening ? { status: 'open' } : {}),
            }).then(() => refresh()).then(onClose).catch(setError).finally(() => setBusy(false));
          }}>{text(busy ? 'saving' : 'save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const HEAD = 'text-sm';

// The groups folded away, kept in this browser; a blocked or cleared
// storage only means every group shows again.
// Only closed starts folded, every group of tasks to do open; the key
// moved on from v2, whose default folded later too, so that default goes.
const FOLDED_KEY = 'nococrm:task-groups-folded-v3';
const FOLDED_FIRST: readonly DueGroup[] = ['closed'];
function readFoldedGroups(): Set<DueGroup> {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(FOLDED_KEY) ?? JSON.stringify(FOLDED_FIRST),
    );
    return new Set(
      Array.isArray(stored)
        ? (stored.filter((group) => typeof group === 'string') as DueGroup[])
        : [],
    );
  } catch {
    return new Set(FOLDED_FIRST);
  }
}
const CELL = 'truncate';

function TaskTable({
  revealResults,
  pages,
  closed,
  emptyText,
  grouped,
  cardLayout = false,
}: {
  revealResults: boolean;
  pages: TaskPages;
  // The completed and cancelled tasks, a group after the open ones.
  closed?: TaskPages;
  emptyText: string;
  grouped: boolean;
  cardLayout?: boolean;
}): ReactElement {
  const { text } = useCrmText();
  const { data: meta } = useMetadata();
  const timeZone = meta?.settings.timeZone ?? DEFAULT_TIME_ZONE;
  const [folded, setFolded] = useState(() =>
    revealResults ? new Set<DueGroup>() : readFoldedGroups(),
  );
  const api = useCrmApi();
  const refresh = useRefresh();
  const [movingTask, setMovingTask] = useState(false);
  const [moveError, setMoveError] = useState<unknown>();
  const [taskDrag, setTaskDrag] = useState<{ task: CrmRecord; group: DueGroup }>();
  const [taskDrop, setTaskDrop] = useState<{
    task: CrmRecord; source: DueGroup; group: DueGroup;
  }>();
  const currentTask = (task: CrmRecord) =>
    [...pages.rows, ...(closed?.rows ?? [])].find((row) =>
      row.id === task.id && row.updatedAt === task.updatedAt &&
      row.ownerId === task.ownerId && row.status === task.status && row.dueAt === task.dueAt,
    );
  const draggedTask = taskDrag && currentTask(taskDrag.task);
  const droppedTask = taskDrop && currentTask(taskDrop.task);
  if (taskDrag && !draggedTask) setTaskDrag(undefined);
  if (taskDrop && (!droppedTask || !taskBoardDropAllowed(
    droppedTask, meta, taskDrop.source, taskDrop.group, taskDueGroup(droppedTask, timeZone),
  ))) setTaskDrop(undefined);
  const toggleGroup = (group: DueGroup): void =>
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      // Collapsing results never changes the regular task workspace.
      if (revealResults) return next;
      try {
        localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
      } catch {
        // Storage unavailable: folded until the page is loaded again.
      }
      return next;
    });
  if (!pages.rows.length && !closed?.rows.length)
    return (
      <p className='rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground'>
        {emptyText}
      </p>
    );
  const existingGroups = dueGroups(pages.rows, timeZone);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format();
  const boardGroups: readonly DueGroup[] = ['overdue', 'today', 'tomorrow', 'thisWeek', 'noTime', 'later'];
  const openGroups = cardLayout && grouped
    ? boardGroups.filter((group) => group !== 'thisWeek' || !['Sat', 'Sun'].includes(weekday))
        .map((group) => ({ group, rows: existingGroups.find((item) => item.group === group)?.rows ?? [] }))
    : existingGroups;
  const sections: {
    group: DueGroup | undefined;
    rows: CrmRecord[];
    total: number;
    from: TaskPages;
  }[] = grouped
    ? [
        ...openGroups.map((section) => ({
          ...section,
          total: section.rows.length,
          from: pages,
        })),
        ...(closed && (closed.rows.length || cardLayout)
          ? [
              {
                group: 'closed' as const,
                rows: closed.rows,
                total: closed.total,
                from: closed,
              },
            ]
          : []),
      ]
    : [{ group: undefined, rows: pages.rows, total: 0, from: pages }];
  // The next page of the open tasks, then of the closed ones while they
  // show.
  const loading = pages.more
    ? pages
    : closed?.more && !folded.has('closed')
      ? closed
      : undefined;
  if (cardLayout)
    return (
      <div className='min-w-0 space-y-2'>
        <ErrorNotice error={moveError} />
        <div className='ai-office-scroll-board scroll-shown flex items-start gap-2 overflow-auto px-1 pb-2'>
          {sections.map(({ group, rows, total, from }) => {
            const accepts = Boolean(!movingTask && group && taskDrag && draggedTask && taskBoardDropAllowed(draggedTask, meta, taskDrag.group, group, taskDueGroup(draggedTask, timeZone)));
            return (
            <section key={group ?? 'all'} data-ai-office-board-column='' data-ai-office-group={group ?? 'all'} data-ai-office-drop-target={accepts ? 'true' : undefined}
              className='min-w-56 flex-1 basis-0 rounded-xl border border-border p-2'
              onDragOver={(event) => {
                if (!accepts || !event.dataTransfer.types.includes('application/x-ai-office-task')) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
              }}
              onDrop={(event) => {
                if (!accepts || !group || !taskDrag || !draggedTask || event.dataTransfer.getData('application/x-ai-office-task') !== toText(draggedTask.id)) return;
                event.preventDefault();
                const task = draggedTask;
                setTaskDrag(undefined);
                // Closed tasks still use the existing outcome workflow. Do
                // not invent an overdue date or choose an arbitrary 'later'.
                const planned = taskBoardDate(group, timeZone);
                if (group === 'closed' || planned === undefined) {
                  setTaskDrop({ task, source: taskDrag.group, group });
                  return;
                }
                const reopening = task.status === 'completed';
                const dueAt = taskDueGroup(task, timeZone) === group
                  ? toText(task.dueAt) || null : planned;
                const changed = dueAt !== (toText(task.dueAt) || null);
                if ((changed && !taskBoardCanEdit(task, meta, 'dueAt')) ||
                    (reopening && !taskBoardCanEdit(task, meta, 'status'))) return;
                if (!changed && !reopening) return;
                setMoveError(undefined);
                setMovingTask(true);
                void api(`tasks/${toText(task.id)}`, 'PATCH', {
                  ...(changed ? { dueAt } : {}),
                  ...(reopening ? { status: 'open' } : {}),
                }).then(() => refresh()).catch(setMoveError).finally(() => setMovingTask(false));
              }}
            >
              {group ? (
                <Button variant='ghost' data-office-action=''
                  type='button'
                  aria-expanded={!folded.has(group)}
                  onClick={() => toggleGroup(group)}
                  data-ai-office-group={group}
                  className='ai-office-group-head flex min-h-8 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs font-semibold focus-visible:ring-2 focus-visible:ring-ring'
                >
                  <ChevronDown className={`size-3.5 shrink-0 transition-transform ${folded.has(group) ? '-rotate-90' : ''}`} />
                  <span className='flex-1'>{text(`taskList.groups.${group}`)}</span>
                  <span className='tabular-nums'>{total}</span>
                </Button>
              ) : (
                <header className='ai-office-group-head flex min-h-8 items-center justify-between gap-2 px-1'>
                  <span className='text-xs font-medium'>{text('entities.tasks')}</span>
                  <span className='text-xs tabular-nums text-muted-foreground'>{from.total}</span>
                </header>
              )}
              <div data-ai-office-board-cards='' className='space-y-2'>
              {(group && folded.has(group) ? [] : rows).map((task) => {
                const dueGroup = group === 'closed' ? taskDueGroup(task, timeZone) : group;
                const canDrag = Boolean(!movingTask && group && dueGroup && sections.some((target) =>
                  target.group && taskBoardDropAllowed(task, meta, group, target.group, dueGroup)));
                return (
                  <div key={task.id} data-board-card='' draggable={canDrag}
                    className='@container relative overflow-hidden rounded-lg border border-border bg-card shadow-xs'
                    onDragStart={(event) => {
                      if (!canDrag || !group) { event.preventDefault(); return; }
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('application/x-ai-office-task', toText(task.id));
                      event.dataTransfer.setData('text/plain', toText(task.name));
                      setTaskDrag({ task, group });
                    }}
                    onDragEnd={() => setTaskDrag(undefined)}
                  >
                    <TaskRow task={task} titles={from.titles} aiState={from.ai[toText(task.id)]} ownPage boardCard />
                    <div className='flex items-center gap-2 px-2 pb-1 empty:hidden'>
                      {group === 'closed' || !group ? <Status value={task.status} /> : null}
                      {canDrag ? <span draggable aria-hidden className='ai-office-drag-handle' title={text('board')}><Hand className='size-4' /></span> : null}
                    </div>
                  </div>
                );
              })}
              </div>
            </section>
            );
          })}
        </div>
        {taskDrop && droppedTask ? (taskDrop.group === 'closed'
          ? <RecordOutcomeDialog key={toText(taskDrop.task.id)} task={droppedTask} onClose={() => setTaskDrop(undefined)} />
          : <TaskBoardMoveDialog key={`${toText(taskDrop.task.id)}:${taskDrop.group}`} task={droppedTask} group={taskDrop.group} timeZone={timeZone} onClose={() => setTaskDrop(undefined)} />
        ) : null}
        <AutoLoadMore
          hasMore={Boolean(loading)}
          loading={Boolean(loading?.fetchingMore)}
          onLoad={() => loading?.more?.()}
        />
      </div>
    );
  return (
    <div className='grid gap-3'>
      <div className='overflow-hidden rounded-lg border'>
        <Table className='min-w-[48rem] table-fixed' scrollFooter={
          <AutoLoadMore
            hasMore={Boolean(loading)}
            loading={Boolean(loading?.fetchingMore)}
            onLoad={() => loading?.more?.()}
          />
        }>
          <TableHeader>
            <TableRow className='border-border hover:bg-transparent'>
              <TableHead className={HEAD}>{text(fieldLabelKey('tasks', 'name', text, 'fields.taskName'))}</TableHead>
              <TableHead className={`${HEAD} w-64`}>
                {text('taskList.record')}
              </TableHead>
              <TableHead className={`${HEAD} w-36`}>
                {text(fieldLabelKey('tasks', 'dueAt', text, 'fields.dueAt'))}
              </TableHead>

              <TableHead className={`${HEAD} w-24`}>
                {text(fieldLabelKey('tasks', 'internalParticipants', text, 'fields.internalParticipants'))}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sections.map(({ group, rows, total, from }) => (
              <Fragment key={group ?? 'all'}>
                {group ? (
                  <TableRow data-ai-office-group={group} className='ai-office-task-group-row border-border'>
                    <TableCell colSpan={4} className='h-9 p-0'>
                      {/* Folds the group away and back, remembered in this
                          browser. The cell's own inline padding
                          (client/styles.css) lines the arrow up with the
                          rows' checkboxes. */}
                      <Button variant='ghost' data-office-action=''
                        type='button'
                        aria-expanded={!folded.has(group)}
                        onClick={() => toggleGroup(group)}
                        className='ai-office-group-toggle flex h-9 w-full items-center gap-2 text-left text-xs font-semibold transition-colors'
                      >
                        <ChevronDown
                          className={`size-3.5 shrink-0 transition-transform ${
                            folded.has(group) ? '-rotate-90' : ''
                          }`}
                        />
                        {text(`taskList.groups.${group}`)}
                        <span className='tabular-nums'>{total}</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                ) : null}
                {(group && folded.has(group) ? [] : rows).map((task) => (
                  <TaskTableRow
                    key={task.id}
                    task={task}
                    titles={from.titles}
                    aiState={from.ai[toText(task.id)]}
                  />
                ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function TaskTableRow({
  task,
  titles,
  aiState,
}: {
  task: CrmRecord;
  titles: Record<string, string>;
  aiState?: 'running' | 'pending';
}): ReactElement {
  const navigate = useNavigate();
  const state = useTaskRow(task, titles);
  const {
    text,
    timeZone,
    finished,
    overdue,
    linked,
    participants,
    error,
    recording,
    closeOutcome,
  } = state;
  const full = linked ? titles[linked.id] : undefined;
  // A deal by its own name, its company being in its title too ("Company /
  // Deal"); the whole title on hover.
  const shown =
    full && linked?.entity === 'opportunities'
      ? (full.split(' / ').at(-1) ?? full)
      : full;
  return (
    // Its empty space opens the task too.
    <TableRow
      className='cursor-pointer border-border'
      onClick={openOnRowClick(
        `/tasks/${toText(task.id)}`,
        (path) => void navigate(path),
      )}
    >
      <TableCell className='overflow-hidden whitespace-normal'>
        <span className='flex min-w-0 items-start gap-2'>
          <span className='flex shrink-0 items-center'>
            <TaskCheck state={state} />
          </span>
          <span
            className={`flex min-w-0 flex-wrap items-start gap-1.5 ${finished ? 'text-muted-foreground line-through' : ''}`}
          >
            {/* Its own page, outside the drawer its records open in. */}
            <RecordDrawerContext.Provider value={undefined}>
              <RecordLink
                lines={2}
                entity='tasks'
                record={{ id: toText(task.id), name: toText(task.name) }}
              />
            </RecordDrawerContext.Provider>
            <AiStateTag state={aiState} work='prep' className='shrink-0' />
          </span>
        </span>
        <TaskAdoption task={task} meta={state.meta} />
        {Boolean(error) && (
          <div className='mt-2 whitespace-normal'>
            <ErrorNotice error={error} />
          </div>
        )}
        {recording && state.editable && !finished && (
          <RecordOutcomeDialog
            task={task}
            onClose={closeOutcome}
          />
        )}
      </TableCell>
      <TableCell className='overflow-hidden text-muted-foreground whitespace-normal'>
        {linked && shown ? (
          <span className='flex min-w-0 items-center gap-1.5' title={full}>
            <linked.Icon className='size-3.5 shrink-0' />
            <RecordLink
              lines={2}
              entity={linked.entity}
              record={{ id: linked.id, name: shown }}
            />
          </span>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell
        className={`${CELL} tabular-nums ${overdue ? 'text-destructive' : ''}`}
      >
        {task.dueAt ? dueText(task, timeZone) : '—'}
      </TableCell>

      <TableCell
        className={`${CELL} tabular-nums text-muted-foreground`}
        title={toText(text(fieldLabelKey('tasks', 'internalParticipants', text, 'fields.internalParticipants')))}
      >
        {participants > 0 ? (
          <span className='inline-flex items-center gap-1'>
            <Users className='size-3.5 shrink-0' />
            {participants}
          </span>
        ) : (
          '—'
        )}
      </TableCell>
    </TableRow>
  );
}
