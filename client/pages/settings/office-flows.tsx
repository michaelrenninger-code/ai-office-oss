import { workplaceAction } from './office-start-options.js';
import { editableCheckSettings } from '../../../server/providers/crm/office-check-contract.js';
import { ProjectReviewSetting } from './office-project-review-setting.js';
import { Workplace } from './office-workplace.js';
import { developmentText } from '../../locales/office-development.js';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from '#components/ui/alert-dialog';
import {useTrialAccess} from './office-trial-access.js';
import {PlanTarget} from './office-plan-target.js';
import {moduleOptions} from '../../locales/office-modules.js';
import {SavedWorkspace} from './office-saved-workspace.js';
import {
  requestedFlow,
  savedFlows,
  duplicateFlow,
  savedVersionKey,
} from './office-saved.js';
import {officeBlueprints,blueprintSettings,type OfficeBlueprint} from './office-blueprints.js';
import {profileSkills} from './office-step-skills.js';
import {OfficePath} from './office-b-path.js';
import { useOfficeEditorMode,officeHover } from './office-b-editor.js';
import { OfficeCountryDialog, OfficeEditorMode } from './office-b-dialog.js';
import { FlowRules } from './office-flow-rules.js';
import { mappingOptions } from './office-mapping-options.js';
import { FlowMappingRow } from './office-mapping-flow.js';
import { boundFields } from './office-bound-fields.js';
import { expandSection } from '#components/office/expand-section';
import { ValidatedInput } from '#components/office/validated-input';
import { Disclosure } from '#components/office/disclosure';
import { CollapsibleContent } from '#components/ui/collapsible';
import { CollapsibleTrigger } from '#components/ui/collapsible';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { EditorContext } from './office-editor-context.js';
import { OfficeSample } from './office-pilot.js';
import { Probes } from './office-probes.js';
import { Library } from './office-library.js';
import { OfficeState } from './office-state.js';
import { OfficeOutputs } from './office-outputs.js';
import { OfficeSource } from './office-source.js';
import { OfferReminderPreview } from './office-offer-settings.js';
import { offerReminderIssue } from './office-offer-form.js';
import { officeOfferText } from '../../locales/office-offer.js';
import { Save, ShieldCheck, Route, Sparkles as GuideStar } from 'lucide-react';
import { readSampleSteps } from './office-sequence.js';
import { OfficeSteps } from './office-steps.js';
import { sequenceProblem, agentNames, profileAgentSlots } from './office-sequence.js';
import { OfficeTrial } from './office-trial.js';
import { useOfficeProfile } from './use-office-profile.js';
import {
  Plus,
  Folders,
  History,
  ChevronRight,
  ArrowLeft,
  Eye,
  Check,
} from 'lucide-react';
import { ApiClientError, createUuid, useSubmission } from '@nocobase/app-client';
import { useTranslation } from '@nocobase/i18n/client';
import { ShellDraft } from '../../routing/shell-draft.js';
import { Activity, useCallback, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { Button } from '#components/ui/button';
import {
  X,
  Copy,
  FolderOpen,
  Play,
  ListChecks,
  Layers,
  Settings2,
  MessageCircle,
  Workflow,
  Zap,
} from 'lucide-react';

import { Field, FieldLabel } from '#components/ui/field';
import { Textarea } from '#components/ui/textarea';
import { FeedbackForm } from '#components/feedback-form';
import {
  type Entity,
  useCrmText,
  useCrmApi,
  useCrmQuery,
  useEvidenceQuery,
  useSessionUserId,
} from '../../components/crm/api.js';

const captions: Record<string, string> = {
  source: 'Quelle',
  goal: 'Ziel',
  account: 'Konto',
  mailbox: 'Postfach',
  mailEvent: 'Ereignis',
  context: 'Kontext',
  event: 'Ereignis',
  condition: 'Bedingung',
  logic: 'Verknüpfung',
  senders: 'Absender',
  types: 'Dateitypen',
  access: 'Zugriffe',
  actions: 'Aktionen',
  destination: 'Ziel',
  approval: 'Freigabe',
  mapping: 'Zuordnung',
  model: 'Modell',
  prompt: 'Anweisung',
  skills: 'Skills',
  startKind: 'Start',
  time: 'Uhrzeit',
  repeat: 'Wiederholung',
  questionText: 'Frage',
  scope: 'Bereich',
  conditions: 'Bedingungen',
  filter: 'Filter',
  except: 'Ausnahmen',
  parts: 'Bestandteile',
  steps: 'Schritte',
  review: 'Prüfung',
  wait: 'Wartezeit',
  file: 'Datei',
  instruction: 'Anweisung',
  type: 'Art',
  agent: 'Agent',
  outputs: 'Ergebnisse',
  folder: 'Ordner',
  naming: 'Benennung',
};
function Example({ source }: { source: string }) {
  let obj: unknown;
  try {
    obj = JSON.parse(source);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;
  function describe(v: unknown, level = 0): string {
    if (level > 5 || v == null) return '';
    if (Array.isArray(v))
      return v
        .map((x) => describe(x, level + 1))
        .filter(Boolean)
        .join(' · ');
    if (typeof v === 'object')
      return Object.entries(v)
        .filter(([k]) => k !== 'id')
        .map(([k, x]) => [captions[k] ?? k, describe(x, level + 1)])
        .filter(([, x]) => x)
        .map((parts) => parts.join(' · '))
        .join('\n');
    if (typeof v === 'boolean') return v ? 'Ja' : 'Nein';
    return typeof v === 'number' || typeof v === 'string' ? String(v) : '';
  }
  return (
    <Disclosure>
      <CollapsibleTrigger className='r-row'>
        Ursprüngliches Muster
        <ChevronRight />
      </CollapsibleTrigger><CollapsibleContent keepMounted>
      {Object.entries(obj).map(([k, v]) => {
        const value = describe(v);
        return value ? (
          <div className='r-row' key={k}>
            <span>
              {captions[k] ?? k}
              <small className='whitespace-pre-line'>{value}</small>
            </span>
          </div>
        ) : null;
      })}
    </CollapsibleContent></Disclosure>
  );
}
export interface TableChoice {
  entity?: Entity;
  name: string;
  read: string[];
  update: string[];
}
interface Finding {
  field: string;
  code: string;
}
const path = 'systemSettings/officeFlows';
import {
  fresh,
  kinds,
  type Kind,
  type Version,
  type Definition,
} from './office-draft.js';
export type { Version } from './office-draft.js';
type Props = {
  workspace?: boolean;
  subject?: string | null;
  returnToSubject?: (path: '/companies' | '/contacts') => void;
  allowedAreas?: number[];
  initial?: Version;
  requested?: URLSearchParams;
  profileId: string;
  profileName: string;
  openHistory: () => void;
  modules: ReactElement;
  brand: ReactElement;
  tools: ReactElement;
  // Static profile labels need no navigation callback.
  profile: ReactElement | ((guard: (proceed: () => void) => void) => ReactElement);
  close: () => void;
};
export function OfficeFlows(props: Props): ReactElement {
  const user = useSessionUserId();
  return (
    <Drafts
      key={user + ':' + props.profileId + ':' + (props.initial?.flowId ?? '')}
      {...props}
    />
  );
}
function Drafts({
  workspace,
  subject,
  returnToSubject,
  allowedAreas,
  initial,
  requested,
  profileId,
  profileName,
  openHistory,
  modules,
  brand,
  tools,
  profile,
  close,
}: Props): ReactElement {
  const { i18n } = useTranslation();
  const de = i18n.language?.startsWith('de');
  const copy = (g: string, e: string) => (de ? g : e);
  const labels = {
    automation: copy('Automatisierung', 'Automation'),
    workflow: copy('Workflow mit KI', 'AI workflow'),
    chat: copy('Fachchat', 'Expert chat'),
  };
  const goals = de
    ? [
        'Anzeige',
        'Tabellenänderung',
        'Dokument',
        'Kommunikation',
        'Nachverfolgung',
        'Weitergabe',
      ]
    : [
        'Display',
        'Table change',
        'Document',
        'Communication',
        'Follow-up',
        'Handoff',
      ];
  const versions = useCrmQuery<Version[]>(path);
  const api = useCrmApi();
  const { text: fieldText, language } = useCrmText();
  const releaseDateId = useId();
  const projectReviewEdit = useRef<HTMLButtonElement>(null);
  const fromProjectReview = useRef(false);
  const skillHintId = useId();
  const [item, setItem] = useState<Version | undefined>(initial);
  const draftIdentity = item && JSON.stringify([item.flowId, item.revision, item.definition.profileId]);
  const [events,setEvents]=useState<{id:string;label:string;value:string}[]>([]);
  const clearLog=useCallback(()=>setEvents([]),[]);
  useTrialAccess(item?.definition.profileId??profileId, clearLog);
  const record=useCallback((label:string,value:string)=>{
    const id=createUuid();
    setEvents(old=>[...old.slice(-49),{id,label,value}]);
  },[]);
  const feed=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(feed.current) feed.current.scrollTop=feed.current.scrollHeight;
  },[events]);
  const [planning,setPlanning]=useState(false);
  const [tracker,setTracker]=useState<HTMLDivElement|null>(null);
  const [blueprint,setBlueprint]=useState<OfficeBlueprint>();
  const [manualStart,setManualStart]=useState(false);
  const [navigation,setNavigation]=useState<{stage:number;request:number;stepId?:string}>();
  const editorMode = useOfficeEditorMode(draftIdentity, workspace && !manualStart);
  function guide(stage:number,stepId?:string){
    setPeek(false);
    setStage(stage);
    setNavigation(n=>({stage,stepId,request:(n?.request??0)+1}));
  }
  const [detailFor,setDetailFor]=useState<string>();
  const actorId = useSessionUserId();
  const guideKey=JSON.stringify([draftIdentity,actorId]);
  const inDetails=editorMode.automatic && detailFor===guideKey && !!actorId;
  const submission = useSubmission({
    scope:
      actorId && item
        ? JSON.stringify([
            actorId,
            'office.save',
            item.definition.profileId,
            item.flowId,
            item.revision,
          ])
        : undefined,
  });
  const [rowKeys, setRowKeys] = useState<string[]>(
    () => initial?.definition.mapping.map(() => createUuid()) ?? [],
  );
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState<'new' | 'saved' | 'example'>();
  const examples = useCrmQuery<
    Record<
      string,
      {
        original?: string;
        Name?: string;
        Kennung?: string;
        Konto?: string;
        Rolle?: string;
      }
    >
  >('users/me/preferences', Boolean(item || library));
  const original =
    item && examples.data?.['office.example.' + item.flowId]?.original;
  const custom = useOfficeProfile(item?.definition.profileId ?? profileId);
  const tables = useEvidenceQuery<TableChoice[]>(
    'systemSettings/officeTables',
    Boolean(item),
  );
  const [report, setReport] = useState<{
    input: Definition;
    issues: Finding[];
  }>();
  const messages: Record<string, string> = {
    conflictingFilter: copy(
      'Filter schließen alle Eingaben aus. Prüfe Suchtext, Ausnahmen und Bedingungen.',
      'The filters exclude every input. Check search terms, exceptions and conditions.',
    ),
    missingBinding: copy(
      'Quellfeld, Zieltabelle und Zielfeld vollständig auswählen.',
      'Choose source, destination and field.',
    ),
    unknownSource: copy(
      'Quellfeld fehlt oder ist nicht lesbar.',
      'Source field missing or unavailable.',
    ),
    unknownTarget: copy(
      'Ziel fehlt oder ist nicht beschreibbar.',
      'Target missing or not writable.',
    ),
    duplicateTarget: copy(
      'Mehrere Zuordnungen ändern dasselbe Feld.',
      'Several mappings target the same field.',
    ),
    emptyInstructions: copy(
      'Beschreibe die Arbeitsschritte.',
      'Describe the steps.',
    ),
    invalidAgent: copy(
      'Fachagent, Modell und Auftrag prüfen.',
      'Check agent, model and instructions.',
    ),
    missingGrant: copy(
      'Profil- und Quellenrechte prüfen.',
      'Check profile and source permissions.',
    ),
    missingRecipient: copy(
      'Für die Weitergabe fehlt ein bestätigter Empfänger.',
      'Handoff requires a confirmed recipient.',
    ),
    needsReview: copy(
      'Vor dem Schreiben müssen Zielzeile und Freigabe geprüft werden.',
      'Verify the target record and approval before writing.',
    ),
  };
  const [savedEntry, setSavedEntry] = useState<string>();
  const [notice, setNotice] = useState('');
  const history = (versions.data ?? []).filter(
    (v) => v.definition.profileId === profileId,
  );

  const previous = useRef<
    { control: string; version?: string; scroll: number } | undefined
  >(undefined);
  function remember(button: HTMLButtonElement) {
    const control = button.dataset.f7 ?? '';
    const panel = button.closest('#sheet7');
    if (!panel || !control) return;
    previous.current = {
      control,
      version: button.dataset.returnVersion,
      scroll: panel.scrollTop,
    };
  }
  const [choice, setChoice] = useState<Kind | undefined | null>(null);
  const target = choice === null && requested && !initial
    ? requestedFlow(history, profileId, requested)
    : undefined;
  const list = choice === null ? target?.definition.kind : choice;
  const lastSaved = !item && !list && savedEntry
    ? history.find((v) => savedVersionKey(v) === savedEntry)
    : undefined;
  const savedTrial = lastSaved && !lastSaved.archived &&
    !history.some((v) => v.flowId === lastSaved.flowId && v.revision > lastSaved.revision)
    ? lastSaved
    : undefined;
  // The launch page unmounts while a draft is open. Keep the entry identity,
  // not its DOM node, across profile changes and discard confirmations.
  const launch = useRef<HTMLElement>(null);
  const launchEntry = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (item || list || !launchEntry.current || !launch.current) return;
    const entry = launch.current.querySelector<HTMLButtonElement>(
      '[data-flow-entry="' + launchEntry.current + '"]',
    );
    launchEntry.current = null;
    entry?.focus();
  }, [item, list]);
  const [steps, setSteps] = useState<Kind>();
  const [probes, setProbes] = useState(false);
  const [stage, setStage] = useState(0);
  const stageLabels = workspace && editorMode.automatic ? [copy('Start','Start'),copy('Schritte','Steps'),copy('Ergebnis','Output'),copy('Prüfen','Review'),copy('Speichern','Save')] : ['Start', 'Schritte', 'Ergebnis', 'Test', 'Versionen'];
  const stageIcons = [Play, ListChecks, Layers, Settings2, History];
  const kindIcons = {
    workflow: Workflow,
    chat: MessageCircle,
    automation: Zap,
  };
  const kind = item?.definition.kind ?? list ?? 'automation';
  const FlowIcon = kindIcons[kind];
  const [peek, setPeek] = useState(false);
  const readingHeading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  function moveToReading(heading: HTMLHeadingElement | null, focus: boolean) {
    requestAnimationFrame(() => {
      if (!heading?.isConnected || !heading.getClientRects().length) return;
      const panel = heading.closest<HTMLElement>('.workspace7 > *');
      if (panel) panel.scrollTop = 0;
      if (focus) heading.focus();
    });
  }
  function openManualStage(next: number, focus: boolean) {
    setPeek(false);
    setStage(next);
    if (workspace) moveToReading(readingHeading.current, focus || peek);
  }
  const [dirty, setDirty] = useState(false);
  const [pendingText,setPendingText]=useState(false);
  const [offerEntry, setOfferEntry] = useState<Pick<Version, 'flowId' | 'revision'>>();
  const pendingOffer = !!offerEntry && offerEntry.flowId === item?.flowId && offerEntry.revision === item?.revision;
  const [discard, setDiscard] = useState<{
    proceed: () => void;
    destination?: 'profile' | 'subject';
  }>();
  const approved = useRef<((proceed: () => void) => void) | null>(null);
  const unsavedDraft = item?.revision === 0 && (
    item.definition.name.trim() || item.definition.instructions.trim() ||
    item.definition.steps?.length || item.definition.mapping.length || blueprint
  );
  function guard(proceed: () => void, destination?: 'profile' | 'subject') {
    if (busy) return;
    if (item && (dirty || planning || pendingText || pendingOffer || (destination && unsavedDraft)))
      setDiscard({ proceed: () => approved.current ? approved.current(proceed) : proceed(), destination });
    else proceed();
  }
  const profileControl = typeof profile === 'function'
    ? profile((proceed) => guard(proceed, 'profile'))
    : profile;
  const leave = () => {
    setPeek(false);
    setDirty(false);
    setDiscard(undefined);
    if (item) {
      setItem(undefined);
      setError(undefined);
      const prior = previous.current;
      previous.current = undefined;
      if (prior)
        requestAnimationFrame(() => {
          const panel = document.querySelector<HTMLElement>('#f7 #sheet7');
          if (!panel) return;
          panel.scrollTop = prior.scroll;
          const opener = Array.from(
            panel.querySelectorAll<HTMLButtonElement>('[data-f7="' + prior.control + '"]'),
          ).find((button) => button.dataset.returnVersion === prior.version);
          const fallback = panel.querySelector<HTMLButtonElement>('[data-f7=new]');
          (opener ?? fallback)?.focus({ preventScroll: true });
        });
    } else setChoice(undefined);
  };
  function returnToTest() {
    setProbes(false);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('#f7 [data-f7=probes]')?.focus(),
    );
  }
  const cap = (
    <div className='cap7' data-r9-part='header'>
      {!workspace&&<div className='brand8'>
        {brand}
        <b>AI OFFICE</b>
      </div>}
      <Button variant='ghost' type='button' data-office-action=''
        className='return8'
        data-f7='back'
        data-r9-control='F7.back'
        onClick={() => (probes ? returnToTest() : guard(leave))}
        aria-label='Zurück'
      >
        <ArrowLeft />
        <span>Zurück</span>
      </Button>
      <nav className='crumb8' aria-label='Aktueller Pfad'>
        {workspace ? <span>{copy('Abläufe & Chats','Flows & chats')}</span> : <><span>Einstellungen</span><ChevronRight /><span>Abläufe</span></>}
        <ChevronRight />
        <span>{probes ? 'Test' : labels[kind]}</span>
        {probes ? (
          <>
            <ChevronRight />
            <span>Gegenproben</span>
          </>
        ) : (
          item && <><ChevronRight /><span aria-current='page' title={item.definition.name || undefined}>{item.definition.name || 'Neuer Ablauf'}</span></>
        )}
      </nav>
      {tools}
      {workspace && item ? <span className="workspace-profile" title={item.definition.profileName}>{item.definition.profileName}</span> : profileControl}
      <Button variant='ghost' type='button' data-office-action=''
        className='close8'
        data-f7='close'
        aria-label='Schließen'
        onClick={() => guard(close)}
      >
        <X />
        <span>Schließen</span>
      </Button>
    </div>
  );
  const phrase = developmentText(i18n.language);
  // Only an allowlisted record type travels to the studio. The source record,
  // attachments, names and permissions never travel with this suggestion.
  const suggestion = subject === 'companies'
    ? { name: phrase('companyChat'), instructions: phrase('companyTask') }
    : subject === 'contacts'
      ? { name: phrase('contactChat'), instructions: phrase('contactTask') }
      : undefined;
  const origin = subject === 'companies' ? '/companies' : subject === 'contacts' ? '/contacts' : undefined;
  const returnButton = workspace && origin && returnToSubject && (!item || item.definition.profileId === profileId) && (
    <Button
      type='button'
      variant='outline'
      disabled={busy}
      onClick={() => guard(() => returnToSubject(origin), 'subject')}
    >
      <ArrowLeft />
      {phrase(origin === '/companies' ? 'returnCompanies' : 'returnContacts')}
    </Button>
  );
  function start(
    kind: Kind,
    preset?: OfficeBlueprint,
    manual = false,
    fromRecord = false,
    target = profileId === 'personal'
      ? undefined
      : { id: profileId, name: profileName },
  ) {
    if (!item && !list)
      launchEntry.current = fromRecord ? 'record' : kind + '-new';
    const v = fresh(kind);
    // The catalog requires one valid channel before it can offer other goals.
    // Keep fresh()'s display-only choice visible and editable in the guided flow.
    if (!workspace) v.definition.goals = [];
    if (target) {
      v.definition.profileName = target.name;
      v.definition.profileId = target.id;
    }
    if(preset)Object.assign(v.definition,blueprintSettings(preset),{name:preset.title});
    if (fromRecord && kind === 'chat' && suggestion) Object.assign(v.definition, suggestion);
    edit(v);
    if (fromRecord) setDirty(true);
    setManualStart(manual);
    if(preset)setBlueprint(preset)
  }
  function edit(v: Version, mode?: 'copy' | 'try' | 'restore') {
    setPendingText(false);
    setEvents([]);
    setBlueprint(undefined);
    setNavigation(undefined);
    setManualStart(mode==='try');
    setPeek(false);
    setDirty(false);
    setDiscard(undefined);
    if (!v.definition.steps && v.revision > 0) {
      const stored = examples.data?.['office.example.' + v.flowId]?.original;
      if (stored) {
        const steps = readSampleSteps(
          stored,
          v.definition,
          examples.data ?? {},
        );
        if (steps) v = { ...v, definition: { ...v.definition, steps } };
      }
    }
    if (mode === 'copy') {
      const d=duplicateFlow(v.definition,createUuid,copy(' · Kopie',' · Copy'));
      v = { flowId: createUuid(), revision: 0, definition: d };
      setDirty(true);
    }
    if (mode === 'restore') {
      v = {
        flowId: v.flowId,
        revision: Math.max(
          ...(versions.data ?? [])
            .filter((w) =>
              w.flowId === v.flowId && w.definition.profileId === v.definition.profileId,
            )
            .map((w) => w.revision),
        ),
        definition: structuredClone(v.definition),
      };
      setDirty(true);
    }
    if (v.definition.profileId === profileId)
      v = { ...v, definition: { ...v.definition, profileName } };
    setDetailFor(undefined);
    editorMode.show(false, () => undefined);
    setStage(mode === 'try' ? 3 : 0);
    setRowKeys(v.definition.mapping.map(() => createUuid()));
    setReport(undefined);
    setItem(v);
    setOfferEntry(undefined);
    setError(undefined);
    setSavedEntry(undefined);
    setNotice('');
  }
  if (versions.isError)
    return (
      <Button variant='outline' onClick={() => void versions.refetch()}>
        {copy('Entwürfe erneut laden', 'Reload drafts')}
      </Button>
    );
  if (versions.isPending || !versions.data)
    return (
      <p role='status'>{copy('Entwürfe werden geladen…', 'Loading drafts…')}</p>
    );
  if (library && list)
    return (
      <Library
        kind={kind}
        mode={library}
        permissions={examples.isError ? {} : (examples.data ?? {})}
        select={setChoice}
        history={history}
        profileId={profileId}
        profileName={profileName}
        close={() => setLibrary(undefined)}
        edit={(v, mode) => {
          setLibrary(undefined);
          edit(v, mode);
          setDirty(mode === 'copy' || !v.revision);
        }}
      />
    );
  if (!item && !list)
    return (
      <>
        <main ref={launch} id='main' className='big' data-view-id='launch' data-workspace={workspace || undefined} onPointerMove={officeHover}>
          <div className='identity' id='identity' data-r9-part='identity'>
            <h1 className='grow'>{workspace ? copy('Was möchtest du gestalten?', 'What would you like to design?') : 'Abläufe'}</h1>
            <div className='flow-launch-tools'>
              {workspace && profileControl}
              <Button variant='ghost' type='button' data-office-action=''
                className='plain'
                data-control-id='history'
                data-r9-control='history'
                onClick={openHistory}
              >
                <History /> Testverlauf
              </Button>
            </div>
          </div>
          <div id='content'>
            {workspace && history.some(v => workplaceAction(v,'documents',profileId) || workplaceAction(v,'calloffs',profileId)) && (
              <div className='flex flex-wrap gap-2'>
                <Workplace place="calloffs" profileId={profileId}/>
                <Workplace place="documents" profileId={profileId}/>
              </div>
            )}
            {choice === null && requested && !target && <p role='status'>{phrase('savedFlowUnavailable')}</p>}
            {notice && <p role='status'>{notice}</p>}
            {savedTrial && <OfficeTrial key={savedEntry} version={savedTrial} />}
            {workspace && suggestion && (
              <div className='office-island mb-3 space-y-2 rounded-lg border bg-card p-3'>
                <strong>{suggestion.name}</strong>
                <p>{suggestion.instructions}</p>
                {returnButton}
                <Button type='button' variant='outline' data-flow-entry='record' onClick={() => start('chat', undefined, false, true)}>
                  <MessageCircle />{phrase('chatDraft')}
                </Button>
              </div>
            )}
            <div className='grid launches'>
              {kinds.map((kind, i) => (
                <section
                  className={'launch card ' + (i ? 'ai' : '') + (steps===kind?' show':'')}
                  data-r9-part='tile'
                  key={kind}
                >
                  <Button variant='ghost' type='button' data-office-action=''
                    className='launch8'
                    data-control-id='preview'
                    data-id={i}
                    data-r9-control='preview'
                    aria-expanded={steps === kind}
                    onClick={() => setSteps(steps === kind ? undefined : kind)}
                  >
                    <span
                      className='hero'
                      data-r9-part='art'
                      style={{ backgroundPosition: i * 50 + '% 0%' }}
                    />
                    <h2 data-r9-part='title'>
                      {kind === 'chat' && !workspace ? 'Chat' : labels[kind]}
                    </h2>
                    <span className='switch8'>
                      <span className='intro8'>
                        {
                          [
                            'Lege fest, wann eine Regel greift und was dann geschehen soll.',
                            'Verbinde Fachagenten mit Datenquellen und prüfe das Ergebnis vor der Übergabe.',
                            'Wähle einen Fachagenten und bestimme, welche Quellen er für seine Antworten nutzen darf.',
                          ][i]
                        }
                        <strong>
                          <Eye /> Schritte ansehen <ChevronRight />
                        </strong>
                      </span>
                      <span className='guide8' data-r9-part='help'>
                        {[
                          [
                            'Start wählen',
                            'E-Mail, CRM-Ereignis oder Zeitplan',
                          ],
                          ['Eingrenzen', 'Absender und Bedingungen'],
                          ['Zugriff klären', 'Erlaubte Daten auswählen'],
                          ['Aktion festlegen', 'Zum Beispiel Anhänge ablegen'],
                          ['Start wählen', 'Ereignis, Zeitplan oder Eingabe'],
                          ['Eingrenzen', 'Quellen und Bedingungen'],
                          [
                            'KI einrichten',
                            'Experte, Modell, Anleitung und Wissen',
                          ],
                          ['Ergebnis bestimmen', 'Feldzuordnung und Freigabe'],
                          [
                            'Ansicht wählen',
                            'Zum Beispiel E-Mail oder Vertrieb',
                          ],
                          ['Zugriff klären', 'Erlaubte Daten einschränken'],
                          [
                            'KI einrichten',
                            'Experte, Modell, Anleitung und Wissen',
                          ],
                          ['Antwort festlegen', 'Format und Quellenhinweise'],
                        ]
                          .slice(4 * i, 4 * i + 4)
                          .map(([a, b]) => (
                            <span key={a} className='guideRow8'>
                              <Check />
                              <span className='grow'>
                                <b>{a}</b>
                                <small>{b}</small>
                              </span>
                            </span>
                          ))}
                      </span>
                    </span>
                  </Button>
                  <div className='line'>
                    <Button variant='ghost' type='button' data-office-action=''
                      className='tint'
                      data-control-id='new'
                      data-r9-control='new'
                      data-flow-entry={kind + '-new'}
                      onClick={() => start(kind)}
                    >
                      {workspace ? <><GuideStar />{copy('Mit Agent gestalten','Design with agent')}</> : <><Plus />Neu erstellen</>}
                    </Button>
                    <Button variant='ghost' type='button' data-office-action=''
                      data-control-id='existing'
                      data-r9-control='existing'
                      data-flow-entry={kind + '-existing'}
                      onClick={() => {
                        launchEntry.current = kind + '-existing';
                        setChoice(kind);
                      }}
                    >
                      <Folders />
                      {workspace ? <span>{copy('Übersicht','Overview')} · {savedFlows(history, profileId, kind).length} {copy('eigene','custom')} · {officeBlueprints.filter(b=>b.kind===kind).length} {copy('Vorlagen','templates')}</span> : copy('Bestehende','Existing')}
                    </Button>
                  </div>
                </section>
              ))}
            </div>
          </div>
        </main>
      </>
    );
  // Suspend library effects while the editor is open, retaining the filters
  // and expanded brief within the same profile and flow kind.
  const savedLibrary = workspace && list ? (
    <Activity mode={item ? 'hidden' : 'visible'}>
      <SavedWorkspace
        target={target}
        profileName={profileName}
        savedKey={savedEntry}
        key={list}
        kind={list}
        labels={labels}
        profileId={profileId}
        profile={profileControl}
        history={history}
        refresh={() => versions.refetch()}
        start={start}
        edit={edit}
        choose={setChoice}
        close={leave}
        notice={notice}
        openHistory={openHistory}
      />
    </Activity>
  ) : null;
  if (!item && workspace) return <>{savedLibrary}</>;
  if (!item) {
    const records = history.filter(
      (v) =>
        v.definition.kind === list &&
        !history.some((w) => w.flowId === v.flowId && w.revision > v.revision),
    );
    return (
      <section
        id='f7'
        className={kind === 'automation' ? '' : 'ai'}
        data-page8='list'
      >
        {cap}
        <div className='tabs7' data-r9-part='tabs'>
          {kinds.map((k, i) => {
            const Icon = kindIcons[k];
            return (
              <Button variant='ghost' type='button' data-office-action=''
                key={k}
                data-f7='way'
                data-v={i}
                data-r9-control='F7.way'
                aria-pressed={kind === k}
                onClick={() => setChoice(k)}
              >
                <Icon />
                <span>{labels[k]}</span>
              </Button>
            );
          })}
        </div>
        <div className='workspace7'>
          <div id='sheet7' key={kind} data-r9-part='body'>
            <div className='bar7'>
              {(['example', 'new', 'saved'] as const).map((how, i) => (
                <Button variant='ghost' type='button' data-office-action=''
                  key={how}
                  data-f7={['template', 'legacy', 'legacyList'][i]}
                  data-r9-control={
                    'F7.' + ['template', 'legacy', 'legacyList'][i]
                  }
                  onClick={() => setLibrary(how)}
                >
                  {
                    [
                      'Aus Beispiel starten',
                      'Vorlagen durchsuchen',
                      'Gespeicherte Beispiele',
                    ][i]
                  }
                </Button>
              ))}
            </div>
            <div className='explain9'>
              Wähle einen Eintrag zum Bearbeiten, Testen oder Kopieren.
            </div>
            <div className='title8'>
              <h2>
                {kind === 'workflow'
                  ? 'Meine KI-Workflows'
                  : kind === 'chat'
                    ? 'Meine Fachchats'
                    : 'Meine Regeln'}
              </h2>
              <Button variant='ghost' type='button' data-office-action=''
                className='hot'
                data-f7='new'
                data-r9-control='F7.new'
                onClick={(e) => {
                  remember(e.currentTarget);
                  start(kind);
                }}
              >
                <Plus />
                <span>Neu anlegen</span>
              </Button>
            </div>
            {!records.length && <p>Keine Entwürfe für dieses Fachprofil.</p>}
            {records.map((v) => (
              <section
                className='record8'
                data-r9-part='record13'
                key={v.flowId}
              >
                <span className='mark8'>
                  <FlowIcon />
                </span>
                <div>
                  <h3>{v.definition.name}</h3>
                  <p>
                    {v.archived
                      ? 'Archiviert'
                      : v.active
                        ? 'Test aktiv'
                        : 'Entwurf'}{' '}
                    · {v.definition.event || labels[kind]} · V{v.revision}
                  </p>
                </div>
                <div className='bar7'>
                  <Button variant='ghost' type='button' data-office-action=''
                    className='hot'
                    data-f7='flow'
                    data-return-version={savedVersionKey(v)}
                    data-r9-control='F7.flow'
                    onClick={(e) => {
                      remember(e.currentTarget);
                      edit(v);
                    }}
                  >
                    <Settings2 />
                    <span>Bearbeiten</span>
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-f7='try'
                    data-return-version={savedVersionKey(v)}
                    data-r9-control='F7.try'
                    onClick={(e) => {
                      remember(e.currentTarget);
                      edit(v, 'try');
                    }}
                  >
                    <Play />
                    <span>Testen</span>
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-f7='copy'
                    data-return-version={savedVersionKey(v)}
                    data-r9-control='F7.copy'
                    onClick={(e) => {
                      remember(e.currentTarget);
                      edit(v, 'copy');
                    }}
                  >
                    <Copy />
                    <span>Kopieren</span>
                  </Button>
                </div>
                <div
                  id={'trial-' + v.flowId}
                  className='office-island office-settings r14-trial'
                >
                  <OfficeState
                    others={history}
                    key={v.flowId + ':' + v.revision + ':' + v.sequence}
                    version={v}
                    refresh={() => versions.refetch()}
                  />
                  {!v.archived && (
                    <OfficeTrial
                      key={v.flowId + v.revision + ':' + v.sequence}
                      version={v}
                    />
                  )}
                </div>
              </section>
            ))}
          </div>
          <div className='rail7' data-r9-part='side'>
            <div className='sideTitle8'>
              <span className='mark8'>
                <FolderOpen />
              </span>
              <div>
                <small>Weitere Einstiege</small>
                <h2>Vorlagen &amp; Bestand</h2>
              </div>
            </div>
            <div className='bar7'>
              <Button variant='ghost' type='button' data-office-action='' onClick={openHistory}>
                <History />
                <span>Versionsverlauf</span>
              </Button>
            </div>
            <div className='office-island'>{modules}</div>
          </div>
        </div>
        <div className='bottom7' role='status'>
          <div className='bar7'>
            <p>{notice || 'Persönliche Entwürfe'}</p>
          </div>
        </div>
      </section>
    );
  }
  if (probes) {
    const key = 'office.r14.' + profileId + '.';
    return (
      <Probes
        cap={cap}
        profile={profileName}
        count={
          new Set(
            versions.data
              .filter((v) => v.definition.profileId === profileId)
              .map((v) => v.flowId),
          ).size
        }
        account={examples.data?.[key + '2.0']?.Konto || 'Noch offen'}
        role={examples.data?.[key + '5.0']?.Rolle || 'Eigentümer'}
      />
    );
  }
  const d = item.definition;
  const checkSettings = editableCheckSettings(d.businessCheck);
  const itemVersions = versions.data.filter(
    (version) => version.flowId === item.flowId && version.definition.profileId === d.profileId,
  );
  const latestRevision = Math.max(0, ...itemVersions.map((version) => version.revision));
  const latestVersion = itemVersions.find((version) => version.revision === latestRevision);
  const activeVersion = itemVersions.find((version) => version.active);
  const shown=boundFields(d,custom.permitted);
  const menu = mappingOptions(tables.data ?? [],custom.permitted,custom.data?.proof?.kind === 'proposal');
  const agents = agentNames(d.profileId, examples.data ?? {});
  const slots = profileAgentSlots(d.profileId,examples.data ?? {});
  const invalidSteps = sequenceProblem(d, agents);
  function updateDefinition(definition: Definition) {
    if (!item) return;
    setPendingText(false);
    setDirty(true);
    setReport(undefined);
    setDiscard(undefined);
    if (definition.mapping !== d.mapping) {
      const length = definition.mapping.length;
      const keys = rowKeys.slice(0, length);
      while (keys.length < length) keys.push(createUuid());
      setRowKeys(keys);
    }
    setItem({ ...item, definition });
  }
  function patch(change: Omit<Partial<Definition>, 'profileId'>) {
    const definition = { ...d, ...change, profileId: d.profileId };
    if (change.goals && !change.goals.includes('O3') && d.goals.includes('O3'))
      definition.documentSkill = undefined;
    updateDefinition(definition);
  }
  function applyDefinition(definition: Definition) {
    if (definition.profileId !== d.profileId || definition.kind !== d.kind)
      return;
    updateDefinition(definition);
  }
  function chooseDraftProfile(target?: { id: string; name: string }) {
    if (!item || item.revision || target?.id === d.profileId) return;
    // A profile change starts another flow. The current draft can be saved
    // under its original profile before leaving the editor.
    guard(
      () => start(kind, undefined, manualStart, false,
        target ?? { id: createUuid(), name: '' }),
      'profile',
    );
  }
  const profiles = new Map(
    history.map((v) => [v.definition.profileId, v.definition.profileName]),
  );
  if (profileId !== 'personal') profiles.set(profileId, profileName);
  const offerIssue = pendingOffer ? 'pending' : offerReminderIssue(d);
  const invalidSource =
    !!offerIssue ||
    !d.name.trim() ||
    (['event', 'both'].includes(d.start) && !d.event.trim()) ||
    !!(
      d.sourceSettings &&
      (!d.sourceSettings.time ||
        !Number.isInteger(d.sourceSettings.wait) ||
        d.sourceSettings.wait < 1 ||
        d.sourceSettings.wait > 3650)
    );

  const missingBinding = d.mapping.flatMap((m, i) =>
    (['source', 'table', 'field'] as const)
      .filter((k) => !m[k].trim())
      .map((k) => ({ code: 'missingBinding', field: k + i })),
  );
  const prepared = !invalidSteps && !!(d.steps?.length || (!blueprint && d.instructions.trim()));
  const reviewed = report?.input === d && !report.issues.length;
  const complete = [!invalidSource, prepared, prepared && !!d.goals.length && !missingBinding.length, reviewed, !dirty && !!item.revision];
  async function audit() {
    if (missingBinding.length) {
      setReport({ input: d, issues: missingBinding });
      return;
    }
    if (busy || offerIssue) return;
    setBusy(true);
    setError(undefined);
    setReport(undefined);
    try {
      const result = await api<{ data: Finding[] }>(path + '/audit', 'POST', d);
      setReport({ input: d, issues: result.data });
      if (d.mapping.length) void tables.refetch();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const uncertain = submission.pending && !submission.submitting;
  const canSaveRevision = latestRevision === item.revision || uncertain;
  const reopen = latestVersion && (() => guard(() => edit(latestVersion)));
  const showReopen = latestRevision > item.revision && !busy && !uncertain &&
    (!editorMode.automatic || inDetails || dirty);
  async function submit() {
    if (
      !item ||
      !actorId ||
      busy ||
      missingBinding.length ||
      invalidSteps ||
      invalidSource ||
      !canSaveRevision ||
      !d.goals.length
    )
      return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await submission.run(
        {
          flowId: item.flowId,
          expectedRevision: item.revision,
          definition: d,
        },
        async (key, signal, snapshot) => {
          const saved = await api<{ data: Version }>(path, 'POST', snapshot, key, signal);
          return signal.aborted ? undefined : saved;
        },
      );
      if (!result) return;
      await versions.refetch();
      setPeek(false);
      setDirty(false);
      setDiscard(undefined);
      previous.current = undefined;
      setSavedEntry(savedVersionKey(result.data));
      setChoice(result.data.definition.kind);
      setNotice(
        copy('Entwurf gespeichert', 'Draft saved') +
          ' · V' +
          result.data.revision,
      );
      setItem(undefined);
      if (discard?.destination) discard.proceed();
    } catch (e) {
      setError(e);
      // Refresh only the revision list. The local form remains intact until
      // the user explicitly confirms opening the newer revision.
      if (item.revision > 0 && e instanceof ApiClientError && e.status === 409) {
        await versions.refetch();
      }
    } finally {
      setBusy(false);
    }
  }
  function mappingIssueMessage(field: string) {
    const issue = report?.issues.find((item) => item.field === field);
    return issue ? messages[issue.code] ?? issue.code : undefined;
  }
  const editor = (
    <section
      id='f7'
      className={(kind === 'automation' ? '' : 'ai') + (peek ? ' view8' : '')}
      data-page8='flow'
      data-flow-editor={workspace || undefined}
    >
      {cap}
      <ShellDraft.Consumer data-office-cluster='dialog'>
        {(Guard) => Guard && <Guard
          data-office-cluster='dialog'
          dirty={Boolean(dirty || pendingText || pendingOffer || planning || unsavedDraft || uncertain)}
          busy={busy || uncertain || !!discard}
          approved={approved}
        />}
      </ShellDraft.Consumer>
      {uncertain && !discard && (
        <p role='alert'>{fieldText('flowSaveUnknown')}</p>
      )}
      <div className='office-island office-settings flow-mode-toolbar flex flex-wrap justify-center gap-2'>
        {returnButton}
        <OfficeEditorMode workspace={workspace} automatic={editorMode.automatic} show={(next)=>{fromProjectReview.current=false;setDetailFor(undefined);editorMode.show(next)}} />
        {showReopen && (
          <Button type='button' className='h-auto min-h-11 max-w-full whitespace-normal' variant='outline' onClick={reopen}>
            {copy('Neuere Fassung öffnen', 'Open newer revision')} · V{latestRevision}
          </Button>
        )}
      </div>
      <div className='tabs7' role='group' aria-label={copy('Bearbeitungsschritte', 'Editing stages')} data-r9-part='tabs' style={editorMode.automatic ? { display: 'none' } : undefined}>
        {stageLabels.map((label, i) => {
          const Icon = stageIcons[i] ?? Settings2;
          return (
            <Button variant='ghost' type='button' data-office-action=''
              key={label}
              data-f7='tab'
              data-v={i}
              data-r9-control='F7.tab'
              aria-pressed={i === stage}
              onClick={() => openManualStage(i, false)}
            >
              <Icon />
              <span>{label}</span>
            </Button>
          );
        })}
      </div>
      {inDetails && <div className='office-island office-settings flow-mode-toolbar flex flex-wrap items-center justify-center gap-2' onPointerMove={officeHover}>
        <GuideStar aria-hidden='true'/><strong>{copy('Entwickleragent','Developer agent')} · {stageLabels[stage]}</strong>
        <Button type='button' variant='outline' onClick={() => {
          const opener = fromProjectReview.current ? projectReviewEdit.current : null;
          fromProjectReview.current = false;
          setDetailFor(undefined);
          requestAnimationFrame(() => {
            if (opener?.isConnected && !opener.disabled) opener.focus();
            else document.querySelector<HTMLElement>('.guide-conversation h2')?.focus();
          });
        }}>{copy('Zurück zum Gespräch','Back to conversation')}</Button>
      </div>}
      <div className='workspace7' style={editorMode.automatic && !inDetails ? { display: 'none' } : undefined}>
        <section id='sheet7' aria-labelledby='flow-reading-title' data-r9-part='body' onFocusCapture={(event) => editorMode.remember(event.target)}>
          <h2 id='flow-reading-title' ref={readingHeading} tabIndex={workspace ? -1 : undefined}>
            {stage === 0
              ? 'Start & Quellen'
              : stage === 1
                ? 'Was passiert der Reihe nach?'
                : stage === 2
                  ? 'Welches Ergebnis brauchst du?'
                  : stageLabels[stage]}
          </h2>
          <div className='explain9'>
            {
              [
                'Auslöser, Startorte und lesbare Quellen für diesen Ablauf.',
                'Reihenfolge und Zugriffe je Schritt festlegen.',
                'Nur gewählte Ziele erhalten Daten. Schreiben und Lesen sind getrennt.',
                'Mit Musterdaten prüfen. Es entsteht keine externe Wirkung.',
                'Gespeicherte Fassungen dieses Ablaufs.',
              ][stage]
            }
          </div>
          {peek && stage !== 0 && <OfferReminderPreview d={d} language={language} data-office-cluster='info' />}
          <div hidden={stage !== 0}>
            <OfficeSource
              key={`${item.flowId}:${item.revision}`}
              onOfferPending={(pending) => setOfferEntry(pending ? { flowId: item.flowId, revision: item.revision } : undefined)}
              d={d}
              patch={patch}
              tables={tables.data ?? []}
              custom={custom.permitted}
            />
            {invalidSource && (
              <p role='alert'>{offerIssue ? officeOfferText(language)(offerIssue) : 'Name, Auslöser, Uhrzeit und Wartezeit prüfen.'}</p>
            )}
          </div>
          {stage === 3 && (
            <OfficeSample
              key={JSON.stringify([
                d,
                Object.entries(examples.data ?? {}).filter(([k]) =>
                  k.startsWith('office.r14.' + d.profileId + '.'),
                ),
              ])}
              d={d}
              values={examples.data ?? {}}
              problem={invalidSteps || (invalidSource ? 'Quelle prüfen.' : '')}
              probes={() => setProbes(true)}
            />
          )}
          {stage === 3 && !dirty && !item.archived && item.revision > 0 && (
            <div className='office-island office-settings r14-trial'>
              <Disclosure>
                <CollapsibleTrigger>Serverprobe · V{item.revision}</CollapsibleTrigger><CollapsibleContent keepMounted>
                <OfficeTrial version={item} expanded />
              </CollapsibleContent></Disclosure>
            </div>
          )}
          {stage === 2 && <OfficeOutputs d={d} agents={agents} slots={slots} patch={patch} />}
          {stage === 1 ? (
            <OfficeSteps
              grants={profileSkills(d.profileId,examples.data??{},slots)}
              d={d}
              agents={agents}
              slots={slots}
              update={(steps) => patch({ steps })}
            />
          ) : invalidSteps ? (
            <Button variant='ghost' data-office-action='' type='button' onClick={() => setStage(1)}>
              {invalidSteps}
            </Button>
          ) : null}
          <div className='office-island office-settings r14-fields'>
            <FeedbackForm
              id='r14-flow'
              onInvalidCapture={() => setStage(0)}
              className='space-y-4'
              submitting={busy}
              error={uncertain ? undefined : error}
              onSubmit={async (e) => {
                e.preventDefault();
                if(!inDetails) await submit();
              }}
            >
              <div hidden={stage !== 0} className='r14-inputs'>
                {' '}
                <Field>
                  <FieldLabel htmlFor='flow-profile'>
                    {copy('Fachprofil', 'Work profile')}
                  </FieldLabel>
                  <div className='flex flex-wrap gap-2'>
                    {[...profiles].map(([id, name]) => (
                      <Button
                        type='button'
                        key={id}
                        variant={id === d.profileId ? 'default' : 'outline'}
                        disabled={item.revision > 0 && id !== d.profileId}
                        onClick={() => chooseDraftProfile({ id, name })}
                      >
                        {name}
                      </Button>
                    ))}
                    {!workspace && <Button
                      type='button'
                      variant='secondary'
                      disabled={item.revision > 0}
                      onClick={() => chooseDraftProfile()}
                    >
                      {copy('Neues Profil', 'New profile')}
                    </Button>}
                  </div>
                  <ValidatedInput
                    id='flow-profile'
                    mandatory
                    maxLength={140}
                    readOnly={profiles.has(d.profileId)}
                    value={d.profileName}
                    onChange={(e) => patch({ profileName: e.target.value })}
                  />
                </Field>
                <Field>
                  <OfficeSelect
                    label={copy('Modul', 'Module')}
                    clearable={false} placeholder={copy('Ohne Modul', 'Unassigned')}
                    options={moduleOptions(copy)}
                    value={d.moduleKey ?? ''}
                    onChange={(next) => patch({ moduleKey: moduleOptions(copy).find((option) => option.id === next)?.id ?? 'general' })}
                  />
                </Field>
                <Field>
                  <Button type='button' variant={d.isTemplate ? 'secondary' : 'outline'}
                    aria-pressed={!!d.isTemplate} onClick={() => patch({ isTemplate: !d.isTemplate })}>
                    {d.isTemplate ? copy('Als Vorlage markiert', 'Marked as template') : copy('Als Vorlage markieren', 'Mark as template')}
                  </Button>
                </Field>
                {d.kind !== 'chat' && d.goals.includes('O3') && (
                  <Field>
                    <OfficeSelect
                      label='Fähigkeit für die lokale PDF-Probe'
                      placeholder='Keine PDF-Ablage'
                      value={d.documentSkill ?? ''}
                      options={[
                        d.kind === 'workflow'
                          ? {
                              id: 'order',
                              name: 'Bestellpositionen und Firma prüfen',
                            }
                          : {
                              id: 'invoice',
                              name: 'Rechnung prüfen und zuordnen',
                            },
                      ]}
                      onChange={(id) =>
                        patch({
                          documentSkill:
                            id === 'invoice' || id === 'order' ? id : undefined,
                        })
                      }
                      aria-describedby={skillHintId}
                    />
                    <small id={skillHintId}>
                      Nur Textbelege mit Firmen-ID. Ablage nach Freigabe, ohne
                      Versand.
                    </small>
                  </Field>
                )}
                {d.kind === 'workflow' &&
                  !d.steps?.some((step) => step.type === 'Agent') && (
                    <OfficeSelect
                      label='Fachagent'
                      placeholder='Ohne Fachagent'
                      value={d.agentSlot ?? d.agent ?? ''}
                      options={[
                        ...[...slots].map(([id, name]) => ({
                          id,
                          name: `${name} · ${id}`,
                        })),
                        ...agents
                          .filter((name) => ![...slots.values()].includes(name))
                          .map((name) => ({ id: name, name })),
                      ]}
                      onChange={(id) =>
                        patch({
                          agent: slots.get(id) ?? id,
                          agentSlot: slots.has(id) ? id : undefined,
                        })
                      }
                    />
                  )}
              </div>
              <div hidden={stage !== 1} className='r14-inputs'>
                <Field>
                  <FieldLabel htmlFor='flow-steps'>
                    {copy('Schritte und Anweisungen', 'Steps and instructions')}
                  </FieldLabel>
                  <Textarea
                    id='flow-steps'
                    maxLength={8000}
                    value={d.instructions}
                    onChange={(e) => patch({ instructions: e.target.value })}
                  />
                </Field>
                {stage === 1 && checkSettings && (
                  <ProjectReviewSetting
                    text={phrase}
                    required={checkSettings.requireReleaseDate}
                    disabled={busy || uncertain}
                    inputId={releaseDateId}
                    onChange={(requireReleaseDate) => {
                      if (d.businessCheck?.id === 'demometal-project')
                        patch({ businessCheck: { ...d.businessCheck, requireReleaseDate } });
                    }}
                  />
                )}
                <div id="office-flow-rules" tabIndex={-1}><FlowRules
                  language={i18n.language}
                  rules={custom.data?.model?.rules ?? []}
                  ids={d.ruleIds}
                  select={(ids) => patch({ruleIds:ids.length ? ids : undefined,ruleStamp:undefined})}
                /></div>
              </div>
              <div hidden={stage !== 2} className='r14-inputs'>
                {d.mapping.length > 0 && (
                  <h3 className='font-semibold'>{copy('Feldzuordnung', 'Column mapping')}</h3>
                )}
                {d.mapping.map((mapping, i) => (
                  <FlowMappingRow
                    key={d.profileId + ':' + rowKeys[i]}
                    row={mapping}
                    index={i}
                    menu={menu}
                    tables={tables.data ?? []}
                    copy={copy}
                    waiting={tables.isPending}
                    disabled={busy || uncertain || tables.isError}
                    issues={report?.input === d ? {
                      source: mappingIssueMessage('source' + i),
                      table: mappingIssueMessage('table' + i),
                      field: mappingIssueMessage('field' + i),
                    } : undefined}
                    update={(change) =>
                      patch({
                        mapping: d.mapping.map((m, k) =>
                          i === k ? { ...m, ...change } : m,
                        ),
                      })
                    }
                  />
                ))}
                {d.mapping.length > 0 && (
                  <div className='flex flex-wrap gap-2' data-office-region='actions'>
                    <Button
                      type='button'
                      variant='outline'
                      data-control-id='map'
                      disabled={busy || uncertain || d.mapping.length >= 100}
                      onClick={() =>
                        patch({
                          mapping: [
                            ...d.mapping,
                            { source: '', table: '', field: '' },
                          ],
                        })
                      }
                    >
                      {copy('Zuordnung ergänzen', 'Add mapping')}
                    </Button>
                    {d.mapping.length > 1 && (
                      <Button
                        type='button'
                        variant='ghost'
                        disabled={busy || uncertain}
                        onClick={() =>
                          patch({ mapping: d.mapping.slice(0, -1) })
                        }
                      >
                        {copy('Letzte entfernen', 'Remove last')}
                      </Button>
                    )}
                  </div>
                )}
                <p className='text-sm text-muted-foreground'>
                  {copy(
                    'Nur Entwurf. Es werden keine Aktionen ausgelöst oder Nachrichten versendet.',
                    'Draft only. No actions run and no messages are sent.',
                  )}
                </p>
                {tables.isError && d.mapping.length > 0 && (
                  <div className='grid min-w-0 gap-2 rounded-lg border border-border bg-muted/40 p-3'>
                    <p role='alert' className='wrap-anywhere'>{copy('Die Feldrechte konnten nicht geladen werden.', 'Field permissions could not be loaded.')}</p>
                    <Button type='button' variant='outline' className='min-h-11 justify-self-start' onClick={() => void tables.refetch()}>
                      {copy('Feldrechte erneut laden', 'Reload permissions')}
                    </Button>
                  </div>
                )}
              </div>
              <div hidden={stage !== 3} className='r14-inputs'>
                {stage === 3 && checkSettings && (
                  <ProjectReviewSetting
                    text={phrase}
                    required={checkSettings.requireReleaseDate}
                  />
                )}
                <Button
                  type='button'
                  onClick={() => void audit()}
                  disabled={
                    busy || !d.goals.length || !!invalidSteps || invalidSource
                  }
                >
                  Entwurf prüfen
                </Button>
                {report?.input === d && (
                  <div
                    role='status'
                    className='space-y-2 rounded-xl bg-muted p-3'
                  >
                    <h3 className='font-semibold'>
                      {copy('Entwurfsprüfung', 'Draft checks')}
                    </h3>
                    {report.issues.length === 0 && (
                      <p>
                        {copy(
                          'Keine Hinweise aus der Feldprüfung. Keine Aktivierung.',
                          'No field warnings. Not activated.',
                        )}
                      </p>
                    )}
                    {report.issues.map((issue) => (
                      <Button
                        type='button'
                        className='h-auto w-full justify-start whitespace-normal text-start'
                        variant='outline'
                        key={issue.field + issue.code}
                        onClick={() => {
                          setStage(
                            issue.field === 'flow-steps'
                              ? 1
                              : issue.field === 'readTables' ||
                                  issue.field.startsWith('flow-')
                                ? 0
                                : 2,
                          );
                          requestAnimationFrame(() => {
                            const field = document.getElementById(issue.field);
                            const section = field?.closest('[data-slot=collapsible]');
                            if (section) expandSection(section,true);
                            const mapping = /^(source|table|field)(\d+)$/u.exec(issue.field);
                            if (field && !field.matches(':disabled,[aria-disabled=true]')) field.focus();
                            else if (mapping) document.getElementById('mapping-row-' + mapping[2])?.focus();
                            else readingHeading.current?.focus();
                          });
                        }}
                      >
                        {messages[issue.code] ?? issue.code}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <div hidden={stage !== 4} className='r14-inputs'>
                {stage === 4 &&
                  !dirty &&
                  itemVersions
                    .filter((v) => v.revision === item.revision)
                    .map((v) => (
                      <OfficeState
                        others={history}
                        key={v.flowId + ':' + v.sequence}
                        version={v}
                        versionPage
                        refresh={() => versions.refetch()}
                      />
                    ))}
                {stage === 4 &&
                  !dirty &&
                  itemVersions
                    .filter((v) => v.active && v.revision !== item.revision)
                    .map((v) => (
                      <div key={v.revision}>
                        <p>Weiter aktiv · V{v.revision}</p>
                        <OfficeState
                          others={history}
                          version={v}
                          refresh={() => versions.refetch()}
                        />
                        <OfficeTrial version={v} />
                      </div>
                    ))}
                {!item.revision && <p>Noch keine gespeicherte Version.</p>}
                {itemVersions.map((v) => (
                    <Button
                      type='button'
                      key={v.revision}
                      variant='outline'
                      data-control-id='restore'
                      data-f7='restore'
                      data-r9-control='F7.restore'
                      data-v={v.revision}
                      onClick={() =>
                        guard(() =>
                          edit(v, v.revision === latestRevision ? undefined : 'restore'),
                        )
                      }
                    >
                      Stand öffnen · V{v.revision} · {v.definition.name}
                    </Button>
                  ))}
              </div>
            </FeedbackForm>
          </div>
        </section>
        <aside className='rail7' id='flow-preview' aria-labelledby='flow-preview-title' data-r9-part='side'>
          <div className='sideTitle8'>
            <span className='mark8'>
              <FlowIcon />
            </span>
            <div>
              <small>Schritt {stage + 1} von 5</small>
              <h2 id='flow-preview-title' ref={previewHeading} tabIndex={workspace ? -1 : undefined}>{stageLabels[stage]}</h2>
            </div>
          </div>
          <div className='detail7'>
            <span>Quelle</span>
            <b>
              {' '}
              {d.event ||
                (
                  {
                    manual: 'Manuell',
                    event: 'Ereignis',
                    both: 'Beides',
                    dialog: 'Dialog',
                  } as Record<string, string>
                )[d.start]}
            </b>
          </div>
          <div className='detail7'>
            <span>Fachprofil</span>
            <b>{d.profileName || 'Noch offen'}</b>
          </div>
          {d.agent && (
            <div className='detail7'>
              <span>Fachagent</span>
              <b>{d.agent}</b>
            </div>
          )}
          <div className='detail7'>
            <span>Ergebnis</span>
            <b>
              {d.goals.map((g) => goals[Number(g.slice(1)) - 1]).join(', ') ||
                'Noch offen'}
            </b>
          </div>
          {d.steps?.map((step, i) => (
            <div key={step.id} className='detail7'>
              <span>
                {i + 1} · {step.type}
              </span>
              <b>
                {step.type === 'Agent'
                  ? step.agent
                  : step.type === 'Warten'
                    ? step.days + ' Tage'
                    : step.instruction}
              </b>
            </div>
          ))}
          {shown.map((m, i) => (
            <div className='detail7' key={rowKeys[i]}>
              <span>{m.source || copy('Quelle wählen', 'Choose source')}</span>
              <b>
                {m.table && m.field
                  ? m.table + '.' + m.field
                  : copy('Ziel wählen', 'Choose target')}
              </b>
            </div>
          ))}
          <EditorContext allowedAreas={allowedAreas} profileId={d.profileId} />
          {original && <Example source={original} />}
        </aside>
      </div>
      <section
        aria-label={copy('Automatische Entwurfsbearbeitung', 'Assisted draft editing')}
        style={editorMode.automatic && !inDetails ? undefined : { display: 'none' }}
        onChangeCapture={e=>{
          const input=e.target;
          if(input instanceof HTMLElement && input.matches('.guide-name input,.guide-library textarea,#guide-search'))
            setPendingText(true);
        }}
        className='office-island office-settings profile-desk guided-office' onPointerMove={officeHover}
      >
        <PlanTarget.Provider value={{host:tracker,track:setPlanning,record}}>
        <OfficeCountryDialog
          direct={workspace}
          navigation={navigation}
          blueprint={blueprint}
          key={JSON.stringify([draftIdentity,actorId])}
          version={item}
          goals={goals}
          details={(index)=>{fromProjectReview.current=false;setPeek(false);setStage(index);setDetailFor(guideKey);requestAnimationFrame(()=>{const panel=document.getElementById('sheet7');if(panel){panel.scrollTop=0;panel.querySelector<HTMLElement>('button:not(:disabled),input:not(:disabled)')?.focus({preventScroll:true})}})}}
          focusStage={(i)=>{if(!inDetails)setStage(i)}}
          rules={custom.data?.model?.rules}
          apply={applyDefinition}
          checkDraft={dirty && !busy && !uncertain && !invalidSteps && !invalidSource && latestRevision===item.revision && !missingBinding.length && d.goals.length>0 && (!blueprint || !!d.steps?.length) ? {
            checked: report?.input===d,
            findings: report?.input===d ? report.issues.length : 0,
            findingsDetails:report?.input===d ? report.issues.map(issue=>messages[issue.code]??issue.code) : [],
            failed:!!error,
            audit:()=>void audit(),
            save:()=>{if(report?.input===d&&!report.issues.length)void submit()},
          }:undefined}
          manual={(index,target)=>{setPeek(false);setStage(index);editorMode.show(false,()=>target==='rules'?(document.querySelector<HTMLElement>('#office-flow-rules [role=checkbox]')??document.getElementById('office-flow-rules'))?.focus():document.querySelectorAll<HTMLElement>('#f7 [data-f7=tab]')[index]?.focus());}}
          locked={busy || uncertain}
          owner={actorId}
          dirty={dirty || busy}
          latestRevision={latestRevision}
          reopen={showReopen ? undefined : reopen}
          refresh={() => void versions.refetch()}
        />
        </PlanTarget.Provider>
        <Button type='button' variant='ghost' className='office-jump' onClick={()=>document.querySelector<HTMLElement>('.guided-office .guide-timeline [aria-current=step]')?.focus()}><Route/>{copy('Zum aktuellen Bereich','Current section')} · {stageLabels[stage]}<ChevronRight/></Button>
        <aside className='guide-timeline'>
          <div className='guide-heading'>
            <Route aria-hidden='true'/>
            <h2>{d.kind==='workflow'?'Workflow':d.kind==='chat'?copy('Fachchat','Chat'):copy('Ablauf', 'Flow')}{item.revision ? ' · V'+item.revision:''}</h2>
            <span>{activeVersion ? copy('Aktiv', 'Active') + ' · V' + activeVersion.revision : copy('Inaktiv', 'Inactive')}</span>
          </div>
          {workspace && <div className='developer-log' ref={feed} role='log' aria-label={copy('Entwicklungsverlauf','Design history')} tabIndex={0}>
            {events.map(({id,label,value})=><div key={id}><Check aria-hidden='true'/><span><b>{label}</b> {value}</span></div>)}
            <div className="current-action"><GuideStar aria-hidden='true'/><b>{busy ? copy('Anfrage wird bearbeitet','Processing request') : planning ? copy('Schritte in Vorbereitung','Preparing steps') : reviewed ? copy('Prüfung abgeschlossen','Review complete') : report?.input===d ? copy('Befunde prüfen','Review findings') : copy('Deine Auswahl','Your choice')+' · '+stageLabels[stage]}</b></div>
          </div>}
          {checkSettings && (
            <ProjectReviewSetting
              text={phrase}
              required={checkSettings.requireReleaseDate}
              disabled={planning || busy || uncertain}
              editRef={projectReviewEdit}
              onEdit={() => {
                fromProjectReview.current = true;
                setPeek(false);
                setStage(1);
                setDetailFor(guideKey);
                requestAnimationFrame(() =>
                  document.getElementById(releaseDateId)?.focus(),
                );
              }}
            />
          )}
          {!workspace && d.name && <h3 className='guide-flow-name'>{d.name}</h3>}
          <ol>
            {stageLabels.map((label, index) => {
              const Icon = stageIcons[index] ?? Settings2;
              const detail = [
                [d.start==='dialog'?copy('Im Gespräch','In conversation'):d.start==='manual'?copy('Manuell','Manual'):d.event,d.sourceSettings?.origin].filter(Boolean).join(' · '),
                d.instructions || (blueprint?copy('Vorlage zur Prüfung','Template for review'):copy('Auftrag offen','Task pending')),
                d.goals.map((goal) => goals[Number(goal.slice(1)) - 1]).join(', ') || copy('Ziel auswählen','Choose output'),
                report?.input === d ? (reviewed ? copy('Ohne Befund','No findings') : copy('Befunde', 'Findings') + ' · ' + report.issues.length) : copy('Gesamtprüfung offen', 'Full review pending'),
                dirty ? copy('Änderungen ungesichert','Unsaved changes') : item.revision ? 'V' + item.revision : copy('Ungesichert', 'Unsaved'),
              ][index];
              return (
                <li key={label} data-ready={complete[index]} data-next={!complete[index]}>
                  <Button type='button' variant='ghost' className='desk-row' disabled={planning} aria-current={index === stage ? 'step' : undefined}
                    onClick={() => {
                      if(workspace){
                        guide(index);
                        if(index===3&&!invalidSource&&!invalidSteps&&d.goals.length)void audit();
                        return;
                      }
                      setPeek(false);
                      setStage(index);
                      editorMode.show(false,()=>document.querySelectorAll<HTMLElement>('#f7 [data-f7=tab]')[index]?.focus());
                    }}>
                    <span className='desk-node' data-current={stage===index}>{complete[index]?<Check aria-hidden='true'/>:<Icon aria-hidden='true' />}</span>
                    <span><b>{label}</b>
                      {complete[index]&&<span className="sr-only">{index<3?copy('Vorbereitet','Prepared'):copy('Abgeschlossen','Completed')}</span>}
                      <small className='guide-detail'>{index===1 && d.steps?.length ? d.steps.length+' '+(d.steps.length===1?copy('Baustein','step'):copy('Bausteine','steps')):detail}</small></span>
                    <ChevronRight aria-hidden='true' />
                  </Button>
                  {index===1 && <div className="plan-target" ref={setTracker}/>}
                  {index===1 && !!d.steps?.length && <OfficePath key={draftIdentity} steps={d.steps} slots={slots} grants={profileSkills(d.profileId,examples.data??{},slots)} edit={id=>{
                    if(workspace)return guide(1,id);
                    setPeek(false);
                    setStage(1);
                    editorMode.show(false,()=>{
                      const row=Array.from(document.querySelectorAll<HTMLElement>('#f7 [data-step-id]')).find(el=>el.dataset.stepId===id);
                      const trigger=row?.querySelector<HTMLButtonElement>('button[aria-expanded]');
                      if(trigger?.getAttribute('aria-expanded')==='false')trigger.click();
                      trigger?.focus();
                    });
                  }}/>}
                </li>
              );
            })}
          </ol>
          {planning ? <div className="plan-next">
            <GuideStar aria-hidden="true"/>
            <span>{copy('Übernimm den Vorschlag im Gespräch, bevor du den Entwurf prüfst.','Apply the proposal in the conversation before reviewing the draft.')}</span>
          </div> : <div className='guide-audit'>
            <ShieldCheck aria-hidden='true'/>
            <div>
              <b>{reviewed?copy('Entwurf geprüft','Draft reviewed'):copy('Gesamten Entwurf prüfen', 'Review the full draft')}</b>
              <p>{reviewed?copy('Keine offenen Befunde.','No outstanding findings.'):copy('Prüft alle Bausteine ohne Aktivierung.', 'Checks every step without activation.')}</p>
            </div>
            {reviewed && dirty && workspace && !uncertain && latestRevision===item.revision ? <Button type='button' variant='ghost' disabled={busy} onClick={()=>guide(4)}>{copy('Zum Speichern','Go to save')} <ChevronRight aria-hidden='true'/></Button> :
            <Button type='button' variant='ghost' disabled={busy || !d.goals.length || !!invalidSteps || invalidSource || (!!blueprint && !d.steps?.length)} onClick={() => {if(workspace)guide(3);else{setStage(3);editorMode.show(false)}void audit();}}>
              {copy('Zur Prüfung', 'Review')} <ChevronRight aria-hidden='true' />
            </Button>}
          </div>}
        </aside>
      </section>
      {discard && <AlertDialog open onOpenChange={open=>{if(!open&&!busy)setDiscard(undefined)}}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{discard.destination === 'profile' ? copy('Fachprofil wechseln?', 'Switch work profile?') : copy('Bearbeitung verlassen?', 'Leave the editor?')}</AlertDialogTitle>
            <AlertDialogDescription>{uncertain ? fieldText('flowSaveUnknown') : error ? copy('Speichern fehlgeschlagen. Deine Änderungen sind noch da.', 'Save failed. Your changes are still here.') : (pendingText || pendingOffer) && !planning ? copy('Noch nicht übernommene Eingaben gehen beim Verlassen verloren.', 'Leaving discards unapplied input.') : planning ? copy('Die vorbereiteten Schritte sind noch nicht übernommen. Beim Verlassen geht der Vorschlag verloren.', 'Leaving discards the unapplied proposal.') : copy('Deine Änderungen sind noch nicht gespeichert.', 'Your changes are not saved yet.')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-f7='no' disabled={busy}>{copy('Abbrechen','Cancel')}</AlertDialogCancel>
            <Button type='button' variant='outline' data-f7='yes' disabled={busy||uncertain} onClick={()=>{setDiscard(undefined);discard.proceed()}}>{copy('Verwerfen','Discard')}</Button>
            {canSaveRevision && !planning && !pendingText && !pendingOffer && (dirty || (discard.destination && !item.revision)) && (!blueprint || !!d.steps?.length) && <Button type='button' data-control-id='keep' disabled={busy||!!invalidSteps||invalidSource||!!missingBinding.length||!d.goals.length||!canSaveRevision} onClick={()=>void submit()}>{copy('Entwurf speichern','Save draft')}</Button>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>}
      <div className='bottom7' data-r9-part='foot'
        style={editorMode.automatic ? { display: 'none' } : undefined}>
        {!discard && (
          <div className='bar7'>
            <p role='status'>
              {!d.goals.length
                ? 'Ergebnis wählen'
                : error
                  ? 'Speichern oder Prüfung fehlgeschlagen'
                  : dirty
                    ? 'Ungesicherte Änderungen'
                    : 'Persönlicher Entwurf'}
            </p>
            <Button variant='ghost' data-office-action=''
              type='button'
              className='peek8'
              data-f7='peek'
              aria-expanded={peek}
              aria-controls='flow-preview'
              onClick={(event) => {
                setPeek(!peek);
                if (!workspace) return;
                if (peek) event.currentTarget.focus();
                else moveToReading(previewHeading.current, true);
              }}
            >
              <Eye />
              <span>{peek ? 'Zurück' : 'Vorschau'}</span>
            </Button>
            <Button variant='ghost' data-office-action=''
              type='button'
              className='cancel-editor'
              onClick={() => guard(leave)}
              disabled={busy}
            >
              <X />
              <span>Abbrechen</span>
            </Button>
            <Button variant='ghost' data-office-action=''
              type='submit'
              form='r14-flow'
              data-f7='save'
              aria-label='Entwurf speichern'
              disabled={
                missingBinding.length > 0 ||
                busy ||
                !d.goals.length ||
                !!invalidSteps ||
                invalidSource ||
                !canSaveRevision
              }
            >
              <Save />
              <span>Version sichern</span>
            </Button>
            {stage < 4 && (
              <Button variant='ghost' type='button' data-office-action=''
                className='hot'
                data-f7='next'
                onClick={() => openManualStage(stage + 1, true)}
              >
                <ChevronRight />
                <span>
                  {
                    [
                      'Schritte festlegen',
                      'Ergebnis wählen',
                      'Testen',
                      'Versionen',
                    ][stage]
                  }
                </span>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
  return <>{savedLibrary}{editor}</>;
}
