import { navigationDestination } from '../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../routing/route-context.js';
import { recordLinkClass } from '#components/crm/record-link-style';
import { ProfileChart } from '#components/crm/profile-mark';
import { useDirectory } from '#components/crm/directory-data';
import { TrendChart } from '../components/crm/trend-chart.js';

import {
  ActivityReport,
  CycleReport,
  ReasonsReport,
  RevenueReport,
} from '../components/crm/dashboard-reports.js';
import { SortableTable } from '../components/crm/sortable-table.js';
import {
  useAgentReadiness,
  useAskAgent,
} from '../components/crm/agent-chat/ask.js';
import type { ReactElement, ReactNode } from 'react';
import {
  generalReportSections,
  reportListPath,
  reportOrigin,
} from '../components/crm/list-navigation.js';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Building2,
  Calculator,
  CalendarDays,
  ChartLine,
  CheckCircle2,
  Gauge,
  Inbox,
  Layers,
  Percent,
  Radar,
  Scale,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  Trophy,
  UserMinus,
  Users,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '../components/ui/button.js';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../components/ui/card.js';
import {
  CrmFrame,
  Loading,
  ReadFailure,
  Metric,
} from '../components/crm/common.js';
import {
  fieldLabelKey,
  useCrmQuery,
  useCrmText,
  useAssistantAvailable,
  useMetadata,
  rows,
  moneyTotals,
  toText,
  type Data,
  type Entity,
} from '../components/crm/api.js';
import { officeFormulaText } from '../locales/office-formula.js';
import { LinkedRecordDrawer } from '#components/crm/linked-record-drawer';
import { PersonalFormulaReports } from './settings/office-formula-report.js';

// The reports: how the business is going, taken out of the overview, which
// keeps what to do today (crm-dashboard.tsx). The figures come from the same
// dashboard endpoint, for the reader's own records or the team's; the page
// lists its sections in a row that sticks to the top as it scrolls, and asks
// The assistant for a written analysis from its header.

// Framed as the list pages' cards and the task list are: a faint border, not
// the Card primitive's ring, and the lightest shadow.
const FRAME = 'border border-border shadow-xs ring-0';
const formulaSection = 'reports.formulas';

function clearFormulaSelection(params: URLSearchParams) {
  for (const key of [
    'formulaProfile',
    'formulaTable',
    'formulaField',
    'formulaSearch',
    'formulaView',
    'formulaBusinessTable',
    'formulaRecord',
    'formulaPage',
    'formulaIncomingPage',
    'formulaListSearch',
  ]) {
    params.delete(key);
  }
}

