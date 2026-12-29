import { ProjectManagement } from '../../acquisition-projects/project-management.js';
import { acquisitionProjectText } from '../../acquisition-projects/project-text.js';
import { designReturnPath } from '#components/crm/design-return';
import {profileSkills} from './office-step-skills.js';
import { useOfficeEditorMode } from './office-b-editor.js';
import { OfficeEditorMode } from './office-b-dialog.js';
import { officeAgentOptionLabel } from '../../../server/providers/crm/office-editor-store-agent-definition.js';
import { agentProposalCopy } from '../../locales/office-agent-proposal.js';
import { OfficeAgentProposal } from './office-agent-proposal.js';
import { proposeAgentFields } from './office-agent-request.js';
import { PreferenceImpactReview, type PreferenceImpact } from './office-preference-impact.js';
import { SettingDetails } from './office-setting-details.js';
import { settingLabel } from '../../locales/office-setting-details.js';
import { preferenceConflict, usePreferenceWrite } from './office-preference-write.js';
import { preferenceText } from '../../locales/office-preference-conflict.js';
import {readableFieldLabel} from './office-mapping-label.js';
import {MappingSummary} from './office-mapping-summary.js';
import {OfficeDialog} from '#components/office/office-dialog';
import {Button} from '#components/ui/button';
import {Textarea} from '#components/ui/textarea';
import {ValidatedInput} from '#components/office/validated-input';
import {Checkbox} from '#components/ui/checkbox';
import {Switch} from '#components/ui/switch';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Input} from '#components/ui/input';
import { withdrawTrialAccess } from './office-trial-access.js';
import { ImportSettings } from './office-import-settings.js';
import { TrialHistory } from './office-trial-history.js';
import { snapshots, type Comparison } from './office-comparison.js';
import { agentNames,profileAgentSlots } from './office-sequence.js';
import { Expanded } from './office-expanded.js';
import {
  specFor,
  fieldError,
  checkEntry,
  optionsFor,
} from './office-field-data.js';
import { OfficeTrial } from './office-trial.js';
import { OfficeHomeContent } from './office-home-content.js';
import './office-reference.css';
import './flow-workspace.css';
import { requestedWorkspaceProfile } from './office-saved.js';
import {FlowProfileChoice} from './flow-profile-choice.js';
import { Directory, type Entry } from './office-directory.js';
import { entryDraft } from './office-copy.js';
import { AgentConflictPanel } from './office-agent-conflict.js';
import { AgentHistory, AgentSourceComparison } from './office-agent-history.js';
import { AgentImpactReview, AgentUses } from './office-agent-impact.js';
import {
  agentVersions,
  rebaseAgent,
  useOfficeAgentEditor,
  useOfficeAgentProposalRequest,
  type AgentAttempt,
  type AgentBase,
  type AgentConflict,
  type AgentImpact,
  type AgentRestoration,
} from './office-agent-editor.js';
import { reviewSettings } from './office-settings-review.js';
import { QuietHours, ApprovalBoundary } from './office-previews.js';
import { DataTypes, TablePanel } from './office-profile.js';
import { useOfficeProfile } from './use-office-profile.js';
import { ClientApplicationContext, createUuid } from '@nocobase/app-client';
import {
  Designer,
  AuditPanel,
  Preview,
  type AuditResult,
} from './office-tools.js';
import {
  Fragment,
  useState,
  useContext,
  useRef,
  useEffect,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AppSidebarFooter } from '../../layouts/components/sidebar-footer.js';
import { readSettingsReturn } from '../../routing/settings-shell.js';
import {
  voiceStatus,
  affectedFlows,
  matchModules,
  personalValues,
  personalKey,
} from './office-editor-settings.js';
import { useLocaleChange } from '../../layouts/components/use-locale-change.js';
import { useAppLocale } from '@nocobase/app-plugin-i18n/client';
import { useAppearanceMode } from '../../theme/theme-context.js';
import {
  ArrowLeft,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Eye,
  Mail,
  Languages,
  Globe,
  Play,
  Lock,
  Cpu,
  ListChecks,
  CalendarDays,
  CalendarMinus,
  MessagesSquare,
  Folder,
  Folders,
  Blocks,
  MoveRight,
  Activity,
  Scale,
  Repeat,
  CornerDownLeft,
  Database,
  NotebookPen,
  CircleUser,
  CalendarClock,
  Users,
  Plug,
  Copy,
  Tags,
  Palette,
  KeyRound,
  Clock,
  List,
  FolderOpen,
  Layers,
  PanelsTopLeft,
  PencilLine,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  X,
  Plus,
  UserRound,
  Settings2,
  Bot,
  BookOpen,
} from 'lucide-react';
import {
  errorCode,
  useCrmApi,
  useCrmQuery,
  useCrmText,
  useEvidenceQuery,
  useLiveSessionUserId,
  useSessionUser,
} from '../../components/crm/api.js';

import { KnowledgeReview } from './office-knowledge-review.js';
import { FilterReview } from './office-filter-review.js';
import { OfficeFlows, type Version, type TableChoice } from './office-flows.js';
import {
  summaries,
  topics,
  nativeFields,
  restrictedForReader,
} from './office-topics.js';

type Group = {
  index: number;
  title: string;
  homeTitle?: string;
  links: { path: string; label: string }[];
};
export type OfficeHomeEntry = {
  kind: 'profiles' | 'flows' | 'control';
  description?: string;
  path: string;
  label: string;
};
type Values = Record<string, string>;
const tableNames: Values = {
  crmCompanies: 'Firmen',
  crmContacts: 'Kontakte',
  crmLeads: 'Leads',
  crmTasks: 'Aufgaben',
  crmApprovals: 'Freigaben',
  crmOpportunities: 'Verkaufschancen',
};
function Window({
  title,
  profile,
  subtitle,
  close,
  children,
}: {
  title: string;
  profile: string;
  subtitle?: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;

    el?.querySelector<HTMLElement>('#wish12, .aWork, #auHeading')?.focus({
      preventScroll: true,
    });

  }, []);
  const plain =
    title === 'Hilfe' || title === 'Suche' || title === 'Chatvorschau';
  const work = title === 'Arbeitsvorschau';
  const chooser = title === 'Fachprofil wechseln';
  const audit = title === 'Audit',
    dev = title === 'Einstellungen-Entwickler';
  const [leaving, setLeaving] = useState(false);
  function requestClose() {
    const projectClose = ref.current?.querySelector<HTMLButtonElement>('[data-project-close]');
    if (projectClose) {
      projectClose.click();
      return;
    }
    if (chooser) {
      const exit = ref.current?.querySelector<HTMLButtonElement>(
        '#f7 [data-f7=close]',
      );
      if (exit) {
        exit.click();
        return;
      }
    }
    if (work) {
      const exit = ref.current?.querySelector<HTMLButtonElement>(
        '.aTop [data-ak=close]',
      );
      if (exit) {
        exit.click();
        return;
      }
    }
    if (dev && ref.current?.querySelector('[data-dev-dirty=true]')) {
      setLeaving(true);
      return;
    }
    close();
  }
  useEffect(() => {
    if (!leaving) return;
    const body = ref.current?.querySelector<HTMLElement>('.ddScroll');
    if (!body) return;
    body.inert = true;
    ref.current?.querySelector<HTMLButtonElement>('[data-dev=resume]')?.focus();
    return () => {
      body.inert = false;
    };
  }, [leaving]);
  return (
    <OfficeDialog close={()=>leaving?setLeaving(false):requestClose()}
      data-r9-part={
        chooser
          ? undefined
          : audit
            ? 'report dialog'
            : dev && !subtitle
              ? 'designer dialog'
              : 'dialog'
      }
      ref={ref}
      aria-label={title}


      id={
        dev && !subtitle
          ? 'dev12'
          : audit
            ? 'audit10'
            : work
              ? 'ak9'
              : chooser
                ? 'profileChooser'
                : plain
                  ? 'dialog'
                  : undefined
      }
      data-mode={dev && !subtitle ? 'brief' : undefined}

      className={subtitle ? 'office-acquisition-management' : audit || dev || plain || work || chooser ? '' : 'r-window'}
    >
      {dev && subtitle ? (
        <h2 className='mb-3 text-lg font-semibold'>{title} · {subtitle}</h2>
      ) : dev ? (
        <div className='ddHeader' data-r9-part='designerHead'>
          <div className='ddLogo'>
            <Sparkles />
          </div>
          <div>
            <h1 id='ddHeading'>{title}</h1>
            <p>{profile} · {subtitle ?? 'Neuer Ablauf'}</p>
          </div>
          <Button variant='ghost' type='button' data-office-action=''
            className='ddClose'
            data-dev='close'
            data-r9-control='Dev12.close'
            aria-label='Schließen'
            onClick={requestClose}
          >
            <X />
            <span>Schließen</span>
          </Button>
        </div>
      ) : chooser || work || audit ? null : plain ? (
        <h2>
          {title === 'Suche'
            ? 'Einstellungen suchen'
            : title === 'Hilfe'
              ? 'Offline arbeiten'
              : title}
        </h2>
      ) : (
        <div className='r-flex'>
          <div className='r-caption'>
            <h2>{title}</h2>
          </div>{' '}
          <Button variant='ghost' type='button' data-office-action=''
            aria-label='Schließen'
            data-control-id='close'
            data-r9-control='close'
            onClick={close}
          >
            <X />
          </Button>
        </div>
      )}
      {children}
      {leaving && (
        <>
          <div className='ddAlert' role='alert'>
            Dein Entwurf ist noch nicht gespeichert. Möchtest du ihn verwerfen?
          </div>
          <div className='ddFooter' data-r9-part='developerActions'>
            <Button variant='ghost' type='button' data-office-action=''
              data-dev='resume'
              data-r9-control='Dev12.resume'
              onClick={() => setLeaving(false)}
            >
              <ArrowLeft />
              <span>Weiterarbeiten</span>
            </Button>
            <Button variant='ghost' type='button' data-office-action=''
              data-dev='cancel'
              data-r9-control='Dev12.cancel'
              className='ddMain'
              onClick={close}
            >
              <X />
              <span>Entwurf verwerfen</span>
            </Button>
          </div>
        </>
      )}
      {plain && (
        <Button variant='ghost' type='button' data-office-action=''
          className='plain'
          data-control-id='dismiss'
          data-r9-control='dismiss'
          onClick={close}
        >
          Schließen
        </Button>
      )}
    </OfficeDialog>
  );
}
function Modules({ group }: { group: Group }) {
  return (
    <div className='r-links'>
      {group.links.map((l) => (
        <Link className='r-row' key={l.path} to={l.path}>
          <Settings2 />
          {l.label}
          <ChevronRight />
        </Link>
      ))}
    </div>
  );
}
type OfficeDeskProps = {
  workspace?: boolean;
  groups: Group[];
  homeEntries?: OfficeHomeEntry[];
  area: string | null;
  allowed: boolean;
};

export function OfficeDesk(props: OfficeDeskProps) {
  const application = useContext(ClientApplicationContext);
  return application ? (
    <AuthenticatedOfficeDesk {...props} />
  ) : (
    <OfficeDeskView {...props} />
  );
}

function AuthenticatedOfficeDesk(props: OfficeDeskProps) {
  const userId = useLiveSessionUserId();
  const identity = useSessionUser();
  const user = userId
    ? { id: userId, name: identity?.id === userId ? identity.name : undefined }
    : undefined;
  // Returning to a previous account starts a new view with no draft or receipt.
  return <OfficeDeskView key={userId} {...props} user={user} />;
}

