import { OfficeSelect } from '#components/office/OfficeSelect';
import { useTranslation } from '@nocobase/i18n/client';
import { ArrowLeft, Maximize2, Sparkles } from 'lucide-react';
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import { Link } from 'react-router';
import { Badge } from '../ui/badge.js';
import { decisionListCopy } from '../../locales/decision-list-copy.js';
import {
  DECISION_TYPES,
  presentDecisionItems,
  type DecisionTypeFilter,
  type DecisionOrder,
} from './inbox-decision-presentation.js';
import { Button } from '../ui/button.js';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip.js';
import { ReadFailure, Loading } from './common.js';
import { CrmListFeedback, ListFeedbackActions } from './list-feedback.js';
import { listStateShowsData, type ListState } from './list-state.js';
import { ENTITY_ICONS } from './entity-icons.js';
import { VerdictBadge } from './lead-evaluation.js';
import { relativeTime, toText, useCrmText, type Entity } from './api.js';
import { useInboxRecord } from './inbox-notice-record.js';
import {
  DECISION_ORDER_PARAM,
  DECISION_TYPE_PARAM,
  isDecided,
  recordOf,
  useDecisions,
  useWording,
  type DecisionItem,
} from './inbox-decisions-data.js';

// The record's pane, from the detail pages, loaded with the first
// suggestion shown so the inbox's own code stays small.
const RecordPane = lazy(() =>
  import('../../pages/crm-detail.js').then((module) => ({
    default: module.RecordPane,
  })),
);

// The inbox's AI suggestions as they are drawn: the list in its left column
// and the chosen one in its detail pane (inbox-decisions.tsx registers them).