export default function ReportsPage(): ReactElement {
  const { text, language } = useCrmText();
  const navigate = useNavigate();
  const routes = useRouteTree();
  const access = useRouteAccess();
  const readiness = useAgentReadiness();
  const askAgent = useAskAgent();
  const assistant = useAssistantAvailable();
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') === 'mine' ? 'mine' : 'team';
  const metadata = useMetadata();
  const formulaAvailable =
    scope === 'mine' && metadata.data?.settingsAccess === true;
  const formulaActive =
    formulaAvailable && params.get('section') === formulaSection;
  const directory = useDirectory(scope === 'team').data;
  const query = useCrmQuery<Data>(`dashboard?scope=${scope}`, !formulaActive);
  const data = query.data;
  const business = (data?.business ?? {}) as Data;
  const overall = (data?.overall ?? {}) as Data;
  const funnel = rows(data?.funnel);
  const maxCount = Math.max(1, ...funnel.map((r) => Number(r.count)));

  // The assistant writes the analysis in a new conversation in its panel; offered
  // while it can take it.
  const analyze = (): void => {
    if (!readiness.agent) return;
    void askAgent({
      text: toText(text('prompts.analyzeSales')),
      agent: readiness.agent,
    }).catch(() => undefined);
  };

  const section = (key: string, children: ReactNode) =>
    key === activeSection ? (
      <section aria-label={text(key)} className='space-y-2'>
        {children}
      </section>
    ) : null;
  const sectionKeys = [
    ...generalReportSections,
    ...(formulaAvailable ? [formulaSection] : []),
    ...(scope === 'team' ? ['teamSection'] : []),
    ...(directory && scope === 'team' ? ['desk_profile'] : []),
  ];

  const activeSection =
    sectionKeys.find((k) => k === params.get('section')) ?? sectionKeys[0];
  const destination = (path: string) =>
    navigationDestination(path, routes, access);
  const listAction = (entity: Entity, metric: string) => {
    const target = destination(
      reportListPath(entity, metric, scope, activeSection),
    );
    return target ? () => void navigate(target) : undefined;
  };
  const more = destination(
    '/opportunities?' +
      new URLSearchParams({
        scope: scope === 'team' ? 'all' : 'mine',
        reportFrom: reportOrigin(scope, activeSection),
      }).toString(),
  );
  // The value a cell shows and the value its column sorts by: an amount by
  // its total, a source by its label, a rate or a count as a number.
  const display = (row: Data, key: string): ReactNode =>
    key === 'conversionRate'
      ? row[key] == null
        ? '—'
        : `${toText(Math.round(Number(row[key]) * 100))}%`
      : typeof row[key] === 'object' && row[key] !== null
        ? moneyTotals(row[key], language)
        : key === 'source'
          ? text(`options.${toText(row[key])}`, {
              defaultValue: toText(row[key]),
            })
          : toText(row[key] ?? '—');
  const sortValue = (row: Data, key: string): number | string | undefined => {
    const value = row[key];
    if (value === null || value === undefined || value === '') return undefined;
    if (key === 'source') return toText(display(row, key));
    if (typeof value === 'number') return value;
    if (typeof value === 'object') {
      // No amount at all shows as "—" and sorts with the other blanks.
      const amounts = Object.values(value as Record<string, unknown>);
      if (!amounts.length) return undefined;
      return amounts.reduce<number>(
        (sum, amount) => sum + Number(amount ?? 0),
        0,
      );
    }
    const number = Number(value);
    return Number.isFinite(number) ? number : toText(value);
  };
  const table = (
    title: string,
    items: Data[],
    columns: [string, string][],
    keyOf: (row: Data) => string,
  ): ReactElement => (
    <Card className={FRAME}>
      <CardHeader>
        <CardTitle className='text-base'>{text(title)}</CardTitle>
      </CardHeader>
      <CardContent>
        <SortableTable
          rows={items}
          rowKey={keyOf}
          columns={columns.map(([key, label]) => ({
            id: key,
            title: text(label),
            sortValue: (row: Data) => sortValue(row, key),
            cell: (row: Data) => display(row, key),
          }))}
        />
      </CardContent>
    </Card>
  );

  return (
    <CrmFrame
      workspaceToolbar
      title={text('reportsTitle')}
      actions={
        <>
          <div className='flex rounded-lg border p-0.5'>
            {(['mine', 'team'] as const).map((value) => (
              <Button
                key={value}
                size='sm'
                variant={scope === value ? 'secondary' : 'ghost'}
                aria-pressed={scope === value}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.set('scope', value);
                  if (
                    value === 'mine' &&
                    ['teamSection', 'desk_profile'].includes(
                      next.get('section') ?? '',
                    )
                  )
                    next.delete('section');
                  if (value === 'team') {
                    if (next.get('section') === formulaSection)
                      next.delete('section');
                    clearFormulaSelection(next);
                  }
                  setParams(next, { replace: true });
                }}
              >
                {text(value === 'mine' ? 'scopeMine' : 'scopeTeam')}
              </Button>
            ))}
          </div>
          {!formulaActive && assistant && readiness.state !== 'unavailable' ? (
            <Button
              variant='outline'
              disabled={readiness.state !== 'ready'}
              onClick={analyze}
            >
              <Sparkles className='text-primary' />
              {text('dock.q.home.analyze')}
            </Button>
          ) : null}
        </>
      }
    >
      {(formulaAvailable || data) && (
        <nav className='desk-report-nav' aria-label={text('reportSections')}>
          {sectionKeys.map((key) => {
            const Icon = SECTION_ICONS[key];
            return (
              <Button
                key={key}
                size='sm'
                variant={key === activeSection ? 'default' : 'ghost'}
                aria-pressed={key === activeSection}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.set('section', key);
                  if (key !== formulaSection) clearFormulaSelection(next);
                  setParams(next);
                }}
              >
                {Icon && <Icon aria-hidden />}
                {key === formulaSection
                  ? officeFormulaText(language)('report')
                  : text(key)}
              </Button>
            );
          })}
        </nav>
      )}
      {!formulaActive && <ReadFailure query={query} />}
      {formulaActive ? (
        <>
          <PersonalFormulaReports locale={language} />
          <LinkedRecordDrawer requireSource />
        </>
      ) : !data && query.error ? null : !data ? (
        <Loading />
      ) : (
        <>
          {activeSection === 'desk_profile' && directory && (
            <div className='grid gap-3 lg:grid-cols-2'>
              {(['companies', 'contacts'] as const).map((entity) => (
                <Card key={entity} className='p-4'>
                  <CardTitle>{text('entities.' + entity)}</CardTitle>
                  <ProfileChart
                    entity={entity}
                    ids={Object.keys(directory[entity])}
                    directory={directory}
                    choose={(key, value) => {
                      const q = new URLSearchParams({
                        scope: 'all',
                        reportFrom: reportOrigin(scope, activeSection),
                        columnSets: JSON.stringify({ [key]: [value] }),
                      });
                      const target = destination(
                        '/' + entity + '?' + q.toString(),
                      );
                      if (target) void navigate(target);
                    }}
                  />
                </Card>
              ))}
            </div>
          )}
          {section(
            'keyFigures',
            // Four figures to read first, two by two until a row of four
            // fits; each opens its list.
            <div className='@container'>
              <div className='grid grid-cols-1 gap-3 @xs:grid-cols-2 @2xl:grid-cols-4'>
                <Metric
                  title={text('pipeline')}
                  icon={Layers}
                  value={moneyTotals(business.pipeline, language)}
                  note={text('metricNotes.pipeline')}
                  onClick={listAction('opportunities', 'open')}
                />
                <Metric
                  title={text('weighted')}
                  icon={Scale}
                  value={moneyTotals(business.weighted, language)}
                  note={text('metricNotes.weighted')}
                  onClick={listAction('opportunities', 'open')}
                />
                <Metric
                  title={text('wonThisMonth')}
                  icon={Trophy}
                  value={moneyTotals(business.wonThisMonth, language)}
                  note={text('metricNotes.wonThisMonth')}
                  onClick={listAction('opportunities', 'wonThisMonth')}
                />
                <Metric
                  title={text('newLeads')}
                  icon={Inbox}
                  value={Number(business.newLeads ?? 0)}
                  note={text('metricNotes.newLeads')}
                  onClick={listAction('leads', 'newThisMonth')}
                />
              </div>
            </div>,
          )}
          {section(
            'overall',
            <>
              <div className='grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(10rem,1fr))]'>
                <Metric
                  title={text('leadConversionRate')}
                  icon={Percent}
                  value={
                    overall.conversionRate == null
                      ? '—'
                      : `${toText(Math.round(Number(overall.conversionRate) * 100))}%`
                  }
                  note={
                    overall.conversionRate == null
                      ? text('noRate')
                      : text('metricNotes.conversionRate')
                  }
                />
                <Metric
                  title={text('winRate')}
                  icon={Percent}
                  value={
                    overall.winRate == null
                      ? '—'
                      : `${toText(Math.round(Number(overall.winRate) * 100))}%`
                  }
                  note={
                    overall.winRate == null
                      ? text('noRate')
                      : text('metricNotes.winRate')
                  }
                />
                <Metric
                  title={text('customers')}
                  icon={Building2}
                  value={Number(overall.customers ?? 0)}
                  note={text('metricNotes.customers', {
                    share: Number(overall.companies)
                      ? `${toText(Math.round((Number(overall.customers ?? 0) / Number(overall.companies)) * 100))}%`
                      : '0%',
                  })}
                  onClick={listAction('companies', 'customers')}
                />
              </div>
              <Card className={FRAME}>
                <CardHeader className='flex flex-row items-center justify-between'>
                  <CardTitle className='text-base'>{text('funnel')}</CardTitle>
                  {more && (
                    <Link className={recordLinkClass} to={more}>
                      {text('more')} ↗
                    </Link>
                  )}
                </CardHeader>
                <CardContent className='@container space-y-3'>
                  {funnel.map((stage) => (
                    <div
                      key={toText(stage.stage)}
                      className='grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 wrap-anywhere text-xs @lg:grid-cols-[minmax(0,7rem)_minmax(4rem,1fr)_minmax(0,12rem)]'
                    >
                      <span>{text(`options.${toText(stage.stage)}`)}</span>
                      <div className='col-span-full row-start-2 h-3 rounded-md bg-muted @lg:col-span-1 @lg:row-auto @lg:h-6'>
                        <div
                          className='h-full rounded-md ai-office-chart-stage'
                          data-ai-office-stage={toText(stage.stage)}
                          style={{
                            width: `${toText((Number(stage.count) / maxCount) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className='text-right tabular-nums'>
                        <span className='font-medium'>
                          {Number(stage.count)}
                        </span>
                        <span className='ml-2 text-muted-foreground'>
                          {moneyTotals(stage.amount, language)}
                        </span>
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </>,
          )}
          {section(
            'reports.revenueSection',
            <div className='space-y-4'>
              <RevenueReport revenue={data.revenue as Data | undefined} />
              <TrendChart
                title={text('trends')}
                rows={rows(data.trends)}
                language={language}
                table={
                  <SortableTable
                    rows={rows(data.trends)}
                    rowKey={(row) => toText(row.month)}
                    columns={(
                      [
                        ['month', 'month'],
                        ['won', 'options.won'],
                        ['lost', 'options.lost'],
                      ] as const
                    ).map(([key, label]) => ({
                      id: key,
                      title: text(label),
                      sortValue: (row: Data) =>
                        key === 'month'
                          ? toText(row.month)
                          : Number(row[key] ?? 0),
                      cell: (row: Data) =>
                        key === 'month'
                          ? toText(row.month)
                          : Number(row[key] ?? 0),
                    }))}
                  />
                }
              />
            </div>,
          )}
          {section(
            'monthBusiness',
            <>
              <div className='grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(10rem,1fr))]'>
                <Metric
                  title={text('convertedLeads')}
                  icon={CheckCircle2}
                  value={Number(business.convertedLeads ?? 0)}
                  note={text('metricNotes.convertedLeads')}
                  onClick={listAction('leads', 'convertedThisMonth')}
                />
                <Metric
                  title={text('completedThisMonth')}
                  icon={CheckCircle2}
                  value={Number(business.completedThisMonth ?? 0)}
                  note={text('metricNotes.completedThisMonth')}
                  onClick={listAction('tasks', 'completedThisMonth')}
                />
                <Metric
                  title={text('churnedThisMonth')}
                  icon={UserMinus}
                  value={Number(business.churnedThisMonth ?? 0)}
                  tone={
                    Number(business.churnedThisMonth ?? 0) > 0
                      ? 'attention'
                      : 'neutral'
                  }
                  note={text('metricNotes.churnedThisMonth', {
                    added: Number(business.newCompanies ?? 0),
                  })}
                  onClick={listAction('companies', 'churnedThisMonth')}
                />
                <Metric
                  title={text('approvedThisMonth')}
                  icon={ShieldCheck}
                  value={Number(business.approvedThisMonth ?? 0)}
                  note={text('metricNotes.approvedThisMonth')}
                  onClick={listAction('approvals', 'approvedThisMonth')}
                />
                <Metric
                  title={text('rejectedThisMonth')}
                  icon={XCircle}
                  value={Number(business.rejectedThisMonth ?? 0)}
                  note={text('metricNotes.rejectedThisMonth', {
                    rate:
                      business.approvalRate == null
                        ? '—'
                        : `${toText(Math.round(Number(business.approvalRate) * 100))}%`,
                  })}
                  onClick={listAction('approvals', 'rejectedThisMonth')}
                />
              </div>
            </>,
          )}
          {section(
            'reports.lossSection',
            <div className='space-y-4'>
              <ReasonsReport reasons={data.reasons as Data | undefined} />
              <CycleReport cycle={data.cycle as Data | undefined} />
            </div>,
          )}
          {section(
            'sourcesSection',
            table(
              'sources',
              rows(data.sources),
              [
                [
                  'source',
                  fieldLabelKey('leads', 'source', text, 'fields.source'),
                ],
                ['leads', 'entities.leads'],
                ['converted', 'converted'],
                ['conversionRate', 'conversionRate'],
                ['won', 'won'],
              ],
              (row) => toText(row.source),
            ),
          )}
          {scope === 'team' &&
            section(
              'teamSection',
              <div className='space-y-4'>
                {table(
                  'sellers',
                  rows(data.sellers),
                  [
                    ['name', 'owner'],
                    ['pipeline', 'pipeline'],
                    ['wonThisMonth', 'wonThisMonth'],
                    // Named as the overview's attention cards are.
                    ['uncontacted', 'uncontactedCard'],
                    ['staleLeads', 'staleLeads'],
                    ['staleCompanies', 'staleCompanies'],
                    ['staleOpportunities', 'staleOpportunities'],
                    ['overdueTasks', 'overdueTasks'],
                  ],
                  (row) => toText(row.id),
                )}
                <ActivityReport activity={data.activity as Data | undefined} />
              </div>,
            )}
        </>
      )}
    </CrmFrame>
  );
}

// The icon each section carries in the page's navigation: the lead
// sources take the leads' menu icon.
const SECTION_ICONS: Record<string, LucideIcon> = {
  keyFigures: Target,
  overall: Gauge,
  'reports.revenueSection': ChartLine,
  monthBusiness: CalendarDays,
  'reports.lossSection': TrendingDown,
  sourcesSection: Radar,
  [formulaSection]: Calculator,
  teamSection: Users,
};
