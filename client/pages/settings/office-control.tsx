import { officeSettingsEntry } from '../../locales/office-settings-entry.js';
import { officeBusinessRecordText } from '../../locales/office-business-records.js';
import { PageControls } from './office-record-pages.js';
import { SourceList } from './office-source-list.js';
import {
  approvedVersion,
  currentControl,
  changedControlFields,
  visibleDefinition,
} from './office-control-values.js';
import { ControlProfileFields } from './office-control-profile.js';
import { useTrialAccess } from './office-trial-access.js';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router';
import {
  controlFlowKey,
  emptyControlView,
  useControlView,
} from './office-control-navigation.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { matchRouteTree, routeKey } from '../../routing/route-navigation.js';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useCrmApi } from '#components/crm/api';
import { useProfileDesk } from '#components/crm/profile-desk';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Disclosure } from '#components/office/disclosure';
import {
  CollapsibleContent,
  CollapsibleTrigger,
} from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { Input } from '#components/ui/input';
import { Button } from '#components/ui/button';
import { developmentText } from '../../locales/office-development.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import { auditorText } from '../../locales/office-auditor.js';
import { recordLinkClass } from '#components/crm/record-link-style';
import { officeControlText } from '../../locales/office-control-state.js';
import type { OfficeControlState } from '../../../server/providers/crm/office-control-state.js';
import type { Catalog } from '../../c-contract.js';
import type { Entry } from './office-directory.js';
import { kinds, type Version } from './office-draft.js';
import { requestedFlow } from './office-saved.js';
import type { DeveloperResult } from './office-developer-request.js';

function RevisionAccess({
  state,
  label,
  language,
}: {
  state: OfficeControlState['saved'];
  label: 'savedRevision' | 'activeRevision';
  language: string;
}) {
  const officeText = officeControlText(language);
  const audit = auditorText(language);
  const { review } = state;
  const reviewLabel = useId();
  const reviewRegion = useRef<HTMLDivElement>(null);
  return (
    <div>
      <dl>
        <dt>
          {officeText(label)} · V{state.revision}
        </dt>
        <dd>{officeText(state.launch)}</dd>
        {state.limitations.map((item) => (
          <dd key={item}>{officeText(item)}</dd>
        ))}
        {state.sources.length > 0 && <dt>{officeText('sources')}</dt>}
        {state.sources.map((ref) => (
          <dd key={ref.kind + ref.index}>
            {audit(ref.kind)} {ref.index + 1} ·{' '}
            {ref.status === 'unavailable'
              ? audit('unavailableReference')
              : ref.label +
                (ref.status === 'typeChanged'
                  ? ' · ' + audit('typeChanged')
                  : '')}
          </dd>
        ))}
        {state.agents.map((agent) => (
          <dd key={agent.id}>
            {[
              agent.name,
              ...agent.sources,
              ...agent.tools.map((tool) =>
                tool === 'Postfach' ? officeText('mailTool') : tool,
              ),
              officeText(agent.access),
            ]
              .filter(Boolean)
              .join(' · ')}
          </dd>
        ))}
        <dd>{audit(state.modelBinding)}</dd>
      </dl>
      {review && (
        <Button
          data-office-cluster='control'
          type='button'
          variant='link'
          className='min-h-(--office-touch-target) p-0'
          onClick={() => reviewRegion.current?.focus()}
        >
          {officeText('openReview')} · V{state.revision}
        </Button>
      )}
      <div
        ref={reviewRegion}
        role='region'
        aria-labelledby={reviewLabel}
        tabIndex={-1}
        className='rounded-md focus-visible:ring-2 focus-visible:ring-ring'
      >
        <dl>
          <dt id={reviewLabel}>
            {officeText('review')} · V{state.revision}
          </dt>
          <dd>
            {review
              ? officeText(review.passed ? 'passed' : 'failed')
              : officeText('none')}
          </dd>
          {review && !review.current && <dd>{officeText('previous')}</dd>}
          {review?.cases.map((item) => (
            <dd key={item.id}>
              {audit(item.id)} ·{' '}
              {officeText(
                item.passed === null
                  ? 'skipped'
                  : item.passed
                    ? 'passed'
                    : 'failed',
              )}
            </dd>
          ))}
          {review && <dd>{officeText(review.liveModel)}</dd>}
        </dl>
      </div>
    </div>
  );
}

