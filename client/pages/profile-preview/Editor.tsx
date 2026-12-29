import { describeDesign } from './profile-design-options.js';
import { ReviewValues } from '../settings/office-source-list.js';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '#components/ui/collapsible';
import { Switch } from '#components/ui/switch';
import { useProfileTrail } from './profile-trail.js';
import { ProfileMailReview } from '#components/crm/mail-review';
import { DeskHeader } from '#components/crm/desk-header';
import { moduleText } from '../../locales/c-modules.js';
import { SharedCompanies } from './SharedCompanies.js';
import type { ModuleClient } from '../../c-modules.js';
import type { TransferExit } from './Transfer.js';
import type { TransferPlanClient } from '../../c-transfer-connections.js';
import Modules from './Modules.js';
import {
  TransferConnections,
  type ConnectionState,
} from './TransferConnections.js';
import { Team } from './Team.js';
import ImportPanel from './ImportPanel.js';
import History from './History.js';
import { createProfileFromPreset, profilePresets } from './profile-presets.js';
import type { ArchiveClient } from '../../c-contract.js';
import { createUuid } from '@nocobase/app-client';
import {
  ChevronDown,
  ChevronRight,
  Sparkles,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Database,
  Eye,
  Link2,
  Palette,
  Plus,
  Tags,
  Redo2,
  Undo2,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ShellDraft } from '../../routing/shell-draft.js';
import { useCrmText } from '#components/crm/api';
import { PageContainer } from '#components/page-container';
import { PageHeader } from '#components/page-header';
import { Alert, AlertDescription } from '#components/ui/alert';
import { Button } from '#components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '#components/ui/alert-dialog';
import { Card, CardContent, CardHeader, CardTitle } from '#components/ui/card';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { OfficeSelect } from '#components/office/OfficeSelect';
import type {
  Catalog,
  Choice,
  OfficeClient,
  Profile,
} from '../../c-contract.js';
import {
  editorText,
  type EditorText,
  type EditorWord,
} from '../../locales/c-editor.js';
import { EditorDesign, ProfileMark, ProfileTile } from './EditorDesign.js';
import { EditorAddresses, EditorChoices } from './EditorSources.js';
import { EditorTypes } from './EditorTypes.js';
import './profile-conversation.css';
import { profileDecisions, scopeChange } from './profile-decisions.js';
import { ProfilePlanFields } from './ProfilePlanSteps.js';
import { usePlanSteps, type ColumnEdits } from './use-plan-steps.js';
import { useEditorHistory } from './EditorHistory.js';
import { sameAmendmentBase } from './profile-amendment.js';
import { ProfilePlanner } from './ProfilePlanner.js';
import { ProfileReply } from './ProfileReply.js';
import { profileDialogText } from './profile-dialog-text.js';
import { EditorLogo } from './EditorLogo.js';

const steps = [
  { title: 'design', heading: 'designHeading', icon: Palette },
  { title: 'kinds', heading: 'kinds', icon: Tags },
  { title: 'sources', heading: 'sourcesHeading', icon: Database },
  { title: 'relevance', heading: 'relevanceHeading', icon: Link2 },
  { title: 'review', heading: 'reviewHeading', icon: Eye },
] as const;

const guideQuestions = [
  'guidedDesign',
  'guidedKinds',
  'guidedSources',
  'guidedRelevance',
  'guidedReview',
] as const;

const sourceKeys = ['accounts', 'companies', 'contacts'] as const;
type TransferMode = 'update' | 'copy' | 'example' | 'saveAs';
export type ProfileEditorProps = {
  api: OfficeClient;
  onDone?: (profile?: Profile) => void;
  initialProfile?: Profile;
  starter?: Pick<Profile, 'icon' | 'name' | 'color'>;
  allowWrite?: boolean;
  renderSettingsProfiles?: (catalog: Catalog) => ReactNode;
  renderTransfer?: (
    profile: Profile | undefined,
    mode: TransferMode,
    exit: React.RefObject<TransferExit | null>,
  ) => ReactNode;
};

function emptyProfile(): Profile {
  return {
    id: '',
    revision: 0,
    name: '',
    scope: '',
    icon: 'neutral',
    color: 'copper',
    labels: [],
    companies: [],
    contacts: [],
    accounts: [],
    domains: [],
    excluded: [],
    draft: true,
  };
}

