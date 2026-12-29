import { TodayRecent } from '../components/crm/today-recent.js';
import { Workplace } from './settings/office-workplace.js';
import { TodayActions } from '../components/crm/today-actions.js';
import { FirstStep } from '../components/crm/first-step.js';
import { useDemoMode } from '@nocobase/app-plugin-demo-mode/client';
import { Button } from '../components/ui/button.js';
import { AssistantAskBox } from '../components/crm/assistant-ask-box.js';
import { RecentConversations } from '../components/crm/agent-chat/recent-conversations.js';
import { useAssistantSwitchedOff } from '../components/crm/agent-chat/ask.js';
import { toText } from '../components/crm/api.js';
import {
  Suspense,
  lazy,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  RecordDrawerContext,
  useRecordDrawerState,
} from '../components/crm/record-drawer.js';
import { overviewLinks } from '../components/crm/view-state.js';
import { Link, useNavigate } from 'react-router';
import {
  AlertCircle,
  CalendarClock,
  Clock,
  PauseCircle,
  type LucideIcon,
  FilePen,
  TimerOff,
  Hourglass,
  PhoneOff,
  UserX,
  Waves,
} from 'lucide-react';
import { CrmFrame, Loading, ReadFailure } from '../components/crm/common.js';
import {
  fieldLabelKey,
  useCrmQuery,
  useCrmText,
  useMetadata,
  type Data,
  type Entity,
} from '../components/crm/api.js';

// The six risk cards: which list page they open, the metric key that page
// filters by, and the icon. The number itself comes from the same rule the
// list page's card uses, so the two always agree.
const attentionCards: {
  key: string;
  entity: Entity;
  metric: string;
  icon: LucideIcon;
  days?: 'leadStaleDays' | 'staleDays' | 'closeReminderDays';
  // The card's own title where it is not the metric's name.
  title?: string;
}[] = [
  // Titled plainly "New leads": its note says they are the ones nobody has
  // contacted yet.
  {
    key: 'uncontacted',
    entity: 'leads',
    metric: 'uncontacted',
    icon: Clock,
    title: 'uncontactedCard',
  },
  // The lead pool: open leads nobody owns, for anyone to claim.
  {
    key: 'pooledLeads',
    entity: 'leads',
    metric: 'pool',
    icon: Waves,
  },
  {
    key: 'staleLeads',
    entity: 'leads',
    metric: 'stale',
    icon: PauseCircle,
    days: 'leadStaleDays',
  },
  {
    key: 'staleCompanies',
    entity: 'companies',
    metric: 'stale',
    icon: Hourglass,
    days: 'staleDays',
  },
  {
    key: 'staleOpportunities',
    entity: 'opportunities',
    metric: 'stale',
    icon: TimerOff,
    days: 'leadStaleDays',
  },
  {
    key: 'closingSoon',
    entity: 'opportunities',
    metric: 'closingSoon',
    icon: CalendarClock,
    days: 'closeReminderDays',
  },
  {
    key: 'overdueOpportunities',
    entity: 'opportunities',
    metric: 'overdueOpportunities',
    icon: AlertCircle,
  },
  // Gaps in the book itself, and one's own unfinished requests.
  { key: 'noContacts', entity: 'companies', metric: 'noContacts', icon: UserX },
  {
    key: 'missingContact',
    entity: 'contacts',
    metric: 'missingContact',
    icon: PhoneOff,
  },
  { key: 'toSubmit', entity: 'approvals', metric: 'toSubmit', icon: FilePen },
];

// The attention figures the ask box's questions come from, the most
// pressing first (overviewAsk in the crm locale).
const ASK_FROM = [
  'overdueOpportunities',
  'closingSoon',
  'staleOpportunities',
  'uncontacted',
  'staleLeads',
  'staleCompanies',
  'noContacts',
];

// The task and approval cards open their record in the detail page's
// drawer; its code loads only when a record is first opened.
const RecordDrawer = lazy(() =>
  import('./crm-detail.js').then((module) => ({
    default: module.RecordDrawer,
  })),
);