// Request permissions, state and stored evidence for the exact saved revision.
function Effective({
  version,
  history,
  scope,
  viewId,
  controlProfileRevision,
}: {
  version: Version;
  history: Version[];
  scope: string;
  viewId: string;
  controlProfileRevision: number;
}) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const labels = officeControlText(i18n.language);
  const api = useCrmApi();
  const { flowId, revision, definition } = version;
  const query = useQuery({
    queryKey: [
      'office-control',
      scope,
      viewId,
      i18n.language,
      flowId,
      revision,
      definition.profileId,
      controlProfileRevision,
    ],
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) =>
      (
        await api<{ data: DeveloperResult & { control?: OfficeControlState } }>(
          'systemSettings/officeFlows/proposal/develop',
          'POST',
          {
            flowId,
            expectedRevision: revision,
            definition,
            controlProfileRevision,
          },
          undefined,
          signal,
        )
      ).data,
  });
  if (query.isPending || query.isFetching || query.isPaused)
    return <p role='status'>{officeText('loading')}</p>;
  if (
    query.isError ||
    query.data.version !== 1 ||
    query.data.status !== 'catalog'
  )
    return <p role='alert'>{officeText('savedOnly')}</p>;
  const { configured, effective, options, reason, control } = query.data;
  if (!currentControl(version, history, controlProfileRevision, control))
    return <p role='alert'>{officeText('savedOnly')}</p>;
  const fieldCopy = flowProposalText(i18n.language);
  const optionLabel = (label: string) => {
    const path = /^steps\.([^.]+)\.(.+)$/u.exec(label);
    if (!path) return label;
    const index =
      definition.steps?.findIndex((step) => step.id === path[1]) ?? -1;
    return [
      index < 0 ? labels('missingStep') : labels('step') + ' ' + (index + 1),
      ...path[2].split('.').map(fieldCopy.field),
    ].join(' · ');
  };
  const approved =
    control?.active &&
    approvedVersion(version, control.active.revision, history);
  const changes = approved
    ? changedControlFields(definition, approved.definition, i18n.language)
    : [];
  return (
    <>
      {control && (
        <>
          <section
            data-office-cluster='panel'
            data-revision-comparison=''
            className='space-y-2 rounded-md border p-3'
          >
            {control.active ? (
              approved ? (
                <>
                  <h3 className='font-semibold'>
                    {labels('compare')} · V{revision} / V{approved.revision} ·{' '}
                    {changes.length}
                  </h3>
                  <p className='text-sm text-muted-foreground'>
                    {labels('comparisonNote')}
                  </p>
                  {!changes.length && <p>{labels('same')}</p>}
                  {changes.length > 0 && (
                    <dl className='divide-y'>
                      {changes.map((row) => (
                        <div
                          key={row.key}
                          className='grid min-w-0 gap-1 py-2 sm:grid-cols-2'
                        >
                          <dt className='font-medium sm:col-span-2'>
                            {row.label}
                          </dt>
                          <dd className='min-w-0 whitespace-pre-wrap'>
                            <strong>
                              {labels('savedValue')} · V{revision}
                            </strong>
                            <br />
                            {row.saved}
                          </dd>
                          <dd className='min-w-0 whitespace-pre-wrap'>
                            <strong>
                              {labels('approvedValue')} · V{approved.revision}
                            </strong>
                            <br />
                            {row.approved}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </>
              ) : (
                <p role='alert'>{labels('missingVersion')}</p>
              )
            ) : (
              <p>
                {labels(
                  control.saved.launch === 'inactive'
                    ? 'noApproval'
                    : 'sameRevision',
                )}
              </p>
            )}
          </section>
          <RevisionAccess
            state={control.saved}
            label='savedRevision'
            language={i18n.language}
          />
          {control.active && (
            <RevisionAccess
              state={control.active}
              label='activeRevision'
              language={i18n.language}
            />
          )}
        </>
      )}
      <dl>
        <dt>{officeText('configured')}</dt>
        <dd>{configured.join(' · ') || officeText('none')}</dd>
        <dt>{officeText('controlScope')}</dt>
        <dd>{effective.join(' · ') || officeText('none')}</dd>
        <dt>{officeText('access')}</dt>
        {(reason || !options.length) && <dd>{reason || officeText('none')}</dd>}
        {options.map((o) => (
          <dd key={o.type + ':' + o.id}>
            {[
              optionLabel(o.label),
              o.purpose,
              o.source,
              o.requires,
              o.blocked || o.operations.join(' · '),
            ]
              .filter(Boolean)
              .join(' · ')}
          </dd>
        ))}
      </dl>
    </>
  );
}

function ControlDisclosure({
  children,
  label,
  identity,
  open,
  onOpenChange,
}: {
  children: ReactNode;
  label: string;
  identity: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  function closeOnEscape(event: KeyboardEvent) {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenChange(false);
    trigger.current?.focus();
  }
  return (
    <Disclosure
      data-flow-control=''
      className='min-w-0 rounded-lg border bg-card'
      open={open}
      onOpenChange={onOpenChange}
      onKeyDown={closeOnEscape}
    >
      <CollapsibleTrigger
        ref={trigger}
        data-control-trigger={identity}
        data-office-cluster='control'
        className='flex min-h-(--office-touch-target) w-full min-w-0 items-center justify-between gap-2 rounded-lg p-3 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring'
      >
        <span className='min-w-0 wrap-anywhere'>{label}</span>
        <ChevronDown aria-hidden='true' className='shrink-0' />
      </CollapsibleTrigger>
      <CollapsibleContent className='space-y-3 px-3 pb-3'>
        {children}
      </CollapsibleContent>
    </Disclosure>
  );
}

interface ControlData {
  directory: Entry[];
  catalog: Catalog;
  history: Version[];
}

type ControlProps = ControlData & { scope: string };

export function ControlList(props: ControlProps) {
  return (
    <ControlContents
      data-office-cluster='panel'
      {...props}
      {...useControlView(props.scope)}
    />
  );
}

function ControlContents({
  directory,
  catalog,
  history,
  scope,
  view,
  change,
}: ControlProps & ReturnType<typeof useControlView>) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const copy = flowProposalText(i18n.language);
  const labels = officeControlText(i18n.language);
  const { profile, query: search, kind, priority, openFlows } = view;
  const viewId = useId();
  const [filters, setFilters] = useState(
    () => view.focus === 'priority-filter' || view.focus === 'kind-filter',
  );
  const term = search.trim().toLocaleLowerCase(i18n.language);
  const routes = useRouteTree();
  const { denied, loading } = useRouteAccess();
  function canOpen(path: string, name: string) {
    const matches = matchRouteTree(routes, path);
    return (
      !loading &&
      matches?.at(-1)?.route.name === name &&
      matches.every(({ route }) => !denied.has(routeKey(route)))
    );
  }
  const main = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(view.focus);
  const selected = directory.filter((e) => e.profileId === profile);
  const entry =
    selected.length === 1 && selected[0].revision === view.profileRevision
      ? selected[0]
      : undefined;
  const matches = entry?.bound
    ? catalog.profiles.filter(
        (p) => p.id === profile && p.revision === entry.revision,
      )
    : [];
  const match = matches.length === 1 ? matches[0] : undefined;
  useLayoutEffect(() => {
    if (profile && !entry) {
      change({
        ...emptyControlView,
        profileRevision: undefined,
        focus: undefined,
      });
    }
    if (loading || !returnFocus.current) return;
    const nodes = main.current?.querySelectorAll<HTMLElement>(
      '[data-control-return]:not(:disabled), [data-control-trigger]',
    );
    const target = Array.from(nodes ?? []).find(
      (node) =>
        node.dataset.controlReturn === returnFocus.current ||
        node.dataset.controlTrigger === returnFocus.current,
    );
    const trigger = Array.from(nodes ?? []).find(
      (node) =>
        node.dataset.controlTrigger &&
        (returnFocus.current === 'version:' + node.dataset.controlTrigger ||
          returnFocus.current === 'flows:' + node.dataset.controlTrigger),
    );
    const fallback =
      main.current?.querySelector<HTMLButtonElement>(
        '[data-control-return=profile-selector]:not(:disabled)',
      ) ?? searchInput.current;
    const visibleTarget =
      target?.closest('[hidden], [inert]') ||
      (target && getComputedStyle(target).visibility === 'hidden') ||
      (target?.dataset.controlReturn === 'filter-toggle' &&
        getComputedStyle(target).display === 'none')
        ? undefined
        : target;
    (visibleTarget ?? trigger ?? fallback)?.focus();
    returnFocus.current = undefined;
    change({ focus: undefined });
  }, [change, entry, loading, profile]);
  const availableProfile =
    entry && !entry.inactive && (!entry.bound || (match && !match.draft));
  const profileLink =
    availableProfile && canOpen('/arbeitsprofile', 'profile-preview')
      ? {
          pathname: '/arbeitsprofile',
          search: (match
            ? new URLSearchParams({
                work: match.id,
                revision: String(match.revision),
              })
            : new URLSearchParams({ local: entry.profileId })
          ).toString(),
        }
      : undefined;
  const opensFlows = availableProfile && canOpen('/ablaeufe', 'office-flows');
  const flowLink = opensFlows
    ? {
        pathname: '/ablaeufe',
        search: new URLSearchParams({
          profile: entry.profileId,
          profileRevision: String(entry.revision),
        }).toString(),
      }
    : undefined;
  const purposeKinds = [
    officeText('sales'),
    officeText('legalSearch'),
    officeText('maintenance'),
    officeText('customPurpose'),
  ];
  const source = match && catalog.templateLinks?.[match.id];
  function sources(
    group:
      | 'accounts'
      | 'companies'
      | 'contacts'
      | 'tasks'
      | 'domains'
      | 'excluded'
      | 'labels',
    ids: string[],
    visible: { id: string; name: string }[],
  ) {
    const labels = new Map<string, string | undefined>();
    for (const item of visible)
      labels.set(item.id, labels.has(item.id) ? undefined : item.name);
    const rows = [...new Set(ids)].map((id) => {
      const name = labels.get(id);
      const original =
        group === 'companies' || group === 'contacts' || group === 'tasks';
      return {
        id,
        name: name || officeText('unavailable'),
        path:
          name && original && /^[a-zA-Z0-9_-]+$/.test(id)
            ? '/' + group + '/' + id
            : undefined,
      };
    });
    return (
      <SourceList
        data-office-cluster='panel'
        group={group}
        title={officeText(group)}
        rows={rows}
        language={i18n.language}
        selection={view.source}
        select={(source) => change({ source, focus: undefined })}
        remember={(focus, anchor) =>
          change({
            focus,
            source:
              view.source?.group === group
                ? { ...view.source, anchor }
                : view.source,
          })
        }
      />
    );
  }
  const revisions = history.filter((v) => v.definition.profileId === profile);
  const rows = entry
    ? revisions
        .filter(
          ({ definition: d, archived, launchBlocked, knowledgeReview }) =>
            (!kind || d.kind === kind) &&
            (!priority || (!archived && (launchBlocked || knowledgeReview))) &&
            [
              entry.name,
              d.name,
              d.agent,
              d.agentSlot,
              ...(d.steps ?? []).flatMap((s) => [s.agent, s.agentSlot]),
            ].some((label) =>
              label?.toLocaleLowerCase(i18n.language).includes(term),
            ),
        )
        .sort(
          (a, b) =>
            a.definition.name.localeCompare(b.definition.name) ||
            b.revision - a.revision,
        )
    : [];
  const pageSize = 8;
  const anchor = rows.findIndex(
    (v) => controlFlowKey(v.flowId, v.revision) === view.flowAnchor,
  );
  const page = Math.floor(Math.max(0, anchor) / pageSize);
  const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
  function describe(value: unknown): string {
    if (value == null || value === '') return '';
    if (typeof value === 'boolean') return copy.text(value ? 'yes' : 'no');
    if (Array.isArray(value))
      return value.map(describe).filter(Boolean).join(' · ');
    if (typeof value === 'object')
      return Object.entries(value)
        .flatMap(([key, part]) => {
          const line = describe(part);
          return line ? [copy.field(key) + ' — ' + line] : [];
        })
        .join(' · ');
    return typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : '';
  }
  return (
    <div ref={main} data-office-cluster='panel' className='space-y-3'>
      <p className='max-w-prose text-sm text-muted-foreground'>
        {labels('reviewPurpose')}
      </p>
      <div className='grid min-w-0 max-w-xl gap-2'>
        <OfficeSelect
          options={directory.map((e) => ({
            id: e.profileId,
            name: [
              e.name,
              e.bound ? officeText('profile') : officeText('local'),
              'V' + e.revision,
            ].join(' · '),
          }))}
          placeholder={officeText('profile')}
          hideLabel
          label={officeText('profile')}
          value={entry ? profile : ''}
          data-control-return='profile-selector'
          onChange={(next) =>
            change({
              ...emptyControlView,
              profile: next,
              profileRevision: directory.find((e) => e.profileId === next)
                ?.revision,
              focus: undefined,
            })
          }
        />
      </div>
      {!directory.length && <p role='status'>{officeText('empty')}</p>}
      {entry && (
        <div className='grid gap-3 wrap-anywhere' key={entry.profileId}>
          <section className='rounded-xl border bg-card p-4 shadow-sm sm:p-5'>
            <h2 className='text-lg font-semibold'>
              {entry.name} · V{entry.revision}{' '}
              {entry.inactive
                ? officeText('inactive')
                : match?.draft
                  ? officeText('draft')
                  : ''}
            </h2>
            <p>
              {[
                purposeKinds[entry.kind] ?? officeText('unavailable'),
                entry.private && officeText('privatePurpose'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {entry.bound && !match && (
              <p role='alert'>{officeText('savedOnly')}</p>
            )}
            {match && (
              <>
                <dl className='mt-3 grid gap-3 border-t pt-3 sm:grid-cols-2'>
                  {match.subtitle && (
                    <div>
                      <dt>{officeText('purpose')}</dt>
                      <dd>{match.subtitle}</dd>
                    </div>
                  )}
                  <div>
                    <dt>{officeText('scope')}</dt>
                    <dd>
                      {catalog.scopes.find((s) => s.id === match.scope)?.name ||
                        officeText('none')}
                    </dd>
                  </div>
                </dl>
                <div className='mt-3 grid min-w-0 items-start gap-3 sm:grid-cols-2 xl:grid-cols-3'>
                  {sources(
                    'labels',
                    match.labels.map((l) => l.id),
                    match.labels.map((l) => ({
                      id: l.id,
                      name:
                        l.name +
                        (l.active ? '' : ' (' + officeText('inactive') + ')'),
                    })),
                  )}
                  {sources('accounts', match.accounts, catalog.accounts)}
                  {sources(
                    'companies',
                    match.companies,
                    catalog.companies.filter((c) => c.scope === match.scope),
                  )}
                  {sources(
                    'contacts',
                    match.contacts,
                    catalog.contacts.filter((c) => c.scope === match.scope),
                  )}
                  {sources('tasks', match.tasks ?? [], catalog.tasks ?? [])}
                  {sources(
                    'domains',
                    match.domains,
                    match.domains.map((name) => ({ id: name, name })),
                  )}
                  {sources(
                    'excluded',
                    match.excluded,
                    match.excluded.map((name) => ({ id: name, name })),
                  )}
                </div>
                {source && (
                  <dl className='mt-3 grid min-w-0 gap-1 border-t pt-3'>
                    <dt>{officeText('origin')}</dt>
                    <dd>
                      {catalog.profiles.find(
                        (p) =>
                          p.id === source.sourceId &&
                          p.scope === match.scope &&
                          p.id !== match.id,
                      )?.name || officeText('unavailable')}{' '}
                      · V{source.sourceRevision}
                    </dd>
                  </dl>
                )}
              </>
            )}
            {match && (
              <ControlProfileFields
                profile={match}
                catalog={catalog}
                language={i18n.language}
                open={view.profileDetails}
                onOpenChange={(open) => change({ profileDetails: open })}
              />
            )}
            {(profileLink || flowLink) && (
              <div
                data-office-cluster='navigation'
                className='flex min-w-0 flex-wrap items-baseline gap-x-4'
              >
                {profileLink && (
                  <Link
                    to={profileLink}
                    data-control-return='profile'
                    onClick={() => change({ focus: 'profile' })}
                    className={recordLinkClass}
                  >
                    {officeText(match ? 'profileWork' : 'localEdit')}
                  </Link>
                )}
                {flowLink && (
                  <Link
                    to={flowLink}
                    data-control-return='profile-flows'
                    onClick={() => change({ focus: 'profile-flows' })}
                    className={recordLinkClass}
                  >
                    {officeText('openDesign')}
                  </Link>
                )}
              </div>
            )}
          </section>
          <h2 className='mt-2 text-base font-semibold'>
            {labels('flowVersions')}{' '}
            <span className='text-muted-foreground tabular-nums'>
              {rows.length}
            </span>
          </h2>
          {revisions.length > 0 && (
            <div className='grid min-w-0 max-w-5xl gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]'>
              <div className='flex min-w-0 gap-2'>
                <Input
                  ref={searchInput}
                  type='search'
                  data-control-return='search-filter'
                  aria-label={officeText('search')}
                  placeholder={labels('findFlow')}
                  value={entry ? search : ''}
                  className='min-h-(--office-touch-target) min-w-0'
                  readOnly={!entry}
                  onChange={(event) => change({ query: event.target.value })}
                />
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-(--office-touch-target) sm:hidden'
                  data-control-return='filter-toggle'
                  aria-controls={viewId + '-filters'}
                  aria-expanded={filters}
                  onClick={() => setFilters(!filters)}
                >
                  {labels('filters')}
                  {kind || priority
                    ? ' (' + [kind, priority].filter(Boolean).length + ')'
                    : ''}
                </Button>
              </div>
              <div
                id={viewId + '-filters'}
                className={
                  (filters ? 'grid' : 'hidden') +
                  ' min-w-0 gap-2 sm:grid sm:grid-cols-2'
                }
              >
                <OfficeSelect
                  options={kinds.map((id) => ({ id, name: officeText(id) }))}
                  placeholder={officeText('all')}
                  hideLabel
                  label={officeText('kind')}
                  data-control-return='kind-filter'
                  value={entry ? kind : ''}
                  disabled={!entry}
                  onChange={(next) => change({ kind: next })}
                />
                <OfficeSelect
                  options={[{ id: 'review', name: labels('needsReview') }]}
                  placeholder={labels('allPriorities')}
                  hideLabel
                  label={labels('priority')}
                  data-control-return='priority-filter'
                  value={entry ? priority : ''}
                  disabled={!entry}
                  onChange={(next) => change({ priority: next })}
                />
              </div>
            </div>
          )}
          {revisions.length > 0 && (kind || search || priority) && (
            <Button
              data-office-cluster='control'
              type='button'
              variant='outline'
              className='min-h-(--office-touch-target)'
              onClick={() => {
                change({ kind: '', query: '', priority: '' });
                searchInput.current?.focus();
              }}
            >
              {labels('clearFilters')}
            </Button>
          )}
          {!rows.length && (
            <p role='status'>
              {revisions.length ? labels('noMatchingFlows') : labels('noFlows')}
            </p>
          )}
          {rows.length > pageSize && (
            <PageControls
              data-office-cluster='control'
              current={page}
              last={Math.ceil(rows.length / pageSize) - 1}
              count={rows.length}
              size={pageSize}
              text={officeBusinessRecordText(i18n.language)}
              onPage={(next) => {
                const target = rows[next * pageSize];
                change({
                  flowAnchor: controlFlowKey(target.flowId, target.revision),
                });
              }}
            />
          )}
          {visible.map((v) => {
            const d = visibleDefinition(v.definition, i18n.language);
            const versionParams = new URLSearchParams({
              profile: entry.profileId,
              profileRevision: String(entry.revision),
              flow: v.flowId,
              revision: String(v.revision),
            });
            const current =
              requestedFlow(revisions, profile, versionParams) === v;
            const statuses = [
              officeText(
                v.archived ? 'archived' : v.active ? 'active' : 'saved',
              ),
              v.knowledgeReview ? officeText('knowledgeReview') : '',
              v.launchBlocked ? officeText('locked') : '',
            ]
              .filter(Boolean)
              .join(' · ');
            const fields = [
              [officeText('profile'), d.profileName],
              [officeText('purpose'), d.instructions],
              [officeText('recipe'), d.recipe],
              [officeText('skill'), d.documentSkill],
              [officeText('trigger'), [d.start, d.event]],
              [officeText('source'), d.sourceSettings],
              [officeText('rules'), d.ruleIds],
              ...(d.kind === 'automation' && !d.agent && !d.agentSlot
                ? []
                : [[officeText('agent'), d.agent] as const]),
              ...(d.agentSlot
                ? [[copy.field('agentSlot'), d.agentSlot] as const]
                : []),
              [
                officeText('steps'),
                d.steps.map(
                  (step, i) =>
                    officeControlText(i18n.language)('step') +
                    ' ' +
                    (i + 1) +
                    ' · ' +
                    describe(step),
                ),
              ],
              [officeText('targets'), [d.goals, d.mapping]],
              [officeText('evidence'), d.outputSettings],
            ] as const;
            const id = controlFlowKey(v.flowId, v.revision);
            return (
              <ControlDisclosure
                key={id}
                identity={id}
                label={`${d.name} · ${officeText(d.kind)} · V${v.revision} · ${statuses}`}
                open={openFlows.includes(id)}
                onOpenChange={(open) =>
                  change({
                    openFlows: open
                      ? [...openFlows, id]
                      : openFlows.filter((key) => key !== id),
                  })
                }
              >
                <dl className='grid gap-2'>
                  {fields.map(([label, value]) => (
                    <div key={label}>
                      <dt className='font-medium'>{label}</dt>
                      <dd className='whitespace-pre-wrap'>
                        {describe(value) || officeText('none')}
                      </dd>
                    </div>
                  ))}
                </dl>
                {current && availableProfile ? (
                  <Effective
                    version={v}
                    history={history}
                    scope={scope}
                    viewId={viewId}
                    controlProfileRevision={entry.revision}
                  />
                ) : (
                  <p>{officeText('savedOnly')}</p>
                )}
                {flowLink && current && (
                  <Link
                    className={recordLinkClass}
                    data-control-return={'version:' + id}
                    onClick={() =>
                      change({ focus: 'version:' + id, flowAnchor: id })
                    }
                    to={{
                      pathname: flowLink.pathname,
                      search: versionParams.toString(),
                    }}
                  >
                    {officeText('openSavedFlow')} · V{v.revision}
                  </Link>
                )}
                {flowLink && (
                  <Link
                    to={flowLink}
                    data-control-return={'flows:' + id}
                    onClick={() =>
                      change({ focus: 'flows:' + id, flowAnchor: id })
                    }
                    className={recordLinkClass}
                  >
                    {officeText('openDesign')}
                  </Link>
                )}
              </ControlDisclosure>
            );
          })}
        </div>
      )}
    </div>
  );
}
export function OfficeControl() {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const { stamp, client, error, refetch } = useProfileDesk();
  const { key } = useLocation();
  return (
    <PageContainer data-office-control='' className='h-full overflow-auto'>
      <PageHeader
        title={officeSettingsEntry(i18n.language).effective}
        actions={
          <Link className={recordLinkClass} to='?'>
            {' '}
            {officeText('back')}
          </Link>
        }
      />
      {error ? (
        <ControlReadError retry={() => void refetch()} />
      ) : !stamp ? (
        <p role='status'>{officeText('loading')}</p>
      ) : (
        <VerifiedControl
          data-office-cluster='panel'
          key={JSON.stringify([stamp.scope, key])}
          scope={stamp.scope}
          locationKey={key}
          catalog={() => client.catalog()}
          verify={refetch}
        />
      )}
    </PageContainer>
  );
}

function VerifiedControl({
  scope,
  locationKey,
  catalog,
  verify,
}: {
  scope: string;
  locationKey: string;
  catalog: () => Promise<Catalog>;
  verify: ReturnType<typeof useProfileDesk>['refetch'];
}) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const api = useCrmApi();
  const { view, change } = useControlView(scope);
  const [check, setCheck] = useState(0);
  const viewRoot = useRef<HTMLDivElement>(null);
  const recheck = useCallback(() => {
    const active = viewRoot.current?.ownerDocument.activeElement;
    if (active && viewRoot.current?.contains(active)) {
      const target =
        active.getAttribute('data-control-return') ??
        active
          .closest('[data-flow-control]')
          ?.querySelector('[data-control-trigger]')
          ?.getAttribute('data-control-trigger');
      change({ focus: target ?? 'profile-selector' });
    }
    setCheck((previous) => previous + 1);
  }, [change]);
  useTrialAccess(view.profile, recheck);

  const query = useQuery({
    queryKey: [
      'office-control-overview',
      scope,
      locationKey,
      i18n.language,
      check,
    ],
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }): Promise<ControlData> => {
      if (check) {
        const access = await verify();
        if (signal.aborted || !access.isSuccess || access.data?.scope !== scope)
          throw new Error('Access scope changed');
      }
      const [profiles, directory, history] = await Promise.all([
        catalog(),
        api<{ data: Entry[] }>(
          'systemSettings/officeDirectory',
          'GET',
          undefined,
          undefined,
          signal,
        ),
        api<{ data: Version[] }>(
          'systemSettings/officeFlows',
          'GET',
          undefined,
          undefined,
          signal,
        ),
      ]);
      return {
        catalog: profiles,
        directory: directory.data,
        history: history.data,
      };
    },
  });
  if (query.isError) return <ControlReadError retry={recheck} />;
  if (!query.data || query.isFetching || query.isPaused)
    return <p role='status'>{officeText('loading')}</p>;
  return (
    <div ref={viewRoot} data-office-cluster='panel'>
      <ControlContents
        data-office-cluster='panel'
        scope={scope}
        {...query.data}
        view={view}
        change={change}
      />
    </div>
  );
}

function ControlReadError({ retry }: { retry: () => void }) {
  const { i18n } = useTranslation();
  const officeText = developmentText(i18n.language);
  const labels = officeControlText(i18n.language);
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <p role='alert'>{officeText('loadFailed')}</p>
      <Button
        data-office-cluster='control'
        type='button'
        variant='outline'
        className='min-h-(--office-touch-target)'
        onClick={retry}
      >
        {labels('retry')}
      </Button>
    </div>
  );
}