function addressValues(value: string) {
  return [
    ...new Set(
      value
        .split(/\r?\n/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
}

function scopeName(catalog: Catalog, profile: Profile, officeText: EditorText) {
  return (
    catalog.scopes.find((scope) => scope.id === profile.scope)?.name ??
    officeText('notAvailable')
  );
}

function Relevance({
  profile,
  catalog,
  domains,
  excluded,
  setDomains,
  setExcluded,
  patch,
  t: officeText,
  disabled,
}: {
  profile: Profile;
  catalog: Catalog;
  domains: string;
  excluded: string;
  setDomains: (value: string) => void;
  setExcluded: (value: string) => void;
  patch: (change: Partial<Profile>) => void;
  t: EditorText;
  disabled: boolean;
}) {
  const companies = catalog.companies.filter(
    (company) => company.scope === profile.scope,
  );
  const contacts = catalog.contacts.filter(
    (contact) => contact.scope === profile.scope,
  );
  return (
    <div className='desk-relevance grid min-w-0 gap-4'>
      <EditorChoices
        name='companies'
        choices={companies}
        selected={profile.companies}
        change={(ids) => patch({ companies: ids })}
        t={officeText}
        disabled={disabled}
      />
      <EditorChoices
        name='contacts'
        choices={contacts}
        selected={profile.contacts}
        change={(ids) => patch({ contacts: ids })}
        t={officeText}
        disabled={disabled}
        detail={officeText('contactHint')}
      />
      <ImportPanel
        profile={{
          ...profile,
          domains: addressValues(domains),
          excluded: addressValues(excluded),
        }}
        catalog={catalog}
        disabled={disabled}
        patch={patch}
      />
      <EditorAddresses
        name='domains'
        value={domains}
        change={setDomains}
        t={officeText}
        disabled={disabled}
      />
      <EditorAddresses
        name='excluded'
        value={excluded}
        change={setExcluded}
        t={officeText}
        disabled={disabled}
      />
    </div>
  );
}

function Review({
  language,
  previous,
  proposed,
  available,
  edit,
  t: officeText,
}: {
  language?: string;
  previous: Profile;
  proposed: Profile;
  available: Catalog;
  edit?: (step: number) => void;
  t: EditorText;
}) {
  const sourceNames = (key: (typeof sourceKeys)[number], profile: Profile) => {
    const choices: Choice[] =
      key === 'accounts'
        ? available.accounts
        : available[key].filter((choice) => choice.scope === profile.scope);
    const byId = new Map(choices.map((choice) => [choice.id, choice]));
    return profile[key].map((id) => {
      const row = byId.get(id);
      return row
        ? row.name + ' · ' + row.id.slice(0, 8)
        : officeText('notAvailable');
    });
  };
  const tasks = new Map(available.tasks?.map((task) => [task.id, task]));
  const names = (profile: Profile) =>
    [
      { key: 'name', values: [profile.name], step: 0 },
      {
        key: 'status',
        values: [officeText(profile.draft ? 'inactiveDraft' : 'active')],
        step: steps.length - 1,
      },
      { key: 'subtitle', values: [profile.subtitle ?? ''], step: 0 },
      {
        key: 'scope',
        values: [scopeName(available, profile, officeText)],
        step: 0,
      },
      ...sourceKeys.map((key) => ({
        key,
        values: sourceNames(key, profile),
        step: key === 'accounts' ? 2 : 3,
      })),
      {
        key: 'tasks',
        values: (profile.tasks ?? []).map((id) => {
          const task = tasks.get(id);
          return task
            ? [task.name, task.dueAt, id.slice(0, 8)].join(' · ')
            : officeText('notAvailable');
        }),
        step: 2,
      },
      { key: 'domains', values: profile.domains, step: 3 },
      { key: 'excluded', values: profile.excluded, step: 3 },
    ] satisfies { key: EditorWord; values: string[]; step: number }[];
  function changeTitle(label: EditorWord, step: number) {
    return edit ? (
      <Button
        type='button'
        variant='outline'
        className='h-auto min-h-(--office-touch-target) w-fit max-w-full whitespace-normal text-start'
        onClick={() => edit(step)}
      >
        {officeText(label)}
      </Button>
    ) : (
      <h4 className='font-medium'>{officeText(label)}</h4>
    );
  }
  const previousByKey = new Map(
    names(previous).map((row) => [row.key, row.values]),
  );
  const changedRows = names(proposed).filter((row) => {
    if (
      row.key === 'companies' ||
      row.key === 'contacts' ||
      row.key === 'accounts' ||
      row.key === 'tasks'
    ) {
      return (
        JSON.stringify(previous[row.key] ?? []) !==
        JSON.stringify(proposed[row.key] ?? [])
      );
    }
    const initial = previousByKey.get(row.key);
    return JSON.stringify(row.values) !== JSON.stringify(initial);
  });
  const appearance =
    previous.icon !== proposed.icon ||
    previous.color !== proposed.color ||
    previous.motif !== proposed.motif ||
    previous.logo?.png !== proposed.logo?.png ||
    Boolean(previous.logo?.hidden) !== Boolean(proposed.logo?.hidden);
  function changedLinks(profile: Profile, other: Profile) {
    const references = new Map(
      profile.labels.map((label, i) => [label.id, i + 1 + ' · ' + label.name]),
    );
    const otherLinks = new Map(
      other.labels.map((label) => [label.id, new Set(label.related)]),
    );
    return profile.labels.flatMap((label) =>
      label.related
        .filter((id) => !otherLinks.get(label.id)?.has(id))
        .map(
          (id) =>
            references.get(label.id) +
            ' → ' +
            (references.get(id) ?? officeText('notAvailable')),
        ),
    );
  }
  const removedLinks = changedLinks(previous, proposed);
  const addedLinks = changedLinks(proposed, previous);
  const appearanceOfLabels = (profile: Profile) =>
    profile.labels.map(({ id, name, kind, active, icon, color }) => [
      id,
      name,
      kind,
      active,
      icon,
      color,
    ]);
  const labelsChanged =
    JSON.stringify(appearanceOfLabels(previous)) !==
    JSON.stringify(appearanceOfLabels(proposed));
  return (
    <div className='grid min-w-0 gap-4'>
      <div className='grid min-w-0 gap-3 md:grid-cols-2'>
        {previous.revision > 0 && (
          <div className='grid min-w-0 gap-2'>
            <h3 className='text-sm font-medium'>
              {officeText('previous')} · {officeText('version')}{' '}
              {previous.revision}
            </h3>
            <ProfileTile
              profile={previous}
              scope={scopeName(available, previous, officeText)}
              t={officeText}
            />
          </div>
        )}
        <div className='grid min-w-0 gap-2'>
          <h3 className='text-sm font-medium'>{officeText('proposed')}</h3>
          <ProfileTile
            profile={proposed}
            scope={scopeName(available, proposed, officeText)}
            t={officeText}
          />
        </div>
      </div>
      <h3 className='font-medium'>{officeText('changes')}</h3>
      {appearance && changeTitle('design', 0)}
      {labelsChanged && (
        <section className='grid min-w-0 gap-2'>
          {changeTitle('kinds', 1)}
          <div className='grid min-w-0 gap-3 md:grid-cols-2'>
            {(
              [
                ['previous', previous],
                ['proposed', proposed],
              ] as const
            ).map(([title, profile]) => (
              <div
                key={title}
                className='grid min-w-0 gap-2 rounded-lg border p-3'
              >
                <h4 className='text-sm font-medium'>
                  {officeText(title)} · {officeText('order')}
                </h4>
                {profile.labels.length > 6 ? (
                  <ReviewValues
                    data-office-cluster='panel'
                    title={officeText(title) + ' · ' + officeText('kinds')}
                    language={language}
                    values={profile.labels.map((label, i) =>
                      [
                        i + 1,
                        label.name,
                        officeText(label.kind),
                        ...describeDesign(label, officeText).slice(0, 2),
                        officeText(label.active ? 'active' : 'inactive'),
                      ].join(' · '),
                    )}
                  />
                ) : (
                  <ol className='grid min-w-0 gap-2'>
                    {profile.labels.map((label) => (
                      <li
                        key={label.id}
                        className='flex min-w-0 flex-wrap items-center gap-2'
                      >
                        <ProfileMark item={label} t={officeText} />
                        <span className='text-xs text-muted-foreground'>
                          {[
                            officeText(label.kind),
                            ...describeDesign(label, officeText).slice(0, 2),
                          ].join(' · ')}{' '}
                          · {officeText(label.active ? 'active' : 'inactive')}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
                {profile.labels.length === 0 && (
                  <p className='text-sm text-muted-foreground'>
                    {officeText('noData')}
                  </p>
                )}
              </div>
            ))}
          </div>
          <p className='text-xs text-muted-foreground'>
            {officeText('assignment')}
          </p>
        </section>
      )}
      {(removedLinks.length > 0 || addedLinks.length > 0) && (
        <section className='grid min-w-0 gap-2'>
          {changeTitle('related', 1)}
          <div className='grid min-w-0 gap-3 md:grid-cols-2'>
            {removedLinks.length > 0 && (
              <ReviewValues
                data-office-cluster='panel'
                title={officeText('removedLinks')}
                values={removedLinks}
                language={language}
              />
            )}
            {addedLinks.length > 0 && (
              <ReviewValues
                data-office-cluster='panel'
                title={officeText('addedLinks')}
                values={addedLinks}
                language={language}
              />
            )}
          </div>
        </section>
      )}
      {changedRows.map(({ key, values, step }) => (
        <section key={key} className='grid min-w-0 gap-2 rounded-lg border p-3'>
          {changeTitle(key, step)}
          <div className='grid min-w-0 gap-3 md:grid-cols-2'>
            {(['previous', 'proposed'] as const).map((side) => {
              const items = (
                side === 'previous' ? (previousByKey.get(key) ?? []) : values
              ).filter(Boolean);
              return (
                <ReviewValues
                  data-office-cluster='panel'
                  key={side}
                  title={officeText(side)}
                  values={items.length ? items : [officeText('noData')]}
                  language={language}
                />
              );
            })}
          </div>
        </section>
      ))}
      {!changedRows.length &&
        !labelsChanged &&
        !removedLinks.length &&
        !addedLinks.length &&
        !appearance && (
          <p className='text-sm text-muted-foreground'>
            {officeText('unchanged')}
          </p>
        )}
    </div>
  );
}

function sheetDraft(profile: Profile, personal: boolean) {
  const columns: ColumnEdits = { types: {}, settings: {} };
  return {
    profile,
    personal,
    columns,
    removeLogoId: undefined as string | undefined,
    recovery: undefined as
      | {
          version: number;
          older: boolean;
          retained: number;
          template: boolean;
          isolated?: true;
          preserveLogo?: true;
          unchanged?: true;
          linkReview?: string;
          transitions?: import('../../c-contract.js').LinkTransition[];
          link?: import('../../c-contract.js').RestoredLink;
        }
      | undefined,
    pause: false,
    domains: profile.domains.join('\n'),
    excluded: profile.excluded.join('\n'),
  };
}

export function ProfileSheet({
  local,
  base,
  catalog,
  api,
  t: officeText,
  recent,
  rememberIcon,
  saved,
  close,
  writable,
  guidedStart,
  language,
  initialStep,
  transfer,
}: {
  base: Profile;
  local?: {
    owner: string;
    private: boolean;
    initial: boolean;
    tables: { id: string; name: string; fields: string[] }[];
  };
  catalog: Catalog;
  api: OfficeClient;
  t: EditorText;
  recent: string[];
  rememberIcon: (icon: string) => void;
  saved: (profile: Profile) => void;
  close: () => void;
  writable: boolean;
  guidedStart: boolean;
  language?: string;
  initialStep: number;
  transfer?: (profile: Profile, mode: 'saveAs' | 'copy') => void;
}) {
  const history = useEditorHistory(sheetDraft(base, local?.private ?? false));
  const {
    profile,
    personal,
    columns: columnEdits,
    pause,
    domains,
    excluded,
  } = history.value;
  const [originalPrivate, setOriginalPrivate] = useState(
    local?.private ?? false,
  );
  const target = local ? { owner: local.owner, private: personal } : undefined;
  const [guided, setGuided] = useState(guidedStart);
  const [goal, setGoal] = useState('');
  const [preparingLogo, setPreparingLogo] = useState(false);
  const [previous, setPrevious] = useState(base);
  const [step, setStep] = useState(initialStep);
  const [detail, setDetail] = useState(0);
  const [receipt, setReceipt] = useState<{
    name: string;
    step: number;
    detail: number;
    before: Partial<Profile>;
    after: string;
    revision: number;
  }>();

  const [afterClose, setAfterClose] = useState<() => void>();
  const approved = useRef<((proceed: () => void) => void) | null>(null);
  const leaveFocus = useRef<HTMLElement | null>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<EditorWord>();
  const [message, setMessage] = useState<EditorWord>();
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const operation = useRef<{ payload: string; key: string } | null>(null);
  const nameId = useId();
  const scopeHintId = useId();
  const heading = useRef<HTMLDivElement>(null);
  const focusHeading = useRef<'initial' | 'step' | undefined>('initial');
  useLayoutEffect(() => {
    if (!focusHeading.current) return;
    heading.current?.focus({ preventScroll: true });
    if (focusHeading.current === 'step')
      heading.current?.scrollIntoView?.({ block: 'nearest' });
    focusHeading.current = undefined;
  });
  const progress = useRef<HTMLElement>(null);
  useEffect(() => {
    const pane = progress.current;
    const active =
      pane?.querySelector('[aria-current="true"]') ??
      pane?.querySelector('[aria-current="step"]');
    if (!guided || !pane || !active) return;
    const row = active.getBoundingClientRect();
    const bounds = pane.getBoundingClientRect();
    if (row.bottom > bounds.bottom)
      pane.scrollTop += row.bottom - bounds.bottom;
    else if (row.top < bounds.top) pane.scrollTop -= bounds.top - row.top;
  }, [guided, step, detail]);
  const proposed = {
    ...profile,
    name: profile.name.trim(),
    labels: profile.labels.map((label) => ({
      ...label,
      name: label.name.trim(),
    })),
    domains: addressValues(domains),
    excluded: addressValues(excluded),
  };
  const dirty =
    personal !== originalPrivate ||
    JSON.stringify(proposed) !== JSON.stringify(previous);
  const legalScope = catalog.scopes.some((scope) => scope.id === profile.scope);
  const savedMailProfile = catalog.profiles.find(
    (item) =>
      item.id === profile.id &&
      item.revision === profile.revision &&
      item.scope === profile.scope,
  );
  const reviewAccounts = profile.accounts.filter(
    (id) =>
      (!profile.id || savedMailProfile?.accounts.includes(id)) &&
      catalog.accounts.some((account) => account.id === id && !account.team),
  );
  const issues: { step: number; text: EditorWord }[] = [];
  if (!proposed.name) issues.push({ step: 0, text: 'nameRequired' });
  if (
    !legalScope &&
    (!local ||
      profile.scope ||
      proposed.accounts.length ||
      proposed.contacts.length ||
      proposed.companies.length ||
      proposed.tasks?.length ||
      proposed.domains.length ||
      proposed.excluded.length)
  )
    issues.push({ step: 0, text: 'scopeRequired' });
  if (proposed.labels.some((label) => !label.name))
    issues.push({ step: 1, text: 'labelNameRequired' });
  if (
    proposed.labels.some(
      (label) =>
        label.active &&
        label.related.some(
          (id) =>
            !proposed.labels.some(
              (related) => related.id === id && related.active,
            ),
        ),
    )
  ) {
    issues.push({ step: 1, text: 'missingLink' });
  }
  const planSteps = usePlanSteps(proposed, api.recheckProfile, columnEdits);
  const { plan, columns } = planSteps;
  const { recovery } = history.value;
  const frozen = !!recovery;
  const [lookup, setLookup] = useState('');
  const targetVersion = /^[1-9]\d*$/.test(lookup) ? Number(lookup) : 0;
  const canLookup =
    targetVersion > 0 &&
    targetVersion < previous.revision &&
    targetVersion !== recovery?.version;
  const [connection, setConnection] = useState<ConnectionState>('clean');
  const unsettled = connection !== 'clean';
  const returnToConnections = useRef(false);
  const connectionPanel = useRef<HTMLDivElement>(null);
  const leaveDirty =
    unsettled || dirty || Boolean(plan || goal.trim() || pause || frozen);
  const hint = catalog.recovery?.[previous.id];
  const canWithdraw =
    hint?.copy && hint.revision === previous.revision && !previous.draft;
  const canReview =
    (hint?.revision === previous.revision && (!hint.copy || hint.previous)) ||
    ((!catalog.recovery || previous.revision !== base.revision) &&
      previous.revision > 1);
  const disabled = !writable || saving || planSteps.busy;
  const last = steps.length - 1;
  const [confirmed, setConfirmed] = useState<Record<string, string>>({});
  // Each answer confirms just its own current values. Revisiting or jumping
  // between steps never confirms questions that the user skipped.
  const answers = profileDecisions(proposed, catalog, officeText);
  if (plan) {
    for (const answer of answers.flat()) {
      if (answer.key === 'kinds' || answer.key === 'related')
        answer.snapshot = JSON.stringify([answer.snapshot, columns]);
      if (answer.key === 'domains' || answer.key === 'excluded')
        answer.snapshot = JSON.stringify([answer.snapshot, proposed.accounts]);
    }
  }
  const complete = answers.map((group) =>
    group.every(({ key, snapshot }) => confirmed[key] === snapshot),
  );
  const dialogText = profileDialogText(language);
  const firstOpen = complete.indexOf(false);
  const needsArea = columns.some((c) => !c.area);
  async function confirmStep() {
    const issue = issues.find((entry) => entry.step === step);
    if (guided && issue) {
      setError(issue.text);
      return;
    }
    if (plan) {
      if (issues.length) {
        setError(issues[0].text);
        go(issues[0].step);
        return;
      }
      if (needsArea) {
        go(1);
        return;
      }
      if (!(await planSteps.validate())) return;
    }
    if (guided)
      setConfirmed((current) => ({
        ...current,
        ...Object.fromEntries(
          answers[step].map(({ key, snapshot }) => [key, snapshot]),
        ),
      }));
    if (plan) {
      const later = complete.findIndex((done, index) => !done && index > step);
      const earlier = complete.findIndex(
        (done, index) => !done && index < step,
      );
      go(later >= 0 ? later : earlier >= 0 ? earlier : last);
    } else go(step + 1);
  }

  const [checked, setChecked] = useState<{
    payload: string;
    result?: Profile;
  }>();
  const privateStart = !local && !previous.id && proposed.personalOnly;
  const removeLogoId =
    !plan && !profile.logo ? history.value.removeLogoId : undefined;
  const preview = api.draftPreview;
  const payload =
    !frozen && !plan && step === last && writable && !issues.length && preview
      ? JSON.stringify({
          input: { ...proposed, draft: privateStart || pause },
          removeLogoId,
          target,
        })
      : '';
  const review = checked?.payload === payload ? checked : undefined;
  useEffect(() => {
    if (!payload || !preview) return;
    let current = true;
    const { input, target, removeLogoId } = JSON.parse(payload) as {
      removeLogoId?: string;
      input: Profile;
      target?: { owner: string; private: boolean };
    };
    void (
      removeLogoId
        ? preview(input, target, removeLogoId)
        : preview(input, target)
    )
      .then((result) => {
        if (
          (removeLogoId && result.logo) ||
          result.id !== input.id ||
          result.scope !== input.scope ||
          result.name !== input.name ||
          result.revision !== input.revision ||
          result.draft !== input.draft
        )
          throw Error();
        if (current) setChecked({ payload, result });
      })
      .catch(() => {
        if (current) setChecked({ payload });
      });
    return () => {
      current = false;
    };
  }, [payload, preview]);

  function editDraft(
    change: (value: typeof history.value) => typeof history.value,
    group?: string,
  ) {
    history.update(change, step, group);
    setError(undefined);
    setMessage(undefined);
  }

  function patch(change: Partial<Profile>, group?: string) {
    if (change.icon) rememberIcon(change.icon);
    editDraft(
      (value) => ({
        ...value,
        profile: { ...value.profile, ...change },
        ...(change.domains && { domains: change.domains.join('\n') }),
        ...(change.excluded && { excluded: change.excluded.join('\n') }),
      }),
      group,
    );
  }

  function setAddress(key: 'domains' | 'excluded', text: string) {
    editDraft((value) => ({ ...value, [key]: text }), key);
  }

  function setColumnType(id: string, type: string) {
    editDraft((value) => ({
      ...value,
      columns: {
        ...value.columns,
        types: { ...value.columns.types, [id]: type },
      },
    }));
  }

  function setColumnSettings(
    id: string,
    settings: ColumnEdits['settings'][string],
  ) {
    editDraft((value) => ({
      ...value,
      columns: {
        ...value.columns,
        settings: { ...value.columns.settings, [id]: settings },
      },
    }));
  }

  function accept(name: string, change: Partial<Profile>) {
    if (disabled || preparingLogo || step >= last) return;
    const updated = { ...proposed, ...change };
    const next = profileDecisions(updated, catalog, officeText)[step][detail];
    const before = Object.fromEntries(
      Object.keys(change).map((key) => [key, proposed[key as keyof Profile]]),
    );
    patch(change);
    setConfirmed((current) => ({ ...current, [next.key]: next.snapshot }));
    setReceipt({
      name,
      step,
      detail,
      before,
      after: JSON.stringify(updated),
      revision: previous.revision,
    });
    if (detail + 1 < answers[step].length) go(step, detail + 1);
    else go(step + 1);
  }

  const [detailFields, setDetailFields] = useState(false);
  const fieldsId = useId();
  useLayoutEffect(() => {
    if (step === 2 && returnToConnections.current && detailFields) {
      returnToConnections.current = false;
      connectionPanel.current?.focus();
    }
  }, [step, detailFields]);
  const compact = guided && !plan && step > 0 && step < last;
  function go(next: number, nextDetail = 0, focus = true) {
    if (next !== step) {
      setDetailFields(false);
      setChecked(undefined);
    }
    setDetail(nextDetail);
    setStep(next);
    focusHeading.current = focus ? 'step' : undefined;
  }

  const currentApi = useRef<OfficeClient | null>(null);
  useLayoutEffect(() => {
    currentApi.current = api;
    return () => {
      currentApi.current = null;
    };
  }, [api]);
  async function reviewPrevious(
    version = previous.revision - 1,
    redo = false,
    isolate?: true,
  ) {
    if (
      !api.previousProfile ||
      lock.current ||
      disabled ||
      preparingLogo ||
      (leaveDirty && !recovery && !redo) ||
      local ||
      version < 0 ||
      version >= previous.revision
    )
      return;
    lock.current = true;
    setSaving(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await api.previousProfile(
        previous.id,
        previous.revision,
        version,
        isolate,
        !isolate && version > 0 && version < previous.revision - 1
          ? true
          : undefined,
      );
      if (currentApi.current !== api) return;
      const { profile: prior, template } = result;
      if (
        (result.preserveLogo &&
          (result.version !== version ||
            prior.logo?.id !== previous.logo?.id ||
            prior.logo?.png !== previous.logo?.png ||
            prior.logo?.hidden !== previous.logo?.hidden)) ||
        (result.linkReview !== undefined &&
          (!result.template ||
            !result.link ||
            isolate ||
            !/^[a-f0-9]{64}$/u.test(result.linkReview) ||
            !result.transitions?.length ||
            result.version !== version ||
            result.transitions.some(
              (step, index) =>
                step.version < version ||
                step.version >=
                  (index
                    ? result.transitions![index - 1].version
                    : previous.revision) ||
                !Number.isSafeInteger(step.version) ||
                !Number.isSafeInteger(step.revision) ||
                step.revision < 1,
            ))) ||
        !!result.transitions !== !!result.linkReview ||
        result.isolated !== isolate ||
        (isolate && result.version !== version) ||
        prior.id !== previous.id ||
        prior.scope !== previous.scope ||
        prior.revision !== previous.revision ||
        prior.personalOnly !== previous.personalOnly ||
        (result.version !== undefined && result.version !== version) ||
        (version === 0 &&
          (!prior.draft || template || previous.draft || !hint?.copy))
      )
        throw Error();
      const next = {
        ...sheetDraft(prior, personal),
        pause: prior.draft,
        recovery: {
          version,
          template,
          preserveLogo: result.preserveLogo,
          unchanged: result.unchanged,
          isolated: result.isolated,
          linkReview: result.linkReview,
          transitions: result.transitions,
          link: result.link,
          older: !!result.older,
          retained: result.retained ?? 0,
        },
      };
      if (redo) history.redo();
      setLookup('');
      if (recovery || redo) history.replacePreview(next);
      else editDraft(() => next);
      setConfirmed({});
      setReceipt(undefined);
      go(last);
    } catch {
      if (currentApi.current !== api) return;
      if (recovery || redo) {
        history.reset(sheetDraft(previous, originalPrivate));
        go(0);
      }
      setError(isolate ? 'singleUnavailable' : 'previousUnavailable');
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  function restore(direction: 'undo' | 'redo') {
    const next = direction === 'undo' ? history.undoStep : history.redoStep;
    if (disabled || preparingLogo || next === undefined) return;
    if (direction === 'redo' && history.redoValue?.recovery) {
      void reviewPrevious(
        history.redoValue.recovery.version,
        true,
        history.redoValue.recovery.isolated,
      );
      return;
    }
    history[direction]();
    setError(undefined);
    setMessage(undefined);
    setReceipt(undefined);
    if (step !== next || recovery) go(next, 0, !!recovery);
  }

  function proceed(action: () => void) {
    if (approved.current) approved.current(action);
    else action();
  }

  function leave(action: () => void) {
    if (
      connection === 'saving' ||
      lock.current ||
      preparingLogo ||
      planSteps.busy ||
      afterClose
    )
      return;
    if (leaveDirty) {
      const focused = document.activeElement;
      leaveFocus.current =
        focused instanceof HTMLElement ? focused : heading.current;
      setAfterClose(() => action);
    } else proceed(action);
  }

  useProfileTrail(base.name || officeText('create'), () => leave(close));

  async function save(
    draft: boolean,
    plan?: {
      profile: Profile;
      review: import('../../c-contract.js').ProfileReview;
    },
  ) {
    if (
      unsettled ||
      recovery?.unchanged ||
      lock.current ||
      preparingLogo ||
      !writable ||
      planSteps.busy
    )
      return;
    if (
      planSteps.plan &&
      (!draft ||
        step !== last ||
        firstOpen >= 0 ||
        !plan ||
        plan !== planSteps.current)
    )
      return;
    const issue = draft ? issues.find((entry) => entry.step === 0) : issues[0];
    if (!plan && issue) {
      setError(issue.text);
      go(issue.step);
      return;
    }
    const amendment = plan?.review.existing;
    if (
      amendment &&
      (dirty ||
        !previous.id ||
        !guided ||
        step !== 0 ||
        !sameAmendmentBase(previous, plan.profile, plan.review.schema))
    )
      return;
    if (
      !frozen &&
      !amendment &&
      (!draft || pause) &&
      preview &&
      !review?.result
    )
      return;
    const input = frozen ? profile : (plan?.profile ?? { ...proposed, draft });
    const restoring = recovery;
    const payload = JSON.stringify([
      input,
      target,
      removeLogoId,
      plan?.review,
      restoring,
    ]);
    if (operation.current?.payload !== payload)
      operation.current = { payload, key: newOperationKey() };
    lock.current = true;
    setSaving(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = restoring
        ? await api.save(
            input,
            operation.current.key,
            undefined,
            undefined,
            undefined,
            undefined,
            restoring.template || undefined,
            restoring.version,
            restoring.isolated,
            {
              linkReview: restoring.linkReview,
              preserveLogo: restoring.preserveLogo,
            },
          )
        : plan
          ? await api.save(
              input,
              operation.current.key,
              undefined,
              plan.review,
              target,
            )
          : removeLogoId
            ? await api.save(
                input,
                operation.current.key,
                undefined,
                undefined,
                target,
                removeLogoId,
              )
            : target
              ? await api.save(
                  input,
                  operation.current.key,
                  undefined,
                  undefined,
                  target,
                )
              : await api.save(input, operation.current.key);
      if (currentApi.current !== api) return;
      if (
        (plan || restoring) &&
        (((amendment || restoring) &&
          !sameAmendmentBase(
            { ...input, revision: input.revision + 1 },
            result,
          )) ||
          result.subtitle !== input.subtitle ||
          JSON.stringify(result.labels) !== JSON.stringify(input.labels))
      )
        throw Error('Profile mismatch');
      if (
        (removeLogoId && result.logo) ||
        !result.id ||
        (input.id && result.id !== input.id) ||
        result.revision !== input.revision + 1 ||
        result.scope !== input.scope ||
        result.name !== input.name ||
        result.draft !== input.draft ||
        (input.logo &&
          (!result.logo?.id ||
            !/^[a-f0-9]{64}$/u.test(result.logo.id) ||
            (input.logo.id && input.logo.id !== result.logo.id) ||
            result.logo.png !== input.logo.png ||
            Boolean(result.logo.hidden) !== Boolean(input.logo.hidden)))
      )
        throw Error('Unconfirmed profile change');
      operation.current = null;
      history.reset(sheetDraft(result, personal));
      setPrevious(result);
      setOriginalPrivate(personal);
      setMessage(draft ? 'draftSaved' : 'saved');
      if (plan) {
        planSteps.start();
        setGoal('');
        if (amendment) {
          setReceipt(undefined);
          setConfirmed({});
        }
        go(amendment ? 0 : last);
      }
      if (local && !amendment) go(0);
      proceed(() => saved(result));
    } catch (error) {
      if (amendment) throw error;
      if (currentApi.current !== api) return;
      const status = error as {
        status?: number;
        response?: { status?: number };
      } | null;
      if (
        restoring &&
        [401, 403, 404, 409].includes(
          status?.status ?? status?.response?.status ?? 0,
        )
      ) {
        history.reset(sheetDraft(previous, originalPrivate));
        go(0);
        setError('previousUnavailable');
        return;
      }
      setError('saveError');
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title={
          local || previous.revision > 0
            ? officeText('edit')
            : officeText('create')
        }
        actions={
          <>
            {writable && !plan && !frozen && (
              <Button
                type='button'
                variant='outline'
                disabled={saving || preparingLogo}
                onClick={() => {
                  setGuided(!guided);
                }}
              >
                <Sparkles aria-hidden='true' />
                {officeText(guided ? 'manualCreate' : 'guidedCreate')}
              </Button>
            )}
            {transfer && previous.revision > 0 && (
              <Button
                type='button'
                variant='outline'
                className='h-auto min-h-9 max-w-full whitespace-normal'
                disabled={saving || preparingLogo}
                onClick={() => leave(() => transfer(previous, 'saveAs'))}
              >
                {officeText('saveAs')}
              </Button>
            )}
            <Button
              type='button'
              variant='outline'
              disabled={saving || preparingLogo}
              onClick={() => leave(close)}
            >
              <ArrowLeft aria-hidden='true' />
              {officeText('cancel')}
            </Button>
          </>
        }
      />
      {!writable && (
        <p className='text-sm text-muted-foreground'>
          {officeText('readOnly')}
        </p>
      )}
      <ShellDraft.Consumer data-office-cluster='dialog'>
        {(Guard) =>
          Guard && (
            <Guard
              data-office-cluster='dialog'
              dirty={leaveDirty}
              busy={
                connection === 'saving' ||
                saving ||
                preparingLogo ||
                planSteps.busy ||
                !!afterClose
              }
              approved={approved}
            />
          )
        }
      </ShellDraft.Consumer>
      <AlertDialog
        open={!!afterClose}
        onOpenChange={(open) => {
          if (!open) setAfterClose(undefined);
        }}
      >
        <AlertDialogContent
          data-office-cluster='dialog'
          initialFocus={keepEditing}
          finalFocus={() => leaveFocus.current ?? heading.current}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{officeText('discardQuestion')}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={keepEditing}>
              {officeText('remain')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              onClick={() => {
                if (!afterClose) return;
                setAfterClose(undefined);
                proceed(afterClose);
              }}
            >
              {officeText('discard')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div
        data-plan={!!plan}
        data-guided={guided}
        onBlurCapture={history.stopGrouping}
        className='office-profile-editor desk-sheet grid min-w-0 gap-4 lg:grid-cols-[minmax(15rem,30%)_minmax(0,1fr)]'
      >
        {!frozen && (
          <aside
            ref={progress}
            tabIndex={plan ? -1 : undefined}
            className='grid min-w-0 content-start gap-3 lg:sticky lg:top-4 lg:self-start'
          >
            {plan && (
              <div className='grid gap-1 text-sm wrap-anywhere'>
                <strong>{dialogText('overall')}</strong>
                <p>
                  {dialogText('goalPlan')} · {goal}
                </p>
              </div>
            )}
            <ProfileTile
              profile={profile}
              scope={scopeName(catalog, profile, officeText)}
              t={officeText}
              compact
            />
            {profile.revision > 0 && (
              <p className='text-xs text-muted-foreground'>
                {officeText('version')} {profile.revision}
              </p>
            )}
            <nav
              aria-label={officeText('edit')}
              className='office-profile-editor-steps grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-1'
            >
              {steps.map(({ title, icon: Icon }, index) => (
                <div key={title} className='profile-station'>
                  <Button
                    key={title}
                    type='button'
                    variant={step === index ? 'secondary' : 'outline'}
                    className='h-auto min-h-9 min-w-0 justify-start whitespace-normal text-start max-sm:gap-1 max-sm:px-1'
                    aria-label={officeText(title)}
                    aria-description={
                      guided && index < last
                        ? dialogText(complete[index] ? 'done' : 'open')
                        : undefined
                    }
                    aria-current={step === index ? 'step' : undefined}
                    disabled={saving || planSteps.busy || frozen}
                    onClick={() => go(index)}
                  >
                    <Icon aria-hidden='true' className='size-4 max-sm:size-3' />
                    <span className='min-w-0 wrap-anywhere'>
                      {officeText(title)}
                    </span>
                    {guided && index < last && complete[index] && (
                      <Check aria-hidden='true' className='size-4' />
                    )}
                    {guided && index < last && (
                      <small
                        aria-hidden='true'
                        className='text-muted-foreground'
                      >
                        {dialogText(complete[index] ? 'done' : 'open')}
                      </small>
                    )}
                    {!guided &&
                      step > index &&
                      !issues.some((issue) => issue.step === index) && (
                        <Check
                          aria-hidden='true'
                          className='ms-auto size-4 max-sm:size-3'
                        />
                      )}
                    <ChevronRight
                      className='ms-auto size-4 max-sm:size-3'
                      aria-hidden='true'
                    />
                  </Button>
                  {guided && index < last && (
                    <ul
                      aria-label={
                        index === step
                          ? dialogText('substeps')
                          : officeText(title)
                      }
                      className='profile-decisions'
                    >
                      {answers[index].map(({ key, snapshot, summary }, i) => (
                        <li key={key}>
                          <Button
                            type='button'
                            variant='ghost'
                            disabled={saving || planSteps.busy}
                            aria-current={
                              index === step && i === detail
                                ? 'true'
                                : undefined
                            }
                            onClick={() => go(index, i)}
                          >
                            <span>
                              {officeText(key)} ·{' '}
                              {dialogText(
                                confirmed[key] === snapshot ? 'done' : 'open',
                              )}
                            </span>
                            <small>{summary}</small>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {plan && index === 1 && (
                    <ProfilePlanFields
                      profile={proposed}
                      columns={columns}
                      words={dialogText}
                      disabled={disabled}
                    />
                  )}
                </div>
              ))}
            </nav>
          </aside>
        )}
        <Card className={frozen ? 'col-span-full min-w-0' : 'min-w-0'}>
          <CardHeader
            className={
              guided
                ? 'office-profile-editor-heading profile-dialog-head'
                : 'office-profile-editor-heading'
            }
          >
            <div
              ref={heading}
              tabIndex={-1}
              className='rounded-md focus-visible:outline-2 focus-visible:outline-ring'
            >
              {guided && (
                <p className='mb-2 flex items-center gap-2 text-sm font-medium text-primary'>
                  <Sparkles aria-hidden='true' className='size-4' />
                  {officeText('guidedTitle')}
                </p>
              )}
              <CardTitle aria-live='polite'>
                {officeText(
                  frozen
                    ? 'reviewSaved'
                    : guided
                      ? guideQuestions[step]
                      : steps[step].heading,
                )}
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className='grid min-w-0 gap-4'>
            {writable && (!guided || plan) && (
              <div
                className='flex flex-wrap gap-2'
                data-office-cluster='toolbar'
              >
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-(--office-touch-target) aria-disabled:opacity-50'
                  aria-disabled={
                    disabled || preparingLogo || history.undoStep === undefined
                  }
                  onClick={() => restore('undo')}
                >
                  <Undo2 aria-hidden='true' />
                  {officeText('undoEdit')}
                </Button>
                {!frozen && (
                  <Button
                    type='button'
                    variant='outline'
                    className='min-h-(--office-touch-target) aria-disabled:opacity-50'
                    aria-disabled={
                      disabled ||
                      preparingLogo ||
                      history.redoStep === undefined
                    }
                    onClick={() => restore('redo')}
                  >
                    <Redo2 aria-hidden='true' />
                    {officeText('redoEdit')}
                  </Button>
                )}
                {api.previousProfile && !local && !frozen && !plan && (
                  <>
                    {canReview && (
                      <Button
                        type='button'
                        variant='outline'
                        className='min-h-(--office-touch-target)'
                        disabled={disabled || preparingLogo || leaveDirty}
                        onClick={() => void reviewPrevious()}
                      >
                        {officeText('previousProfile')}
                      </Button>
                    )}
                    {canWithdraw && hint.inUse && (
                      <p
                        className='text-sm text-muted-foreground'
                        role='status'
                      >
                        {officeText('copyInUse')}
                      </p>
                    )}
                    {canWithdraw && !hint.inUse && (
                      <Button
                        type='button'
                        variant='outline'
                        className='min-h-(--office-touch-target)'
                        disabled={disabled || preparingLogo || leaveDirty}
                        onClick={() => void reviewPrevious(0)}
                      >
                        {officeText('withdrawCopy')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
            {recovery && (
              <section
                data-office-cluster='panel'
                className='grid min-w-0 gap-2 rounded-xl border bg-muted/40 p-3'
              >
                <div role='status' className='grid gap-1 text-sm wrap-anywhere'>
                  <strong>
                    {recovery.version === 0
                      ? officeText('withdrawCopy')
                      : recovery.isolated
                        ? officeText('onlyChange') +
                          ' · ' +
                          recovery.version +
                          ' → ' +
                          (recovery.version + 1)
                        : officeText('compareVersion') +
                          ' · ' +
                          recovery.version}
                  </strong>
                  <span>
                    {officeText(
                      recovery.version === 0
                        ? previous.revision > 1
                          ? 'editedCopyDraft'
                          : 'copyDraft'
                        : recovery.isolated
                          ? 'keepLater'
                          : recovery.linkReview
                            ? 'traceNotice'
                            : recovery.template
                              ? 'previousTemplate'
                              : 'checkRestore',
                    )}
                  </span>
                  {recovery.link && (
                    <span className='font-medium wrap-anywhere'>
                      {officeText(
                        recovery.link.subscribed
                          ? 'restoredSubscription'
                          : 'restoredIndependent',
                      )}{' '}
                      · {recovery.link.name} · {officeText('compareVersion')}{' '}
                      {recovery.link.revision}
                    </span>
                  )}
                  {recovery.preserveLogo && (
                    <span className='font-medium'>
                      {officeText(
                        previous.logo ? 'retainedLogo' : 'removedLogoKept',
                      )}
                    </span>
                  )}
                  {recovery.unchanged && (
                    <span>{officeText('sameConfiguration')}</span>
                  )}
                  {recovery.transitions && (
                    <ReviewValues
                      data-office-cluster='panel'
                      title={officeText('linkChanges')}
                      language={language}
                      values={recovery.transitions.map((step) =>
                        [
                          officeText('version') +
                            ' ' +
                            (step.version + 1) +
                            ' → ' +
                            step.version,
                          officeText(
                            step.subscribed
                              ? 'restoredSubscription'
                              : 'independentCopy',
                          ),
                          officeText('sourceVersion') + ' ' + step.revision,
                        ].join(' · '),
                      )}
                    />
                  )}
                  {recovery.retained > 0 && (
                    <span>
                      {recovery.retained} · {officeText('inactiveAdditions')}
                    </span>
                  )}
                </div>
                {!recovery.linkReview &&
                  recovery.version > 0 &&
                  recovery.version < previous.revision - 1 && (
                    <Button
                      type='button'
                      variant='outline'
                      className='min-h-(--office-touch-target) h-auto whitespace-normal text-balance'
                      disabled={disabled}
                      onClick={() =>
                        void reviewPrevious(
                          recovery.version,
                          false,
                          recovery.isolated ? undefined : true,
                        )
                      }
                    >
                      {recovery.isolated
                        ? officeText('fullVersion')
                        : officeText('onlyChange') +
                          ' · ' +
                          recovery.version +
                          ' → ' +
                          (recovery.version + 1)}
                    </Button>
                  )}
                {!recovery.isolated &&
                  recovery.version > 0 &&
                  previous.revision > 5 &&
                  (recovery.older ||
                    recovery.version < previous.revision - 1) && (
                    <div className='flex flex-wrap items-end gap-2'>
                      <label className='grid min-w-0 flex-1 gap-1 text-sm'>
                        {officeText('targetVersion')} (1–{previous.revision - 1}
                        )
                        <Input
                          inputMode='numeric'
                          maxLength={String(previous.revision - 1).length}
                          disabled={disabled}
                          value={lookup}
                          onChange={(event) =>
                            setLookup(event.currentTarget.value)
                          }
                          aria-invalid={!!lookup && !canLookup}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              if (canLookup) void reviewPrevious(targetVersion);
                            }
                          }}
                        />
                      </label>
                      <Button
                        type='button'
                        variant='outline'
                        disabled={disabled || !canLookup}
                        onClick={() => void reviewPrevious(targetVersion)}
                      >
                        {officeText('showVersion')}
                      </Button>
                    </div>
                  )}
                {!recovery.isolated &&
                  recovery.version > 0 &&
                  (recovery.older ||
                    recovery.version < previous.revision - 1) && (
                    <div className='flex flex-wrap gap-2'>
                      <Button
                        type='button'
                        variant='outline'
                        className='min-h-(--office-touch-target)'
                        disabled={disabled || !recovery.older}
                        onClick={() =>
                          void reviewPrevious(recovery.version - 1)
                        }
                      >
                        <ArrowLeft aria-hidden='true' />
                        {officeText('olderVersion')}
                      </Button>
                      <Button
                        type='button'
                        variant='outline'
                        className='min-h-(--office-touch-target)'
                        disabled={
                          disabled || recovery.version >= previous.revision - 1
                        }
                        onClick={() =>
                          void reviewPrevious(recovery.version + 1)
                        }
                      >
                        {officeText('newerVersion')}
                        <ArrowRight aria-hidden='true' />
                      </Button>
                    </div>
                  )}
              </section>
            )}
            {local && step === 0 && (
              <div className='grid gap-2 rounded-xl border bg-muted/40 p-3 text-sm'>
                <label className='flex items-center justify-between gap-3'>
                  {officeText('localPrivate')}
                  <Switch
                    disabled={disabled}
                    checked={personal}
                    onCheckedChange={(checked) =>
                      editDraft((value) => ({ ...value, personal: checked }))
                    }
                  />
                </label>
                {local.tables.length > 0 && (
                  <Collapsible>
                    <CollapsibleTrigger className='flex items-center gap-2 font-medium'>
                      <ChevronDown className='size-4' aria-hidden='true' />
                      {officeText('localTables')} ({local.tables.length})
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className='grid gap-2 pt-2 wrap-anywhere'>
                        {local.tables.map(({ id, name, fields }) => (
                          <li key={id}>
                            <strong>{name}</strong> · {fields.join(', ')}
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                )}
                {local.initial &&
                  previous.revision === base.revision &&
                  !previous.scope && <p>{officeText('localDefaults')}</p>}
                {guided && !personal && !!previous.scope && !dirty && (
                  <strong>{officeText('localDeveloperTitle')}</strong>
                )}
                {(personal || !previous.scope) && (
                  <p className='text-muted-foreground'>
                    {officeText('localDeveloper')}
                  </p>
                )}
              </div>
            )}
            {guided &&
              step === 0 &&
              writable &&
              !plan &&
              !dirty &&
              !!previous.id &&
              (!local || (!personal && !!previous.scope)) &&
              legalScope &&
              api.amendProfile && (
                <ProfilePlanner
                  key={previous.id + ':' + previous.revision}
                  scope={catalog.scopes.find((s) => s.id === previous.scope)}
                  t={officeText}
                  language={language}
                  disabled={disabled || preparingLogo}
                  develop={(_scope, request, id, signal) =>
                    api.amendProfile!(previous, request, id, signal)
                  }
                  goal={goal}
                  setGoal={setGoal}
                  amendment={{
                    base: previous,
                    confirm: (choice) => save(previous.draft, choice),
                  }}
                />
              )}
            {guided &&
              step === 0 &&
              writable &&
              !plan &&
              api.developProfile &&
              api.recheckProfile &&
              !profile.id &&
              !profile.name &&
              !profile.subtitle &&
              !profile.labels.length &&
              !profile.contacts.length &&
              !profile.accounts.length &&
              !profile.companies.length &&
              !profile.tasks?.length &&
              !domains &&
              !excluded &&
              !profile.logo && (
                <ProfilePlanner
                  key={profile.scope}
                  scope={
                    catalog.scopes.find((s) => s.id === profile.scope) ??
                    (!profile.scope && catalog.scopes.length === 1
                      ? catalog.scopes[0]
                      : undefined)
                  }
                  t={officeText}
                  language={language}
                  disabled={disabled || preparingLogo}
                  develop={api.developProfile}
                  goal={goal}
                  setGoal={setGoal}
                  start={(choice) => {
                    planSteps.start(choice.review);
                    history.reset(sheetDraft(choice.profile, personal));
                    setConfirmed({});
                    setReceipt(undefined);
                    go(0);
                  }}
                />
              )}
            {plan && (
              <section className='profile-conversation'>
                <p>
                  {dialogText(
                    (
                      [
                        'stepDesign',
                        'stepFields',
                        'stepSources',
                        'stepRelevance',
                        'stepReview',
                      ] as const
                    )[step],
                  )}
                </p>
                <p className='text-xs'>{dialogText('noModel')}</p>
                <Button
                  type='button'
                  variant='outline'
                  className='min-[761px]:hidden'
                  onClick={() => progress.current?.focus()}
                >
                  {dialogText('overall')} · {complete.filter(Boolean).length}/
                  {last}
                </Button>
                {needsArea && <p role='alert'>{dialogText('chooseArea')}</p>}
                {planSteps.busy && (
                  <p role='status'>{officeText('checkPending')}</p>
                )}
                {planSteps.failed && (
                  <p role='alert'>{officeText('checkFailed')}</p>
                )}
                {step === last &&
                  (firstOpen >= 0 ? (
                    <Button
                      type='button'
                      variant='outline'
                      onClick={() => go(firstOpen)}
                    >
                      {dialogText('reviewOpen')} ·{' '}
                      {officeText(steps[firstOpen].title)}
                    </Button>
                  ) : (
                    planSteps.current && (
                      <p role='status'>{officeText('checkPassed')}</p>
                    )
                  ))}
              </section>
            )}
            {guided && !plan && (
              <ProfileReply
                key={step + '-' + detail}
                field={answers[step]?.[detail]?.key ?? 'review'}
                profile={proposed}
                catalog={catalog}
                accept={accept}
                go={go}
                receipt={receipt?.name}
                undo={
                  receipt &&
                  Object.keys(receipt.before).length &&
                  receipt.revision === previous.revision &&
                  receipt.after === JSON.stringify(proposed)
                    ? () => {
                        patch(receipt.before);
                        go(receipt.step, receipt.detail);
                        setReceipt(undefined);
                      }
                    : undefined
                }
                disabled={disabled || preparingLogo}
                lockedScope={!!previous.scope && previous.revision > 0}
                language={language}
                t={officeText}
              />
            )}
            {step === 2 &&
              !disabled &&
              legalScope &&
              reviewAccounts.length > 0 && (
                <div>
                  <ProfileMailReview
                    profileId={savedMailProfile?.id}
                    profileRevision={savedMailProfile?.revision}
                    allowed={reviewAccounts}
                  />
                </div>
              )}
            {compact && (
              <Button
                type='button'
                className='profile-show-fields'
                variant='outline'
                aria-expanded={detailFields}
                aria-controls={fieldsId}
                onClick={() => setDetailFields(!detailFields)}
              >
                <ChevronRight aria-hidden='true' />
                {dialogText('details')} · {officeText(steps[step].title)}
              </Button>
            )}
            <div
              id={fieldsId}
              hidden={compact && !detailFields}
              className='profile-native-fields'
            >
              <div hidden={step !== 0}>
                <div className='desk-identity grid min-w-0 gap-4'>
                  <div className='grid gap-1'>
                    <Label htmlFor={nameId}>
                      {officeText('name')}
                      <span aria-hidden='true' className='text-destructive'>
                        *
                      </span>
                    </Label>
                    <Input
                      id={nameId}
                      value={profile.name}
                      maxLength={140}
                      aria-required='true'
                      aria-invalid={error === 'nameRequired'}
                      disabled={disabled}
                      onChange={(event) =>
                        patch({ name: event.target.value }, 'name')
                      }
                    />
                  </div>
                  <label className='grid gap-1 text-sm font-medium'>
                    {officeText('subtitle')}
                    <Input
                      value={profile.subtitle ?? ''}
                      maxLength={120}
                      disabled={disabled}
                      onChange={(event) =>
                        patch({ subtitle: event.target.value }, 'subtitle')
                      }
                    />
                  </label>
                  <div className='grid gap-1'>
                    <OfficeSelect
                      label={
                        <>
                          {officeText('scope')}
                          {!local && (
                            <span
                              aria-hidden='true'
                              className='text-destructive'
                            >
                              *
                            </span>
                          )}
                        </>
                      }
                      value={profile.scope}
                      required={!local}
                      clearable
                      aria-invalid={error === 'scopeRequired'}
                      aria-describedby={scopeHintId}
                      placeholder={officeText(
                        local ? 'localScope' : 'scopeRequired',
                      )}
                      disabled={
                        disabled ||
                        (!!previous.scope && previous.revision > 0) ||
                        !!plan
                      }
                      options={catalog.scopes.map((scope) => ({
                        id: scope.id,
                        name: `${scope.name} · ${scope.id.slice(0, 8)}`,
                      }))}
                      onChange={(value) => {
                        if (profile.scope !== value) patch(scopeChange(value));
                      }}
                    />
                    <p
                      id={scopeHintId}
                      className='text-xs text-muted-foreground'
                    >
                      {officeText(
                        (!!previous.scope && previous.revision > 0) || plan
                          ? 'scopeLocked'
                          : local
                            ? 'localScopeHint'
                            : 'scopeInfo',
                      )}
                    </p>
                  </div>

                  <EditorDesign
                    showMotifs
                    value={profile}
                    change={patch}
                    recent={recent}
                    t={officeText}
                    disabled={disabled}
                  />
                  <EditorLogo
                    value={profile.logo}
                    saved={previous.logo}
                    change={(logo, removeLogoId) =>
                      editDraft((value) => ({
                        ...value,
                        profile: { ...value.profile, logo },
                        removeLogoId,
                      }))
                    }
                    removing={Boolean(removeLogoId)}
                    loading={preparingLogo}
                    setLoading={setPreparingLogo}
                    disabled={disabled}
                    t={officeText}
                  />
                </div>
              </div>
              <div hidden={step !== 1}>
                {plan && (
                  <ProfilePlanFields
                    profile={proposed}
                    columns={columns}
                    words={dialogText}
                    disabled={disabled}
                    setSettings={setColumnSettings}
                    edit={setColumnType}
                  />
                )}
                <EditorTypes
                  savedContactIds={
                    previous.personalOnly && !previous.draft
                      ? previous.labels
                          .filter((l) => l.kind === 'contact')
                          .map((l) => l.id)
                      : undefined
                  }
                  labels={profile.labels}
                  setLabels={(labels, group) => patch({ labels }, group)}
                  recent={recent}
                  rememberIcon={rememberIcon}
                  t={officeText}
                  disabled={disabled}
                />
              </div>
              <div hidden={step !== 2}>
                <div className='desk-sources grid gap-3'>
                  <p className='text-sm text-muted-foreground'>
                    {officeText('accessHint')}
                  </p>
                  <EditorChoices
                    name='accounts'
                    choices={legalScope ? catalog.accounts : []}
                    selected={profile.accounts}
                    change={(accounts) => patch({ accounts })}
                    t={officeText}
                    disabled={disabled || !legalScope}
                  />
                  <EditorChoices
                    name='tasks'
                    choices={(catalog.tasks ?? [])
                      .filter(
                        (task) =>
                          !task.companyId ||
                          profile.companies.includes(task.companyId),
                      )
                      .map((task) => ({
                        ...task,
                        name: [task.name, task.dueAt]
                          .filter(Boolean)
                          .join(' · '),
                      }))}
                    selected={profile.tasks ?? []}
                    change={(tasks) => patch({ tasks })}
                    t={officeText}
                    disabled={disabled || !legalScope}
                  />
                  <p className='text-sm text-muted-foreground'>
                    {officeText('unsupported')}
                  </p>
                  {writable &&
                    !local &&
                    previous.revision > 0 &&
                    'transferPlan' in api && (
                      <div
                        tabIndex={-1}
                        ref={connectionPanel}
                        className='min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-ring'
                      >
                        <TransferConnections
                          key={previous.id}
                          onState={setConnection}
                          profileRevision={previous.revision}
                          api={api as OfficeClient & TransferPlanClient}
                          profileId={previous.id}
                        />
                      </div>
                    )}
                  {!local &&
                    previous.revision > 0 &&
                    !previous.draft &&
                    api.sharedCompanies && (
                      <SharedCompanies
                        key={previous.id + previous.revision}
                        profile={previous}
                        api={api}
                        catalog={catalog}
                        t={officeText}
                      />
                    )}
                  {transfer && previous.revision > 0 && (
                    <Button
                      type='button'
                      variant='outline'
                      className='h-auto min-h-9 w-fit whitespace-normal'
                      disabled={saving}
                      onClick={() => leave(() => transfer(previous, 'copy'))}
                    >
                      {officeText('moreSources')}
                    </Button>
                  )}
                </div>
              </div>
              <div hidden={step !== 3}>
                <Relevance
                  profile={profile}
                  catalog={catalog}
                  domains={domains}
                  excluded={excluded}
                  setDomains={(text) => setAddress('domains', text)}
                  setExcluded={(text) => setAddress('excluded', text)}
                  patch={patch}
                  t={officeText}
                  disabled={disabled || !legalScope}
                />
              </div>
              {step === last && (
                <>
                  {!local &&
                    writable &&
                    !previous.draft &&
                    !frozen &&
                    !(canWithdraw && hint.inUse) && (
                      <Button
                        type='button'
                        variant={pause ? 'secondary' : 'outline'}
                        aria-pressed={pause}
                        disabled={disabled}
                        onClick={() =>
                          editDraft((value) => ({
                            ...value,
                            pause: !value.pause,
                          }))
                        }
                      >
                        {officeText('reviewPause')}
                      </Button>
                    )}
                  {previous.draft && writable && !plan && !pause && (
                    <p className='text-sm font-semibold'>
                      {officeText('activateSave')}
                    </p>
                  )}
                  {payload && (
                    <Alert role={review && !review.result ? 'alert' : 'status'}>
                      <AlertDescription>
                        {officeText(
                          !review
                            ? 'checkPending'
                            : review.result
                              ? 'checkPassed'
                              : pause
                                ? 'pauseFailed'
                                : 'checkFailed',
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                  {removeLogoId && (
                    <Alert>
                      <AlertDescription>
                        {officeText('logoPendingDelete')}
                      </AlertDescription>
                    </Alert>
                  )}
                  <Review
                    language={language}
                    previous={previous}
                    proposed={
                      planSteps.current?.profile ?? review?.result ?? proposed
                    }
                    available={catalog}
                    edit={frozen ? undefined : go}
                    t={officeText}
                  />
                  {issues.length > 0 && (
                    <Alert>
                      <AlertDescription className='flex flex-wrap gap-2'>
                        {issues.map((issue) => (
                          <Button
                            key={issue.text}
                            type='button'
                            variant='outline'
                            className='h-auto min-h-9 whitespace-normal'
                            onClick={() => go(issue.step)}
                          >
                            {officeText(issue.text)}
                          </Button>
                        ))}
                      </AlertDescription>
                    </Alert>
                  )}
                </>
              )}
            </div>
            {error && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>{officeText(error)}</AlertDescription>
              </Alert>
            )}
            {message && (
              <p role='status' className='text-sm text-muted-foreground'>
                {officeText(message)}
              </p>
            )}
            <div className='office-profile-editor-actions flex min-w-0 flex-wrap gap-2 border-t pt-4'>
              {unsettled && (
                <div className='grid w-full gap-2 text-sm' role='status'>
                  <p>{officeText('connectionPending')}</p>
                  {(step !== 2 || (compact && !detailFields)) && (
                    <Button
                      type='button'
                      variant='outline'
                      className='h-auto min-h-(--office-touch-target) whitespace-normal'
                      onClick={() => {
                        returnToConnections.current = true;
                        go(2, 0, false);
                        setDetailFields(true);
                      }}
                    >
                      {officeText('connectionReturn')}
                    </Button>
                  )}
                </div>
              )}
              {step > 0 && !frozen && (
                <Button
                  type='button'
                  variant='outline'
                  aria-label={officeText('back')}
                  disabled={saving || planSteps.busy || frozen}
                  onClick={() => go(step - 1)}
                >
                  <ArrowLeft aria-hidden='true' />
                  {officeText('back')}
                </Button>
              )}
              {writable && previous.draft && !plan && !frozen && (
                <Button
                  type='button'
                  variant='outline'
                  disabled={unsettled || saving || preparingLogo}
                  onClick={() => void save(true)}
                >
                  {officeText('saveDraft')}
                </Button>
              )}
              {step < last && (
                <Button
                  type='button'
                  disabled={disabled || preparingLogo}
                  className='ms-auto'
                  onClick={() => void confirmStep()}
                >
                  {plan
                    ? dialogText('checkStep')
                    : officeText(guided ? 'guidedNext' : 'next')}
                  <ArrowRight aria-hidden='true' />
                </Button>
              )}
              {step === last && plan && (
                <Button
                  type='button'
                  disabled={
                    disabled ||
                    preparingLogo ||
                    unsettled ||
                    firstOpen >= 0 ||
                    !planSteps.current
                  }
                  onClick={() => void save(true, planSteps.current)}
                >
                  {dialogText('savePlan')}
                </Button>
              )}
              {step === last && writable && !plan && (
                <Button
                  type='button'
                  disabled={
                    unsettled ||
                    recovery?.unchanged ||
                    saving ||
                    preparingLogo ||
                    (!!payload && !review?.result)
                  }
                  className='ms-auto h-auto max-w-full min-h-(--office-touch-target) whitespace-normal'
                  onClick={() => void save(privateStart || pause)}
                >
                  {officeText(
                    recovery
                      ? recovery.linkReview
                        ? 'saveWithLink'
                        : recovery.isolated
                          ? 'onlyChangeSave'
                          : pause
                            ? 'restoreDraft'
                            : previous.draft
                              ? 'activateSave'
                              : 'recoverVersion'
                      : privateStart
                        ? 'saveDraft'
                        : pause
                          ? 'confirmPause'
                          : 'save',
                  )}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export default function Editor({
  api,
  allowWrite = true,
  initialProfile,
  starter,
  onDone,
  renderTransfer,
  renderSettingsProfiles,
}: ProfileEditorProps) {
  const { language } = useCrmText();
  const officeText = editorText(language);
  const [panel, setPanel] = useState('');
  const [creating, setCreating] = useState(Boolean(onDone));
  const [guidedStart, setGuidedStart] = useState(false);
  const guideId = useId();
  const returnToCreate = useRef(false);
  const returnToProfile = useRef<string | undefined>(undefined);
  const [guideOpen, setGuideOpen] = useState(false);
  const [entryStep, setEntryStep] = useState<number>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState<Profile>();
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const transferExit = useRef<TransferExit>(null);
  const [transfer, setTransfer] = useState<{
    profile?: Profile;
    mode: TransferMode;
  }>();
  const search = useId();
  const initialId = initialProfile?.id;
  const canCreate = Boolean(catalog?.scopes.length);

  function openProfile(value: Profile, guided = false) {
    setGuidedStart(guided);
    setActive(value);
  }

  useEffect(() => {
    let current = true;
    void api.catalog().then(
      (next) => {
        if (!current) return;
        setCatalog(next);
        if (starter && allowWrite && next.scopes.length)
          setActive({ ...emptyProfile(), ...starter });
        else if (initialId)
          setActive(next.profiles.find((profile) => profile.id === initialId));
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [api, attempt, initialId, starter, allowWrite]);

  function reload() {
    setFailed(false);
    setCatalog(undefined);
    setAttempt((value) => value + 1);
  }

  function close() {
    if (onDone) onDone();
    else {
      if (active?.id) returnToProfile.current = active.id;
      else if (active) returnToCreate.current = true;
      setActive(undefined);
      setCreating(false);
      setPanel('');
      setEntryStep(undefined);
      reload();
    }
  }

  useProfileTrail(
    onDone || (active && !transfer)
      ? undefined
      : transfer
        ? officeText(transfer.mode)
        : creating
          ? officeText('create')
          : panel === 'modules'
            ? moduleText(language)('title')
            : panel === 'history' || panel === 'team'
              ? officeText(panel)
              : undefined,
    () => {
      const back = () => {
        setTransfer(undefined);
        close();
      };
      if (transfer && transferExit.current) transferExit.current(back);
      else back();
    },
  );

  function rememberIcon(icon: string) {
    setRecent((items) =>
      [icon, ...items.filter((value) => value !== icon)].slice(0, 5),
    );
  }

  function saved(profile: Profile) {
    if (profile.draft) return;
    if (onDone) onDone(profile);
    else {
      returnToProfile.current = profile.id;
      setActive(undefined);
      setCreating(false);
      setEntryStep(undefined);
      reload();
    }
  }

  return (
    <PageContainer
      className='profile-desk'
      onPointerMove={(event) => {
        if (event.pointerType !== 'mouse' || !(event.target instanceof Element))
          return;
        const choice = event.target.closest<HTMLElement>(
          '.desk-sheet button:enabled',
        );
        if (choice) {
          const box = choice.getBoundingClientRect();
          choice.style.setProperty('--mx', event.clientX - box.left + 'px');
          choice.style.setProperty('--my', event.clientY - box.top + 'px');
        }
        const tile = event.target.closest<HTMLElement>(
          'button:enabled > .desk-tile',
        );
        if (!tile) return;
        const rect = tile.getBoundingClientRect();
        tile.style.setProperty('--mx', event.clientX - rect.left + 'px');
        tile.style.setProperty('--my', event.clientY - rect.top + 'px');
      }}
    >
      {transfer && renderTransfer ? (
        <>
          <PageHeader
            title={officeText(transfer.mode)}
            actions={
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  const back = () => {
                    setTransfer(undefined);
                    setActive(undefined);
                    reload();
                  };
                  if (transferExit.current) transferExit.current(back);
                  else back();
                }}
              >
                <ArrowLeft aria-hidden='true' />
                {officeText('back')}
              </Button>
            }
          />
          {renderTransfer(transfer.profile, transfer.mode, transferExit)}
        </>
      ) : catalog && active ? (
        <ProfileSheet
          key={active.id}
          api={api}
          base={active}
          catalog={catalog}
          t={officeText}
          close={close}
          saved={saved}
          recent={recent}
          rememberIcon={rememberIcon}
          writable={allowWrite}
          language={language}
          guidedStart={guidedStart}
          initialStep={entryStep ?? 0}
          transfer={
            allowWrite && renderTransfer
              ? (profile, mode) => setTransfer({ profile, mode })
              : undefined
          }
        />
      ) : (
        <>
          <DeskHeader
            desk='profile-desk'
            detail={creating}
            title={
              <span className='desk-title'>
                {creating ? officeText('create') : officeText('title')}
              </span>
            }
            actions={
              catalog &&
              allowWrite &&
              (creating ? (
                <Button
                  variant='outline'
                  onClick={() => {
                    if (onDone) close();
                    else {
                      returnToCreate.current = true;
                      setCreating(false);
                    }
                  }}
                >
                  <ArrowLeft aria-hidden='true' />
                  {officeText('back')}
                </Button>
              ) : (
                <Button
                  className='desk-primary'
                  ref={(button) => {
                    if (button && returnToCreate.current) {
                      button.focus();
                      returnToCreate.current = false;
                    }
                  }}
                  disabled={!canCreate}
                  onClick={() => {
                    setPanel('');
                    setEntryStep(undefined);
                    setGuideOpen(false);
                    setCreating(true);
                  }}
                >
                  <Plus aria-hidden='true' />
                  {officeText('create')}
                </Button>
              ))
            }
          />
          {failed && (
            <Alert variant='destructive' role='alert'>
              <AlertDescription className='grid gap-2'>
                <p>{officeText('loadError')}</p>
                <Button
                  type='button'
                  variant='outline'
                  className='w-fit'
                  onClick={reload}
                >
                  {officeText('tryAgain')}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {!catalog && !failed && (
            <p role='status' className='text-sm text-muted-foreground'>
              {officeText('load')}
            </p>
          )}
          {catalog && (
            <>
              {allowWrite && creating && (
                <div className='desk-options grid min-w-0 gap-2 sm:grid-cols-3'>
                  <Button
                    type='button'
                    variant='outline'
                    className='h-auto min-h-10 justify-start whitespace-normal text-start'
                    disabled={!canCreate}
                    onClick={() => openProfile(emptyProfile())}
                  >
                    <Plus aria-hidden='true' />
                    {officeText('blank')}
                    <ArrowRight aria-hidden='true' className='ms-auto' />
                  </Button>
                  <Button
                    type='button'
                    variant='outline'
                    className='h-auto min-h-10 justify-start whitespace-normal text-start'
                    disabled={
                      !canCreate ||
                      !renderTransfer ||
                      catalog.profiles.length === 0
                    }
                    onClick={() => setTransfer({ mode: 'copy' })}
                  >
                    <Copy aria-hidden='true' />
                    {officeText('copy')}
                  </Button>
                  <Button
                    type='button'
                    variant='outline'
                    className='h-auto min-h-10 justify-start whitespace-normal text-start'
                    disabled={!canCreate || !renderTransfer}
                    onClick={() => setTransfer({ mode: 'example' })}
                  >
                    <BookOpen aria-hidden='true' />
                    {officeText('example')}
                  </Button>
                </div>
              )}
              {allowWrite && creating && (
                <Button
                  type='button'
                  variant='outline'
                  className='h-auto min-h-10 justify-start whitespace-normal text-start'
                  disabled={!canCreate}
                  onClick={() => openProfile(emptyProfile(), true)}
                >
                  <Sparkles aria-hidden='true' />
                  {officeText('guidedCreate')}
                  <ArrowRight aria-hidden='true' className='ms-auto' />
                </Button>
              )}
              {allowWrite && !canCreate && (
                <p className='text-sm text-muted-foreground'>
                  {officeText('noScopes')}
                </p>
              )}
              <div className='flex flex-wrap items-center gap-2'>
                {creating && (
                  <div className='flex-1'>
                    <h2 className='text-lg font-bold'>{officeText('basis')}</h2>
                    <p className='text-sm'>{officeText('setupHint')}</p>
                  </div>
                )}
                {!creating &&
                  (
                    [
                      ['gallery', officeText('gallery'), true],
                      [
                        'team',
                        officeText('team'),
                        api.responsibility &&
                          catalog.accounts.some((a) => !a.team),
                      ],
                      [
                        'modules',
                        moduleText(language)('title'),
                        'modules' in api &&
                          catalog.profiles.some((p) => !p.draft),
                      ],
                      ['history', officeText('history'), 'archive' in api],
                    ] as const
                  ).map(
                    ([id, label, show]) =>
                      show && (
                        <Button
                          key={id}
                          type='button'
                          variant='outline'
                          size='sm'
                          aria-pressed={(panel || 'gallery') === id}
                          onClick={() => setPanel(id === 'gallery' ? '' : id)}
                        >
                          {label}
                        </Button>
                      ),
                  )}
                {!creating && !panel && (
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    aria-expanded={guideOpen}
                    aria-controls={guideOpen ? guideId : undefined}
                    onClick={() => {
                      if (guideOpen) setEntryStep(undefined);
                      setGuideOpen(!guideOpen);
                    }}
                  >
                    {officeText('guideToggle')}
                    <ChevronDown
                      aria-hidden='true'
                      className={guideOpen ? 'rotate-180' : undefined}
                    />
                  </Button>
                )}
                {!panel && catalog.profiles.length > 0 && (
                  <div className='min-w-40 flex-1'>
                    <Label className='sr-only' htmlFor={search}>
                      {officeText('profileSearch')}
                    </Label>
                    <Input
                      id={search}
                      placeholder={officeText('profileSearch')}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </div>
                )}
              </div>
              {!creating && !panel && guideOpen && (
                <div
                  id={guideId}
                  className='desk-intro flex flex-wrap items-center justify-between gap-4'
                >
                  <div className='min-w-0'>
                    <p className='mb-1 flex items-center gap-2 text-xs font-semibold tracking-widest text-[var(--office-industry-04)] uppercase'>
                      <Sparkles aria-hidden='true' className='size-4' />
                      {officeText('design')}
                    </p>
                    <h2 className='text-xl font-bold tracking-tight'>
                      {officeText('guideTitle')}
                    </h2>
                    <p className='mt-1 text-sm text-muted-foreground'>
                      {officeText('guideHint')}
                    </p>
                  </div>
                  <nav
                    aria-label={officeText('edit')}
                    className='grid min-w-0 content-start gap-2'
                  >
                    <div className='flex flex-wrap items-center'>
                      {steps.map(({ icon: Icon, title }, index) => (
                        <span key={title} className='flex items-center'>
                          {index > 0 && (
                            <span
                              aria-hidden='true'
                              className='h-px w-2 bg-border lg:w-4'
                            />
                          )}
                          <Button
                            type='button'
                            variant='outline'
                            className='desk-node h-auto p-0'
                            title={officeText(title)}
                            aria-label={officeText(title)}
                            data-current={entryStep === index}
                            aria-pressed={entryStep === index}
                            disabled={
                              !catalog.profiles.length &&
                              !(allowWrite && canCreate)
                            }
                            onClick={() => {
                              setPanel('');
                              setEntryStep(index);
                              if (catalog?.profiles.length === 1)
                                openProfile(catalog.profiles[0]);
                            }}
                          >
                            <Icon aria-hidden='true' className='size-4' />
                          </Button>
                        </span>
                      ))}
                    </div>
                    {entryStep !== undefined && (
                      <p role='status' className='text-xs'>
                        {officeText(steps[entryStep].title)} ·{' '}
                        {officeText('chooseForStep')}
                      </p>
                    )}
                  </nav>
                </div>
              )}
              {!panel && (
                <>
                  {' '}
                  {catalog.profiles
                    .filter((p) => catalog.templateLinks?.[p.id])
                    .map((profile) => (
                      <Button
                        variant='outline'
                        key={profile.id}
                        onClick={() => setTransfer({ profile, mode: 'update' })}
                      >
                        {officeText('update')} · {profile.name}
                      </Button>
                    ))}
                  {!creating && renderSettingsProfiles?.(catalog)}
                  {[false, true].map((draft) => {
                    if (creating && draft) return null;
                    const rows = catalog.profiles.filter(
                      (profile) =>
                        profile.draft === draft &&
                        profile.name
                          .toLocaleLowerCase()
                          .includes(query.trim().toLocaleLowerCase()),
                    );
                    if (!rows.length) return null;
                    const title = officeText(
                      draft ? 'developing' : 'activeProfiles',
                    );
                    return (
                      <section
                        key={title}
                        aria-label={title}
                        className={
                          draft
                            ? 'mt-3 grid min-w-0 gap-3 border-t pt-6'
                            : 'grid min-w-0 gap-3'
                        }
                      >
                        {!creating && (
                          <h2 className='text-lg font-bold'>{title}</h2>
                        )}
                        {draft && (
                          <p className='text-sm text-muted-foreground'>
                            {officeText('developingHint')}
                          </p>
                        )}
                        <div className='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3'>
                          {rows.map((profile) => (
                            <Button
                              type='button'
                              key={profile.id}
                              ref={(button) => {
                                if (
                                  button &&
                                  returnToProfile.current === profile.id
                                ) {
                                  button.focus();
                                  returnToProfile.current = undefined;
                                }
                              }}
                              variant='ghost'
                              className='h-auto min-w-0 flex-col items-stretch gap-0 overflow-hidden rounded-2xl border bg-card p-0 whitespace-normal shadow-sm hover:shadow-md focus-visible:ring-inset [&>span:first-child]:border-none [&>span:first-child]:shadow-none'
                              disabled={
                                creating && (!renderTransfer || profile.draft)
                              }
                              onClick={() =>
                                creating
                                  ? setTransfer({ profile, mode: 'copy' })
                                  : openProfile(profile)
                              }
                            >
                              <ProfileTile
                                profile={profile}
                                scope={scopeName(catalog, profile, officeText)}
                                t={officeText}
                              />
                              <span className='mx-4 flex items-center justify-between border-t py-3 text-sm text-primary'>
                                {creating
                                  ? officeText('useTemplate')
                                  : officeText('editTile')}
                                <ArrowRight aria-hidden='true' />
                              </span>
                            </Button>
                          ))}
                        </div>
                      </section>
                    );
                  })}
                  {query.trim() &&
                    !catalog.profiles.some(
                      (profile) =>
                        (!creating || !profile.draft) &&
                        profile.name
                          .toLocaleLowerCase()
                          .includes(query.trim().toLocaleLowerCase()),
                    ) && (
                      <p
                        role='status'
                        className='text-sm text-muted-foreground'
                      >
                        {officeText('emptyResults')}
                      </p>
                    )}
                  {allowWrite && (
                    <section
                      className='mt-3 grid min-w-0 gap-3 border-t pt-6'
                      aria-label={officeText('presetLibrary')}
                    >
                      <h2 className='text-lg font-bold'>
                        {officeText('presetLibrary')}
                      </h2>
                      <p className='text-sm text-muted-foreground'>
                        {officeText('templateHint')}
                      </p>
                      <div className='grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3'>
                        {profilePresets.map((preset) => (
                          <Button
                            key={preset.key}
                            type='button'
                            variant='ghost'
                            className='h-auto min-w-0 justify-start overflow-hidden rounded-2xl p-0 whitespace-normal hover:shadow-md focus-visible:ring-inset'
                            disabled={!canCreate}
                            onClick={() =>
                              openProfile(
                                createProfileFromPreset(preset.key, language),
                                true,
                              )
                            }
                          >
                            <ProfileTile
                              profile={{
                                id: '',
                                scope: '',
                                draft: true,
                                icon: preset.icon,
                                color: preset.color,
                                name: officeText(preset.name),
                                subtitle: officeText(preset.description),
                              }}
                              scope=''
                              t={officeText}
                            />
                          </Button>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
              {!creating && (
                <>
                  <div hidden={panel !== 'team'}>
                    <Team
                      api={api}
                      catalog={catalog}
                      reload={reload}
                      t={officeText}
                    />
                  </div>
                  <div hidden={panel !== 'modules'}>
                    {'modules' in api && (
                      <Modules
                        api={api as OfficeClient & ModuleClient}
                        profiles={catalog.profiles}
                      />
                    )}
                  </div>
                  <div hidden={panel !== 'history'}>
                    {'archive' in api && (
                      <History
                        api={api as OfficeClient & ArchiveClient}
                        profiles={catalog.profiles}
                        t={officeText}
                      />
                    )}
                  </div>
                </>
              )}
              {onDone && (
                <Button type='button' variant='outline' onClick={close}>
                  {officeText('cancel')}
                </Button>
              )}
            </>
          )}
        </>
      )}
    </PageContainer>
  );
}

function newOperationKey() {
  return Date.now() + '.' + createUuid();
}