export default function DashboardPage(): ReactElement {
  const drawer = useRecordDrawerState();
  // Loaded on the first open and kept mounted after, so closing animates.
  const [drawerLoaded, setDrawerLoaded] = useState(false);
  if (drawer.opened && !drawerLoaded) setDrawerLoaded(true);
  const { text } = useCrmText();
  const switchedOff = useAssistantSwitchedOff();
  const demo = useDemoMode();
  const { data: meta } = useMetadata();
  const navigate = useNavigate();
  const links = overviewLinks((entity, key) => {
    const read = meta?.permissions[entity]?.read;
    return Boolean(read && (read.fields === '*' || read.fields.includes(key)));
  }, fieldLabelKey('companies', 'updatedAt', text, 'fields.updatedAt'));
  // The team's, as far as the reader may read: the attention counts are
  // what the team has to look at, and a seller's own access already narrows
  // them to their records.
  const query = useCrmQuery<Data>('dashboard?scope=team');
  const data = query.data;
  const attention = (data?.attention ?? {}) as Data;
  // At most three questions the attention figures raise,
  // the most pressing first, each only while its figure is above nought:
  // what to judge about the lists the cards below open, which the inbox's
  // suggestions, approvals and notices do not already ask.
  const questions = ASK_FROM.filter((key) => Number(attention[key] ?? 0) > 0)
    .slice(0, 3)
    .map((key) => ({
      key,
      text: toText(
        text(`overviewAsk.${key}`, { count: Number(attention[key]) }),
      ),
    }));
  const openList = (entity: Entity, metric: string): void =>
    void navigate(`/${toText(entity)}?metric=${metric}`);

  // A section of the page, under a heading of its own, set apart from what
  // is above it as the latest conversations are from the ask box.
  const section = (key: string, children: ReactNode): ReactElement => (
    <section className='space-y-2 pt-3'>
      <h2 className='text-sm font-semibold tracking-tight text-foreground'>{text(key)}</h2>
      {children}
    </section>
  );

  return (
    <RecordDrawerContext.Provider
      value={{ open: drawer.open, close: drawer.close, inDrawer: false }}
    >
      <CrmFrame narrow>
        <ReadFailure query={query} />
        {meta && <FirstStep key={meta.userId} userId={meta.userId} />}
        {meta && <TodayActions data-office-cluster="navigation" key={meta.userId + '-actions'} />}
        {meta && <TodayRecent data-office-cluster="navigation" key={meta.userId + '-recent'} />}
        {meta?.settingsAccess && <Workplace place="today" />}
        {!data && query.error ? null : !data ? (
          <Loading />
        ) : (
          <>
            {section(
              'risks',
              // Even columns: three across when they fit, then two; on a
              // phone two as well, each card stacked (AttentionCard).
              <div className='@container'>
                <div className='grid grid-cols-1 gap-2 @xs:grid-cols-2 @3xl:grid-cols-3'>
                  {attentionCards.filter((card) => attention[card.key] != null).map((card) => (
                    <AttentionCard
                      key={card.key}
                      title={toText(text(card.title ?? card.key))}
                      note={toText(
                        // Stalled leads going back to the pool each day
                        // say so.
                        text(
                          `metricNotes.${card.key}${
                            card.key === 'staleLeads' &&
                            meta?.settings.leadPoolRecall
                              ? 'Recall'
                              : ''
                          }`,
                          {
                            defaultValue: '',
                            days: card.days
                              ? meta?.settings[card.days]
                              : undefined,
                          },
                        ),
                      )}
                      icon={card.icon}
                      count={Number(attention[card.key] ?? 0)}
                      onClick={() => openList(card.entity, card.metric)}
                    />
                  ))}
                </div>
              </div>,
            )}
          </>
        )}
        {!switchedOff && <RecentConversations />}
        {links.length > 0 && (
          <div className='flex flex-wrap gap-2'>
            {links.map(({ path, labels }) => (
              <Button
                key={path}
                size='sm'
                variant='outline'
                className='h-auto max-w-full whitespace-normal'
                nativeButton={false}
                render={<Link to={path} />}
              >
                {labels.map((key) => text(key)).join(' · ')}
              </Button>
            ))}
          </div>
        )}
        {/* Neither while the assistant is switched off. */}
        {switchedOff ? null : (
          <>
            {meta?.assistant === false && !demo ? (
              <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm'>
                <span>{text(meta.settingsAccess ? 'agentChat.offline.noModel' : 'agentPanel.notSetUp')}</span>
                {meta.settingsAccess ? (
                  <Button size='sm' variant='outline' nativeButton={false} render={<Link to='/settings/models' />}>
                    {text('agentChat.manageAgents')}
                  </Button>
                ) : null}
              </div>
            ) : (
              <AssistantAskBox questions={questions} />
            )}
          </>
        )}
      </CrmFrame>
      {drawerLoaded && (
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

// One thing that may need attention: its icon on a purple tile, its title
// with the rule under it, and the count on the right, all aligned to the
// card's top, so cards whose rule takes two lines line up with their
// neighbours; where two cards share a phone's width, the icon and the count
// make its first line and the title and the rule go under them. Something
// waiting draws its count in the text colour, a zero stays grey. A click
// opens the list behind the count.
function AttentionCard({
  title,
  note,
  icon: Icon,
  count,
  onClick,
}: {
  title: string;
  note: string;
  icon: LucideIcon;
  count: number;
  onClick: () => void;
}): ReactElement {
  const waiting = count > 0;
  return (
    // An overview tile: icon, title, two-line note and count in a grid, raised on hover.
    // ui-component-exception: an overview tile, which Button's one-line, centred layout does not hold
    <button
      type='button'
      onClick={onClick}
      data-attention={waiting?'pending':'clear'} className='group grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] content-start items-start gap-x-2 gap-y-0 rounded-xl border border-border bg-card px-3 py-2 text-left shadow-xs transition-[translate,box-shadow,background-color] duration-200 ease-out hover:-translate-y-0.5 hover:bg-hover hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
    >
      <span className='col-start-1 row-start-1 grid size-9 shrink-0 place-items-center rounded-lg bg-primary/5 text-primary ring-1 ring-transparent transition-[background-color,box-shadow] duration-200 ease-out group-hover:bg-primary/10 group-hover:ring-border motion-reduce:transition-none @xl:row-span-2'>
        <Icon className='size-4' aria-hidden />
      </span>
      <span className='col-span-3 row-start-2 mt-2 min-w-0 text-sm font-medium @xl:col-span-1 @xl:col-start-2 @xl:row-start-1 @xl:mt-0 @xl:break-words'>
        {title}
      </span>
      {note && note.trim()!==title.trim() && (
        <span className='col-span-3 row-start-3 break-words text-xs leading-snug text-muted-foreground @xl:col-span-1 @xl:col-start-2 @xl:row-start-2'>
          {note}
        </span>
      )}
      <span
        className={`col-start-3 row-start-1 shrink-0 text-2xl leading-9 @xl:row-span-2 font-semibold tabular-nums ${
          waiting ? 'text-warning' : 'text-muted-foreground'
        }`}
      >
        {count}
      </span>
    </button>
  );
}