function OfficeDeskView({
  workspace,
  groups,
  homeEntries = [],
  area,
  allowed,
  user,
}: OfficeDeskProps & { user?: { id: string; name?: string } }) {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const api = useCrmApi();
  const userId = user?.id;
  const prefs = useCrmQuery<Record<string, Values>>(
    userId
      ? 'users/me/preferences?expectedUserId=' + encodeURIComponent(userId)
      : 'users/me/preferences',
    Boolean(userId),
  );
  const refetchPreferences = prefs.refetch;
  useEffect(() => {
    if (userId) void refetchPreferences();
  }, [refetchPreferences, userId]);
  const flows = useCrmQuery<Version[]>('systemSettings/officeFlows', allowed);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const changeLanguage = useLocaleChange();
  const { locales } = useAppLocale();
  const { theme, setTheme, resolvedTheme } = useAppearanceMode();
  // The flow workspace has its own CRM grant. The native schedules group
  // may be absent. Keep it out of the available settings and editor links.
  const selected = groups.find((g) => String(g.index) === area) ??
    (workspace && allowed && area === '0' ? { index: 0, title: '', links: [] } : undefined);
  const index = selected?.index ?? -1;
  const [modal, setModal] = useState('');
  const { text: fieldText, language: deskLanguage } = useCrmText();
  const acquisitionText = acquisitionProjectText(deskLanguage ?? 'de');
  const managingProjects = allowed && !workspace && params.get('manageAcquisition') === '1';
  const [developingProject, setDevelopingProject] = useState(false);
  const managementReturn = params.get('acquisitionReturn');
  const returnToAcquisition = managingProjects && managementReturn &&
    /^\/kaltakquise(?:\?[^#]*)?$/u.test(managementReturn)
    ? () => { void navigate(managementReturn); }
    : undefined;
  function closeProjectManagement() {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('manageAcquisition');
      next.delete('acquisitionProject');
      next.delete('acquisitionReturn');
      return next;
    }, { replace: true });
  }

  const preferenceLabel = preferenceText(deskLanguage ?? 'de');
  const tables = useEvidenceQuery<TableChoice[]>(
    'systemSettings/officeTables',
    allowed && (index === 6 || ['Einstellungen-Entwickler','Arbeitsvorschau','Versionsverlauf'].includes(modal)),
  );

  const [chatChoice, setChatChoice] = useState('');
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [receipt, setReceipt] = useState<{ key: string; draft: Values }>();
  const [focus, setFocus] = useState('');
  const [drafts, setDrafts] = useState<Record<string, Values>>({});
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const auditRequest = useRef(0);
  const [voiceDraft, setVoiceDraft] = useState('');
  const [auditing, setAuditing] = useState(false);
  const [auditDrafts, setAuditDrafts] = useState<Version[]>([]);
  const [issues, setIssues] = useState<AuditResult[]>([]);
  const [auditError, setAuditError] = useState(false);
  const [initial, setInitial] = useState<Version>();
  const [openSequence, setOpenSequence] = useState(0);
  const profiles = new Map(
    flows.data?.map(({ definition: d }) => [d.profileId, d.profileName]),
  );
  const pinnedWorkspace = Boolean(workspace && params.has('profileRevision'));
  const directoryPath = 'systemSettings/officeDirectory';
  const ordinaryDirectory = useCrmQuery<Entry[]>(directoryPath, allowed && !pinnedWorkspace);
  const pinnedDirectory = useEvidenceQuery<Entry[]>(
    directoryPath, allowed && pinnedWorkspace, undefined,
    JSON.stringify(['flow-profile',params.get('profile'),params.get('profileRevision')]),
  );
  const directory = pinnedWorkspace ? pinnedDirectory : ordinaryDirectory;
  const requestedProfile = workspace && requestedWorkspaceProfile(directory.data ?? [], params);
  for (const entry of directory.data ?? [])
    profiles.set(entry.profileId, entry.name);
  const profile =
    params.get('profile') || prefs.data?.['office.r14.default']?.profile || '';
  const selectable = (key:string)=> !directory.data?.some(entry=>entry.profileId===key&&entry.inactive);
  const id = profiles.has(profile) && selectable(profile)
    ? profile
    : (Array.from(profiles.keys()).find(selectable) ?? 'personal');
  useEffect(
    () => () => {
      auditRequest.current++;
    },
    [id, user?.id],
  );
  const model = useOfficeProfile(allowed && (!workspace || (requestedProfile && requestedProfile.profileId===id)) ? id : '');
  const previewRights = prefs.data?.['office.r14.' + id + '.5.0'] ?? {};
  const services = prefs.data?.['office.r14.' + id + '.2.0'] ?? {};
  const personal = prefs.data?.['office.r14.' + id + '.3.0'] ?? {};
  const reminders = prefs.data?.['office.r14.' + id + '.4.0'] ?? {};
  const sample = prefs.data?.['office.r14.' + id + '.sample'];
  const previewBase = sample
    ? {
        ...sample,
        approver: prefs.data?.['office.r14.' + id + '.7.0']?.Prüft ?? '',
        tools:
          Object.entries(prefs.data ?? {}).find(([key]) =>
            key.startsWith('office.r14.' + id + '.1.0.'),
          )?.[1].Werkzeuge ?? '',
        voiceGranted: voiceStatus(
          true,
          personal,
          prefs.data?.['office.r14.' + id + '.preview'] ?? {},
        ).usable
          ? '1'
          : '0',
        sender: personal.Anzeigename ?? '',
        signature: personal.Signatur ?? '',
        zone:
          prefs.data?.[personalKey]?.Zeitzone ??
          personal.Zeitzone ??
          'Europe/Berlin',
        days: reminders['Wartezeit in Tagen'] ?? '3',
        owner: reminders.Zuständig ?? 'Ich',
        channel: reminders['Art der Erinnerung'] ?? '',
        end: reminders['Wann endet die Erinnerung?'] ?? '',
        retention:
          prefs.data?.['office.r14.' + id + '.8.0']?.[
            'Aufbewahrung in Tagen'
          ] ?? '90',
      }
    : undefined;
  const previewKey = 'office.r14.' + id + '.preview';
  const voice = voiceStatus(
    !!sample,
    drafts['office.r14.' + id + '.3.0'] ?? personal,
    prefs.data?.[previewKey] ?? {},
  ).warning;
  const auditPrefix = 'office.r14.' + id.toLowerCase() + '.';
  const auditFields: Record<string, Values> = {};
  const merged = { ...prefs.data, ...drafts };
  for (let area = 1; area <= 8; area++) auditFields[area + '.0'] = {};
  for (const [path, values] of Object.entries(merged)) {
    if (!path.startsWith(auditPrefix)) continue;
    const part = path.slice(auditPrefix.length);
    if (
      !/^(?:[1-8]\.0|[1-8]\.1(?:\.[a-f0-9]{12})?|1\.0\.[a-f0-9]{12})$/u.test(
        part,
      )
    )
      continue;
    const [area, topic, entry] = part.split('.');
    if (
      entry &&
      merged[auditPrefix + 'archive.' + area + '.' + topic]?.[entry] === '1'
    )
      continue;
    auditFields[part] = values;
  }
  for (const table of model.permitted) {
    const readable =
      table.key?.length &&
      table.key.every((k) =>
        table.fields.some((f) => f.id === k && f.read && !f.archived),
      );
    auditFields['6.0.' + table.id] = {
      'Schlüssel lesbar': readable ? 'Ja' : 'Nein',
    };
    for (const f of table.fields)
      if (f.read && !f.archived)
        auditFields['6.1.' + f.id] = { Feldname: f.name };
  }
  const settingsIssues = reviewSettings(auditFields);
  const auditTotal =
    issues.length && issues.every((i) => i.version.definition.profileId === id)
      ? String(
          issues.reduce(
            (n, i) => n + i.findings.length,
            Number(voice) + settingsIssues.length,
          ),
        )
      : voice
        ? '1'
        : '·';
  const name = profiles.get(id) ?? user?.name ?? 'Mein Profil';
  const versions = (flows.data ?? []).filter(
    (v) => v.definition.profileId === id,
  );
  const latest = versions.filter(
    (v) =>
      !versions.some((w) => w.flowId === v.flowId && w.revision > v.revision),
  );
  // Feed only revision metadata into React keys, never preference or prompt content.
  const reviewRevision = JSON.stringify([
    id, model.data?.revision, model.data?.role, prefs.dataUpdatedAt,
    prefs.isError, flows.isError, tables.isError,
    latest.map(v => [v.flowId, v.revision, v.sequence, v.launchBlocked, v.knowledgeReview]),
  ]);
  const reviewed = latest.flatMap((v) =>
    auditDrafts.filter(
      (w) =>
        w.flowId === v.flowId &&
        w.revision === v.revision &&
        w.definition.profileId === id,
    ),
  );
  const auditVersion = (v: Version) =>
    reviewed.find((w) => w.flowId === v.flowId && w.revision === v.revision) ??
    v;
  const tab = params.get('topic') === '1' ? 1 : 0;
  const choices = topics[index] ?? [];
  const topic = choices[tab];
  const base = 'office.r14.' + id.toLowerCase() + '.' + index + '.' + tab;
  const archiveKey =
    'office.r14.' + id.toLowerCase() + '.archive.' + index + '.' + tab;
  const [archiving, setArchiving] = useState('');
  const archiveSource = useRef<Values | undefined>(undefined);
  const [archiveError, setArchiveError] = useState('');
  const archive = prefs.data?.[archiveKey] ?? {};
  const selectedSlot = params.get('entry') ?? '';
  const isAgentArea = index === 1 && !tab && allowed;
  const slot =
    !isAgentArea && archive[selectedSlot] === '1' ? '' : selectedSlot;
  const [jump, setJump] = useState<{ key: string; field: string }>();
  const [agentBases, setAgentBases] = useState<Record<string, AgentBase>>({});
  const [agentConflict, setAgentConflict] = useState<AgentConflict>();
  const [preparedAgentReview, setPreparedAgentReview] = useState<{
    attempt: AgentAttempt;
    impact: AgentImpact;
    changed?: boolean;
  }>();
  const agentEditor = useOfficeAgentEditor(
    id,
    user?.id,
    isAgentArea,
    slot || archiving.slice(base.length + 1),
  );
  const agentReview =
    preparedAgentReview?.attempt.command.profileId === id &&
    preparedAgentReview.attempt.command.slot ===
      (slot || archiving.slice(base.length + 1))
      ? preparedAgentReview
      : undefined;
  const agentSnapshots = agentEditor.read.data?.agents ?? [];
  const modelCatalog = agentEditor.read.data?.models;
  const agentSlot = (k: string) => k.slice(base.length + 1);
  const agentSnapshot = (k: string) =>
    agentSnapshots.find((item) => item.slot === agentSlot(k));
  function rememberAgentBase(k: string, value: AgentBase) {
    setAgentBases((previous) => ({ ...previous, [k]: value }));
  }

  const key = base + (/^[0-9a-f]{12}$/.test(slot) ? '.' + slot : '');
  const viewer = index === 3 && tab === 1 && !slot;
  const preferenceKey = viewer ? personalKey : key;
  const writePreference = usePreferenceWrite(userId, preferenceKey);
  const writeArchive = usePreferenceWrite(userId, archiveKey);
  const writePreview = usePreferenceWrite(userId, previewKey);
  const writeKnowledge = usePreferenceWrite(userId, 'office.r14.' + id + '.knowledge');
  const bases = useRef(new Map<string, Values | null>());
  const [preferenceReview, setPreferenceReview] = useState<{
    key: string;
    draft: Values | undefined;
    impact: PreferenceImpact;
    archive?: string;
  }>();
  const [detailsKey, setDetailsKey] = useState<string>();
  const [conflicted, setConflicted] = useState<string>();
  const [reloadError, setReloadError] = useState(false);
  function pinBase(target: string, value: Values | null) {
    if (!drafts[target] || !bases.current.has(target)) bases.current.set(target, value);
  }
  async function reloadPreference() {
    if (busy || conflicted !== key) return;
    setBusy(true);
    setReloadError(false);
    try {
      const current = await prefs.refetch();
      if (!mounted.current) return;
      if (!current.isSuccess || !current.data) throw Error();
      bases.current.delete(key);
      setDrafts(previous => {
        const next = { ...previous };
        delete next[key];
        return next;
      });
      setConflicted(undefined);
      setNotice('');
      invalidate();
    } catch {
      if (mounted.current) setReloadError(true);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const agentValues = Object.fromEntries(
    agentSnapshots
      .filter((entry) => !entry.archived)
      .map((entry) => [base + '.' + entry.slot, entry.value]),
  );
  const entries = Object.entries(
    isAgentArea ? { ...agentValues, ...drafts } : { ...prefs.data, ...drafts },
  ).filter(
    ([k]) =>
      k === base ||
      (k.startsWith(base + '.') &&
        (isAgentArea
          ? !agentSnapshot(k)?.archived || !!drafts[k]
          : archive[agentSlot(k)] !== '1')),
  );
  const switchEntry = (k: string, field = '') => {
    if (isAgentArea && !drafts[k]) {
      const current = agentSnapshot(k);
      if (current) rememberAgentBase(k, { target: current });
    }
    if (k === key) setFocus(field);
    else setJump({ key: k, field });
    setArchiving('');
    setArchiveError('');
    setAgentConflict(undefined);
    setPreparedAgentReview(undefined);

    const next = new URLSearchParams(params);
    next.set('entry', agentSlot(k));
    setParams(next);
    setModal('');
  };
  function draftAgent(sourceKey?: string) {
    const source = sourceKey ? agentSnapshot(sourceKey) : undefined;
    const sourceValues = sourceKey
      ? (drafts[sourceKey] ?? source?.value)
      : undefined;
    const newKey = base + '.' + createUuid().replaceAll('-', '').slice(0, 12);
    rememberAgentBase(newKey, { source });
    pinBase(newKey, null);
    setDrafts((prev) => ({
      ...prev,
      [newKey]: entryDraft(sourceValues ?? {}, 1, 0, !!sourceKey),
    }));
    switchEntry(newKey);
  }

  function restoreAgent(restoration: AgentRestoration) {
    const newKey = base + '.' + createUuid().replaceAll('-', '').slice(0, 12);
    const suffix = agentEditor.text.restoredNameSuffix;
    const value = restoration.version.value;
    rememberAgentBase(newKey, { restoration });
    setDrafts((previous) => ({
      ...previous,
      [newKey]: {
        Name: (value.Name ?? '').slice(0, 140 - suffix.length) + suffix,
        Aufgabe: value.Aufgabe ?? '',
        Anweisung: value.Anweisung ?? '',
      },
    }));
    switchEntry(newKey);
  }

  async function submitAgent(attempt: AgentAttempt) {
    if (busy || agentEditor.submitting) return;
    const { command } = attempt;
    const commandKey = base + '.' + command.slot;
    setBusy(true);
    setAgentConflict(undefined);
    setPreparedAgentReview(undefined);
    setNotice('');
    setArchiveError('');
    try {
      const result = await agentEditor.send(attempt);
      if (result?.impactChanged) {
        setPreparedAgentReview({
          attempt,
          impact: result.impactChanged,
          changed: true,
        });
        return;
      }
      if (result?.conflict) {
        setAgentConflict(result.conflict);
        return;
      }
      if (!result?.result) {
        if (result?.error) {
          const field = errorCode(result.error).field;
          const message =
            field === 'Name'
              ? agentEditor.text.invalidName
              : errorCode(result.error).code ===
                  'officeAgentRestoreNameReserved'
                ? agentEditor.text.restoreNameReserved
                : agentEditor.text.failed;
          if (command.action === 'archive') setArchiveError(message);
          else setNotice(message);
        }
        return;
      }

      if (command.action === 'save') {
        const target = {
          ...result.result,
          archived: false,
          value: command.value,
        };
        rememberAgentBase(commandKey, { target });
        setDrafts((previous) => {
          if (previous[commandKey] !== command.value) return previous;
          const next = { ...previous };
          delete next[commandKey];
          return next;
        });
      }
      withdrawTrialAccess(id);
      await Promise.all([
        agentEditor.read.refetch(),
        prefs.refetch(),
        flows.refetch(),
      ]);
      invalidate();
      setArchiving('');
      setNotice(
        command.action === 'archive'
          ? agentEditor.text.archivedNotice
          : agentEditor.text.savedNotice,
      );
    } finally {
      setBusy(false);
    }
  }

  async function checkAgentOutcome() {
    setBusy(true);
    try {
      const result = await agentEditor.checkOutcome();
      if (!result) {
        setNotice(agentEditor.text.noReceipt);
        return;
      }
      if (result !== true && !drafts[key])
        rememberAgentBase(key, { target: result });
      await Promise.all([prefs.refetch(), flows.refetch()]);
      setNotice(agentEditor.text.receiptFound);
    } catch {
      setNotice(agentEditor.text.noReceipt);
    } finally {
      setBusy(false);
    }
  }

  async function prepareAgentChange(attempt: AgentAttempt) {
    if (!attempt.base.target) {
      await submitAgent(attempt);
      return;
    }
    const { command } = attempt;
    setBusy(true);
    setPreparedAgentReview(undefined);
    try {
      const result = await agentEditor.read.refetch();
      if (!result.isSuccess) {
        setNotice(agentEditor.text.loadingFailed);
        return;
      }
      const impact = result.data.agents.find(
        (entry) => entry.slot === command.slot,
      )?.impact;
      if (!impact && command.action === 'archive') {
        setArchiveError(agentEditor.text.failed);
        setArchiving('');
        return;
      }
      if (impact && (command.action === 'archive' || impact.uses.length)) {
        setPreparedAgentReview({ attempt, impact });
      } else {
        await submitAgent({
          ...attempt,
          command: { ...command, reviewedImpact: impact?.stamp },
        });
      }
    } finally {
      setBusy(false);
    }
  }

  function archiveAgent(k: string) {
    const target = agentSnapshot(k);
    if (!user || !target || target.archived) return;
    rememberAgentBase(k, { target });
    setArchiving(k);
    setAgentConflict(undefined);
    setArchiveError('');
    void prepareAgentChange({
      command: {
        action: 'archive',
        profileId: id,
        slot: agentSlot(k),
        expectedUserId: user.id,
        expected: target.stamp,
      },
      base: { target },
    });
  }

  function resumeAgentRestoration() {
    const restoration = agentConflict?.attempt.base.restoration;
    const current = agentConflict?.current;
    if (!restoration || !current) return;
    if (
      !agentVersions(current).some(
        ({ stamp }) => stamp === restoration.version.stamp,
      )
    )
      return;
    rememberAgentBase(base + '.' + agentConflict.attempt.command.slot, {
      restoration: { ...restoration, headStamp: current.stamp },
    });
    setAgentConflict(undefined);
  }

  function resumeAgentConflict() {
    if (!agentConflict?.current || agentConflict.current.archived) return;
    const {
      attempt: { command },
      current,
      copying,
    } = agentConflict;
    const draftKey = base + '.' + command.slot;
    rememberAgentBase(
      draftKey,
      copying ? { source: current } : { target: current },
    );
    if (command.action === 'archive') {
      setNotice(agentEditor.text.archiveReviewed);
      void prepareAgentChange({
        command: { ...command, expected: current.stamp },
        base: { target: current },
      });
    } else {
      const next = rebaseAgent(
        agentConflict,
        drafts[draftKey] ?? command.value,
      );
      setDrafts((previous) => ({ ...previous, [draftKey]: next }));
      setNotice(agentEditor.text.reviewed);
    }
    setAgentConflict(undefined);
  }

  function moveConflictedAgentToNewDraft() {
    const command = agentConflict?.attempt.command;
    if (command?.action !== 'save') return;
    const oldKey = base + '.' + command.slot;
    const newKey = base + '.' + createUuid().replaceAll('-', '').slice(0, 12);
    rememberAgentBase(newKey, {});
    setDrafts((previous) => {
      const next = { ...previous, [newKey]: previous[oldKey] ?? command.value };
      delete next[oldKey];
      return next;
    });
    switchEntry(newKey);
  }
  async function loadPreferenceImpact(target: string, owner: string) {
    const path = 'officePreferences/inspect?' +
      new URLSearchParams({ expectedUserId: owner, key: target }).toString();
    const { data } = await api<{data: {key:string;impact?: PreferenceImpact}}>(path);
    if (data.key !== target || !data.impact?.stamp) throw Error('Missing impact review');
    return data.impact;
  }
  async function archiveEntry(k: string, reviewedImpact?: string) {
    const slot = k.slice(base.length + 1);
    if (
      busy ||
      !user ||
      !k.startsWith(base + '.') ||
      !/^[a-f0-9]{12}$/.test(slot) ||
      drafts[k] ||
      !prefs.data?.[k] ||
      key === k
    )
      return;
    setBusy(true);
    try {
      const previous = bases.current.get(archiveKey) ?? null;
      if (!archiveSource.current || k !== archiving) return;
      await writeArchive(previous, { ...previous, [slot]: '1' }, reviewedImpact, archiveSource.current);
      if (!mounted.current) return;
      withdrawTrialAccess(id);
      const result = await prefs.refetch();
      if (result.isError) throw Error();
      invalidate();
      setArchiving('');
    } catch (error) {
      if (errorCode(error).code === 'officePreferenceImpactChanged') {
        try {
          const impact = await loadPreferenceImpact(k, user.id);
          if (mounted.current) setPreferenceReview({ key, draft, impact, archive: k });
        } catch {
          if (mounted.current) setArchiveError(preferenceLabel('error'));
        }
      } else if (mounted.current) {
        setArchiveError(preferenceConflict(error) ? preferenceLabel('changed') : 'Archivierung fehlgeschlagen. Bitte neu laden.');
        if (preferenceConflict(error)) {
          setArchiving('');
          await prefs.refetch();
        }
      }
    } finally {
      setBusy(false);
    }
  }
  const createEntry = (copy: boolean, source?: Values) => {
    const newKey = base + '.' + createUuid().replaceAll('-', '').slice(0, 12);
    pinBase(newKey, null);
    setDrafts((prev) => ({
      ...prev,
      [newKey]: entryDraft(source ?? values, index, tab, copy),
    }));
    switchEntry(newKey);
  };
  const editingAgent = index === 1 && !tab && !!slot;
  const [agentPeek, setAgentPeek] = useState(false);
  const agentList = index === 1 && !tab && !slot;
  const pdfKey = 'office.r14.' + id + '.knowledge';
  const pdf = prefs.data?.[pdfKey] ?? {};
  const [historyOpen, setHistoryOpen] = useState(false);
  const edition = pdf.edition || sample?.edition;
  const mayReadPdf =
    previewRights['Aktionen je Profil']?.split(/,\s*/).includes('Wissen') ??
    false;
  const blocked = pdf.blocked === 'yes' || !mayReadPdf;
  const [pdfChange, setPdfChange] = useState<Values>();

  function reviewPdfChange(change: Values) {
    bases.current.set(pdfKey, prefs.data?.[pdfKey] ?? null);
    setPdfChange(change);
  }

  async function changePdf(change: Values) {
    if (!user || !sample || busy || !mayReadPdf) return;
    setPdfChange(undefined);
    setBusy(true);
    try {
      await writeKnowledge(bases.current.get(pdfKey) ?? null, { ...pdf, ...change });
      withdrawTrialAccess(id);
      invalidate();
      await Promise.all([prefs.refetch(), flows.refetch()]);
      setHistoryOpen(false);
    } catch (error) {
      setNotice(preferenceConflict(error) ? preferenceLabel('changed') : 'PDF-Entwurf konnte nicht gespeichert werden.');
    } finally {
      setBusy(false);
    }
  }
  const saved = isAgentArea
    ? ((agentBases[key]?.target ?? agentSnapshot(key))?.value ?? {})
    : ((viewer ? prefs.data?.[personalKey] : undefined) ??
      prefs.data?.[key] ??
      {});
  const draft = drafts[key];
  const values = viewer && draft ? { ...saved, ...draft } : (draft ?? saved);
  const sendProposal = useOfficeAgentProposalRequest();
  const proposalSubject = {
    ...(modelCatalog && { modelStamp: modelCatalog.stamp }),
    expectedUserId: userId ?? '',
    profileId: id,
    slot,
    expected: (agentBases[key] ?? { target: agentSnapshot(key) }).target?.stamp ?? null,
  };
  const proposalEnabled = editingAgent && isAgentArea && !!userId &&
    agentEditor.read.isSuccess && !agentEditor.pending && !busy &&
    !agentConflict && !agentReview && !agentBases[key]?.restoration &&
    !agentBases[key]?.source;
  const agentMode = useOfficeEditorMode(JSON.stringify([userId, id, key, slot]));
  const agentAutomatic = proposalEnabled && agentMode.automatic;
  const proposalState = JSON.stringify([proposalSubject, values, proposalEnabled]);
  const currentProposal = useRef('');
  useLayoutEffect(() => {
    currentProposal.current = proposalState;
    return () => { currentProposal.current = ''; };
  }, [proposalState]);
  const dirty = !!draft;
  const nativeTheme = ({
    dark: 'Dunkel',
    black: 'Dunkel',
    light: 'Hell',
    system: 'Wie das Gerät',
  } as Values)[theme ?? ''];
  const rows =
    topic?.groups.flatMap(([, ...items]) =>
      items.map((item) => item.split('|')),
    ) ?? [];
  const value = (field: string, options: string[]) =>
    (tab && index === 1 && field === 'Anbieter'
      ? values['Eigener Anbieter']?.trim() || undefined
      : undefined) ??
    (tab && index === 1 && field === 'Modelle'
      ? values['Eigener Modellname']?.trim() || undefined
      : undefined) ??
    (tab && index === 5 && field === 'Person'
      ? values['Eigene Musterperson']?.trim() || undefined
      : undefined) ??
    (viewer && field === 'Farbschema'
      ? draft?.Farbschema ?? nativeTheme
      : undefined) ??
    values[field] ??
    (index === 1 && !tab && ['Skills', 'Werkzeuge', 'Aktionen'].includes(field)
      ? field === 'Aktionen'
        ? values.Tabellen === 'Änderungen vorschlagen'
          ? 'lesen, vorschlagen'
          : values.Tabellen === 'Lesen'
            ? 'lesen'
            : ''
        : ''
      : undefined) ??
    (tab &&
    slot &&
    index === 2 &&
    ['Dienste', 'Ordner, Kalender und Listen'].includes(field)
      ? ''
      : undefined) ??
    (tab && !slot && sample && field !== 'Rabatt in Prozent'
      ? specFor(index, field)?.initial
      : undefined) ??
    (field === 'Anzeigename'
      ? user?.name
      : field === 'Farbschema'
        ? ({ dark: 'Dunkel', light: 'Hell' } as Values)[theme ?? '']
        : undefined) ??
    (
      {
        Ablage: 'Originale/{id}',
        'Name je Version': '{id}_{version}',
        'Zulässige Aktion': 'Vorschlag, Entwurf',
        'Verbundene Dienste': 'Mail, Drive, Sheets, Docs, Kalender',
        'Aktionen je Profil':
          field === 'Aktionen je Profil' ? options.slice(0, -1).join(', ') : '',
        'Ruhezeit ab': '20:00',
        'Ruhezeit bis': '07:00',
        'Schwelle in Prozent': '10',
        'Rabatt in Prozent': '10',
      } as Values
    )[field] ??
    (tab && !slot && field === 'Name des Eintrags'
      ? topic?.heading
      : undefined) ??
    options[0] ??
    '';
  const summary = rows.map(
    ([field = '', ...options]) => [field, value(field, options)] as const,
  );
  const effective = { ...values, ...Object.fromEntries(summary) };
  const tested = receipt?.key === key && receipt.draft === values;
  const previewTheme = index === 3 && tab ? draft?.Farbschema : undefined;
  const dark =
    previewTheme === 'Dunkel' ||
    (previewTheme === 'Wie das Gerät'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : previewTheme !== 'Hell' && resolvedTheme === 'dark');
  function invalidate() {
    auditRequest.current++;
    setIssues([]);
    setComparison({});
    setReceipt(undefined);
    setAuditing(false);
  }
  const change = (field: string, v: string) => {
    if (!isAgentArea) pinBase(key, prefs.data?.[preferenceKey] ?? null);
    if (isAgentArea && agentReview) setPreparedAgentReview(undefined);
    if (isAgentArea && !agentBases[key]) {
      rememberAgentBase(key, { target: agentSnapshot(key) });
    }
    invalidate();
    setNotice(
      tab && index === 2 && field === 'Verbindung' && v === 'Verbunden'
        ? 'Simulierter Zugriff · keine externe Verbindung'
        : '',
    );
    setDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? (viewer ? {} : saved)),
        [field]: v,
        ...(index === 1 && !tab && field === 'Aktionen'
          ? {
              Tabellen: !v.includes('lesen')
                ? 'Kein Zugriff'
                : v.includes('vorschlagen')
                  ? 'Änderungen vorschlagen'
                  : 'Lesen',
            }
          : {}),
        ...(tab && index === 2 && field === 'Anbieter'
          ? { Dienste: '', 'Ordner, Kalender und Listen': '' }
          : {}),
        ...(tab && index === 2 && field === 'Dienste'
          ? {
              'Ordner, Kalender und Listen': optionsFor(
                specFor(2, 'Ordner, Kalender und Listen'),
                { Dienste: v },
              )
                .filter((r) =>
                  effective['Ordner, Kalender und Listen']
                    ?.split(', ')
                    .includes(r),
                )
                .join(', '),
            }
          : {}),
        ...(tab && index === 1 && field === 'Anbieter' ? { Modelle: '' } : {}),
        ...(tab && index === 1 && field === 'Anbieter'
          ? { 'Eigener Anbieter': '', 'Eigener Modellname': '' }
          : {}),
        ...(tab && index === 1 && field === 'Modelle'
          ? { 'Eigener Modellname': '' }
          : {}),
        ...(tab && index === 5 && field === 'Person'
          ? { 'Eigene Musterperson': '' }
          : {}),
      },
    }));
  };
  const url = (i: number, second = 0) =>
    '/settings?' +
    new URLSearchParams({
      ...(i >= 0 ? { area: String(i) } : {}),
      ...(second ? { topic: '1' } : {}),
      ...(id !== 'personal' ? { profile: id } : {}),
    }).toString();
  function openDraft(v: Version) {
    setInitial(v);
    setOpenSequence((n) => n + 1);
    setModal('');
    void navigate(url(0));
  }
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = panelRef.current;
    if (!box) return;
    const activeRow = box.querySelector<HTMLButtonElement>(
      '.reveal[aria-expanded="true"]',
    );
    const expanded = box.querySelector<HTMLElement>('#expanded');
    box.scrollTop = 0;
    if (!activeRow || !expanded) return;
    const preceding = box.querySelector<HTMLElement>('#preceding');
    if (!preceding) return;
    const pin = () => {
      const offset =
        activeRow.getBoundingClientRect().top -
        preceding.getBoundingClientRect().top;
      preceding.style.setProperty('--pin', Math.max(0, offset) + 'px');
    };
    pin();
    const observer = new ResizeObserver(pin);
    observer.observe(preceding);
    observer.observe(activeRow);
    const top = box.getBoundingClientRect().top;
    const overflow =
      expanded.getBoundingClientRect().bottom - top - box.clientHeight;
    if (overflow > 1) {
      const offset = Array.from(
        box.querySelectorAll('.reveal'),
        (r) => r.getBoundingClientRect().top - top,
      ).find((y) => y >= overflow + 3);
      box.scrollTop = Math.min(
        activeRow.getBoundingClientRect().top - top,
        offset ?? overflow + 3,
      );
    }
    activeRow.focus({ preventScroll: true });
    const side = box.closest('#panels')?.querySelector('#side');
    if (side) side.scrollTop = 0;
    return () => observer.disconnect();
  }, [key, focus]);
  const [previousKey, setPreviousKey] = useState(key);
  if (previousKey !== key) {
    setPreviousKey(key);
    setConflicted(undefined);
    setAgentPeek(false);
    setReceipt(undefined);
    if (index !== 0) setInitial(undefined);
    setFocus(jump?.key === key ? jump.field : '');
    setJump(undefined);
    setNotice('');
    setModal('');
    setIssues([]);
  }
  async function save(confirmed = false, reviewedImpact?: string) {
    if (!user || busy || !prefs.data) return;
    if (index === 1 && !tab && slot) {
      if (
        !values.Name?.trim() ||
        !values.Aufgabe?.trim() ||
        !values.Modell ||
        !values.Anweisung?.trim()
      ) {
        setNotice('Name, Aufgabe, Modell und Anleitung ergänzen.');
        return;
      }
      if (
        entries.some(
          ([k, v]) => k !== key && v.Name?.trim() === values.Name.trim(),
        )
      ) {
        setNotice('Name bereits vergeben.');
        return;
      }
    }
    if (editingAgent && isAgentArea) {
      if (
        agentConflict ||
        agentReview ||
        agentEditor.pending ||
        !agentEditor.read.isSuccess
      )
        return;
      const observed = agentBases[key] ?? { target: agentSnapshot(key) };
      await prepareAgentChange({
        command: {
          action: 'save',
          ...(modelCatalog && { modelStamp: modelCatalog.stamp }),
          profileId: id,
          slot: agentSlot(key),
          expectedUserId: user.id,
          expected: observed.target?.stamp ?? null,
          value: values,
          ...(observed.restoration && {
            restoration: {
              slot: observed.restoration.slot,
              stamp: observed.restoration.version.stamp,
              revision: observed.restoration.version.revision,
              headStamp: observed.restoration.headStamp,
            },
          }),
          ...(observed.source && {
            source: {
              slot: observed.source.slot,
              stamp: observed.source.stamp,
            },
          }),
        },
        base: observed,
      });
      return;
    }
    if (tab) {
      for (const [k, v] of summary) {
        const error = fieldError(k, v);
        if (error) {
          setNotice(error);
          setFocus(k);
          return;
        }
      }
    }
    if (tab && topic?.steps) {
      const issue = checkEntry(index, effective, tested);
      if (issue) {
        setNotice(issue);
        return;
      }
      if (
        entries.some(
          ([k, v]) =>
            k !== key &&
            v['Name des Eintrags']?.trim() ===
              effective['Name des Eintrags']?.trim(),
        )
      ) {
        setNotice('Name bereits vergeben.');
        return;
      }
    }
    if (
      summary.some(
        ([k, v]) =>
          !(tab && k === 'Schwelle in Prozent') &&
          /in Tagen|in Prozent/.test(k) &&
          (!v.trim() ||
            !Number.isFinite(Number(v)) ||
            Number(v) < 0 ||
            Number(v) > (k.endsWith('Prozent') ? 100 : 3650)),
      )
    ) {
      setNotice('Ungültiger Zahlenwert');
      return;
    }
    if (
      !confirmed &&
      tab &&
      ((index === 1 && effective.Verbindung === 'Zugang ersetzen') ||
        (index === 2 && effective.Verbindung === 'Trennen'))
    ) {
      setModal(index === 1 ? 'Zugang ersetzen?' : 'Konto trennen?');
      return;
    }
    setBusy(true);
    try {
      const expected = bases.current.get(key);
      if (expected === undefined) throw Error('Missing preference baseline');
      const committed = await writePreference(expected, viewer
          ? personalValues(effective)
          : tab
            ? {
                ...values,
                ...(values['Schwelle in Prozent']
                  ? {
                      'Schwelle in Prozent': values[
                        'Schwelle in Prozent'
                      ].replace(',', '.'),
                    }
                  : {}),
              }
            : values,
        reviewedImpact,
      );
      if (!mounted.current) return;
      bases.current.set(key, committed);
      if (!viewer) withdrawTrialAccess(id);
      const result = await prefs.refetch();
      if ((index === 5 || index === 1) && allowed) await flows.refetch();
      if (!mounted.current) return;
      if (result.isError) throw Error();
      const actual = result.data?.[preferenceKey];
      if (!actual || Object.keys(actual).length !== Object.keys(committed).length ||
          Object.entries(committed).some(([field, value]) => actual[field] !== value)) {
        setReloadError(false);
        setConflicted(key);
        setNotice(preferenceLabel('changed'));
        return;
      }
      if (viewer && draft?.Sprache) {
        const language = (
          { Deutsch: 'de', Englisch: 'en', Französisch: 'fr' } as Values
        )[draft.Sprache];
        const locale = locales.find((l) => l.locale.split('-')[0] === language);
        if (locale) changeLanguage(locale.locale);
      }
      if (viewer && draft?.Farbschema)
        setTheme(
          ({ Hell: 'light', Dunkel: 'dark' } as Values)[draft.Farbschema] ??
            'system',
        );
      setDrafts((prev) => {
        const next = { ...prev };
        if (prev[key] === draft) delete next[key];
        return next;
      });
      setNotice('Entwurf gespeichert');
    } catch (error) {
      if (mounted.current && errorCode(error).code === 'officePreferenceImpactChanged') {
        try {
          const impact = await loadPreferenceImpact(preferenceKey, user.id);
          if (mounted.current) setPreferenceReview({ key, draft, impact });
        } catch {
          if (mounted.current) setNotice(preferenceLabel('error'));
        }
      } else if (mounted.current && preferenceConflict(error)) {
        setReloadError(false);
        setConflicted(key);
        setNotice(preferenceLabel('changed'));
      } else if (mounted.current)
        setNotice('Speichern fehlgeschlagen. Entwurf bleibt offen.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const [comparison, setComparison] = useState<Comparison>({});
  const [scope, setScope] = useState('');
  async function audit() {
    const request = ++auditRequest.current;
    const auditScope = 'office.audit.i01.' + user?.id + '.' + id;
    setScope(auditScope);
    setComparison({});
    setAuditError(false);
    setModal('Audit');
    setAuditing(true);
    setIssues([]);
    try {
      const result = await Promise.all(
        latest.map(auditVersion).map(async (v) => {
          const { data } = await api<{
            data: { code: string; field: string }[];
          }>('systemSettings/officeFlows/audit', 'POST', v.definition);
          return { version: v, findings: data };
        }),
      );
      const current = await snapshots(
        id,
        { ...prefs.data, ...drafts },
        versions
          .filter((v) => v.active || latest.includes(v))
          .map(auditVersion),
        model.data?.revision,
      );
      if (request !== auditRequest.current) return;
      setComparison(current);
      setIssues(result);
    } catch {
      if (request === auditRequest.current) setAuditError(true);
    } finally {
      if (request === auditRequest.current) setAuditing(false);
    }
  }
  const fieldRow = (row: string, n: number, panel = false) => {
    const [field = '', ...allOptions] = row.split('|');
    const options = editingAgent && field === 'Modell' && modelCatalog
      ? allOptions.filter(option => !option || modelCatalog.aliases.includes(option))
      : allOptions;
    const current = value(field, options);
    const spec = tab ? specFor(index, field) : undefined;
    const control =
      !tab && nativeFields[field]
        ? 'F7.field.' + nativeFields[field]
        : undefined;
    const multi =
      !tab &&
      ['services', 'access', 'enabled', 'skills', 'tools', 'rights'].includes(
        nativeFields[field] ?? '',
      );
    const chosen = multi ? current.split(', ').filter(Boolean) : [current];
    const open = focus === field;
    const Icon =
      (
        {
          Name: Tags,
          Aufgabe: ListChecks,
          Anweisung: NotebookPen,
          Modell: Cpu,
          Skills: Sparkles,
          Werkzeuge: Blocks,
          Aktionen: Settings2,
          Anzeigename: tab ? CircleUser : Mail,
          Datumsformat: CalendarDays,
          Sprache: Languages,
          Zeitzone: Globe,
          Signatur: PencilLine,
          'Diktat anbieten': Settings2,
          'Verbundene Dienste': Plug,
          Konto: Mail,
          Ablage: Folder,
          'Wartezeit in Tagen': CalendarClock,
          'Art der Erinnerung': MessagesSquare,
          'Rolle der Testperson': Users,
          'Aktionen je Profil': ShieldCheck,
          'Aufbewahrung in Tagen': Settings2,
          'Name des Eintrags': Tags,
          Farbschema: Palette,
          Anbieter: index === 2 ? Plug : Sparkles,
          Schlüssel: KeyRound,
          Verbindung: Plug,
          'Verbindung testen': Play,
          Freigabe: index === 7 ? Scale : ShieldCheck,
          Modelle: Cpu,
          Aufgaben: ListChecks,
          Kanäle: Mail,
          Musterbenachrichtigung: Eye,
          'Ruhezeit ab': Clock,
          'Ruhezeit bis': Clock,
          Vorgang: ListChecks,
          'Name je Version': Settings2,
          Kontoname: PencilLine,
          Adresse: Mail,
          Dienste: Blocks,
          'Ordner, Kalender und Listen': Folders,
          Berechtigung: Lock,
          Richtung: MoveRight,
          'Kontozugriff prüfen': Play,
          Zuständig: UserRound,
          'Wann endet die Erinnerung?': CalendarMinus,
          Ereignis: Activity,
          Person: UserRound,
          Rolle: ShieldCheck,
          'Sichtbare Bereiche': PanelsTopLeft,
          Vorgänge: List,
          Feldrechte: Eye,
          'Wirksame Rechte': ShieldCheck,
          Prüft: UserRound,
          'Zulässige Aktion': ShieldCheck,
          'Schwelle in Prozent': Scale,
          'Zulässige Genehmiger': Users,
          'Fehlende Zuständigkeit': CornerDownLeft,
          'Rabatt in Prozent': Play,
          Anmeldung: Lock,
          Sitzung: Clock,
          Aufbewahrung: Database,
          Umfang: NotebookPen,
          'Anmeldung prüfen': Lock,
        } as Record<string, typeof Mail>
      )[field] ??
      [UserRound, Layers, PencilLine][n % 3] ??
      PencilLine;
    const check =
      tab &&
      [
        'Kontozugriff prüfen',
        'Wirksame Rechte',
        'Anmeldung prüfen',
        'Verbindung testen',
        'Musterbenachrichtigung',
      ].includes(field);
    const numeric = /in Tagen|in Prozent/.test(field);
    const multiline = ['Signatur', 'Anweisung'].includes(field);
    const input = multiline ? (
      <Textarea
        rows={field === 'Signatur' ? 3 : 5}
        aria-label={field}
        data-k={nativeFields[field]}
        data-r9-control={control}
        maxLength={field === 'Signatur' ? 1600 : 2000}
        value={current}
        onChange={(e) => change(field, e.target.value)}
      />
    ) : (
      <ValidatedInput
        aria-label={field}
        data-k={nativeFields[field]}
        data-r9-control={control}
        type={
          field.startsWith('Ruhezeit') ? 'time' : numeric ? 'number' : 'text'
        }
        lower={0}
        upper={field.endsWith('Prozent') ? 100 : 3650}
        step='any'
        maxLength={140}
        value={current}
        onChange={(e) => change(field, e.target.value)}
      />
    );
    if (!tab && (!options.length || numeric))
      return (
        <label
          data-setting-field={field}
          key={field}
          className={
            multiline ? 'row7 area' : numeric ? 'row7 number' : 'row7 text'
          }
        >
          <Icon className='s8' />
          <span>
            {field === 'Farbschema'
              ? 'Darstellung'
              : field === 'Rabatt in Prozent'
                ? 'Zuständigkeit prüfen'
                : field === 'Anweisung'
                  ? 'Anleitung'
                  : field}
          </span>
          {input}
        </label>
      );
    if (!tab && field === 'Wissen')
      return (
        <Fragment key={field}>
          <label className='row7 checkbox' data-setting-field={field}>
            <BookOpen className='s8' />
            <span>PDF-Wissen nutzen</span>
            <Checkbox

              data-k='pdf'
              data-r9-control={control}
              checked={current === 'Profilwissen'}
              disabled={blocked && current !== 'Profilwissen'}
              onCheckedChange={(checkedNow) =>
                change(
                  field,
                  checkedNow ? 'Profilwissen' : 'Kein Zugriff',
                )
              }
            />
          </label>
          <Button variant='ghost' type='button' data-office-action=''
            data-f7='pdf'
            data-r9-control='F7.pdf'
            onClick={() => {
              setHistoryOpen(false);
              setPdfChange(undefined);
              setModal('PDF-Wissen');
            }}
          >
            <BookOpen className='s8' />
            <span>Quellen ansehen</span>
          </Button>
        </Fragment>
      );
    if (!tab && field === 'Diktat anbieten')
      return (
        <label key={field} className='row7 checkbox' data-setting-field={field}>
          <Icon className='s8' />
          <span>{field}</span>
          <Switch


            data-k={nativeFields[field]}
            data-r9-control={control}
            checked={current === 'Ja'}
            onCheckedChange={(checkedNow) => change(field, checkedNow ? 'Ja' : 'Nein')}
          />
        </label>
      );
    const label =
      field === 'Farbschema'
        ? 'Darstellung'
        : field === 'Rabatt in Prozent'
          ? 'Zuständigkeit prüfen'
          : field;
    const shown = (
      <>
        {field === 'Name des Eintrags' && sample && !slot && !values[field]
          ? 'Muster'
          : field === 'Rabatt in Prozent'
            ? tested
              ? 'Probe durchgeführt'
              : 'Noch nicht geprüft'
            : field === 'Schwelle in Prozent'
              ? current + ' %'
              : check
                ? tested
                  ? checkEntry(index, effective, true)
                    ? 'Prüfung fehlgeschlagen'
                    : 'Geprüft'
                  : 'Noch nicht geprüft'
                : multi && chosen.length > 2
                  ? chosen[0] + ' + ' + (chosen.length - 1)
                  : current ||
                    (multi
                      ? 'Keine'
                      : editingAgent
                        ? 'Bitte wählen'
                        : 'Festlegen')}
      </>
    );
    const picks = options.map((o) => (
      <Button variant='ghost' data-office-action=''
        type='button'
        className={tab ? 'option' : ''}
        data-f7={multi ? 'multi' : tab ? undefined : 'choose'}
        key={o}
        data-r9-control={multi ? 'F7.multi' : tab ? undefined : 'F7.choose'}
        aria-pressed={chosen.includes(o)}
        onClick={() => {
          if (multi) {
            change(
              field,
              options
                .filter((x) =>
                  x === o ? !chosen.includes(x) : chosen.includes(x),
                )
                .join(', '),
            );
            return;
          }
          change(field, o);
          setFocus('');
        }}
      >
        <span className={tab ? 'grow' : ''}>{(editingAgent ? officeAgentOptionLabel(field, o) : o) || 'Keine Auswahl'}</span>
        {multi ? (
          <i className='tick8'>
            {chosen.includes(o) && <Check className='s8' />}
          </i>
        ) : tab && chosen.includes(o) ? (
          <Check />
        ) : null}
      </Button>
    ));
    if (!tab)
      return (
        <Disclosure
          key={field}
          className={'picker8' + (multi ? ' multiple8' : '')}
          data-setting-field={field}
          data-field8={nativeFields[field]}
          data-r9-control={control}
          open={open}
        >
          <CollapsibleTrigger
            data-r9-part='pick'
            onClick={(e) => {
              e.preventDefault();
              setFocus(open ? '' : field);
            }}
          >
            <Icon className='s8' />
            <span>{label}</span>
            <b>{shown}</b>
            <ChevronDown className='s8' />
          </CollapsibleTrigger><CollapsibleContent keepMounted>
          <div
            className={
              editingAgent && options.length <= 6 && options.length % 2 === 0
                ? 'picks8 pair8'
                : 'picks8'
            }
            data-r9-part='choice'
            role='group'
            aria-label={field}
          >
            {picks}
          </div>
        </CollapsibleContent></Disclosure>
      );
    return (
      <Fragment key={field}>
        {!panel && (
          <Button variant='ghost' data-office-action=''
            type='button'
            className='reveal'
            data-group={spec?.group ?? topic?.groups[n]?.[0]}
            data-id={spec ? spec.group + '|' + spec.id : undefined}
            aria-controls={open ? 'expanded' : undefined}
            aria-current={open ? 'location' : undefined}
            data-control-id='fold'
            data-r9-control='fold'
            data-r9-part='row'
            aria-expanded={open}
            onClick={() => {
              setFocus(open ? '' : field);
            }}
          >
            <Icon />
            <b>{label}</b>
            <span data-preview={spec?.id ?? field}>{shown}</span>
            <ChevronRight />
          </Button>
        )}
        {panel && open && spec && (
          <Expanded
            key={key + field}
            spec={spec}
            current={current}
            field={field}
            change={change}
            values={effective}
            onTest={() => setReceipt({ key, draft: values })}
            tested={tested}
            issue={checkEntry(index, effective, true)}
            original={
              saved[field] ??
              ({ dark: 'Dunkel', light: 'Hell' } as Values)[theme ?? ''] ??
              'Wie das Gerät'
            }
            profileId={allowed ? id : undefined}
            slot={slot}
            openFlow={
              allowed && groups.some((group) => group.index === 0)
                ? (reference) => {
                    const version = versions.find(
                      (v) => v.flowId + ':' + v.revision === reference,
                    );
                    if (version) openDraft(version);
                  }
                : undefined
            }
            flowNames={affectedFlows(
              versions.filter((v) => v.active || latest.includes(v)),
              index,
              {
                ...effective,
                Modelle: [saved.Modelle, effective.Modelle]
                  .filter(Boolean)
                  .join(', '),
                Dienste: [saved.Dienste, effective.Dienste]
                  .filter(Boolean)
                  .join(', '),
              },
              merged,
            )}
          />
        )}
      </Fragment>
    );
  };
  const results = groups.filter((g) =>
    [
      g.title,
      g.homeTitle,
      summaries[g.index],
      ...g.links.map((l) => l.label),
      ...(topics[g.index]?.flatMap((t) => [
        t.title,
        t.heading,
        ...t.groups.flat(),
      ]) ?? []),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  const searchText = query.trim().toLowerCase();
  const matchingEntries = searchText
    ? homeEntries.filter(({ label }) => label.toLowerCase().includes(searchText))
    : [];
  const matchingModules = matchModules(groups, query);
  const homeGroups = groups.filter((g) => g.index !== 6 || !g.homeTitle);
  const dataGroup = groups.find((g) => g.index === 6 && g.homeTitle);
  if (dataGroup) homeGroups.unshift(dataGroup);
  const flowLabels = {
    automation: 'Automatisierung',
    workflow: 'KI-Workflow',
    chat: 'Fachchat',
  };
  const matches = latest
    .filter(({ definition: d }) =>
      (d.name + ' ' + flowLabels[d.kind])
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    )
    .slice(0, 20 - results.length);
  const [exportMessage, setExportMessage] = useState('');
  function exportSettings() {
    const prefix = 'office.r14.' + id.toLowerCase() + '.';
    const settings = Object.fromEntries(
      Object.entries({ ...prefs.data, ...drafts })
        .filter(
          ([k]) =>
            k.startsWith(prefix) &&
            /^[1-8]\.[01](?:\.[a-f0-9]{12})?$/u.test(k.slice(prefix.length)),
        )
        .map(([k, v]) => [
          k.slice(prefix.length),
          Object.fromEntries(
            Object.entries(v).filter(
              ([field]) =>
                field !== '__officeAgentRevision' &&
                !/(schlüssel|token|password|passwort|secret|credential|zugangsdaten)/iu.test(
                  field,
                ),
            ),
          ),
        ]),
    );
    const blob = new Blob(
      [JSON.stringify({ version: 1, profile: name, settings }, null, 2)],
      { type: 'application/json' },
    );
    const link = document.createElement('a');
    link.download = 'AI-OFFICE-Einstellungen.json';
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setExportMessage(
      'Download angefordert · ' + Object.keys(settings).length + ' Einträge',
    );
  }
  const profileButton = (guard = (proceed: () => void) => proceed()) => (
    <Button variant='ghost' type='button' data-office-action=''
      id={topic ? undefined : 'fBadge'}
      className={topic ? 'profile9' : index === 0 ? 'profile7' : undefined}
      data-o={topic ? 'profile' : undefined}
      disabled={!allowed || directory.isLoading}
      aria-label='Fachprofil wechseln'
      data-r9-control={topic ? 'orient9.profile' : 'F7.fBadge'}
      onClick={() => guard(() => {
        if(!workspace)return setModal('Fachprofil wechseln');
        setInitial(undefined);
        setParams({});
      })}
    >
      <BriefcaseBusiness className={topic ? undefined : 's8'} />
      <span>{name}</span>
      {!topic && <ChevronDown className='s8' />}
    </Button>
  );
  const tools = (
    <>
      <Button variant='ghost' type='button' data-office-action=''
        className='auditTrigger10'
        data-review10=''
        data-state={auditTotal !== '·' ? 'open' : 'idle'}
        onClick={() => void audit()}
        aria-label='Audit'
        data-r9-control='Audit10.open'
        data-r9-part='audit'
        data-r9-order={modal === 'Arbeitsvorschau' ? '1' : undefined}
      >
        <ShieldCheck />
        <span>Audit</span>
        <em
          title={
            auditTotal === '·' ? 'Noch nicht geprüft' : 'Offene Prüfpunkte'
          }
        >
          {auditTotal}
        </em>
      </Button>
      <Button variant='ghost' type='button' data-office-action=''
        id={
          topic || editingAgent || modal === 'Fachprofil wechseln'
            ? undefined
            : 'work9'
        }
        className={
          editingAgent || modal === 'Fachprofil wechseln' ? 'work9' : undefined
        }
        data-f7={
          editingAgent || modal === 'Fachprofil wechseln' ? 'work9' : undefined
        }
        data-o={topic ? 'work' : undefined}
        aria-label='Arbeitsvorschau'
        data-r9-control={
          editingAgent || modal === 'Fachprofil wechseln'
            ? 'F7.work9'
            : topic
              ? 'orient9.work'
              : 'work9'
        }
        onClick={() => {
          setVoiceDraft('');
          setModal('Arbeitsvorschau');
        }}
      >
        <PanelsTopLeft
          className={
            editingAgent || modal === 'Fachprofil wechseln' ? 's8' : undefined
          }
        />
        <span>Arbeitsvorschau</span>
      </Button>
    </>
  );
  const overview = (
    <div className='r-directory'>
      <Link
        data-control-id='goRoot'
        data-r9-control='goRoot'
        className='r-row'
        to={url(-1)}
        onClick={() => setModal('')}
      >
        Einstellungen
      </Link>
      {groups.map((g) => (
        <div key={g.index}>
          <Link
            className='r-row'
            data-control-id='goArea'
            data-r9-control='goArea'
            data-id={g.index}
            to={url(g.index)}
            onClick={() => setModal('')}
          >
            {g.title}
            <ChevronRight />
          </Link>
          <Modules group={g} />
        </div>
      ))}
    </div>
  );
  const rights = (rows[1] ?? []).slice(1);
  const permits = (r: string) =>
    !!summary[1]?.[1].split(', ').includes(r) &&
    !(summary[0]?.[1] === 'Leser' && restrictedForReader.includes(r));
  const denied = rights.filter((r) => !permits(r));
  const receiptCount = model.data?.model.receipts.length ?? 0;
  const adjusted: Record<number, [string, string][]> = {
    2: [
      ['Konto', summary[0]?.[1] ?? ''],
      ['Dienste', summary[1]?.[1] || 'Keine'],
      ['Ablage', summary[2]?.[1] ?? ''],
    ],
    3: [
      ['Absender', summary[0]?.[1] ?? ''],
      ...summary.slice(1, 4).map(([k, v]): [string, string] => [k, v]),
    ],
    4: [
      ['Zuständig', summary[1]?.[1] ?? ''],
      ['Endet durch', summary[3]?.[1] ?? ''],
    ],
    5: [
      ['Rolle', summary[0]?.[1] ?? ''],
      ['Erlaubt', rights.length - denied.length + ' von ' + rights.length],
      ['Gesperrt', denied.join(', ') || 'Keine'],
    ],
    7: [
      ['Prüft', summary[0]?.[1] ?? ''],
      ['Umfang', summary[1]?.[1] ?? ''],
      ['Aktionen', summary[2]?.[1] || 'Keine'],
    ],
    8: [
      ['Aufbewahrung', (summary[0]?.[1] ?? '') + ' Tage'],
      ['Prüfbelege', String(receiptCount)],
    ],
  };
  const details =
    index === 6
      ? [
          ['Tabellen', String(model.tables.length)],
          [
            'Felder',
            String(
              model.tables.reduce(
                (n, t) => n + t.fields.filter((f) => !f.archived).length,
                0,
              ),
            ),
          ],
          ...model.tables
            .filter((t) => t.parent)
            .map((t) => [
              t.name + ' · 1 : n',
              model.tables.find((p) => p.id === t.parent)?.name ?? '',
            ]),
        ]
      : tab
        ? index === 4
          ? summary.filter(([key]) =>
              ['Ereignis', 'Kanäle', 'Zeitzone'].includes(key),
            )
          : index === 7 && summary[1]?.[1] === 'Rabattantrag'
            ? []
            : summary.filter(
                ([label]) =>
                  ![
                    'Name des Eintrags',
                    'Wirksame Rechte',
                    'Anmeldung prüfen',
                    'Verbindung testen',
                    'Kontozugriff prüfen',
                  ].includes(label),
              )
        : (adjusted[index] ?? summary);
  const effect = (
    <>
      {tab === 1 && index === 4 ? (
        <QuietHours from={summary[3]?.[1] ?? ''} to={summary[4]?.[1] ?? ''} />
      ) : (
        <div className='sideTitle8' data-r9-part={tab ? undefined : 'preview'}>
          <span className='mark8'>
            {index === 3 ? (
              <UserRound />
            ) : index === 2 ? (
              <Plug />
            ) : topic ? (
              <topic.icon />
            ) : (
              <Eye />
            )}
          </span>
          <div>
            <small>
              {tab
                ? 'Vorschau'
                : (index === 6 || agentList ? '' : 'Auswirkung · ') + name}
            </small>
            <h2>
              {index === 6
                ? 'Datenstruktur'
                : (topic?.title ?? selected?.title ?? 'Abläufe')}
            </h2>
          </div>
        </div>
      )}
      {index === 4 && !tab && (
        <div className='effect9' data-r9-part='impact'>
          Wenn ein Vorgang offen bleibt, folgt nach {summary[2]?.[1]} Tagen eine
          Erinnerung per {summary[0]?.[1]}.
        </div>
      )}
      {index === 7 && tab === 1 && summary[1]?.[1] === 'Rabattantrag' && (
        <ApprovalBoundary
          limit={summary[2]?.[1] ?? ''}
          approver={summary[3]?.[1] ?? ''}
        />
      )}
      {tab === 1 && index === 3 && (
        <div className='r-preview-user'>
          <UserRound />
          {summary[1]?.[1]}
        </div>
      )}
      <>
        {agentList ? (
          <>
            <div className='detail7' data-r9-part='impact13'>
              <span>Fachagenten</span>
              <b>{entries.length}</b>
            </div>
            <div className='detail7' data-r9-part='impact13'>
              <span>Modelle</span>
              <b>
                {Array.from(
                  new Set(entries.map(([, v]) => v.Modell).filter(Boolean)),
                ).join(', ') || 'Kein Modell'}
              </b>
            </div>
            <div className='detail7' data-r9-part='impact13'>
              <span>PDF-Wissen</span>
              <b>
                {blocked
                  ? 'Gesperrt'
                  : edition
                    ? 'Prüfblatt · V' + edition
                    : 'Kein Prüfblatt'}
              </b>
            </div>
          </>
        ) : (
          details
            .filter(
              ([label]) =>
                !(
                  tab &&
                  index === 3 &&
                  ['Name des Eintrags', 'Anzeigename'].includes(label)
                ),
            )
            .filter(
              ([l]) =>
                !(
                  index === 4 &&
                  !tab &&
                  ['Art der Erinnerung', 'Wartezeit in Tagen'].includes(l)
                ),
            )
            .map(([label, v]) => (
              <div
                className='detail7'
                key={label}
                data-r9-part={tab ? 'value13' : 'impact13'}
              >
                <span>{label === 'Farbschema' ? 'Darstellung' : label}</span>
                <b>{v || 'Noch offen'}</b>
              </div>
            ))
        )}
      </>
      {agentList && (
        <p className='r-copy'>
          Änderungen an einem Agenten gelten für alle Schritte, die ihn
          verwenden.
        </p>
      )}
      {index === 6 && !tab && (
        <p className='r-copy'>
          Die Feldrechte bestimmen, welche Abläufe diese Daten lesen oder ändern
          dürfen.
        </p>
      )}
    </>
  );
  const active = Math.max(
    0,
    topic?.groups.findIndex(([, ...items]) =>
      items.some((item) => item.split('|')[0] === focus),
    ) ?? 0,
  );
  function advance() {
    const i = rows.findIndex(([f]) => f === focus);
    if (i >= 0) {
      const error = fieldError(focus, effective[focus] ?? '');
      if (error) {
        setNotice(error);
        return;
      }
    }
    const next = rows[i + 1]?.[0];
    if (!next) {
      if (dirty) void save();
      return;
    }
    setNotice('');
    setFocus(next);
  }
  const focusedItem =
    topic?.groups[active]
      ?.slice(1)
      .find((item) => item.split('|')[0] === focus) ?? '';
  const groupsBefore: ReactNode[] = [];
  const groupsAfter: ReactNode[] = [];
  if (topic?.steps)
    topic.groups.forEach(([label, ...items], i) => {
      const tag = (
        <div className='sectionTag' data-r9-part='group' key={'step' + label}>
          {label}
        </div>
      );
      const boundary =
        i === active
          ? focus
            ? items.indexOf(focusedItem) + 1
            : i === 0
              ? 2
              : 1
          : i < active
            ? items.length
            : 0;
      (boundary ? groupsBefore : groupsAfter).push(tag);
      items.forEach((item, n) =>
        (n < boundary ? groupsBefore : groupsAfter).push(fieldRow(item, i)),
      );
    });
  const previewFields: Record<number, string[]> = {
    1: ['Anbieter', 'Freigabe', 'Aufgaben', 'Modelle'],
    2: [
      'Kontoname',
      'Verbindung',
      'Dienste',
      'Ordner, Kalender und Listen',
      'Berechtigung',
    ],
    3: ['Farbschema', 'Sprache', 'Datumsformat', 'Zeitzone'],
    5: ['Person', 'Vorgänge', 'Sichtbare Bereiche'],
  };
  const captions: Values = {
    Kontoname: 'Konto',
    'Ordner, Kalender und Listen': 'Ordner und Listen',
    Farbschema: 'Darstellung',
    Vorgänge: 'Erlaubte Aktionen',
    'Sichtbare Bereiche': 'Bereiche',
    Sitzung: 'Sitzungen',
    Umfang: 'Protokolle',
  };
  const pairs =
    previewFields[index]?.map(
      (label) =>
        [label, summary.find(([key]) => key === label)?.[1] ?? ''] as const,
    ) ?? details;
  const secondary = topic?.steps && (
    <main
      id='main'
      className={index === 1 ? 'ai' : ''}
      data-view-id='editor'
      data-field={
        specFor(
          index,
          focus || topic.groups[0]?.[2]?.split('|')[0] || topic.title,
        )?.id
      }
      data-step-id={
        specFor(index, focus || topic.groups[0]?.[2]?.split('|')[0] || '')
          ?.group
      }
      data-area={index}
    >
      <div className='identity' id='identity' data-r9-part='identity'>
        <Button variant='ghost' type='button' data-office-action=''
          className='plain backBtn'
          data-control-id='back'
          data-r9-control='back'
          onClick={() => {
            setArchiving('');
            setArchiveError('');
            setModal('Einträge');
          }}
        >
          <ArrowLeft />
          Übersicht
        </Button>
        <strong className='nameLine'>
          {values['Name des Eintrags'] ||
            (sample && !slot ? 'Muster' : 'Entwurf')}
        </strong>
        <Button variant='ghost' type='button' data-office-action=''
          className='plain'
          data-control-id='freshEntry'
          data-r9-control='freshEntry'
          onClick={() => createEntry(false)}
        >
          <Plus />
          Neu
        </Button>
        <Button variant='ghost' type='button' data-office-action=''
          className='plain'
          data-control-id='duplicateEntry'
          data-r9-control='duplicateEntry'
          onClick={() => createEntry(true)}
        >
          <Copy />
          Kopieren
        </Button>
        <span className='grow' />
        <small id='saveState'>
          {dirty ? 'Entwurf' : sample && !slot ? 'Beispiel' : ''}
        </small>
        <Button variant='ghost' type='button' data-office-action=''
          className='mobile'
          data-control-id='toggle'
          data-r9-control='toggle'
          onClick={() => {
            setVoiceDraft('');
            setModal('Arbeitsvorschau');
          }}
        >
          Vorschau
        </Button>
      </div>
      <div
        className={focus ? 'steps' : 'steps overviewSteps'}
        id='steps'
        data-r9-part='tabs'
        style={{ '--n': topic.steps.length } as React.CSSProperties}
      >
        {topic.steps.map((step, i) => {
          const [, first, second] = topic.groups[i] ?? [];
          const [f = '', ...opts] = (
            (first === 'Name des Eintrags' ? second : first) ?? ''
          ).split('|');
          const Icon =
            (
              {
                1: [Sparkles, KeyRound, Play, Lock],
                2: [Plug, Mail, List, Lock],
                3: [UserRound, Palette, Languages, Globe],
                4: [Activity, Mail, Clock, Eye],
                5: [UserRound, Users, Eye, Lock],
                7: [List, Users, Repeat, Play],
                8: [Lock, Clock, Database, List],
              } as Record<number, (typeof Mail)[]>
            )[index]?.[i] ?? Settings2;
          return (
            <Button variant='ghost' type='button' data-office-action=''
              key={step}
              data-number={i + 1}
              data-control-id='step'
              data-r9-control='step'
              aria-current={focus && active === i ? 'step' : undefined}
              aria-pressed={active === i}
              onClick={() => {
                setFocus(f);
              }}
            >
              <span className='icon'>
                <Icon />
              </span>
              <span className='cut'>
                <span className='stepIndex'>{i + 1} · </span>
                {step}
                <small className='cut'>{value(f, opts)}</small>
              </span>
            </Button>
          );
        })}
      </div>
      <div id='panels'>
        <article>
          <div
            className='scroll'
            id='bodybox'
            ref={panelRef}
            data-r9-part='body'
            data-rows={rows.length}
            data-layout={[3, 7, 8].includes(index) ? 'medium' : 'many'}
            data-depth='field'
            data-open={focus ? 'yes' : 'no'}
            key={key}
          >
            <div id='preceding'>{groupsBefore}</div>
            {focus && fieldRow(focusedItem, active, true)}
            <div id='following'>{groupsAfter}</div>
            {focus && (
              <Button variant='ghost' data-office-action=''
                type='button'
                className='plain'
                data-control-id='next'
                disabled={busy}
                onClick={advance}
              >
                {focus === rows.at(-1)?.[0] ? 'Übernehmen' : 'Weiter'}
              </Button>
            )}
          </div>
          <div id='feedback' role='status'>
            {notice || (dirty ? 'Ungespeicherter Entwurf' : '')}
          </div>
          <div className='foot' id='foot' data-r9-part='foot'>
            <Button variant='ghost' type='button' data-office-action=''
              className='plain'
              data-control-id='back'
              data-r9-control='back'
              onClick={() => {
                setArchiving('');
                setArchiveError('');
                setModal('Einträge');
              }}
            >
              <ArrowLeft />
              Alle Einträge
            </Button>
            <Button variant='ghost' type='button' data-office-action=''
              className='primary'
              data-control-id='save'
              data-r9-control='save'
              onClick={() => void save()}
              disabled={!dirty || busy || !prefs.data}
            >
              Übernehmen
              <Save />
            </Button>
          </div>
        </article>
        <aside className='card'>
          <div className='scroll' id='side' data-r9-part='side'>
            <div className='snapshot'>
              {index === 4 ? (
                <QuietHours
                  from={summary[3]?.[1] ?? ''}
                  to={summary[4]?.[1] ?? ''}
                />
              ) : (
                <small>Vorschau</small>
              )}
              {index === 3 && (
                <div className='portrait'>
                  <span className='icon'>
                    <UserRound />
                  </span>
                  {summary[1]?.[1]}
                </div>
              )}
              {index === 7 && summary[1]?.[1] === 'Rabattantrag' && (
                <ApprovalBoundary
                  limit={summary[2]?.[1] ?? ''}
                  approver={summary[3]?.[1] ?? ''}
                />
              )}
              <dl>
                {pairs.map(([l = '', v]) => (
                  <div
                    className={focus === l ? 'pairValue current' : 'pairValue'}
                    data-r9-part='value13'
                    key={l}
                  >
                    <dt>{captions[l] ?? l}</dt>
                    <dd>{v || 'Noch offen'}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
  const logo = (
    <svg viewBox='0 0 32 32'>
      <rect x='1' y='1' width='30' height='30' rx='9' fill='currentColor' />
      <path d='m7 22 8-15h4l-8 15zm8 0 5-10 5 10z' fill='#f9d59b' />
    </svg>
  );
  const status =
    (isAgentArea && notice === agentEditor.text.savedNotice && dirty
      ? agentEditor.text.newerDraft
      : notice) ||
    (prefs.isError
      ? 'Speicher nicht verfügbar'
      : dirty
        ? 'Ungespeicherter Entwurf'
        : sample
          ? 'R14 · Lokale Simulation'
          : 'Persönlicher Entwurf');
  const saveButton = (
    <Button variant='ghost' type='button' data-office-action=''
      className='apply9'
      data-o='save'
      aria-label='Entwurf übernehmen'
      data-r9-control='orient9.save'
      disabled={!dirty || busy || !prefs.data}
      onClick={() => void save()}
    >
      <Save />
      <span>Übernehmen</span>
    </Button>
  );
  if(workspace && allowed && (!requestedProfile || directory.isError)){
    if(directory.isError)return <Button variant="outline" onClick={()=>void directory.refetch()}>{deskLanguage?.startsWith('de')?'Profile erneut laden':'Reload profiles'}</Button>;
    if(!directory.data)return <div role="status">{deskLanguage?.startsWith('de')?'Profile werden geladen …':'Loading profiles…'}</div>;
    return <FlowProfileChoice outdated={pinnedWorkspace} entries={directory.data} choose={profile=>setParams({profile})}/>;
  }
  if (topic && (prefs.isLoading || (allowed && flows.isLoading)))
    return (
      <div className='office-surface' role='status'>
        Fachprofil wird geladen …
      </div>
    );
  if (
    topic &&
    (prefs.isError || (allowed && flows.isError)) &&
    (!prefs.data || (allowed && !flows.data))
  )
    return (
      <div className='office-surface' role='alert'>
        Fachprofil konnte nicht geladen werden.{' '}
        <Button variant='ghost' type='button' data-office-action=''
          onClick={() => {
            void prefs.refetch();
            if (allowed) void flows.refetch();
          }}
        >
          Erneut versuchen
        </Button>
      </div>
    );
  const title = (
    <div className='sectionTop8' data-r9-part='group'>
      <h2>{topic?.heading}</h2>
      {index === 1 && !agentList && (
        <Button variant='ghost' type='button' data-office-action='' onClick={() => void navigate(url(1))}>Zur Liste</Button>
      )}
    </div>
  );
  return (
    <>
      <div
        className={
          'office-surface pointer ' +
          (dark ? 'dark ' : '') +
          (editingAgent ? 'in7' : topic ? 'paired9 ' + (!tab ? 'in7' : '') : '')
        }
        style={
          modal === 'Fachprofil wechseln' ? { display: 'none' } : undefined
        }
        data-workspace={workspace || undefined}
        data-section={index}
      >
        {workspace || editingAgent ? null : topic && selected ? (
          <div id='orient9' className={index === 1 ? 'ai' : ''}>
            <div
              className='top9'
              data-r9-part='header'
              data-r9-order={modal === 'Arbeitsvorschau' ? '1' : undefined}
            >
              <div className='brand9'>{logo}AI OFFICE</div>
              <Button variant='ghost' type='button' data-office-action=''
                className='r14-exit'
                data-o='exit'
                data-r9-control='orient9.exit'
                aria-label='Zur Übersicht'
                onClick={() => void navigate(url(-1))}
              >
                <ArrowLeft />
                <span>Einstellungen</span>
              </Button>
              <ChevronRight />
              <b>
                {selected.links.length ? (
                  <Button variant='ghost' type='button' data-office-action=''
                    className='r14-manage'
                    title='Verknüpfte Einstellungen'
                    aria-label={selected.title + ' verwalten'}
                    onClick={() => setModal('Verwalten')}
                  >
                    {selected.title}
                  </Button>
                ) : (
                  selected.title
                )}
              </b>
              {profileButton()}
              {user && rows.length > 0 && !agentList && (
                <Button variant='ghost' type='button' data-office-action=''
                  aria-label={settingLabel(deskLanguage ?? 'de')('title')}
                  title={settingLabel(deskLanguage ?? 'de')('title')}
                  disabled={busy || !prefs.data}
                  onClick={() => setDetailsKey(key)}>
                  <ListChecks />
                </Button>
              )}
              {rows.length > 0 && !agentList ? (
                saveButton
              ) : (
                <i className='reserve9' aria-hidden />
              )}
              {tools}
            </div>
            <div className='seg9' data-r9-part='topic'>
              <nav aria-label='Einstellthema'>
                {choices.map((t, i) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    key={t.title}
                    data-o={i}
                    data-r9-control={'orient9.' + i}
                    aria-pressed={tab === i}
                    onClick={() => void navigate(url(index, i))}
                  >
                    <t.icon />
                    <span>{t.title}</span>
                  </Button>
                ))}
              </nav>
              <div>{topic.hint}</div>
            </div>
          </div>
        ) : (
          <header
            data-r9-part='header'
            data-r9-order={modal === 'Arbeitsvorschau' ? '1' : undefined}
          >
            <Button variant='ghost' type='button' data-office-action=''
              className='plain'
              id='brand'
              data-control-id='home'
              data-r9-control='home'
              aria-label={selected ? 'Einstellungen' : 'Zur Anwendung'}
              onClick={() => {
                if (selected) void navigate(url(-1));
                else void navigate(readSettingsReturn());
              }}
            >
              {logo} AI OFFICE
            </Button>
            <nav id='path' data-r9-part='path' className='line'>
              <Button variant='ghost' type='button' data-office-action=''
                className='plain'
                data-control-id='root'
                data-r9-control='root'
                onClick={() =>
                  selected ? void navigate(url(-1)) : setModal('Navigation')
                }
              >
                Einstellungen
              </Button>
              {selected && (
                <>
                  <ChevronRight />
                  <Button variant='ghost' type='button' data-office-action=''
                    className='plain'
                    data-control-id='area'
                    data-r9-control='area'
                    onClick={() => {
                      setInitial(undefined);
                      setOpenSequence((n) => n + 1);
                      void navigate(url(index));
                    }}
                  >
                    {selected.title}
                  </Button>
                </>
              )}
            </nav>
            <Button variant='ghost' type='button' data-office-action=''
              className='plain'
              data-control-id='pathMenu'
              data-r9-control='pathMenu'
              aria-label='Vollständiger Pfad'
              onClick={() => setModal('Navigation')}
            >
              <ChevronDown />
            </Button>
            {allowed && (
              <Button variant='ghost' type='button' data-office-action=''
                className='startDev12'
                data-dev='open'
                data-r9-control='Dev12.open'
                aria-label='Entwickler'
                onClick={() => setModal('Einstellungen-Entwickler')}
              >
                <Sparkles />
                <span>Entwickler</span>
              </Button>
            )}
            {allowed && !workspace && (
              <Button variant='ghost' type='button' data-office-action=''
                aria-label={acquisitionText.title}
                onClick={() => setParams(previous => {
                  const next = new URLSearchParams(previous);
                  next.set('manageAcquisition', '1');
                  return next;
                })}
              >
                <BriefcaseBusiness />
                <span>{acquisitionText.title}</span>
              </Button>
            )}
            {tools}
            {profileButton()}
            <div id='saveSlot' data-r9-part='save' />
            <Button variant='ghost' type='button' data-office-action=''
              className='plain'
              data-control-id='search'
              data-r9-control='search'
              aria-label='Suchen'
              onClick={() => {
                setQuery('');
                setModal('Suche');
              }}
            >
              <Search />
            </Button>
            <Button variant='ghost' type='button' data-office-action=''
              className='plain ai'
              data-control-id='chat'
              data-r9-control='chat'
              aria-label='Chatvorschau'
              onClick={() => {
                setChatChoice('');
                setModal('Chatvorschau');
              }}
            >
              <MessagesSquare />
            </Button>
            <Button variant='ghost' type='button' data-office-action=''
              className='plain'
              id='help'
              data-control-id='help'
              data-r9-control='help'
              aria-label='Hilfe'
              onClick={() => {
                setExportMessage('');
                setModal('Hilfe');
              }}
            >
              <CircleHelp />
            </Button>
            <Button variant='ghost' type='button' data-office-action=''
              className='avatar'
              data-control-id='profile'
              data-r9-control='profile'
              aria-label='Mein Profil'
              onClick={() => void navigate(url(3))}
            >
              {user?.name
                ?.split(' ')
                .map((part) => part.charAt(0))
                .join('')
                .slice(0, 2) ?? <UserRound />}
            </Button>
          </header>
        )}
        {!selected ? (
          <main id='main' className='big' data-view-id='home'>
            <div className='identity' id='identity' data-r9-part='identity'>
              <h1 className='grow'>Einstellungen</h1>
            </div>
            <div id='content'>
              <div
                className='grid'
                style={homeEntries.length ? {
                  gridTemplateRows: 'none',
                  gridAutoRows: 'minmax(min-content, 1fr)',
                } : undefined}
              >
                {homeEntries.map(({ kind, path, label, description }) => (
                  <Link key={kind} to={path} className='card home'
                    aria-label={label} data-office-settings-entry={kind}>
                    <OfficeHomeContent art={kind} title={label} description={description} />
                  </Link>
                ))}
                {homeGroups.map((g) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    key={g.index}
                    className='card home'
                    data-r9-control='tile'
                    data-control-id='tile'
                    data-id={g.index}
                    data-area={g.index}
                    onClick={() => void navigate(url(g.index))}
                  >
                    <OfficeHomeContent
                      art={g.index}
                      title={g.homeTitle ?? g.title}
                      description={g.index === 0 && g.homeTitle
                        ? g.links.map((l) => l.label).join(' · ')
                        : summaries[g.index] ?? g.links.map((l) => l.label).join(' · ')}
                    />
                  </Button>
                ))}
              </div>
            </div>
          </main>
        ) : index === 0 && allowed ? (
          <OfficeFlows
            requested={workspace && params.has('flow') ? params : undefined}
            workspace={workspace}
            subject={workspace && params.get('profile') === id ? params.get('subject') : null}
            returnToSubject={(path) => void navigate(designReturnPath(path,params))}
            allowedAreas={groups.map((g) => g.index)}
            brand={logo}
            tools={tools}
            profile={profileButton}
            close={() => {
              if (!workspace) return void navigate(url(-1));
              setInitial(undefined);
              setOpenSequence(n => n+1);
            }}
            key={openSequence}
            initial={
              initial?.definition.profileId === id || id === 'personal'
                ? initial
                : undefined
            }
            profileId={id}
            profileName={name}
            openHistory={() => setModal('Versionsverlauf')}
            modules={<Modules group={selected} />}
          />
        ) : topic ? (
          <>
            {' '}
            {index === 6 && tab === 1 ? (
              <DataTypes
                key={id}
                profile={model}
                back={url(index)}
                available={(tables.data ?? []).map((t) => t.name)}
              />
            ) : topic.steps ? (
              secondary
            ) : (
              <section
                id='f7'
                className={index === 1 ? (agentPeek ? 'ai view8' : 'ai') : ''}
                data-page8={editingAgent ? 'agent' : 'section'}
                aria-label='Fachprofil und Abläufe'
              >
                {editingAgent && (
                  <div className='cap7' data-r9-part='header'>
                    <div className='brand8'>
                      {logo}
                      <b>AI OFFICE</b>
                    </div>
                    <Button variant='ghost' type='button' data-office-action=''
                      className='return8'
                      data-f7='back'
                      data-r9-control='F7.back'
                      aria-label='Zurück'
                      onClick={() => void navigate(url(1))}
                    >
                      <ArrowLeft className='s8' />
                      <span>Zurück</span>
                    </Button>
                    <nav
                      className='crumb8'
                      data-r9-part='path'
                      aria-label='Aktueller Pfad'
                    >
                      <span>Einstellungen</span>
                      <ChevronRight className='s8' />
                      <span>KI &amp; Modelle</span>
                      <ChevronRight className='s8' />
                      <span>{values.Name || 'Neuer Agent'}</span>
                    </nav>
                    {tools}
                    <Button variant='ghost' type='button' data-office-action=''
                      className='profile7'
                      data-f7='profiles'
                      data-r9-control='F7.profiles'
                      aria-label='Fachprofil wechseln'
                      onClick={() => setModal('Fachprofil wechseln')}
                    >
                      <BriefcaseBusiness className='s8' />
                      <span>{name}</span>
                      <ChevronDown className='s8' />
                    </Button>
                    <Button variant='ghost' type='button' data-office-action=''
                      className='close8'
                      data-f7='close'
                      data-r9-control='F7.close'
                      aria-label='Schließen'
                      onClick={() => void navigate(url(-1))}
                    >
                      <X className='s8' />
                      <span>Schließen</span>
                    </Button>
                  </div>
                )}
                <div className='workspace7'>
                  <div id='sheet7' tabIndex={-1} data-r9-part='body' key={key}>
                    {editingAgent ? (
                      <div hidden={agentAutomatic}>
                        <div className='explain9' data-r9-part='impact'>
                          Diese Vorgaben gelten für alle Schritte, die diesen
                          Agenten verwenden.
                        </div>
                        <h2>Fachagent bearbeiten</h2>
                      </div>
                    ) : agentList ? (
                      <div
                        className='title8 directory14'
                        data-r9-part='directory14'
                      >
                        {title}
                        <Button variant='ghost' type='button' data-office-action=''
                          className='hot'
                          data-r9-control='F7.agent'
                          data-f7='agent'
                          disabled={!agentEditor.read.isSuccess}
                          onClick={() => draftAgent()}
                        >
                          <Plus className='s8' />
                          <span>Agent anlegen</span>
                        </Button>
                      </div>
                    ) : (
                      index !== 6 && title
                    )}
                    {proposalEnabled && (
                      <div className='office-island office-settings'><OfficeEditorMode automatic={agentAutomatic} show={agentMode.show} /></div>
                    )}
                    {agentAutomatic && (
                      <OfficeAgentProposal
                        subject={proposalSubject}
                        profileName={name}
                        value={values}
                        copy={agentProposalCopy(deskLanguage ?? 'de')}
                        send={sendProposal}
                        propose={proposeAgentFields}
                        manual={(field) => {
                          if (field) setFocus(field);
                          agentMode.show(false, field ? () => {
                            const row = Array.from(document.querySelectorAll<HTMLElement>('#sheet7 [data-setting-field]'))
                              .find((element) => element.dataset.settingField === field);
                            row?.scrollIntoView?.({ block: 'center' });
                            row?.querySelector<HTMLElement>('input, textarea, button')?.focus();
                          } : undefined);
                        }}
                        apply={(subject, before, patch) => {
                          if (currentProposal.current !== JSON.stringify([subject, before, true]))
                            return false;
                          if (!agentBases[key])
                            rememberAgentBase(key, { target: agentSnapshot(key) });
                          invalidate();
                          setDrafts((prev) => ({
                            ...prev, [key]: { ...before, ...patch },
                          }));
                          setNotice(agentProposalCopy(deskLanguage ?? 'de').applied);
                          agentMode.show(false);
                          return true;
                        }}
                      />
                    )}
                    {isAgentArea && (
                      <>
                        {agentEditor.read.isPending && (
                          <p role='status'>{agentEditor.text.loading}</p>
                        )}
                        {agentEditor.read.isError && (
                          <p role='alert'>
                            {agentEditor.text.loadingFailed}{' '}
                            <Button
                              variant='ghost'
                              onClick={() => void agentEditor.read.refetch()}
                            >
                              {agentEditor.text.reload}
                            </Button>
                          </p>
                        )}
                        {agentReview && (
                          <AgentImpactReview
                            impact={agentReview.impact}
                            agentName={
                              agentReview.attempt.base.target?.value.Name
                            }
                            text={agentEditor.text}
                            archive={
                              agentReview.attempt.command.action === 'archive'
                            }
                            busy={busy}
                            changed={!!agentReview.changed}
                            confirm={() =>
                              void submitAgent({
                                ...agentReview.attempt,
                                command: {
                                  ...agentReview.attempt.command,
                                  reviewedImpact: agentReview.impact.stamp,
                                },
                              })
                            }
                            cancel={() => {
                              setPreparedAgentReview(undefined);
                              setArchiving('');
                            }}
                          />
                        )}
                        {agentConflict?.attempt.base.restoration ? (
                          <AgentSourceComparison
                            version={
                              agentConflict.attempt.base.restoration.version
                            }
                            current={agentConflict.current}
                            text={agentEditor.text}
                            conflict
                            confirm={resumeAgentRestoration}
                          />
                        ) : agentConflict && (
                          <AgentConflictPanel
                            conflict={agentConflict}
                            text={agentEditor.text}
                            resume={resumeAgentConflict}
                            saveAsNew={moveConflictedAgentToNewDraft}
                            cancelArchive={() => {
                              setAgentConflict(undefined);
                              setArchiving('');
                            }}
                          />
                        )}
                        {agentEditor.pending && (
                          <p role='alert'>
                            {agentEditor.retry
                              ? agentEditor.text.pending
                              : agentEditor.text.pendingAfterReload}{' '}
                            {agentEditor.retry && (
                              <Button
                                variant='ghost'
                                type='button'
                                disabled={busy}
                                onClick={() => {
                                  if (agentEditor.retry)
                                    void submitAgent(agentEditor.retry);
                                }}
                              >
                                {agentEditor.text.retry}
                              </Button>
                            )}
                            {!agentEditor.retry && (
                              <Button
                                variant='ghost'
                                type='button'
                                disabled={busy}
                                onClick={() => void checkAgentOutcome()}
                              >
                                {agentEditor.text.checkOutcome}
                              </Button>
                            )}
                          </p>
                        )}
                        {agentList && agentEditor.read.isSuccess && (
                          <AgentHistory
                            key={id}
                            agents={agentSnapshots}
                            text={agentEditor.text}
                            restore={restoreAgent}
                          />
                        )}
                        {editingAgent && agentBases[key]?.restoration && (
                          <p role='status'>{agentEditor.text.restoredDraft}</p>
                        )}
                        {agentList && archiveError && (
                          <p role='alert'>{archiveError}</p>
                        )}
                      </>
                    )}
                    {index === 5 && !tab && (
                      <p className='mb-3'>
                        {name} · Der Agent kann keine Rechte erweitern.
                      </p>
                    )}
                    {index === 6 ? (
                      <TablePanel profile={model} fields={Boolean(tab)}>
                        {tables.isLoading
                          ? 'Tabellen werden geladen …'
                          : tables.isError
                            ? 'Tabellen konnten nicht geladen werden.'
                            : null}
                        {tables.data?.map((t) => (
                          <Disclosure key={t.name}>
                            <CollapsibleTrigger className='r-row'>
                              <Table2 className='s8' />
                              <span>
                                {tableNames[t.name] ?? t.name}
                                <small>
                                  {t.name} · {t.read.length} Felder
                                </small>
                              </span>
                              {tab ? 'Felder' : 'Zugriff'}
                              <ChevronDown className='s8' />
                            </CollapsibleTrigger><CollapsibleContent keepMounted>
                            {t.read.map((f) => (
                              <div key={f} className='r-row'>
                                <span>{readableFieldLabel(t, f, fieldText)}</span>
                                {t.update.includes(f)
                                  ? 'Lesen und ändern'
                                  : 'Lesen'}
                              </div>
                            ))}
                          </CollapsibleContent></Disclosure>
                        ))}
                      </TablePanel>
                    ) : (
                      <>
                        {agentList && (
                          <>
                            {entries.map(([k, v]) => (
                              <div
                                key={k}
                                className='bar7'
                                data-r9-part='entry14'
                              >
                                <Button variant='ghost' type='button' data-office-action=''
                                  className='grow7'
                                  data-f7='agent'
                                  data-r9-control='F7.agent'
                                  onClick={() => switchEntry(k)}
                                >
                                  <Bot className='s8' />
                                  <span>
                                    {v.Name || 'Unbenannter Entwurf'}
                                    <small
                                      className='meta14'
                                      data-r9-part='caption14'
                                    >
                                      {[v.Aufgabe, v.Modell]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </small>
                                  </span>
                                  <ChevronRight className='s8' />
                                </Button>
                                <Button variant='ghost' type='button' data-office-action=''
                                  data-f7='agentCopy'
                                  data-r9-control='F7.agentCopy'
                                  onClick={() => draftAgent(k)}
                                >
                                  <Copy className='s8' />
                                  <span>Kopieren</span>
                                </Button>
                                {agentSnapshot(k) && !drafts[k] && (
                                  <Button
                                    variant='ghost'
                                    type='button'
                                    data-office-action=''
                                    disabled={
                                      busy ||
                                      (agentEditor.pending && !!archiving)
                                    }
                                    onClick={() => archiveAgent(k)}
                                  >
                                    {agentEditor.text.archive}
                                  </Button>
                                )}
                              </div>
                            ))}
                            <div className='related14' data-r9-part='related14'>
                              <Button variant='ghost' type='button' data-office-action=''
                                data-r9-control='F7.pdf'
                                data-f7='pdf'
                                onClick={() => {
                                  setHistoryOpen(false);
                                  setPdfChange(undefined);
                                  setModal('PDF-Wissen');
                                }}
                              >
                                <BookOpen className='s8' />
                                PDF-Wissen verwalten
                              </Button>
                              <Button variant='ghost' type='button' data-office-action=''
                                className='auDirectory'
                                data-r9-part='system'
                                data-r9-control='Audit10.role'
                                onClick={() => void audit()}
                              >
                                <ShieldCheck className='s8' />
                                <span>
                                  Einstellungen-Auditor
                                  <small>System · nicht änderbar</small>
                                </span>
                                <ChevronRight className='s8' />
                              </Button>
                            </div>
                          </>
                        )}
                        {!agentList &&
                          topic.groups.map(([label, ...items], i) =>
                            agentBases[key]?.restoration &&
                            label === 'Zugriff' ? null : (
                              <section
                                className='band13'
                                id={'rg' + i}
                                key={label}
                                aria-label={label}
                                data-r9-part='band13'
                                style={agentAutomatic ? { display: 'none' } : undefined}
                                onFocusCapture={(event) => {
                                  if (editingAgent) agentMode.remember(event.target);
                                }}
                              >
                                <h3 data-r9-part='label13'>{label}</h3>
                                <div
                                  className='inside13'
                                  data-r9-part='inside13'
                                >
                                  {items.map((item, n) => fieldRow(item, n))}
                                </div>
                              </section>
                            ),
                          )}
                        {index === 5 && !tab && (
                          <>
                            <Disclosure>
                              <CollapsibleTrigger className='r-row'>
                                <ShieldCheck className='s8' />
                                Effektive Rechte
                                <ChevronDown className='s8' />
                              </CollapsibleTrigger><CollapsibleContent keepMounted>
                              {rights.map((r) => (
                                <div key={r} className='r-row'>
                                  <span>{r}</span>
                                  {permits(r) ? 'Erlaubt' : 'Gesperrt'}
                                </div>
                              ))}
                            </CollapsibleContent></Disclosure>
                            <p className='mt-3'>
                              Tabelle und Feld unter CRM &amp; Daten begrenzen.
                              Werkzeuge und Auftrag je Agent unter KI &amp;
                              Modelle.
                            </p>
                          </>
                        )}
                        {index === 2 && !tab && (
                          <Disclosure>
                            <CollapsibleTrigger className='r-row'>
                              <ShieldCheck className='s8' />
                              Zugriff prüfen
                              <ChevronDown className='s8' />
                            </CollapsibleTrigger><CollapsibleContent keepMounted>
                            <p>
                              Geplante Dienste · {summary[1]?.[1] || 'Keine'}
                            </p>
                            <p>
                              Verbindungsstatus und Kontozugriff im jeweiligen
                              Dienst prüfen.
                            </p>
                            <Modules group={selected} />
                          </CollapsibleContent></Disclosure>
                        )}
                        {index === 4 && !tab && (
                          <p>Eine Autoantwort schließt den Vorgang nicht.</p>
                        )}
                      </>
                    )}
                    {index === 7 && !tab && (
                      <p>Eine Änderung am Entwurf löst keinen Versand aus.</p>
                    )}
                    {index === 8 && !tab && (
                      <>
                        <p>
                          Planungswert. Im Entwurf werden keine Daten
                          automatisch gelöscht.
                        </p>
                        <Disclosure defaultOpen>
                          <CollapsibleTrigger>
                            <Layers className='s8' />
                            <span>Lokale Prüfbelege · {receiptCount}</span>
                            <ChevronDown className='s8' />
                          </CollapsibleTrigger><CollapsibleContent keepMounted>
                          {!receiptCount && <p>Noch keine Testwirkung.</p>}
                          {model.data?.model.receipts.map((r) => (
                            <div className='detail7' key={r.id}>
                              <span>
                                {r.message} · {r.row} · Wunsch {r.value}
                                <small>
                                  {new Date(r.at).toLocaleString('de-DE')} ·{' '}
                                  {r.id}
                                </small>
                              </span>
                            </div>
                          ))}
                        </CollapsibleContent></Disclosure>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-f7='pdf'
                          data-r9-control='F7.pdf'
                          onClick={() => {
                            setHistoryOpen(false);
                            setPdfChange(undefined);
                            setModal('PDF-Wissen');
                          }}
                        >
                          <BookOpen className='s8' />
                          Quellenzugriff überprüfen
                        </Button>
                      </>
                    )}
                  </div>
                  <div className='rail7' data-r9-part='side'>
                    {editingAgent ? (
                      <>
                        <div className='sideTitle8' data-r9-part='preview'>
                          <span className='mark8'>
                            <Bot className='s8' />
                          </span>
                          <div>
                            <small>Vorschau</small>
                            <h2>{values.Name}</h2>
                          </div>
                        </div>
                        <div className='detail7' data-r9-part='impact13'>
                          <span>Aufgabe</span>
                          <b>{values.Aufgabe}</b>
                        </div>
                        <div className='detail7' data-r9-part='impact13'>
                          <span>Modell</span>
                          <b>{values.Modell || 'Fehlt'}</b>
                        </div>
                        <div
                          className='detail7 used13'
                          data-r9-part='used13 impact13'
                        >
                          <span>Verwendet in</span>
                          {agentEditor.read.isSuccess && (
                            <AgentUses
                              uses={agentSnapshot(key)?.impact.uses ?? []}
                              text={agentEditor.text}
                            />
                          )}
                        </div>
                      </>
                    ) : (
                      effect
                    )}
                  </div>
                </div>
                <div className='bottom7' style={editingAgent && agentAutomatic && !agentPeek ? {display:'none'}:undefined} role='status' data-r9-part='foot'>
                  <div className='bar7'>
                    <p>{status}</p>
                    <Button variant='ghost' type='button' data-office-action=''
                      className='peek8'
                      data-f7='peek'
                      data-r9-control='F7.peek'
                      onClick={() => {
                        if (editingAgent) {
                          setAgentPeek(!agentPeek);
                          return;
                        }
                        setVoiceDraft('');
                        setModal('Arbeitsvorschau');
                      }}
                    >
                      <Eye className='s8' />
                      <span>
                        {editingAgent && agentPeek ? 'Zurück' : 'Vorschau'}
                      </span>
                    </Button>
                    {editingAgent && (
                      <Button variant='ghost' type='button' data-office-action=''
                        className='hot'
                        data-f7='save'
                        data-r9-control='F7.save'
                        disabled={
                          busy ||
                          !prefs.data ||
                          !agentEditor.read.isSuccess ||
                          !!agentConflict ||
                          !!agentReview ||
                          agentEditor.pending
                        }
                        onClick={() =>
                          dirty ? void save() : setNotice('Keine Änderungen')
                        }
                      >
                        <Save className='s8' />
                        <span>Übernehmen</span>
                      </Button>
                    )}
                  </div>
                </div>
              </section>
            )}
          </>
        ) : (
          <div className='office-island office-settings'>
            <Modules group={selected} />
          </div>
        )}
      </div>
      {detailsKey === key && user && topic && (
        <SettingDetails
          key={preferenceKey}
          owner={user.id}
          ownerName={user.name}
          setting={preferenceKey}
          scope={viewer ? undefined : name}
          language={deskLanguage ?? 'de'}
          draft={dirty}
          rows={summary.map(([field, shown]) => {
            const spec = tab ? specFor(index, field) : undefined;
            const fieldId = nativeFields[field];
            return {
              id: spec?.id ?? fieldId ?? field,
              field,
              purpose: spec?.question || topic.hint,
              stored: saved[field],
              shown,
              protected: spec?.id === 'key' || /schlüssel|passwort|zugangsdaten|token|secret/i.test(field),
              live: viewer && field === 'Farbschema' ? nativeTheme :
                viewer && field === 'Sprache' ? deskLanguage : undefined,
            };
          })}
          close={() => setDetailsKey(undefined)}
          edit={(field) => {
            setDetailsKey(undefined);
            setFocus(field);
            if (!tab) requestAnimationFrame(() => {
              const row = Array.from(document.querySelectorAll<HTMLElement>('[data-setting-field]'))
                .find((el) => el.dataset.settingField === field);
              row?.scrollIntoView?.({ block: 'center' });
              row?.querySelector<HTMLElement>('input, textarea, button')?.focus();
            });
          }}
        />
      )}
      {preferenceReview?.key === key && preferenceReview.draft === draft && (
        <PreferenceImpactReview
          impact={preferenceReview.impact}
          language={deskLanguage ?? 'de'}
          busy={busy}
          close={() => setPreferenceReview(undefined)}
          confirm={() => {
            setPreferenceReview(undefined);
            if (preferenceReview.archive) void archiveEntry(preferenceReview.archive, preferenceReview.impact.stamp);
            else void save(true, preferenceReview.impact.stamp);
          }}
        />
      )}
      {conflicted === key && (
        <OfficeDialog aria-label={preferenceLabel('title')} close={() => {
          if (!busy) setConflicted(undefined);
        }}>
          <div className='grid gap-4'>
            <h2 className='font-semibold'>{preferenceLabel('title')}</h2>
            <p>{preferenceLabel('explanation')}</p>
            {reloadError && <p role='alert'>{preferenceLabel('error')}</p>}
            <div className='flex flex-wrap justify-end gap-2'>
              <Button type='button' variant='outline' disabled={busy} onClick={() => setConflicted(undefined)}>
                {preferenceLabel('keep')}
              </Button>
              <Button type='button' disabled={busy} onClick={() => void reloadPreference()}>
                {preferenceLabel('reload')}
              </Button>
            </div>
          </div>
        </OfficeDialog>
      )}
      {managingProjects && (
        <OfficeDialog aria-label={acquisitionText.title}
          className='office-acquisition-management'
          close={() => {
            document.querySelector<HTMLButtonElement>('[data-project-management] [data-project-close]')?.click();
          }}
          data-project-management=''
        >
          <h2 className='mb-3 text-lg font-semibold'>{acquisitionText.title}</h2>
          <ProjectManagement
            key={JSON.stringify([params.get('profile'), params.get('acquisitionProject')])}
            initialProfile={params.get('profile') ?? undefined}
            initialProject={params.get('acquisitionProject') ?? undefined}
            via='editor'
            close={closeProjectManagement}
            returnToAcquisition={returnToAcquisition}
          />
        </OfficeDialog>
      )}
      {modal && (
        <div
          className={developingProject ? 'contents' :
            [
              'Audit',
              'Suche',
              'Hilfe',
              'Einstellungen-Entwickler',
              'Fachprofil wechseln',
              'Arbeitsvorschau',
              'Chatvorschau',
            ].includes(modal)
              ? 'office-surface ' + (resolvedTheme === 'dark' ? 'dark' : '')
              : 'office-settings'
          }
          style={developingProject ? undefined : {
            position: 'fixed',
            inset: 0,
            zIndex: 55,
            background: 'transparent',
          }}
          data-ai={developingProject ? undefined : index === 1 ? 'yes' : 'no'}
        >
          <Window profile={name} title={modal}
            subtitle={developingProject ? acquisitionText.title : undefined}
            close={() => {
            setDevelopingProject(false);
            setModal('');
          }}>
            {modal === 'PDF-Wissen' && (
              <section className='r-pane'>
                {!sample ? (
                  <p>Keine Musterfassung in diesem Profil.</p>
                ) : (
                  <>
                    <h2>Prüfblatt.pdf</h2>
                    <p>{name} · synthetische PDF-Fassungen</p>
                    {pdfChange ? (
                      <div className='bar7' role='alert'>
                        <p>Quelle ändern und betroffene Entwürfe neu prüfen?</p>
                        <Button variant='ghost' type='button' data-office-action=''
                          className='hot'
                          data-f7='yes'
                          onClick={() => void changePdf(pdfChange)}
                        >
                          Bestätigen
                        </Button>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-f7='no'
                          onClick={() => setPdfChange(undefined)}
                        >
                          Abbrechen
                        </Button>
                      </div>
                    ) : blocked ? (
                      <>
                        <p>Gesperrt · kein Text, keine Vorschau.</p>
                        {mayReadPdf && (
                          <Button variant='ghost' type='button' data-office-action=''
                            data-f7='regrant'
                            data-r9-control='F7.regrant'
                            disabled={busy}
                            onClick={() => reviewPdfChange({ blocked: 'no' })}
                          >
                            Neu zulassen
                          </Button>
                        )}
                      </>
                    ) : (
                      <>
                        <div className='r-row'>
                          <span>Gültig · V{edition}</span>Seite 2 · Grenze{' '}
                          {edition === '2' ? 75 : 80} °C
                        </div>
                        <div className='flex flex-wrap gap-2 my-3'>
                          <Button variant='ghost' type='button' data-office-action=''
                            data-f7='old'
                            data-r9-control='F7.old'
                            onClick={() => setHistoryOpen(!historyOpen)}
                          >
                            Historische Fassung
                          </Button>
                          {edition === '1' && pdf.next !== 'yes' && (
                            <Button variant='ghost' type='button' data-office-action=''
                              data-f7='replace'
                              data-r9-control='F7.replace'
                              disabled={busy}
                              onClick={() => void changePdf({ next: 'yes' })}
                            >
                              Austausch vorbereiten
                            </Button>
                          )}
                          <Button variant='ghost' type='button' data-office-action=''
                            data-f7='withdraw'
                            data-r9-control='F7.withdraw'
                            disabled={busy}
                            onClick={() => reviewPdfChange({ blocked: 'yes' })}
                          >
                            Zugriff entziehen
                          </Button>
                        </div>
                        {historyOpen && (
                          <p>
                            V1 · {edition === '2' ? 'bis 30.11.' : 'aktuell'} ·
                            Seite 2 · 80 °C
                          </p>
                        )}
                        {pdf.next === 'yes' && (
                          <div className='r-row'>
                            <span>Entwurf V2 · ab 01.12. · 75 °C</span>
                            <Button variant='ghost' type='button' data-office-action=''
                              data-f7='release'
                              data-r9-control='F7.release'
                              disabled={busy}
                              onClick={() =>
                                reviewPdfChange({ edition: '2', next: 'no' })
                              }
                            >
                              V2 freigeben
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                    <h2>Betroffene Verwendungen</h2>
                    {latest
                      .filter((v) =>
                        v.definition.steps?.some(
                          (s) => s.type === 'Agent' && s.pdf,
                        ),
                      )
                      .map((v) => (
                        <Button variant='ghost' type='button' data-office-action=''
                          key={v.flowId}
                          className='r-row'
                          data-knowledge-flow={v.flowId}
                          onClick={() => openDraft(v)}
                        >
                          <span>
                            {v.definition.name} · V{v.revision}
                          </span>
                          {blocked || v.knowledgeReview
                            ? 'Neu prüfen und speichern'
                            : 'Prüfblatt.pdf · V' + edition}
                          <ChevronRight />
                        </Button>
                      ))}
                    {entries
                      .filter(([, a]) => a.Wissen === 'Profilwissen')
                      .map(([k, a]) => (
                        <Button variant='ghost' type='button' data-office-action=''
                          key={k}
                          className='r-row'
                          onClick={() => switchEntry(k)}
                        >
                          {a.Name}
                          <ChevronRight />
                        </Button>
                      ))}
                    <p>Nur Musterdaten im persönlichen Fachprofil.</p>
                  </>
                )}
              </section>
            )}
            {modal === 'Suche' && (
              <Input
                type='search'
                data-control-id='findText'
                data-r9-control='findText'
                placeholder='Bereich oder Ablauf …'
                aria-label='Suchbegriff'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {modal === 'Navigation' && overview}
            {modal === 'Suche' && (
              <div id='hits'>
                {matchingEntries.map(({ path, label }) => (
                  <Link
                    className='r-row'
                    key={path}
                    to={path}
                    onClick={() => setModal('')}
                  >
                    {label}
                  </Link>
                ))}
                {results.map((g) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    key={g.index}
                    className='left'
                    data-control-id='findArea'
                    data-r9-control='findArea'
                    data-id={g.index}
                    onClick={() => {
                      setModal('');
                      void navigate(url(g.index));
                    }}
                  >
                    <span className='grow'>
                      <b>{g.homeTitle ?? g.title}</b>
                      <small>{summaries[g.index]}</small>
                    </span>
                  </Button>
                ))}
                {matchingModules.map((l) => (
                  <Link
                    className='r-row'
                    key={l.path}
                    to={l.path}
                    onClick={() => setModal('')}
                  >
                    {l.label}
                  </Link>
                ))}
                {matches.map((v) => (
                  <Button variant='ghost' type='button' data-office-action=''
                    className='left'
                    data-control-id='find'
                    data-r9-control='find'
                    data-id={v.flowId}
                    key={v.flowId}
                    onClick={() => openDraft(v)}
                  >
                    <span className='grow'>
                      <b>{v.definition.name}</b>
                      <small>
                        {flowLabels[v.definition.kind]} › V{v.revision}
                      </small>
                    </span>
                  </Button>
                ))}
                {!results.length &&
                  !matches.length &&
                  !matchingEntries.length &&
                  !matchingModules.length && (
                    <div className='note'>Keine Treffer.</div>
                  )}
              </div>
            )}
            {modal === 'Hilfe' && (
              <>
                <div className='note'>
                  Öffne eine Zeile, um ihren Wert zu ändern. Rechts siehst du
                  die Wirkung deiner Auswahl. Der Export enthält persönliche
                  Eingaben und Entwürfe der Einstellungsfelder im Profil {name}.
                  Abläufe und Schlüsselfelder sind ausgenommen.
                </div>
                <Button variant='ghost' type='button' data-office-action=''
                  data-control-id='export'
                  data-r9-control='export'
                  disabled={!prefs.data || flows.isLoading}
                  onClick={exportSettings}
                >
                  Weitere Einstellungen exportieren
                </Button>
                {exportMessage && <div role='status'>{exportMessage}</div>}
                <ImportSettings
                  key={id}
                  profile={name}
                  apply={(rows) => {
                    const imported: Record<string, Values> = {};
                    for (const { area, values } of rows) {
                      const suffix = createUuid()
                        .replaceAll('-', '')
                        .slice(0, 12);
                      const path =
                        'office.r14.' +
                        id.toLowerCase() +
                        '.' +
                        area +
                        '.1.' +
                        suffix;
                      imported[path] = {
                        ...entryDraft({}, area, 1, false),
                        ...values,
                        'Name des Eintrags':
                          (values['Name des Eintrags'] || 'Entwurf').slice(
                            0,
                            90,
                          ) +
                          ' · Import ' +
                          suffix.slice(0, 5),
                      };
                    }
                    invalidate();
                    for (const target of Object.keys(imported)) pinBase(target, null);
                    setDrafts((prev) => ({ ...prev, ...imported }));
                  }}
                />
                <Disclosure>
                  <CollapsibleTrigger>Versionsinformationen</CollapsibleTrigger><CollapsibleContent keepMounted>
                  <AppSidebarFooter />
                </CollapsibleContent></Disclosure>
                {selected && <Modules group={selected} />}
              </>
            )}
            {(modal === 'Konto trennen?' || modal === 'Zugang ersetzen?') && (
              <>
                <p>
                  Nur der persönliche Musterzugang wird geändert. Prüfe die
                  betroffenen Abläufe.
                </p>
                {latest
                  .filter((v) =>
                    index === 1
                      ? v.definition.kind !== 'automation'
                      : v.definition.event.includes('Mail') ||
                        v.definition.sourceSettings?.origin === 'E-Mail',
                  )
                  .map((v) => (
                    <p key={v.flowId}>{v.definition.name}</p>
                  ))}
                <Button variant='ghost' type='button' data-office-action=''
                  data-control-id='confirmSetting'
                  disabled={busy}
                  onClick={() => {
                    setModal('');
                    void save(true);
                  }}
                >
                  Bestätigen
                </Button>
                <Button variant='ghost' type='button' data-office-action='' onClick={() => setModal('')}>Abbrechen</Button>
              </>
            )}
            {modal === 'Einträge' && (
              <>
                <div className='r-flex'>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-control-id='addEntry'
                    onClick={() => createEntry(false)}
                  >
                    <Plus />
                    Neu
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-control-id='copyEntry'
                    onClick={() => createEntry(true)}
                  >
                    <Copy />
                    Kopieren
                  </Button>
                  <Button variant='ghost' type='button' data-office-action='' onClick={() => setModal('Verwalten')}>
                    Verwalten
                  </Button>
                </div>
                {archiveError && <p role='alert'>{archiveError}</p>}
                {entries.length ? (
                  entries.map(([k, v]) => (
                    <section
                      key={k}
                      className='entry card'
                      data-stock-entry={k === key ? 'current' : 'other'}
                    >
                      <h3>{v['Name des Eintrags'] || 'Unbenannter Entwurf'}</h3>
                      <div className='r-flex'>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-control-id='editEntry'
                          onClick={() => switchEntry(k)}
                        >
                          Bearbeiten {k === key && <Check />}
                        </Button>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-control-id='copyEntry'
                          onClick={() => createEntry(true, v)}
                        >
                          Kopieren
                        </Button>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-control-id='archiveEntry'
                          disabled={
                            busy || k === base || k === key || !!drafts[k]
                          }
                          onClick={() => {
                            setArchiveError('');
                            archiveSource.current = prefs.data?.[k];
                            bases.current.set(archiveKey, prefs.data?.[archiveKey] ?? null);
                            setArchiving(k);
                          }}
                        >
                          Archivieren
                        </Button>
                      </div>
                      {archiving === k && (
                        <div className='r-flex'>
                          <Button variant='ghost' type='button' data-office-action=''
                            disabled={busy}
                            onClick={() => void archiveEntry(k)}
                          >
                            Archivierung bestätigen
                          </Button>
                          <Button variant='ghost' type='button' data-office-action='' onClick={() => setArchiving('')}>
                            Abbrechen
                          </Button>
                        </div>
                      )}
                      <small>Direkt ändern</small>
                      {rows
                        .filter(
                          ([f]) =>
                            f && v[f] && !/schlüssel|passwort|token/i.test(f),
                        )
                        .map(([f]) => (
                          <Button variant='ghost' type='button' data-office-action=''
                            key={f}
                            data-control-id='stockJump'
                            onClick={() => switchEntry(k, f)}
                          >
                            {f} · {v[f]}
                            <ChevronRight />
                          </Button>
                        ))}
                    </section>
                  ))
                ) : (
                  <p>Keine gespeicherten Einträge.</p>
                )}
              </>
            )}
            {modal === 'Verwalten' && selected && <Modules group={selected} />}
            {modal === 'Mein Profil' &&
              groups
                .filter((g) => g.index === 3)
                .map((g) => <Modules key={g.index} group={g} />)}
            {modal === 'Fachprofil wechseln' && allowed && user && (
              <Directory
                entries={Array.from(profiles, ([profileId, name]) =>
                  directory.data?.find((p) => p.profileId === profileId)
                    ? {
                        ...directory.data.find(
                          (p) => p.profileId === profileId,
                        )!,
                        ...(profileId === id && model.data
                          ? { revision: model.data.revision }
                          : {}),
                      }
                    : {
                        profileId,
                        name,
                        revision: 0,
                        kind: 0,
                        private: false,
                      },
                )}
                id={id}
                owner={user.id}
                logo={logo}
                tools={tools}
                count={latest.length}
                role={previewRights.Rolle || 'Eigentümer'}
                account={services.Konto || 'Noch offen'}
                resolved={prefs.data?.['office.r14.mail7']?.profile}
                close={() => setModal('')}
                select={(p) => {
                  const next = new URLSearchParams(params);
                  next.set('profile', p);
                  if (p !== id) {
                    next.delete('subject');
                    next.delete('record');
                    next.delete('tab');
                  }
                  next.delete('entry');
                  setIssues([]);
                  setNotice('');
                  setFocus('');
                  setParams(next);
                  setModal('');
                }}
                reload={async () => {
                  const results = await Promise.all([
                    flows.refetch(),
                    prefs.refetch(),
                    directory.refetch(),
                    model.reload(),
                  ]);
                  if (results.some((r) => r?.isError))
                    throw Error('Reload failed');
                }}
              />
            )}
            {modal === 'Audit' && (
              <AuditPanel
                reviewRevision={reviewRevision}
                agents={agentNames(id, prefs.data ?? {})}
                reviewed={reviewed}
                stageFlows={(updates) => {
                  if (
                    updates.some(
                      (r) =>
                        !latest.some(
                          (v) =>
                            v.flowId === r.version.flowId &&
                            v.revision === r.version.revision,
                        ),
                    )
                  )
                    throw Error('Stand geändert');
                  const update = (v: Version) =>
                    updates.find((r) => r.version.flowId === v.flowId);
                  setAuditDrafts((prev) => [
                    ...prev.filter((v) => !update(v)),
                    ...updates.map((r) => r.version),
                  ]);
                  setIssues((prev) => prev.map((r) => update(r.version) ?? r));
                }}
                commitDecisions={(changes) => {
                  if (
                    !user ||
                    !prefs.data ||
                    prefs.isError ||
                    busy ||
                    auditing ||
                    !changes.length
                  )
                    throw Error('Stand fehlt');
                  const next = { ...drafts };
                  for (const fix of changes) {
                    const path = auditPrefix + (fix.part ?? fix.area + '.0');
                    const values = next[path] ?? prefs.data[path];
                    if (
                      !values ||
                      (fix.area === 4 && fix.field === 'Kanäle'
                        ? (values[fix.field] ?? '')
                        : values[fix.field]) !== fix.before ||
                      !fix.after
                    )
                      throw Error('Stand geändert');
                    next[path] = { ...values, [fix.field]: fix.after };
                  }
                  for (const target of Object.keys(next)) {
                    if (next[target] !== drafts[target])
                      pinBase(target, prefs.data[target] ?? null);
                  }
                  setDrafts(next);
                  setReceipt(undefined);
                }}
                settingsIssues={settingsIssues}
                voice={voice}
                inspectVoice={(apply) => {
                  if (!voice) return;
                  setVoiceDraft(apply ? 'apply' : 'open');
                  setModal('Arbeitsvorschau');
                }}
                key={scope}
                profileName={name}
                close={() => setModal('')}
                comparison={comparison}
                scope={scope}
                current={
                  index < 0 ? '' : key.slice(('office.r14.' + id + '.').length)
                }
                ready={!!user && !!prefs.data && !!flows.data && !!model.data}
                profile={{
                  fields: auditFields,
                  inspect: (fix) => {
                    const part = fix.part ?? fix.area + '.0';
                    const [, topic, entry] = part.split('.');
                    if (!auditFields[part]) return;
                    setModal('');
                    void navigate(
                      url(fix.area, Number(topic)) +
                        (entry ? '&entry=' + encodeURIComponent(entry) : ''),
                    );
                    requestAnimationFrame(() =>
                      requestAnimationFrame(() => {
                        const el = document.querySelector<HTMLElement>(
                          '[data-r9-control="F7.field.' +
                            nativeFields[fix.field] +
                            '"]',
                        );
                        el?.scrollIntoView({ block: 'center' });
                        (el?.querySelector<HTMLButtonElement>('[data-slot=collapsible-trigger]') ?? el)?.focus();
                      }),
                    );
                  },
                }}
                open={openDraft}
                results={issues}
                error={auditError}
                busy={auditing || busy}
                refresh={() => void audit()}
              />
            )}
            {modal === 'Einstellungen-Entwickler' && allowed && (
              <>
                {developingProject ? (
                  <div className='contents' data-project-management=''>
                    <ProjectManagement
                      initialProfile={params.get('profile') ?? (id === 'personal' ? undefined : id)}
                      via='developer'
                      close={() => setDevelopingProject(false)}
                    />
                  </div>
                ) : (
                  <Button variant='outline' type='button' data-office-action=''
                    className='mx-4 mt-2 self-start'
                    onClick={() => setDevelopingProject(true)}
                  >
                    <BriefcaseBusiness />
                    {acquisitionText.developer}
                  </Button>
                )}
                <div hidden={developingProject} className={developingProject ? 'office-design-paused' : 'contents'} inert={developingProject}>
                  <Designer
                    grants={profileSkills(id,prefs.data??{},profileAgentSlots(id,prefs.data??{}))}
                    slots={profileAgentSlots(id,prefs.data ?? {})}
                    reviewRevision={reviewRevision}
                    key={id}
                    proof={model.data?.proof?.kind === 'proposal'}
                    tables={tables.data ?? []}
                    custom={model.tables
                      .filter(
                        (t) =>
                          !t.restricted ||
                          t.restricted ===
                            (previewRights['Rolle der Testperson'] ??
                              model.data?.role),
                      )
                      .map((table) => ({
                        ...table,
                        formulaNativeOperands: model.permitted.find(
                          ({ id }) => id === table.id,
                        )?.formulaNativeOperands,
                      }))}
                    refresh={() => flows.refetch()}
                    agents={agentNames(id, prefs.data ?? {})}
                    versions={latest}
                    open={openDraft}
                    profileName={name}
                    profileId={id}
                  />
                </div>
              </>
            )}
            {modal === 'Chatvorschau' && (
              <>
                {latest
                  .filter((v) => v.definition.kind === 'chat')
                  .map((v) => (
                    <Button variant='ghost' type='button' data-office-action=''
                      data-control-id='chatChoice'
                      data-r9-control='chatChoice'
                      key={v.flowId}
                      aria-pressed={v.flowId === chatChoice}
                      onClick={() => setChatChoice(v.flowId)}
                    >
                      {v.definition.name}
                    </Button>
                  ))}
                {!latest.some((v) => v.definition.kind === 'chat') && (
                  <p>Noch kein Fachchat in diesem Profil.</p>
                )}
                {latest
                  .filter(
                    (v) =>
                      v.flowId === chatChoice && v.definition.kind === 'chat',
                  )
                  .map((v) => (
                    <div
                      key={v.flowId}
                      className='office-island office-settings r14-trial'
                    >
                      <OfficeTrial version={v} />
                    </div>
                  ))}
              </>
            )}
            {modal === 'Arbeitsvorschau' &&
              (!model.data && sample ? (
                <p role='status'>{model.error || 'Profil wird geladen …'}</p>
              ) : (
                <>
                  <Preview
                    nativeTables={tables.data ?? []}
                    voiceDraft={voiceDraft}
                    auditTotal={auditTotal}
                    profileName={name}
                    key={JSON.stringify([
                      user?.id,
                      id,
                      previewRights,
                      services,
                      prefs.data?.[previewKey],
                      previewBase,
                    ])}
                    close={() => setModal('')}
                    audit={() => void audit()}
                    rights={previewRights}
                    services={services}
                    settings={prefs.data?.[previewKey]}
                    publish={async (value) => {
                      if (
                        !user ||
                        !sample ||
                        !allowed ||
                        previewRights['Rolle der Testperson'] !== 'Eigentümer'
                      )
                        throw Error('Profil fehlt');
                      await writePreview(prefs.data?.[previewKey] ?? null, value);
                      setVoiceDraft('');
                      invalidate();
                      if ((await prefs.refetch()).isError)
                        throw Error('Profil prüfen');
                    }}
                    profile={model}
                    sample={previewBase}
                    versions={versions.filter(
                      (v) => v.active || latest.includes(v),
                    )}
                    open={openDraft}
                  />
                </>
              ))}
            {modal === 'Versionsverlauf' && (
              <>
                {!versions.length && !topic && (
                  <p>Keine gespeicherten Abläufe.</p>
                )}
                {(modal === 'Versionsverlauf' ? versions : latest).map((v) => (
                  <Disclosure key={v.flowId + v.revision}>
                    <CollapsibleTrigger className='r-row'>
                      <FolderOpen />
                      {v.definition.name} · V{v.revision}
                      <ChevronDown />
                    </CollapsibleTrigger><CollapsibleContent keepMounted>
                    <TrialHistory version={v} current={latest.includes(v)} />
                    {allowed && user && latest.includes(v) && (
                      <FilterReview
                        key={JSON.stringify([user.id, v.flowId, v.revision, v.sequence])}
                        owner={user.id}
                        version={v}
                        refresh={() => void flows.refetch()}
                      />
                    )}
                    {modal === 'Versionsverlauf' && allowed && user && latest.includes(v) && (
                      <KnowledgeReview owner={user.id} version={v} />
                    )}
                    {v.knowledgeReview && (
                      <p>Prüfung der Wissensquelle erforderlich.</p>
                    )}
                    <p>{v.definition.instructions}</p>
                    <p>{v.definition.goals.join(' · ')}</p>
                    <MappingSummary
                      version={v}
                      tables={tables.data ?? []}
                      custom={model.data?.profileId === v.definition.profileId ? model.permitted : []}
                    />
                  </CollapsibleContent></Disclosure>
                ))}
              </>
            )}
          </Window>
        </div>
      )}{' '}
    </>
  );
}