// The suggestions in the inbox's left column, under its AI suggestions tab
// (no heading of their own): those waiting, and the handled ones after
// them, under their heading.
export function DecisionList({
  items,
  total,
  selectedId,
  params,
  onParams,
  onSelect,
  state,
  onRetry,
  busy,
}: {
  items: DecisionItem[];
  total?: number;
  selectedId: string | null;
  params: URLSearchParams;
  onParams: (params: URLSearchParams) => void;
  onSelect: (id: string) => void;
  /** The suggestions' read, as the list feedback reads it (list-state.ts). */
  state: ListState;
  onRetry: () => void;
  busy: boolean;
}): ReactElement {
  const { text, language } = useCrmText();
  const { nameOf, kindOf } = useWording();
  const requestedType = params.get(DECISION_TYPE_PARAM);
  const typeFilter: DecisionTypeFilter =
    DECISION_TYPES.find((type) => type === requestedType) ?? 'all';
  const requestedOrder = params.get(DECISION_ORDER_PARAM);
  const order: DecisionOrder =
    requestedOrder === 'oldest' || requestedOrder === 'type'
      ? requestedOrder
      : 'newest';
  function updateFilter(
    key: string,
    value: string,
    defaultValue: string,
  ): void {
    const next = new URLSearchParams(params);
    if (value === defaultValue) next.delete(key);
    else next.set(key, value);
    onParams(next);
  }
  const [
    filterLabel,
    allLabel,
    sortLabel,
    newestLabel,
    oldestLabel,
    byTypeLabel,
    openLabel,
    noOpenMatch,
    partialLabel,
    outsideLabel,
  ] = decisionListCopy(language);
  const visible = presentDecisionItems(
    items,
    typeFilter,
    order,
    kindOf,
    language,
  );
  const waiting = visible.filter((entry) => !isDecided(entry));
  const handled = visible.filter(isDecided);
  const partial =
    typeof total === 'number' ? total > items.length : items.length >= 100;
  const selectionOutside =
    typeFilter !== 'all' &&
    items.some((entry) => entry.id === selectedId) &&
    !visible.some((entry) => entry.id === selectedId);
  // oxlint-disable-next-line react/hook-use-state -- Keep the initial value for this mount.
  const [now] = useState(() => Date.now());
  const heading = (label: string, count: number, done = false) => (
    <h2
      data-ai-office-group={done ? 'closed' : 'ai'}
      className='ai-office-group-head flex min-h-8 items-center gap-2 rounded-md px-2 text-xs font-semibold'
    >
      {!done && <Sparkles aria-hidden className='ai-office-ai-icon size-4' />}
      <span className='flex-1'>{label}</span>
      <span className='tabular-nums'>{count}</span>
    </h2>
  );
  // What became of a handled suggestion. An approval's review: approved or
  // rejected on the card, dismissed, or the approval withdrawn or decided on
  // itself; a follow-up: accepted or dismissed.
  const outcomeOf = (entry: DecisionItem): string => {
    // A task's preparation: written into the task, or set aside.
    if (entry.entity === 'tasks')
      return text(
        entry.status === 'accepted'
          ? 'taskPrep.written'
          : 'evaluation.statuses.dismissed',
      );
    if (entry.entity !== 'approvals')
      return text(`evaluation.statuses.${entry.status}`);
    const ai = entry.ai as { decision?: string; approvalOutcome?: string };
    if (entry.status === 'accepted')
      return text(`approvalReview.statuses.${ai.decision ?? 'approve'}`);
    if (entry.status === 'dismissed')
      return text('evaluation.statuses.dismissed');
    return ai.approvalOutcome === 'withdrawn'
      ? text('options.withdrawn')
      : text(
          `approvalReview.statuses.${ai.approvalOutcome === 'rejected' ? 'reject' : 'approve'}`,
        );
  };
  const row = (entry: DecisionItem) => {
    const selected = entry.id === selectedId;
    const decided = isDecided(entry);
    const result = entry.ai.result;
    return (
      <li key={entry.id}>
        <Button
          variant='ghost'
          data-office-action=''
          type='button'
          aria-current={selected ? 'true' : undefined}
          data-decision-item={entry.id}
          data-ai-office-decision-kind={entry.entity}
          data-ai-office-decision-state={decided ? 'handled' : 'pending'}
          onClick={() => onSelect(entry.id)}
          className={`relative flex h-auto min-h-11 w-full min-w-0 items-start whitespace-normal gap-2 rounded-md border px-2.5 py-2 text-left transition-[background-color,border-color] ${
            // On the list's white: the selected one on the hover grey.
            selected
              ? 'border-primary/40 bg-accent'
              : 'border-border/70 bg-card hover:bg-hover'
          }`}
        >
          {/* As the inbox marks what waits, in the AI's colour, in the gutter
              left of the tabs: the card is pulled out by its padding and
              border, so its words start under the tabs' icons. */}
          <span
            aria-hidden
            className={`absolute top-3 bottom-3 -left-px w-0.5 rounded-full ${
              selected
                ? 'bg-primary'
                : decided
                  ? 'bg-transparent'
                  : 'bg-primary'
            }`}
          />
          {/* Two lines: what it is about (its kind's menu icon, then its
              record) with when, and then where it stands. */}
          <span className='grid min-w-0 flex-1 gap-1'>
            <span className='ai-office-decision-kind w-fit max-w-full rounded-sm px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide'>
              {kindOf(entry)}
            </span>
            <span className='flex min-w-0 items-start gap-1.5'>
              {/* Its kind as its menu icon, named on hover and to screen
                  readers (entity-icons.ts). */}
              <Sparkles
                aria-hidden
                className='ai-office-ai-icon size-4 shrink-0 self-center'
              />
              <KindIcon entity={entry.entity} label={kindOf(entry)} />
              <span className='min-w-0 flex-1 wrap-anywhere text-sm font-semibold leading-snug'>
                {nameOf(entry)}
              </span>
              <time
                className='ml-auto shrink-0 text-xs text-muted-foreground tabular-nums'
                dateTime={entry.createdAt}
                title={new Date(entry.createdAt).toLocaleString(language)}
              >
                {relativeTime(entry.createdAt, language, now, text('justNow'))}
              </time>
            </span>
            {/* The second line as tall as its tags, with or without one,
                so every card, and the bar at its edge, is the same height. */}
            {entry.status === 'running' ? (
              <span className='text-xs leading-5.5 text-muted-foreground'>
                {/* Not begun yet: waiting its turn behind other follow-ups. */}
                {text(
                  !entry.ai.startedAt
                    ? 'evaluation.queued'
                    : entry.ai.instruction
                      ? 'evaluation.revising'
                      : 'evaluation.running',
                )}
              </span>
            ) : result ? (
              <span className='line-clamp-3 text-xs leading-snug text-muted-foreground [&_[data-slot=badge]]:align-top'>
                {/* Handled, what became of it first: decided on the card,
                    dismissed, or an approval withdrawn or decided on
                    itself. */}
                {decided ? (
                  <>
                    <Badge
                      variant={
                        entry.status === 'accepted' ? 'success' : 'muted'
                      }
                    >
                      {outcomeOf(entry)}
                    </Badge>{' '}
                  </>
                ) : null}
                {entry.entity === 'tasks' ? null : entry.entity ===
                  'approvals' ? (
                  <Badge variant={decided ? 'muted' : 'ai'}>
                    {text(
                      `approvalReview.recommendations.${toText(result.recommendation)}`,
                    )}
                  </Badge>
                ) : (
                  <VerdictBadge verdict={result} pending={!decided} />
                )}{' '}
                {result.summary}
              </span>
            ) : null}
          </span>
        </Button>
      </li>
    );
  };
  return (
    <section className='space-y-1'>
      {/* Not read yet, refused or failed: the list's feedback, with a retry
          under it, rather than "nothing waiting", which would be untrue. */}
      {!listStateShowsData(state) && state !== 'empty' ? (
        <div className='flex flex-col items-center gap-2'>
          <CrmListFeedback state={state} />
          <ListFeedbackActions state={state} onRetry={onRetry} busy={busy} />
        </div>
      ) : (
        <>
          {state === 'refresh-failed' && (
            <div className='space-y-2 pb-2'>
              <CrmListFeedback state={state} />
              <ListFeedbackActions
                state={state}
                onRetry={onRetry}
                busy={busy}
              />
            </div>
          )}
          {items.length > 0 && (
            <>
              <div className='ai-office-decision-list-tools'>
                <OfficeSelect
                  label={filterLabel}
                  placeholder={allLabel}
                  clearable={false}
                  value={typeFilter}
                  onChange={(value) => {
                    if (
                      value === 'all' ||
                      DECISION_TYPES.some((type) => type === value)
                    )
                      updateFilter(DECISION_TYPE_PARAM, value, 'all');
                  }}
                  options={[
                    { id: 'all', name: `${allLabel} (${items.length})` },
                    ...DECISION_TYPES.map((type) => ({
                      id: type,
                      name: `${toText(text(`entities.${type}`))} (${items.filter((entry) => entry.entity === type).length})`,
                    })),
                  ]}
                />
                <OfficeSelect
                  label={sortLabel}
                  placeholder={sortLabel}
                  clearable={false}
                  value={order}
                  onChange={(value) => {
                    if (
                      value === 'newest' ||
                      value === 'oldest' ||
                      value === 'type'
                    )
                      updateFilter(DECISION_ORDER_PARAM, value, 'newest');
                  }}
                  options={[
                    { id: 'newest', name: newestLabel },
                    { id: 'oldest', name: oldestLabel },
                    { id: 'type', name: byTypeLabel },
                  ]}
                />
              </div>
              {partial && (
                <p
                  className='px-1 py-1 text-xs leading-snug text-muted-foreground'
                  role='status'
                >
                  {typeof total === 'number'
                    ? `${items.length}/${total} · `
                    : ''}
                  {partialLabel}
                </p>
              )}
              {selectionOutside && (
                <p
                  className='px-1 py-1 text-xs leading-snug text-muted-foreground'
                  role='status'
                >
                  {outsideLabel}
                </p>
              )}
            </>
          )}
          {heading(openLabel, waiting.length)}
          {waiting.length ? (
            <ul className='space-y-1'>{waiting.map(row)}</ul>
          ) : (
            <p className='py-2 text-sm text-muted-foreground'>
              {typeFilter === 'all' ? text('decisions.empty') : noOpenMatch}
            </p>
          )}
          {/* The handled ones always after them, under their heading. */}
          {handled.length ? (
            <div className='space-y-1 pt-4'>
              {/* A rule under the heading, apart from those waiting. */}
              <div className='border-b border-border pb-1.5'>
                {heading(text('decisions.handled'), handled.length, true)}
              </div>
              <ul className='space-y-1'>{handled.map(row)}</ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

// The chosen suggestion in the inbox's detail pane, or the first while none
// is chosen: its record's left column (heading, actions and tabs, without
// the particulars), opened on the timeline at the AI's card, which is
// handled there as on the record's page. Its code loads with the pane.
export function DecisionDetail({
  id,
  onBack,
}: {
  readonly id: string | null;
  readonly onBack: () => void;
}): ReactElement {
  const { text } = useCrmText();
  const query = useDecisions();
  const items = query.data?.data ?? [];
  const { t } = useTranslation('crm');
  // Never substitute another actionable suggestion for an expired link.
  const available = items.filter(recordOf);
  const current = id
    ? available.find((entry) => entry.id === id)
    : (available.find((entry) => !isDecided(entry)) ?? available[0]);
  const record = current && recordOf(current);
  const backRef = useNarrowDecisionFocus(id, Boolean(current && record));
  if (!current || !record)
    return (
      <div className='space-y-3 p-4'>
        <Button type='button' variant='outline' onClick={onBack} ref={backRef}>
          <ArrowLeft aria-hidden />
          {t('navigation.back')}
        </Button>
        {query.isPending ? (
          <Loading />
        ) : query.error ? (
          <ReadFailure query={query} />
        ) : (
          <p role='status' className='text-sm text-muted-foreground'>
            {id ? t('listFeedback.noResults') : text('decisions.empty')}
          </p>
        )}
      </div>
    );
  return (
    <RecordPaneFrame
      entity={current.entity}
      recordId={record.id}
      focus={current.id}
      paneKey={current.id}
      backRef={backRef}
      onBack={onBack}
    />
  );
}

function useNarrowDecisionFocus(id: string | null, hasRecord: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (id && !window.matchMedia?.('(min-width: 64rem)').matches)
      ref.current?.focus({ preventScroll: true });
  }, [id, hasRecord]);
  return ref;
}

// A record in the inbox's detail pane, an AI suggestion's or a
// notification's (inbox-notice-detail.tsx): its record's left column
// (heading, actions and tabs, without the particulars), opened on the
// timeline at `focus` when given. Its code loads with the pane.
export function RecordPaneFrame({
  entity,
  recordId,
  focus,
  paneKey,
  onBack,
  backRef,
  bar = true,
}: {
  readonly entity: Entity;
  readonly recordId: string;
  readonly focus?: string;
  // A new pane for each item: its timeline, scrolled to it.
  readonly paneKey: string;
  readonly onBack?: () => void;
  readonly backRef?: Ref<HTMLButtonElement>;
  // Without its bar under the plugin's own header, which already names the
  // record's kind and opens its page (a CRM notification's detail).
  readonly bar?: boolean;
}): ReactElement {
  const { text } = useCrmText();
  const { t } = useTranslation('crm');
  const search = focus ? `?focus=${encodeURIComponent(focus)}` : '';
  const record = useInboxRecord(entity, recordId);
  return (
    // Without the bar, inside the plugin's padded body, pulled out by the
    // record pane's own padding so the record's heading starts where the
    // header's words above it do, and up by the body's, the pane's own
    // padding alone under the header's rule. There the pane grows with its
    // record, so its tabs and comment box, sticky only in a pane of fixed
    // height, scroll with the rest under the header, which stays: the entry
    // it opens at is brought to the top with room kept for the header alone.
    // Beside the list (lg) the pane is in the inbox's white card
    // (client/pages/inbox.tsx), so the record's sticky tabs and comment box,
    // drawn on the page's ground, take the card's.
    <div
      data-crm-notice-pane={bar ? undefined : ''}
      data-ai-office-decision-pane={bar && focus ? '' : undefined}
      className={`flex min-h-full min-w-0 flex-col lg:[&_.bg-background]:bg-card ${bar ? '' : '-mx-4 -mt-5 [&_.scroll-mt-24]:scroll-mt-14'}`}
    >
      {/* The way back to the list, narrow, as the inbox's own items have;
          the record's kind, as the record drawer's bar names it; and the
          record's full page, with its particulars, an icon. A bar over a rule, as
          the drawer's is, as tall as the list's tabs beside it, so the two
          rules meet in one line. It stays at the top while the pane
          scrolls. */}
      {bar ? (
        <div className='sticky top-0 z-20 flex h-11 shrink-0 items-center gap-2 border-b border-border bg-card px-4'>
          {onBack ? (
            <Button
              variant='ghost'
              data-office-action=''
              type='button'
              onClick={onBack}
              ref={backRef}
              className='inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground lg:hidden'
            >
              <ArrowLeft className='size-4' />
              {t('navigation.back')}
            </Button>
          ) : null}
          <p className='min-w-0 flex-1 truncate text-sm text-muted-foreground'>
            {text(`entities.${entity}`)}
          </p>
          {/* An icon, named in its tooltip, as a CRM notification's header
              has it (NoticeOpenButton); pulled out by its own padding, so
              the icon ends where the content's right edge does below. */}
          {record.visible && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={toText(text('openFullPage'))}
                    className='-mr-1.5'
                    nativeButton={false}
                    render={
                      <Link
                        to={`/${entity}/${encodeURIComponent(recordId)}/history${search}`}
                      />
                    }
                  />
                }
              >
                <Maximize2 />
              </TooltipTrigger>
              <TooltipContent side='bottom'>
                {text('openFullPage')}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      ) : null}
      {record.visible ? (
        <Suspense fallback={<Loading />}>
          <RecordPane
            key={JSON.stringify([paneKey, entity, recordId, focus])}
            entity={entity}
            id={recordId}
            focus={focus}
          />
        </Suspense>
      ) : record.pending ? (
        <Loading />
      ) : (
        <div className='p-4'>
          {record.query.error ? (
            <ReadFailure query={record.query} />
          ) : (
            <p role='status' className='text-sm text-muted-foreground'>
              {text('errors.forbidden')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function KindIcon({
  entity,
  label,
}: {
  entity: Entity;
  label: string;
}): ReactElement {
  const Icon = ENTITY_ICONS[entity];
  return (
    <span
      title={label}
      className='shrink-0 self-center ai-office-decision-kind-icon'
    >
      <Icon aria-hidden className='size-4' />
      <span className='sr-only'>{label}</span>
    </span>
  );
}
