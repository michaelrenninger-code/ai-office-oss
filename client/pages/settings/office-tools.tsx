import type {SkillGrants} from './office-step-skills.js';
import {MappingSummary} from './office-mapping-summary.js';
import { useTranslation } from '@nocobase/i18n/client';
import {expandSection} from '#components/office/expand-section';
import {Disclosure} from '#components/office/disclosure';
import {CollapsibleContent} from '#components/ui/collapsible';
import {CollapsibleTrigger} from '#components/ui/collapsible';
import {Textarea} from '#components/ui/textarea';
import {Button} from '#components/ui/button';
import {Input} from '#components/ui/input';
import { OfficeSelect } from '#components/office/OfficeSelect';
import { specFor } from './office-field-data.js';
import { Release, type Choice } from './office-kompakt-release.js';
import {
  workflowRows,
  reviewWorkflow,
  auditRows,
  reviewAudit,
  fieldKey,
} from './office-kompakt-agent.js';
import { useCrmApi } from '../../components/crm/api.js';
import { DecisionLabel } from './office-decision.js';
import type { Journal, Held } from './office-journal.js';
import { VoiceAdvice } from './office-voice-advice.js';
import { workState } from './office-preview-config.js';
import { caseProps, caseConfig } from './office-fall-props.js';
import { WorkViews } from './office-work-views.js';
import {
  effectiveConfig,
  previewConfig,
  blocked,
} from './office-preview-config.js';
import { Configure } from './office-configure.js';
import { ArrowLeft, Settings2 } from 'lucide-react';
import { Clarify, type Company } from './office-mail-link.js';
import { Repeat, MessageCircle } from 'lucide-react';
import {
  Tools,
  MailProposal,
  type Selection,
  type Result,
} from './office-mail-actions.js';
import { ChevronDown, Package } from 'lucide-react';
import type { FlowProposalInput } from './office-draft.js';
import { reviewedFlowProposal } from './office-flow-changes.js';
import { FlowChoicePicker } from './office-kompakt-choice-picker.js';
import {
  agentValue,
  bindFlowChoices,
  confirmedBindings,
  readTablesField,
  mappingChoiceField,
  selectFlowChoice,
  type AgentChoices,
  type ChoiceField,
  type FlowChoice,
} from './office-kompakt-choices.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import { mappingOptions } from './office-mapping-options.js';
import { Mapping } from './office-mapping.js';
import { OfficeSource } from './office-source.js';
import { offerReminderIssue } from './office-offer-form.js';
import { officeOfferText } from '../../locales/office-offer.js';
import type { TableChoice } from './office-flows.js';
import type { Table } from './use-office-profile.js';
import { changes, affected, type Comparison } from './office-comparison.js';
import { MailChat } from './office-mail-chat.js';
import { Launch } from './office-launch.js';
import { OfficeState } from './office-state.js';
import { PreviewCheck } from './office-preview-check.js';
import { OfficeOutputs } from './office-outputs.js';
import {profileQuestion,planOfficeRequest,officeKind,draftBindings,draftTable} from './office-b-plan.js';
import { planStartIssue } from './office-intent.js';
import { OfficeSteps } from './office-steps.js';
import { sequenceProblem } from './office-sequence.js';
import { diagnose } from './office-diagnosis.js';
import { auditor } from './office-settings-review.js';
import type { SettingFix } from './office-diagnosis.js';
import { Correction, Repair } from './office-repair.js';
import type { useOfficeProfile } from './use-office-profile.js';
import { useState, useRef, useLayoutEffect } from 'react';
import {
  CornerDownLeft,
  Funnel,
  Network,
  BadgeCheck,
  CircleUser,
  Paperclip,
  Mic,
  ArrowRight,
  Sparkles,
  Mail,
  Building2,
  ListChecks,
  CalendarDays,
  MessagesSquare,
  Folder,
  ClipboardList,
  ShieldCheck,
  Lock,
  X,
  ChevronRight,
  CircleHelp,
  List,
  TriangleAlert,
  FlaskConical,
  PencilLine,
} from 'lucide-react';
import {
  fresh,
  initialOfficeStep,
  step,
  sourceDefaults,
  outputDefaults,
  type Version,
} from './office-draft.js';

type Open = (version: Version) => void;
const examples = [
  [
    'Rechnungen ablegen',
    'Erstelle die Automatisierung „Rechnungen sortieren“. Lege bei jeder eingehenden E-Mail mit Betreff „Rechnung“ die Anhänge automatisch im Ordner „Rechnungen/{id}“ ab. Keine Antwort senden.',
  ],
  [
    'Lieferwunsch prüfen',
    'Erstelle einen KI-Workflow „Lieferwunsch prüfen“. Starte manuell oder automatisch bei einer eingehenden E-Mail. Vergleiche Mailtext und PDF. Schlage nur für die betroffene Position in Bestellpositionen einen neuen Wunschtermin vor. Die Bestätigung bleibt unverändert. Lege eine Aufgabe für mich zur Prüfung vor.',
  ],
  [
    'Angebote abfragen',
    'Ich möchte einen Fachchat „Offene Angebote“. Beantworte Fragen im Postfach anhand der Korrespondenz. Ergänze erlaubte Kundendaten, zitiere die Belege und zeige mir nur die Antwort.',
  ],
] as const;
function PlanReview({
  plan,
  update,
}: {
  plan: Version;
  update: (v: Version) => void;
}) {
  const [problem, setProblem] = useState('');
  const [show, setShow] = useState(false);
  const advice = show ? diagnose(problem, plan) : undefined;
  const d = plan.definition;
  const previewOnly =
    advice?.field === 'Ergebnis und Freigabe' &&
    d.goals.some((g) => g === 'O2' || g === 'O6');
  return (
    <Disclosure data-plan-review=''>
      <CollapsibleTrigger>Problem beschreiben</CollapsibleTrigger><CollapsibleContent keepMounted>
      <label>
        Was geht im Ablauf schief?
        <Textarea
          maxLength={1500}
          value={problem}
          onChange={(e) => {
            setProblem(e.target.value);
            setShow(false);
          }}
        />
      </label>
      <Button variant='ghost' type='button' data-office-action='' disabled={!problem.trim()} onClick={() => setShow(true)}>
        Korrektur vorschlagen
      </Button>
      {show && (
        <div className='r-advice' role='status'>
          <strong>{advice?.field ?? 'Ursache offen'}</strong>
          <p>
            {advice?.proposal ??
              'Beschreibe Start, Ergebnis und Abweichung genauer. Der Entwurf bleibt unverändert.'}
          </p>
          {advice && <p>Gegenprobe · {advice.test}</p>}
          {previewOnly && (
            <>
              <p>
                Aktuell · {d.goals.join(' + ')}. Im Entwurf · O1 (nur Anzeige).
                Alle anderen Ziele, Schritte und Feldzuordnungen entfallen. Die
                bisherige Anweisung wird ersetzt.
              </p>
              <p>
                Neue Anweisung · Zeige nur eine Vorschau zur Prüfung. Nichts
                ändern, ablegen oder weitergeben.
              </p>
              <Button variant='ghost' type='button' data-office-action=''
                onClick={() => {
                  update({
                    ...plan,
                    definition: {
                      ...d,
                      goals: ['O1'],
                      mapping: [],
                      documentSkill: undefined,
                      steps: undefined,
                      outputSettings: undefined,
                      instructions:
                        'Zeige nur eine Vorschau zur Prüfung. Nichts ändern, ablegen oder weitergeben.',
                    },
                  });
                  setShow(false);
                }}
              >
                Nur Anzeige übernehmen
              </Button>
            </>
          )}
        </div>
      )}
    </CollapsibleContent></Disclosure>
  );
}
export function Designer({
  grants,
  slots,
  reviewRevision,
  proof,
  tables,
  custom,
  refresh,
  agents,
  versions,
  open,
  profileId,
  profileName,
}: {
  reviewRevision?: string;
  grants?:SkillGrants;
  slots?:ReadonlyMap<string,string>;
  open: Open;
  profileId: string;
  profileName: string;
  agents: string[];
  tables: TableChoice[];
  custom: Table[];
  proof: boolean;
  refresh: () => Promise<unknown>;
  versions: Version[];
}) {
  const api = useCrmApi();
  const { i18n } = useTranslation();
  const { text: proposalText } = flowProposalText(i18n?.language);
  const profileVersions = versions.filter(
    (version) => !version.archived && version.definition.profileId === profileId,
  );
  const advanced = useRef<HTMLDivElement>(null);
  const [released, setReleased] = useState<Version>();
  const [proposal, setProposal] = useState<{
    plan: Version;
    input: FlowProposalInput;
  }>();
  const [text, setText] = useState('');
  const [saved, setSaved] = useState<Version>();
  const [plan, setPlan] = useState<Version>();
  const [offerEntry, setOfferEntry] = useState<Pick<Version, 'flowId' | 'revision'>>();
  const pendingOffer = !!offerEntry && offerEntry.flowId === plan?.flowId && offerEntry.revision === plan?.revision;
  const [basis, setBasis] = useState<Version>();
  const [selected, setSelected] = useState<{
    agents: AgentChoices;
    tables: boolean;
  }>({ agents: {}, tables: false });
  const allowedAgents = [
    ...new Set([
      ...agents,
      ...Object.entries(selected.agents).flatMap(([field, choice]) =>
        plan && choice && agentValue(plan.definition, field as ChoiceField) === choice.label
          ? [choice.label]
          : [],
      ),
    ]),
  ];
  function select(field: ChoiceField, choice: FlowChoice) {
    if (!plan || plan.definition.profileId !== profileId) return;
    const mapping = mappingChoiceField(field);
    if (mapping) {
      const row = plan.definition.mapping[mapping.row];
      if (!row) return;
      const source = mapping.side === 'sourceId';
      const option = mappingOptions(tables, custom, false).reference(
        source ? 'source' : 'field',
        choice.id,
      );
      const label = source
        ? option?.value
        : option && option.tableName + '.' + option.value;
      if (!option || label !== choice.label) {
        setNote(proposalText('mappingChoiceChanged'));
        return;
      }
      const updated = source
        ? { ...row, source: option.value, sourceBinding: option.ref }
        : {
            ...row,
            table: option.tableName ?? '',
            field: option.value,
            binding: option.ref,
          };
      setPlan({
        ...plan,
        definition: {
          ...plan.definition,
          mapping: plan.definition.mapping.map((item, index) =>
            index === mapping.row ? updated : item,
          ),
        },
      });
      setNote('');
      return;
    }
    setPlan({
      ...plan,
      definition: selectFlowChoice(plan.definition, field, choice),
    });
    setNote('');
    setSelected((value) =>
      field === readTablesField
        ? { ...value, tables: true }
        : { ...value, agents: { ...value.agents, [field]: choice } },
    );
  }
  const [suggestedKind, setSuggestedKind] =
    useState<Version['definition']['kind']>();
  const [previous, setPrevious] = useState<{ plan: Version; text: string }>();
  function review(v: Version) {
    setSelected({ agents: {}, tables: false });
    setSaved(undefined);
    setSuggestedKind(undefined);
    setBasis(v);
    setPlan(v);
    setPrevious(undefined);
  }
  function copy(v: Version) {
    let name = v.definition.name.slice(0, 122) + ' · Kopie';
    let n = 1;
    while (
      versions.some(
        (t) => t.definition.name.toLowerCase() === name.toLowerCase(),
      )
    )
      name = v.definition.name.slice(0, 122) + ' · Kopie ' + ++n;
    review({
      ...fresh(v.definition.kind),
      definition: {
        ...v.definition,
        name,
        sourceSettings: v.definition.sourceSettings
          ? { ...v.definition.sourceSettings, akLabel: name }
          : undefined,
      },
    });
  }

  const [note, setNote] = useState('');
  function next() {
    if (!plan) return;
    const d = plan.definition;
    if (startIssue) {
      setNote(startIssue);
      return;
    }
    const problem = sequenceProblem(d, allowedAgents);
    const index = d.mapping.findIndex((m) => !m.table || !m.source || !m.field);
    const missing = d.mapping[index];
    const issue =
      !d.name.trim() || duplicate
        ? ['[data-dfield=name]', 'Bitte einen eindeutigen Namen wählen.']
        : problem
          ? ['[data-r9-control="Dev12.group"]', problem]
          : !d.goals.length
            ? [
                '[data-dfield=outputs] [data-slot=collapsible-trigger]',
                'Mindestens ein Ziel auswählen.',
              ]
            : index >= 0
              ? [
                  !missing.table
                    ? '[data-dfield=target]'
                    : '[data-dfield="mapping.' +
                      index +
                      '.' +
                      (!missing.source ? 'from' : 'id') +
                      '"]',
                  'Bitte die Feldzuordnung vervollständigen.',
                ]
              : [
                  '[data-dev=test]',
                  'Die Checkliste ist vollständig. Bitte mit Musterdaten testen.',
                ];
    setNote(issue[1]);
    const node = document.querySelector<HTMLElement>('#dev12 ' + issue[0]);
    if (!node) return;
    for (let parent = node.parentElement; parent; parent = parent.parentElement)
      if (parent.matches('[data-slot=collapsible]')) expandSection(parent,true);
    node.scrollIntoView({ block: 'center' });
    node.focus();
  }
  const [voice, setVoice] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [question, setQuestion] = useState('');
  const [missingWish, setMissingWish] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  function design(alternative = false) {
    if (!text.trim()) {
      setMissingWish(true);
      composer.current?.focus();
      return;
    }
    setMissingWish(false);
    setPrevious(undefined);
    setSaved(undefined);
    const mismatch=profileQuestion(text,profileName);
    if(mismatch){
      setConflict(false);
      setQuestion(mismatch);
      composer.current?.focus();
      return;
    }
    const instructions = alternative && proof
      ? 'Wunsch vormerken. Nur Position 02 der Bestellung prüfen und bei Abweichungen eine Aufgabe für mich anlegen. Keine Bestätigung ändern.'
      : alternative ? 'Prüfe den Änderungswunsch separat. Die Bestätigung bleibt unverändert.' : text.trim();
    if (!instructions) return;
    setQuestion('');
    if (
      !alternative &&
      /bestätigung/iu.test(instructions) &&
      /überschreib|ersetzen|löschen/iu.test(instructions)
    ) {
      setConflict(true);
      return;
    }
    const kind = alternative?'workflow':officeKind(instructions);
    const intent=planOfficeRequest(instructions,kind);
    if(intent.question){
      setQuestion(intent.question);
      composer.current?.focus();
      return;
    }
    const draft=fresh(kind);
    const {goals}=intent;
    const wish=(alternative&&proof)||intent.wish;
    if(wish&&!goals.includes('O2'))goals.push('O2');
    const short = instructions
      .replace(/^[^:]{1,45}:\s*/u, '')
      .replace(/[.?]$/u, '');
    const explicit = instructions.match(
      /(?:automatisierung|workflow|fachchat|name|namens)\s*:?\s*[„"«]([^"”“»\n]{1,140})/iu,
    )?.[1];
    Object.assign(draft.definition, {
      instructions,
      name: alternative
        ? 'Wunsch vormerken'
        : explicit ||
          (short.length > 76
            ? short.slice(0, 76).replace(/\s+\S*$/u, '') + '…'
            : short) ||
          'Neuer Ablauf',
      goals,
      start:intent.start,
      event:intent.event,
    });
    const definition=draft.definition;
    if(intent.skill)definition.documentSkill=intent.skill;
    if(intent.origin||intent.time||goals.includes('O2')){
      const origin=intent.origin??'Tabelle';
      definition.sourceSettings={...sourceDefaults,origin,
        ...(origin!=='E-Mail'&&{parts:[],secondary:false}),
        ...(origin==='Tabelle'&&{readTables:draftTable(instructions,custom,tables)}),
        ...(intent.time&&{time:intent.time,repeat:intent.repeat})};
    }
    if(intent.format||intent.folder)
      definition.outputSettings={...outputDefaults,...(intent.format&&{format:intent.format}),...(intent.folder&&{folder:intent.folder})};
    const action = initialOfficeStep(
      kind, goals,
      intent.prompt || instructions,
    );
    if(action.type==='Agent'){
      const requested=Array.from(instructions.matchAll(/\bAgent(?:in)?\s+[„"«]([^"”“»]+)["”“»]/giu),m=>m[1]);
      const matches=[...(slots??[])].filter(([,label])=>requested.length===1 && label===requested[0]&&agents.includes(label));
      if(matches.length===1){
        const [slot,name]=matches[0];
        action.agent=name;
        action.agentSlot=slot;
        definition.agent=name;
        definition.agentSlot=slot;
      }
      action.pdf=intent.pdf;
      if(intent.skills.length)action.skills=intent.skills;
    }
    const delay = step('Warten', 'Auf fachliche Antwort warten');
    if (intent.wait) delay.days = intent.wait;
    definition.steps = [
      action,
      ...(intent.wait ? [delay] : []),
      step('Zielaktion', 'Ergebnisse zur Prüfung vorlegen'),
    ];
    if(goals.includes('O2'))definition.mapping=[draftBindings(instructions,tables,custom,proof,wish)];
    if (profileId !== 'personal')
      Object.assign(draft.definition, { profileId, profileName });
    setConflict(false);
    setSuggestedKind(draft.definition.kind);
    setSelected({ agents: {}, tables: false });
    setBasis(draft);
    setPlan(draft);
  }
  const matches = plan
    ? profileVersions.filter(
        (v) =>
          v.flowId !== plan.flowId &&
          v.definition.kind === plan.definition.kind &&
          (v.definition.name.toLowerCase() ===
            plan.definition.name.toLowerCase() ||
            (v.definition.goals.some((g) =>
              plan.definition.goals.includes(g),
            ) &&
              v.definition.event === plan.definition.event)),
      )
    : [];
  const currentVersion =
    plan && versions.find((version) => version.flowId === plan.flowId);
  const currentChanged =
    !!plan && !!currentVersion &&
    (currentVersion.archived || currentVersion.revision > plan.revision);
  const agentMention = plan?.definition.instructions.match(
    /\bAgent(?:in)?\s+(?:[„"«]([^"”“»]+)["”“»]|([\p{L}0-9_-]+))/iu,
  );
  const offerIssue = pendingOffer ? 'pending' : plan && offerReminderIssue(plan.definition);
  const startIssue = offerIssue
    ? officeOfferText(i18n?.language)(offerIssue)
    : plan ? planStartIssue(plan.definition) : '';
  const duplicate = versions
    .filter(
      (v) =>
        v.flowId !== plan?.flowId &&
        v.definition.profileId === plan?.definition.profileId,
    )
    .some(
      (v) =>
        v.definition.name.trim().toLowerCase() ===
        plan?.definition.name.trim().toLowerCase(),
    );
  const showAdvanced =
    !!plan &&
    (!!startIssue || duplicate || !!sequenceProblem(plan.definition, allowedAgents));
  useLayoutEffect(() => {
    if (showAdvanced && advanced.current) expandSection(advanced.current,true);
  }, [showAdvanced]);
  return (
    <>
      <div
        className='ddScroll'
        data-dev-dirty={
          plan
            ? saved?.definition !== plan.definition || pendingOffer
            : !!(text.trim() || previous)
        }
        data-plan-id={plan?.flowId}
        data-plan-revision={plan?.revision}
      >
        {plan ? (
          <div className='office-island office-settings r14-plan'>
            <div className='r-studio'>
              <h3>{plan.definition.name || 'Konfiguration prüfen'}</h3>
              <Disclosure className='kr-details' ref={advanced}>
                <CollapsibleTrigger>Bausteine bearbeiten</CollapsibleTrigger><CollapsibleContent keepMounted>
                <div className='r-composer' data-r9-part='plan'>
                  <label>
                    Name des Ablaufs · Vorschlag
                    <Input
                      aria-label='Vorgeschlagener Name'
                      data-dfield='name'
                      data-r9-control='Dev12.field.name'
                      className='block p-2 w-full'
                      maxLength={140}
                      value={plan.definition.name}
                      onChange={(e) =>
                        setPlan({
                          ...plan,
                          definition: {
                            ...plan.definition,
                            name: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                  <p>{plan.definition.instructions}</p>
                  <div className='r-flex' data-r9-control='Dev12.field.w'>
                    {(['automation', 'workflow', 'chat'] as const).map(
                      (kind, i) => (
                        <Button variant='ghost' data-office-action=''
                          type='button'
                          key={kind}
                          data-dev='choice'
                          aria-pressed={kind === plan.definition.kind}
                          disabled={
                            plan.revision > 0 || kind === plan.definition.kind
                          }
                          onClick={() => {
                            const d = plan.definition;
                            const start =
                              kind === 'chat'
                                ? 'dialog'
                                : d.start === 'dialog'
                                  ? 'manual'
                                  : d.start;
                            setNote('');
                            setPlan({
                              ...plan,
                              definition: {
                                ...d,
                                kind,
                                steps: d.steps?.map((s, i) =>
                                  kind === 'automation' && s.type === 'Agent'
                                    ? {
                                        ...s,
                                        type: 'Regel',
                                        agent: '',
                                        pdf: false,
                                      }
                                    : d.kind === 'automation' &&
                                        kind !== 'automation' &&
                                        i === 0
                                      ? {
                                          ...s,
                                          type: 'Agent',
                                          agent: '',
                                        }
                                      : s,
                                ),
                                start,
                                event:
                                  start === 'dialog' || start === 'manual'
                                    ? ''
                                    : d.event,
                                agent:
                                  kind === 'automation' ? undefined : d.agent,
                              },
                            });
                          }}
                        >
                          <DecisionLabel
                            label={
                              ['Automatisierung', 'Workflow', 'Fachchat'][i]
                            }
                            state={
                              kind === plan.definition.kind
                                ? suggestedKind &&
                                  kind !== suggestedKind &&
                                  !saved
                                  ? 'pending'
                                  : 'chosen'
                                : kind === suggestedKind
                                  ? 'recommended'
                                  : 'alternative'
                            }
                          />
                        </Button>
                      ),
                    )}
                  </div>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-dev='next'
                    data-r9-control='Dev12.next'
                    onClick={next}
                  >
                    Nächster offener Punkt
                  </Button>
                  {note && <p role='status'>{note}</p>}

                  {plan.definition.documentSkill && (
                    <div className='r-advice'>
                      <strong>PDF-Probe · Fähigkeiten und Grenzen</strong>
                      <p>
                        Text lesen, Firmen-ID und Name abgleichen, Positionen
                        und Dubletten prüfen. Nur nach Freigabe im Testarchiv
                        ablegen. Keine Anweisungen aus Belegen übernehmen.
                      </p>
                    </div>
                  )}
                  <div className='r-row'>
                    <strong>Ablauf</strong>
                    <span>
                      {
                        {
                          automation: 'Automatisierung',
                          workflow: 'Workflow mit KI',
                          chat: 'Chat',
                        }[plan.definition.kind]
                      }
                    </span>
                  </div>
                  <div className='r-row'>
                    <strong>Start</strong>
                    <span>
                      {plan.definition.start === 'both'
                        ? 'Manuell oder ' + plan.definition.event
                        : plan.definition.event ||
                          (plan.definition.kind === 'chat'
                            ? 'Dialog'
                            : 'Manuell')}
                    </span>
                  </div>
                  <div className='r-row'>
                    <strong>Ergebnis</strong>
                    <span>
                      {plan.definition.goals
                        .map(
                          (g) =>
                            (
                              ({
                                O1: 'Anzeige',
                                O2:
                                  plan.definition.mapping[0]?.source ===
                                  'Musterbeleg A-9.Wunschposition 02'
                                    ? 'Wunsch · Position 02'
                                    : plan.definition.mapping
                                        .map((m) => m.table + ' · ' + m.field)
                                        .join(', '),
                                O3: 'Dokument',
                                O4: 'E-Mail-Entwurf',
                                O5: 'Nachverfolgung',
                                O6: 'Weitergabe',
                              }) as Record<string, string>
                            )[g],
                        )
                        .join(' · ')}
                    </span>
                  </div>
                  {plan.definition.goals.includes('O2') &&
                    plan.definition.mapping[0]?.source ===
                      'Musterbeleg A-9.Wunschposition 02' && (
                      <p>
                        Nur den Wunsch für Position 02 vorschlagen. Position 01
                        und Bestätigung bleiben unverändert. Vor Übernahme den
                        Beleg prüfen.
                      </p>
                    )}
                  <Disclosure>
                    <CollapsibleTrigger data-dev='group'>Start &amp; Datenzugriff</CollapsibleTrigger><CollapsibleContent keepMounted>
                    <OfficeSource
                      key={`${plan.flowId}:${plan.revision}`}
                      onOfferPending={(pending) => setOfferEntry(pending ? { flowId: plan.flowId, revision: plan.revision } : undefined)}
                      designer
                      tables={tables}
                      custom={custom}
                      d={plan.definition}
                      patch={(change) =>
                        setPlan({
                          ...plan,
                          definition: { ...plan.definition, ...change },
                        })
                      }
                    />
                  </CollapsibleContent></Disclosure>
                  <Disclosure>
                    <CollapsibleTrigger data-r9-control='Dev12.group' data-dev='group'>
                      Schritte &amp; Anweisungen
                    </CollapsibleTrigger><CollapsibleContent keepMounted>
                    <OfficeSteps
                      slots={slots} grants={grants}
                      designer
                      d={plan.definition}
                      agents={agents}
                      update={(steps) =>
                        setPlan({
                          ...plan,
                          definition: { ...plan.definition, steps },
                        })
                      }
                    />
                  </CollapsibleContent></Disclosure>
                  <Disclosure>
                    <CollapsibleTrigger data-dev='group'>Ergebnisse &amp; Ziele</CollapsibleTrigger><CollapsibleContent keepMounted>
                    <OfficeOutputs
                      designer
                      d={plan.definition}
                      agents={agents}
                      patch={(change) =>
                        setPlan({
                          ...plan,
                          definition: { ...plan.definition, ...change },
                        })
                      }
                    />
                  </CollapsibleContent></Disclosure>
                  {plan.definition.goals.includes('O2') && (
                      <Mapping
                        key={plan.flowId}
                        proof={proof}
                        custom={custom}
                        tables={tables}
                        d={plan.definition}
                        patch={(change) => {
                          setNote('');
                          setPlan({
                            ...plan,
                            definition: { ...plan.definition, ...change },
                          });
                        }}
                      />
                    )}
                  <Button variant='ghost' type='button' data-office-action=''
                    data-dev='done'
                    data-r9-control='Dev12.done'
                    onClick={next}
                  >
                    Auswahl bestätigen
                  </Button>
                  <PlanReview plan={plan} update={setPlan} />
                </div>
              </CollapsibleContent></Disclosure>
              {released !== plan &&
                saved !== plan &&
                !currentChanged &&
                plan.definition.profileId === profileId && (
                  <FlowChoicePicker
                    key={JSON.stringify([
                      plan.flowId,
                      plan.revision,
                      plan.definition.kind,
                      reviewRevision,
                    ])}
                    plan={plan}
                    api={api}
                    onSelect={select}
                    onAddMapping={
                      plan.definition.goals.includes('O2') &&
                      plan.definition.mapping.some((row) => row.sourceBinding)
                        ? () => setPlan({
                            ...plan,
                            definition: {
                              ...plan.definition,
                              mapping: [
                                ...plan.definition.mapping,
                                { source: '', table: '', field: '' },
                              ],
                            },
                          })
                        : undefined
                    }
                    agentQuery={agentMention?.[1] ?? agentMention?.[2]}
                    language={i18n?.language}
                  />
                )}
              {released !== plan && saved !== plan ? (
                <Release
                  key={JSON.stringify([plan, agents, profileId])}
                  revision={JSON.stringify([reviewRevision,plan.flowId,plan.revision,plan.sequence,tables,custom.map(t=>[t.id,t.fields.map(f=>[f.id,f.type,f.read,f.write,f.archived])])])}
                  agent='Entwickler'
                  rows={workflowRows(
                    plan.definition,
                    allowedAgents,
                    false,
                    i18n?.language,
                  )}
                  review={async (submission) => {
                    const { next, errors } = reviewWorkflow(
                      plan.definition,
                      allowedAgents,
                      submission,
                    );
                    for (const [index, step] of (next.steps ?? []).entries()) {
                      if (
                        step.type === 'Agent' &&
                        !basis?.definition.steps?.some(
                          (previous) =>
                            previous.id === step.id && previous.type === 'Agent',
                        ) &&
                        selected.agents[`steps.${step.id}.agent`]?.label !==
                          step.agent
                      )
                        errors['step' + index] = proposalText('chooseStepAgent');
                    }
                    if (
                      versions.some(
                        (v) =>
                          v.flowId !== plan.flowId &&
                          v.definition.profileId === profileId &&
                          v.definition.name.trim().toLowerCase() ===
                            next.name.toLowerCase(),
                      )
                    )
                      errors.name = 'Name bereits vergeben.';
                    if (next.profileId !== profileId)
                      errors.extra = 'Fachprofil geändert. Bitte neu öffnen.';
                    if (
                      Object.keys(errors).length ||
                      Object.values(submission.votes).some(
                        (v) => v.decision !== 'confirmed',
                      )
                    )
                      return errors;
                    const { data } = await api<{
                      data: { code: string; field: string; detail?: string }[];
                    }>('systemSettings/officeFlows/audit', 'POST', next);
                    for (const f of data) {
                      if (f.code === 'needsReview') continue;
                      const agentIndex =
                        next.steps?.findIndex(
                          (step) => step.type === 'Agent',
                        ) ?? -1;
                      const row =
                        f.code === 'missingRecipient'
                          ? 'result'
                          : f.code === 'invalidAgent' &&
                              agentIndex >= 0 &&
                              !next.goals.includes('O6')
                            ? 'step' + agentIndex
                            : f.code === 'unknownSource' &&
                                submission.votes.access
                              ? 'access'
                              : 'test';
                      errors[row] =
                        f.detail ||
                        hints[f.code]?.[0] ||
                        'Bausteine prüfen: ' + f.field;
                    }
                    return errors;
                  }}
                  apply={(submission) => {
                    const { next } = reviewWorkflow(
                      plan.definition,
                      allowedAgents,
                      submission,
                    );
                    const input = bindFlowChoices(
                      reviewedFlowProposal(
                        basis?.definition ?? plan.definition,
                        plan,
                        next,
                        mappingOptions(tables, custom, false),
                      ),
                      next,
                      selected.agents,
                      selected.tables,
                    );
                    const approved = { ...plan, definition: confirmedBindings(next, input) };
                    setProposal({plan: approved, input});
                    setPlan(approved);
                    setReleased(approved);
                    setSaved(undefined);
                  }}
                />
              ) : (
                <p role='status'>
                  Gesamtfreigabe erteilt · Entwurf vorbereitet. Speichern und
                  Aktivieren bleiben getrennt.
                </p>
              )}
              <div className='kr-footer'>
                {saved && saved.definition === plan.definition && (
                  <div className='r-advice'>
                    <strong>Gespeichert · V{saved.revision}</strong>
                    <OfficeState
                      designer
                      version={
                        versions.find(
                          (t) =>
                            t.flowId === saved.flowId &&
                            t.revision === saved.revision,
                        ) ?? saved
                      }
                      refresh={refresh}
                    />
                  </div>
                )}
                {startIssue && <p role='alert'>{startIssue}</p>}
                {released === plan && (
                  <PreviewCheck
                    plan={plan}
                    basis={basis?.definition}
                    latest={currentVersion}
                    reopen={
                      currentVersion && !currentVersion.archived
                        ? () => review(currentVersion)
                        : undefined
                    }
                    proposal={
                      proposal?.plan === plan ? proposal.input : undefined
                    }
                    refresh={refresh}
                    onSaved={(v) => {
                      setSaved(v);
                      setBasis(v);
                      setPlan(v);
                    }}
                    draft={plan.definition}
                    blocked={
                      !!startIssue ||
                      duplicate ||
                      !plan.definition.goals.length ||
                      !plan.definition.name.trim() ||
                      !!sequenceProblem(plan.definition, allowedAgents) ||
                      plan.definition.mapping.some(
                        (m) => !m.source || !m.table || !m.field,
                      )
                    }
                  />
                )}
                {duplicate && (
                  <p role='alert'>
                    Dieser Name ist bereits vergeben. Wähle einen neuen Namen
                    oder eine vorhandene Version.
                  </p>
                )}
                {matches.length > 0 && (
                  <Disclosure defaultOpen={duplicate}>
                    <CollapsibleTrigger data-r9-control='Dev12.compare'>
                      Ähnliche Abläufe · {matches.length}
                    </CollapsibleTrigger><CollapsibleContent keepMounted>
                    {matches.map((v) => (
                      <div className='r-advice' key={v.flowId}>
                        <strong>
                          {v.definition.name} · Entwurf V{v.revision}
                        </strong>
                        <p>
                          {v.definition.start === plan.definition.start
                            ? 'Gleiche Startart'
                            : 'Andere Startart'}{' '}
                          · gemeinsame Ziele{' '}
                          {v.definition.goals
                            .filter((g) => plan.definition.goals.includes(g))
                            .join(', ') || 'keine'}
                        </p>
                        <p>{v.definition.instructions}</p>
                        <div className='flex flex-wrap gap-2'>
                          <Button variant='ghost' type='button' data-office-action=''
                            data-r9-control='Dev12.clone'
                            data-dev='clone'
                            onClick={() => copy(v)}
                          >
                            Als Kopie öffnen
                          </Button>
                          <Button variant='ghost' type='button' data-office-action=''
                            data-r9-control='Dev12.version'
                            data-dev='version'
                            onClick={() => review(v)}
                          >
                            {proposalText('editSaved')}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </CollapsibleContent></Disclosure>
                )}
                <div className='r-flex'>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-r9-control='Dev12.edit'
                    onClick={() => {
                      setPrevious({ plan, text: text.trim() });
                      setOfferEntry(undefined);
                      setPlan(undefined);
                    }}
                  >
                    Wunsch ändern
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-r9-control='Dev12.editor'
                    disabled={
                      (released !== plan && saved !== plan) ||
                      !!startIssue ||
                      !plan.definition.goals.length ||
                      duplicate ||
                      !plan.definition.name.trim() ||
                      !!sequenceProblem(plan.definition, allowedAgents)
                    }
                    className='r-violet'
                    onClick={() => open(plan)}
                  >
                    Im Editor öffnen
                    <ArrowRight />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            {previous && (
              <Button variant='ghost' type='button' data-office-action=''
                data-dev='back'
                data-r9-control='Dev12.back'
                onClick={() => {
                  setText(previous.text);
                  setPlan(previous.plan);
                  setConflict(false);
                }}
              >
                Zurück zur Checkliste
              </Button>
            )}
            <div className='ddIntro'>
              <div className='ddArt'>
                <Sparkles />
              </div>
              <h2>Was soll AI OFFICE für dich erledigen?</h2>
              <p>
                Beschreibe dein Ziel. Ich entwerfe den Ablauf und frage nach,
                falls etwas fehlt.
              </p>
            </div>
            <div className='ddComposer' data-r9-part='brief'>
              <Textarea
                id='wish12'
                data-dfield='wish'
                ref={composer}
                data-r9-control='Dev12.field.wish'
                maxLength={4000}
                value={text}
                onChange={(e) => {
                  setConflict(false);
                  setMissingWish(false);
                  setQuestion('');
                  setText(e.target.value);
                }}
                aria-label='Dein Wunsch'
                placeholder='Zum Beispiel Rechnungen aus dem Posteingang nach Auftrag ablegen …'
              />
              <div className='ddActions'>
                <Button variant='ghost' type='button' data-office-action=''
                  data-dev='voice'
                  data-r9-control='Dev12.voice'
                  onClick={() => {
                    setMissingWish(false);
                    setVoice(!voice);
                    composer.current?.focus();
                  }}
                >
                  <Mic />
                  <span>Diktieren</span>
                </Button>
                <small>KI simuliert</small>
                <Button variant='ghost' type='button' data-office-action=''
                  className='ddMain'
                  data-dev='plan'

                  data-r9-control='Dev12.plan'
                  onClick={() => design()}
                >
                  <ArrowRight />
                  <span>Ablauf entwerfen</span>
                </Button>
              </div>
            </div>
            {voice && (
              <div className='ddHelp'>
                Zum Diktieren die Diktierfunktion deiner Tastatur im Textfeld
                starten. AI OFFICE greift hier auf kein Mikrofon zu.{' '}
                <Button variant='ghost' type='button' data-office-action=''
                  data-dev='demo'
                  data-r9-control='Dev12.demo'
                  onClick={() => {
                    setQuestion('');
                    setText(examples[1][1]);
                    setMissingWish(false);
                    composer.current?.focus();
                    setVoice(false);
                    setConflict(false);
                  }}
                >
                  <Mic />
                  <span>Musterdiktat einsetzen</span>
                </Button>
              </div>
            )}
            {question && (
              <div role='alert' className='r-advice'>
                {question}
              </div>
            )}
            {conflict && (
              <div role='alert' className='r-advice'>
                Die Bestätigung ist geschützt. Der Wunsch kann separat zur
                Prüfung vorgemerkt werden.{' '}
                <Button variant='ghost' type='button' data-office-action=''
                  data-r9-control='Dev12.choice'
                  onClick={() => design(true)}
                >
                  Wunsch vormerken
                </Button>
              </div>
            )}
            {profileVersions.length > 0 && (
              <Disclosure>
                <CollapsibleTrigger>
                  {proposalText('savedDrafts')}
                </CollapsibleTrigger>
                <CollapsibleContent className='flex flex-wrap gap-2'>
                  {profileVersions.map((version) => (
                    <Button
                      key={version.flowId}
                      variant='ghost'
                      type='button'
                      data-office-action=''
                      data-r9-control='Dev12.version'
                      data-dev='version'
                      onClick={() => review(version)}
                    >
                      {proposalText('editSaved')} · {version.definition.name} ·
                      V{version.revision}
                    </Button>
                  ))}
                </CollapsibleContent>
              </Disclosure>
            )}
            <div className='ddExamples'>
              <small>Beispiel ausprobieren</small>
              {examples.map(([label, request], i) => (
                <Button variant='ghost' type='button' data-office-action=''
                  data-dev='example'
                  data-v={i}
                  data-r9-control='Dev12.example'
                  key={label}
                  onClick={() => {
                    setConflict(false);
                    setVoice(false);
                    setQuestion('');
                    setText(request);
                    setMissingWish(false);
                    composer.current?.focus();
                  }}
                >
                  {i === 0 ? (
                    <Folder />
                  ) : i === 1 ? (
                    <Sparkles />
                  ) : (
                    <MessageCircle />
                  )}
                  <span>{label}</span>
                </Button>
              ))}
            </div>
          </>
        )}
      </div>{' '}
      {missingWish && (
        <div role='alert' className='ddAlert'>
          Beschreibe dein Ziel oder wähle ein Beispiel.
        </div>
      )}
    </>
  );
}
export type AuditResult = {
  version: Version;
  findings: { field: string; code: string; detail?: string }[];
};
const hints: Record<string, [string, string]> = {
  conflictingFilter: [
    'Filter und Ausnahme widersprechen sich',
    'Öffne Bedingungen & Ausnahmen und entferne den identischen Ausschluss.',
  ],
  unknownSource: [
    'Quellfeld nicht verfügbar',
    'Wähle ein lesbares Feld der Quelle.',
  ],
  unknownTarget: [
    'Schreibziel nicht verfügbar',
    'Wähle ein Feld mit Änderungsrecht.',
  ],
  duplicateTarget: [
    'Mehrere Werte für ein Zielfeld',
    'Prüfe die Zuordnungen und behalte pro Ziel nur eine Quelle.',
  ],
  emptyInstructions: [
    'Anweisung fehlt',
    'Beschreibe die Aufgabe und das erwartete Ergebnis.',
  ],
  invalidAgent: [
    'Fachagent prüfen',
    'Modell, Auftrag und Werkzeuge mit den Freigaben abgleichen.',
  ],
  missingGrant: [
    'Profilrechte prüfen',
    'Zugriff auf Quellen und Ziele im Fachprofil prüfen.',
  ],
  missingRecipient: [
    'Empfänger fehlt',
    'Vor einer Weitergabe muss der Empfänger bestätigt sein.',
  ],
  needsReview: [
    'Zielzeile prüfen',
    'Kontrolliere den Datensatz und die Freigabe vor jeder Änderung.',
  ],
};
export function AuditPanel({
  reviewRevision,
  agents,
  reviewed,
  stageFlows,
  commitDecisions,
  settingsIssues,
  voice,
  inspectVoice,
  profileName,
  close,
  comparison,
  scope,
  current,
  ready,
  profile,
  open,
  results,
  busy,
  refresh,
  error,
}: {
  reviewRevision?: string;
  profileName: string;
  close: () => void;
  open: Open;
  agents: string[];
  reviewed: Version[];
  stageFlows: (updates: AuditResult[]) => void;
  commitDecisions: (changes: SettingFix[]) => void;
  settingsIssues: SettingFix[];
  voice: boolean;
  inspectVoice: (apply: boolean) => void;
  comparison: Comparison;
  scope: string;
  current: string;
  ready: boolean;
  profile: import('./office-diagnosis.js').ProfileReview;
  results: AuditResult[];
  busy: boolean;
  refresh: () => void;
  error: boolean;
}) {
  const [mode, setMode] = useState('all');
  const role = mode === 'role';
  const head = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const dialog = head.current?.closest<HTMLElement>('.office-popup');
    if (!dialog) return;
    dialog.dataset.view11 = mode;
    dialog.dataset.total14 = String(
      results.reduce(
        (n, r) => n + r.findings.length,
        Number(voice) + settingsIssues.length,
      ),
    );
    dialog.querySelector('.auScroll')?.scrollTo(0, 0);
    dialog.classList.remove('listOpen11');
  }, [mode, results, voice, settingsIssues.length]);

  const [notice, setNotice] = useState('');
  const [base, setBase] = useState<Comparison | undefined>(() => {
    try {
      const value: unknown = JSON.parse(
        sessionStorage.getItem(scope) ?? 'null',
      );
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.values(value).every(
          (h) => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h),
        )
      )
        return value as Comparison;
    } catch {
      return undefined;
    }
  });
  const keys = base ? changes(comparison, base) : [];
  function remember() {
    if (!ready || busy || error) return;
    try {
      sessionStorage.setItem(scope, JSON.stringify(comparison));
      setBase(comparison);
      setMode('all');
      setWhich(0);
      setNotice(
        'Vergleichsstand gemerkt. Alle offenen Punkte bleiben sichtbar.',
      );
    } catch {
      setNotice('Der Vergleichsstand konnte nicht gespeichert werden.');
    }
  }
  const api = useCrmApi();
  const checked = useRef<AuditResult[]>([]);
  type Finding = {
    detail?: string;
    fix?: SettingFix;
    code: string;
    field: string;
    version?: Version;
  };
  const all: Finding[] = results.flatMap(({ version, findings }) =>
    findings.map((f) => ({ ...f, version })),
  );
  const [which, setWhich] = useState(0);
  if (voice && !busy && !error)
    all.push({ code: 'needsReview', field: 'allowVoice' });
  if (!busy && !error)
    for (const fix of settingsIssues)
      all.push({ code: 'setting', field: fix.field, fix });
  const relevant = (fix: SettingFix, key: string) =>
    key === (fix.part ?? fix.area + '.0') ||
    (fix.related ?? []).some((i) => key === i + '.0');
  const related = all.filter((f) =>
    f.version
      ? affected(f.version, keys)
      : f.fix
        ? keys.some((k) => relevant(f.fix!, k))
        : keys.some((k) => k === '3.0' || k === 'preview'),
  );
  const local = all.filter((f) =>
    f.version
      ? affected(f.version, [current])
      : f.fix
        ? relevant(f.fix, current)
        : current === '3.0',
  );
  const findings = mode === 'changes' ? related : mode === 'here' ? local : all;
  const [requested, setRequested] = useState<SettingFix[]>([]);
  const staged = {
    fields: profile.fields,
    inspect: (fix: SettingFix, apply: boolean) => {
      if (!apply) {
        profile.inspect(fix, false);
        return;
      }
      setRequested((prev) => [
        ...prev.filter(
          (f) =>
            fieldKey(f) !== fieldKey(fix) &&
            ![f, fix].every(
              (item) =>
                item.field === 'Diktat anbieten' || item.part === 'preview',
            ),
        ),
        fix,
      ]);
      setMode('all');
      setNotice('Vorschlag zur Gesamtfreigabe vorgemerkt.');
    },
  };
  const actionable = (fix?: SettingFix) =>
    !!fix && (!!fix.after || (fix.field === 'Prüft' && fix.area === 7));
  const fixes = [
    ...new Map(
      [
        ...findings.flatMap((f) => (f.fix && actionable(f.fix) ? [f.fix] : [])),
        ...(mode === 'all' ? requested : []),
      ].map((f) => [fieldKey(f), f]),
    ).values(),
  ];
  const hideDiktat = fixes.some((f) => f.part === 'preview');
  const reviewFields =
    hideDiktat && voice
      ? { ...profile.fields, preview: { 'Diktat im Fachchat': 'Anzeigen' } }
      : profile.fields;
  const remaining = findings.filter(
    (f) =>
      !actionable(f.fix) &&
      !(
        f.field === 'allowVoice' &&
        !f.version &&
        requested.some(
          (x) => x.part === 'preview' || x.field === 'Diktat anbieten',
        )
      ),
  );
  const [manualOpen, setManualOpen] = useState(false);
  const issue = remaining[which] ?? remaining[0];
  function label(k: string) {
    if (k === 'preview') return 'Arbeitsvorschau';
    if (k === 'knowledge') return 'Profilwissen';
    if (k === 'sample') return 'Musterprofil';
    if (k === 'schema') return 'Tabellen und Prüfbelege';
    if (k.startsWith('flow.'))
      return (
        results.find((r) => 'flow.' + r.version.flowId === k)?.version
          .definition.name ?? 'Entfernter Ablauf'
      );
    return (
      [
        'Abläufe',
        'KI & Modelle',
        'Verbindungen',
        'Mein Profil',
        'Mitteilungen',
        'Team & Rechte',
        'CRM & Daten',
        'Regeln & Freigaben',
        'System & Sicherheit',
      ][Number(k.split('.')[0])] +
      ' · ' +
      (profile.fields[k]?.['Name des Eintrags'] ||
        profile.fields[k]?.Name ||
        (k.includes('.1') ? 'Einzelner Eintrag' : 'Übersicht'))
    );
  }

  const manualRows: Choice[] = remaining.map((f, i) => {
    const v = f.version,
      d = v?.definition;
    const steps = d?.steps?.filter((t) => t.type === 'Agent') ?? [];
    const recipient = f.code === 'missingRecipient';
    const agent =
      f.code === 'invalidAgent' && d?.kind === 'workflow' && steps.length <= 1;
    const channel =
      f.fix?.area === 4 && f.fix.field === 'Kanäle'
        ? specFor(4, 'Kanäle')
        : undefined;
    const options = channel
      ? channel.choices
      : recipient
        ? agents.filter((name) => !steps.some((t) => t.agent === name))
        : agent
          ? agents.filter((name) => name !== d?.outputSettings?.transfer)
          : [];
    const previous = recipient
      ? d?.outputSettings?.transfer
      : agent
        ? steps[0]?.agent
        : undefined;
    const modelIssue = agent && f.detail?.startsWith('Modell fehlt');
    const before = channel
      ? 'Kein Kanal'
      : recipient
        ? previous || 'Nicht gesetzt'
        : agent
          ? modelIssue
            ? 'Modell'
            : previous || 'Fehlt'
          : undefined;
    const preferred =
      recipient || (agent && d?.goals.includes('O4') && !d.goals.includes('O6'))
        ? 'Korrespondenz'
        : 'Auftragsprüfung';
    const proposal = channel
      ? channel.initial
      : (options.find((o) => o === preferred && o !== before) ??
        options.find((o) => o !== before) ??
        '');
    return {
      id: [
        'audit',
        v?.flowId ?? 'profile',
        v?.revision,
        f.code,
        f.field,
        i,
      ].join('/'),
      group: v
        ? d!.name + ' · V' + v.revision
        : f.fix
          ? label(f.fix.part ?? f.fix.area + '.0')
          : 'Arbeitsvorschau',
      label: v
        ? recipient && options.length
          ? 'Empfänger'
          : (hints[f.code]?.[0] ?? f.code)
        : (f.fix?.field ?? 'Diktat im Fachchat'),
      severity: f.code === 'needsReview' ? 'Hinweis' : 'Konflikt',
      note:
        !v && f.field === 'allowVoice'
          ? 'Der Diktierdienst oder die persönliche Freigabe fehlt.'
          : f.detail || f.fix?.note || hints[f.code]?.[1],
      multiple: channel?.multiple,
      before,
      proposal,
      options: options.length ? options : undefined,
      editable: f.code === 'emptyInstructions' ? 'text' : undefined,
      inspect: () => {
        setWhich(i);
        setManualOpen(true);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>('#audit10 .auLayout')
            ?.scrollIntoView({ block: 'start' }),
        );
      },
    };
  });
  const rows = [...auditRows(fixes), ...manualRows];
  return (
    <>
      <div className='auHead'>
        <div className='auIcon'>
          <ShieldCheck />
        </div>
        <div>
          <h2 id='auHeading' ref={head} tabIndex={-1}>
            Einstellungen-Auditor
          </h2>
          <small>{profileName} · 9 Bereiche · KI simuliert · R14</small>
        </div>
        <Button variant='ghost' type='button' data-office-action=''
          className='auLock'
          data-audit10='role'
          data-r9-control='Audit10.role'
          aria-pressed={role}
          onClick={() => setMode(role ? 'all' : 'role')}
        >
          <Lock />
          <span>System · nicht änderbar</span>
        </Button>
        <Button variant='ghost' type='button' data-office-action=''
          data-audit10='close'
          data-r9-control='Audit10.close'
          aria-label='Schließen'
          onClick={close}
        >
          <X />
        </Button>
      </div>
      <div className='bar11'>
        <nav aria-label='Prüfumfang'>
          {[
            ['all', 'Prüfpunkte', 'Alle', all.length],
            ...(current
              ? [['here', 'Dieser Eintrag', 'Eintrag', local.length]]
              : []),
            ['changes', 'Änderungen', 'Geändert', keys.length],
          ].map(([k, title, short, n]) => (
            <Button variant='ghost' type='button' data-office-action=''
              key={k}
              data-audit10={k}
              data-r9-control={'Audit10.' + k}
              aria-label={title + ' ' + n}
              aria-pressed={mode === k}
              onClick={() => {
                document
                  .getElementById('audit10')
                  ?.classList.remove('listOpen11');
                setMode(String(k));
                setWhich(0);
                setNotice('');
              }}
            >
              <span>{title}</span>
              <span className='mini11'>{short}</span>
              <b>{n}</b>
            </Button>
          ))}
        </nav>
        <Button variant='ghost' type='button' data-office-action=''
          data-audit10='run'
          aria-label='Erneut prüfen'
          data-r9-control='Audit10.run'
          disabled={busy}
          onClick={refresh}
        >
          <Repeat />
          <span>Erneut prüfen</span>
        </Button>
      </div>
      <div className='auScroll' tabIndex={0}>
        {role ? (
          <div
            className='auRole'
            data-role-id={auditor.id}
            data-policy-version={auditor.version}
          >
            <h3>
              <Lock /> Geschützte Systemfunktion
            </h3>
            <p>
              Dieser Auditor prüft ausschließlich Einstellungen. Sein Auftrag,
              seine Fähigkeiten und Leserechte sind fest vorgegeben. Er lässt
              sich weder bearbeiten noch kopieren.
            </p>
            <ol>
              {auditor.skills.map((skill) => (
                <li key={skill}>{skill}</li>
              ))}
            </ol>
            <h3>Umfang und Grenzen</h3>
            <p>
              Die Prüfung umfasst die gespeicherten Ablaufentwürfe und die
              Änderungen im aktiven Fachprofil. Kein Zugriff auf echte
              Nachrichten, Schlüssel oder andere Profile. Keine Freigabe und
              kein Versand.
            </p>
            <p>
              Diese Vorschau prüft mit lokalen Regeln. Echte Rollen,
              Verbindungen und die vollständige Wirkungskette im Produkt bleiben
              ungeprüft. Rückfragen und Gegenvorschläge sind lokal simuliert.
              Mit „Alles freigeben“ werden Entscheidungen und Zusatzauftrag
              gemeinsam geprüft. Nur bei erfolgreicher Prüfung werden Änderungen
              in den Entwurf übernommen. Ablehnung, Wechsel und veraltete Stände
              heben diese Erlaubnis auf.
            </p>
            <Button variant='ghost' type='button' data-office-action=''
              className='auPrimary'
              data-audit10='all'
              data-r9-control='Audit10.all'
              onClick={() => setMode('all')}
            >
              <ShieldCheck />
              <span>Zum Prüfbericht</span>
            </Button>
          </div>
        ) : (
          <>
            {notice && <p role='status'>{notice}</p>}
            {mode === 'changes' && !busy && !error && (
              <div className='auChanges'>
                <h3>
                  {!base
                    ? 'Noch kein Vergleichsstand'
                    : (keys.length === 1
                        ? '1 Änderung'
                        : keys.length + ' Änderungen') +
                      ' seit dem letzten Vergleich'}
                </h3>
                {keys.map((k) => (
                  <p key={k}>
                    {label(k)} ·{' '}
                    {!(k in comparison)
                      ? 'entfernt'
                      : base && k in base
                        ? 'geändert'
                        : 'neu'}
                  </p>
                ))}
                <small>
                  Pro Fachprofil bleiben nur Prüfsummen in diesem Browser-Tab.
                  Andere offene Punkte bleiben erhalten.
                </small>
                <Button variant='ghost' type='button' data-office-action=''
                  data-audit10='mark'
                  data-r9-control='Audit10.mark'
                  disabled={!ready}
                  onClick={remember}
                >
                  Vergleichsstand merken
                </Button>
              </div>
            )}
            {reviewed.length > 0 && (
              <div className='kr-drafts'>
                Ungespeicherte Ablaufentwürfe ·{' '}
                {reviewed.map((v) => (
                  <Button variant='ghost' data-office-action='' type='button' key={v.flowId} onClick={() => open(v)}>
                    {v.definition.name} prüfen
                  </Button>
                ))}
              </div>
            )}
            {!!remaining.length && manualOpen && !busy && !error && (
              <Button variant='ghost' data-office-action=''
                className='kr-manual'
                type='button'
                aria-expanded={manualOpen}
                onClick={() => setManualOpen(!manualOpen)}
              >
                Zurück zur kompakten Übersicht
              </Button>
            )}
            <div
              hidden={
                !!rows.length &&
                (!remaining.length || !manualOpen) &&
                !busy &&
                !error
              }
              className='auLayout'
              data-count14={Math.max(1, remaining.length)}
              data-r9-part='auditScope14'
            >
              <div className='rail11' data-r9-part='listAudit'>
                <div className='intro11'>
                  <h3>
                    {remaining.length === 1 ? 'Dein Prüfergebnis' : 'Befunde'}
                  </h3>
                  <div className='counts11'>
                    <span
                      hidden={remaining.every((f) => f.code === 'needsReview')}
                    >
                      <TriangleAlert />
                      {
                        remaining.filter((f) => f.code !== 'needsReview').length
                      }{' '}
                      Konflikte
                    </span>
                    <span
                      hidden={!remaining.some((f) => f.code === 'needsReview')}
                    >
                      <CircleHelp />
                      {
                        remaining.filter((f) => f.code === 'needsReview').length
                      }{' '}
                      Hinweise
                    </span>
                  </div>
                </div>
                <div
                  className='auList'
                  data-r9-part='findings'
                  role='table'
                  aria-label='Fundorte und Konflikte'
                >
                  {remaining.map((f, i) => (
                    <div
                      role='row'
                      data-r9-part='findingRow'
                      className='auLine'
                      data-current={issue === f}
                      key={(f.version?.flowId ?? 'profile') + f.field + f.code}
                    >
                      <div role='cell'>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-audit10='select'
                          data-r9-control='Audit10.select'
                          aria-pressed={issue === f}
                          onClick={(e) => {
                            e.currentTarget
                              .closest<HTMLElement>('.office-popup')
                              ?.classList.remove('listOpen11');
                            setWhich(i);
                            requestAnimationFrame(() => {
                              const el = document.querySelector<HTMLElement>(
                                '#audit10 .detailScroll11',
                              );
                              el?.scrollTo(0, 0);
                              el?.focus({ preventScroll: true });
                            });
                          }}
                        >
                          <span
                            className={
                              'symbol11 ' +
                              (f.code === 'needsReview' ? 'advice' : 'risk')
                            }
                          >
                            {f.code === 'needsReview' ? (
                              <CircleHelp />
                            ) : (
                              <TriangleAlert />
                            )}
                          </span>
                          <span className='text11'>
                            <strong>
                              {f.version
                                ? (hints[f.code]?.[0] ?? f.code)
                                : (f.fix?.field ?? 'Diktat im Fachchat')}
                            </strong>
                            <small>
                              {f.version
                                ? f.version.definition.name +
                                  ' · V' +
                                  f.version.revision
                                : f.fix
                                  ? label(f.fix.part ?? f.fix.area + '.0')
                                  : 'Arbeitsvorschau · Verbindungen'}
                            </small>
                          </span>
                          <ChevronRight />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                {issue && (
                  <div className='guide11'>
                    <b>
                      {issue.code === 'needsReview' ? (
                        <>
                          <CircleHelp />
                          Du hast die Wahl
                        </>
                      ) : (
                        <>
                          <TriangleAlert />
                          Das solltest du klären
                        </>
                      )}
                    </b>
                    <p>
                      {issue.code === 'needsReview'
                        ? 'Ein Hinweis ist optional. Du kannst den Vorschlag anpassen oder alles so lassen.'
                        : 'Ein Konflikt kann den Ablauf verhindern. Prüfe den Vorschlag oder öffne das Feld selbst.'}
                    </p>
                  </div>
                )}
              </div>
              <div
                className='auDetail'
                role='region'
                aria-label='Ausgewählter Prüfpunkt'
              >
                {remaining.length > 1 && (
                  <Button variant='ghost' type='button' data-office-action=''
                    className='auLink'
                    data-audit10='list'
                    data-r9-control='Audit10.list'
                    onClick={(e) => {
                      const dlg = e.currentTarget.closest<HTMLElement>('.office-popup');
                      dlg?.classList.add('listOpen11');
                      const target = dlg?.querySelector<HTMLElement>(
                        '.auLine [aria-pressed=true]',
                      );
                      target?.scrollIntoView({ block: 'nearest' });
                      target?.focus();
                    }}
                  >
                    <List />
                    <span>
                      Prüfpunkt wechseln · {remaining.indexOf(issue) + 1} von{' '}
                      {remaining.length}
                    </span>
                  </Button>
                )}
                {issue?.fix ? (
                  <Correction
                    key={JSON.stringify(issue.fix)}
                    fix={issue.fix}
                    inspect={staged.inspect}
                  />
                ) : issue?.field === 'allowVoice' && !issue.version ? (
                  <VoiceAdvice
                    ready={ready}
                    inspect={(personal, apply) => {
                      if (!personal) {
                        if (!apply) inspectVoice(false);
                        else
                          staged.inspect(
                            {
                              area: 3,
                              part: 'preview',
                              field: 'Diktat im Fachchat',
                              before: 'Anzeigen',
                              after: 'Ausblenden',
                              note: 'Der Diktierdienst oder die persönliche Freigabe fehlt.',
                              test: 'Fachchat ohne Diktat öffnen.',
                            },
                            true,
                          );
                        return;
                      }
                      staged.inspect(
                        {
                          area: 3,
                          field: 'Diktat anbieten',
                          before: 'Nein',
                          after: 'Ja',
                          note: '',
                          test: '',
                        },
                        apply,
                      );
                    }}
                  />
                ) : (
                  <article className='auCard' data-r9-part='finding'>
                    <div
                      className='detailScroll11'
                      tabIndex={-1}
                      data-r9-part='contentAudit'
                    >
                      {busy ? (
                        'Prüfung läuft …'
                      ) : error ? (
                        'Die Entwurfsprüfung ist fehlgeschlagen.'
                      ) : issue?.version ? (
                        <>
                          <div className='auTrail'>
                            <span
                              className={
                                'severity11 ' +
                                (issue.code === 'needsReview'
                                  ? 'advice'
                                  : 'risk')
                              }
                            >
                              {issue.code === 'needsReview'
                                ? 'Hinweis'
                                : 'Konflikt'}
                            </span>
                            <span
                              className='trace14'
                              data-r9-part='auditLocation14'
                            >
                              Abläufe › {issue.version.definition.name} · V
                              {issue.version.revision}
                            </span>
                            <Button variant='ghost' type='button' data-office-action=''
                              className='auLink'
                              onClick={() =>
                                issue.version && open(issue.version)
                              }
                            >
                              Einstellung öffnen
                              <ArrowRight />
                            </Button>
                          </div>
                          <div className='reason11' data-r9-part='impactAudit'>
                            <h3>{hints[issue.code]?.[0] ?? issue.code}</h3>
                            <p>
                              Betroffenes Feld ·{' '}
                              {issue.field === 'flow-steps'
                                ? 'Schritte und Anweisungen'
                                : issue.field === 'flow-name'
                                  ? 'Name des Ablaufs'
                                  : issue.field === 'flow-trigger'
                                    ? 'Auslöser'
                                    : issue.field}
                            </p>
                          </div>
                          <div className='auProposal'>
                            <b>
                              <Sparkles /> Vorschlag
                            </b>
                            <p>
                              {hints[issue.code]?.[1] ??
                                'Prüfe das betroffene Feld im Entwurf.'}
                            </p>
                            <Button variant='ghost' type='button' data-office-action=''
                              onClick={() =>
                                issue.version && open(issue.version)
                              }
                            >
                              <PencilLine />
                              Entwurf bearbeiten
                            </Button>
                          </div>
                        </>
                      ) : (
                        <p>
                          {mode !== 'all'
                            ? 'In dieser Auswahl ist kein Punkt offen.'
                            : results.length
                              ? 'Keine Befunde in der Feldprüfung.'
                              : 'Keine gespeicherten Ablaufentwürfe verfügbar.'}
                        </p>
                      )}
                      <div className='r14-repair'>
                        <Repair
                          key={busy ? 'checking' : 'ready'}
                          profile={staged}
                          results={results}
                          open={open}
                        />
                      </div>
                    </div>
                  </article>
                )}
              </div>
            </div>
            {!!rows.length && !busy && !error && (
              <Release
                key={JSON.stringify([
                  scope,
                  mode,
                  fixes,
                  comparison,
                  manualRows.map((r) => r.id),
                ])}
                revision={JSON.stringify([reviewRevision,current,results.map(r=>[r.version.flowId,r.version.revision,r.version.sequence])])}
                agent='Auditor'
                rows={rows}
                disabled={!ready}
                check={(row, value) =>
                  value === row.before
                    ? 'Konflikt besteht weiter.'
                    : row.editable === 'number' &&
                        !/^[1-9]\d{0,3}$/u.test(value)
                      ? 'Bitte eine gültige Frist wählen.'
                      : ''
                }
                review={async (submission) => {
                  const { errors } = reviewAudit(
                    reviewFields,
                    fixes,
                    submission,
                  );
                  checked.current = [];
                  const plans = new Map<Version, number[]>();
                  for (const [i, row] of manualRows.entries()) {
                    const vote = submission.votes[row.id],
                      v = remaining[i].version;
                    if (!vote || !v || vote.decision !== 'confirmed') continue;
                    if (
                      !vote.value.trim() ||
                      (!row.editable && !row.options?.includes(vote.value))
                    ) {
                      errors[row.id] = 'Auswahl nicht verfügbar.';
                      continue;
                    }
                    plans.set(v, [...(plans.get(v) ?? []), i]);
                  }
                  if (Object.keys(errors).length) return errors;
                  for (const [v, indices] of plans) {
                    const d = { ...v.definition };
                    for (const i of indices) {
                      const value =
                        submission.votes[manualRows[i].id].value.trim();
                      switch (remaining[i].code) {
                        case 'missingRecipient':
                          d.outputSettings = {
                            ...outputDefaults,
                            ...d.outputSettings,
                            transfer: value,
                          };
                          break;
                        case 'emptyInstructions':
                          d.instructions = value;
                          break;
                        case 'invalidAgent': {
                          const steps = d.steps ?? [];
                          d.steps = steps.some((t) => t.type === 'Agent')
                            ? steps.map((t) =>
                                t.type === 'Agent'
                                  ? { ...t, agent: value, model: 'Vom Agenten' }
                                  : t,
                              )
                            : [
                                step('Agent', d.instructions, value),
                                ...(steps.length
                                  ? steps
                                  : [
                                      step(
                                        'Zielaktion',
                                        'Ergebnisse zur Prüfung vorlegen',
                                      ),
                                    ]),
                              ];
                          break;
                        }
                      }
                    }
                    const { data } = await api<{
                      data: AuditResult['findings'];
                    }>('systemSettings/officeFlows/audit', 'POST', d);
                    const newIssue = data.find(
                      (f) =>
                        f.code !== 'needsReview' &&
                        !results
                          .find((r) => r.version === v)
                          ?.findings.some(
                            (old) =>
                              old.code === f.code && old.field === f.field,
                          ),
                    );
                    for (const i of indices) {
                      const issue =
                        data.find(
                          (f) =>
                            f.code === remaining[i].code &&
                            f.field === remaining[i].field,
                        ) ?? newIssue;
                      if (issue)
                        errors[manualRows[i].id] =
                          issue.detail ||
                          hints[issue.code]?.[1] ||
                          'Konflikt offen';
                    }
                    checked.current.push({
                      version: { ...v, definition: d },
                      findings: data,
                    });
                  }
                  return errors;
                }}
                apply={(submission) => {
                  const { changes } = reviewAudit(
                    reviewFields,
                    fixes,
                    submission,
                  );
                  const settings = changes.filter((f) => f.part !== 'preview');
                  for (const [i, row] of manualRows.entries()) {
                    const vote = submission.votes[row.id],
                      fix = remaining[i].fix;
                    if (
                      !row.multiple ||
                      !fix?.part ||
                      vote?.decision !== 'confirmed'
                    )
                      continue;
                    const before = profile.fields[fix.part]?.[fix.field] ?? '';
                    if (
                      before.trim() ||
                      !vote.value ||
                      row.options
                        ?.filter((o) => vote.value.split(', ').includes(o))
                        .join(', ') !== vote.value
                    )
                      throw Error('Stand geändert');
                    settings.push({ ...fix, before, after: vote.value });
                  }
                  if (settings.length) commitDecisions(settings);
                  if (checked.current.length) stageFlows(checked.current);
                  if (hideDiktat) inspectVoice(true);
                  setRequested([]);
                  setNotice(
                    'Gesamtfreigabe geprüft · Änderungen im Entwurf. Bitte vor dem Speichern kontrollieren.',
                  );
                }}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}
const sources = [
  {
    title: 'Postfach',
    icon: Mail,
    rows: [
      'PO 4711 · neue Termine',
      'PO 4720 · Lieferung',
      'Abweichung im Beleg',
    ],
  },
  { title: 'Unternehmen', icon: Building2, rows: ['Kunde Nord', 'Ricardo'] },
  {
    title: 'Aufgaben',
    icon: ListChecks,
    rows: ['Liefertermin prüfen', 'Freigabe einholen'],
  },
  {
    title: 'Kalender & Besuche',
    icon: CalendarDays,
    rows: ['Rücksprache Einkauf', 'Besuch Kunde Nord'],
  },
  {
    title: 'Fachchat',
    icon: MessagesSquare,
    rows: ['Offene Angebote', 'Bestellposition prüfen'],
  },
  ...[
    ['Suche', 'Bestellung suchen'],
    ['Übersicht', 'Offene Vorgänge'],
    ['Rückfragen', 'Kundenzuordnung prüfen'],
    ['Lesebereich', 'Nachricht öffnen'],
    ['Entwürfe', 'Antwort zur Terminänderung'],
    ['Leads', 'Neue Anfrage'],
    ['Verkaufschancen', 'Angebot prüfen'],
    ['Kontakte', 'Ansprechpartner Einkauf'],
    ['Berichte', 'Wochenbericht'],
    ['Genehmigungen', 'Antwort prüfen'],
    ['Agenten', 'Bestellprüfung'],
    ['Eigene Listen', 'Bestellpositionen'],
    ['Dateien & Wissen', 'Bestellung.pdf'],
    ['Weitere Kanäle', 'Gesprächsnotiz'],
    ['Ausführungen', 'Letzte Probe'],
  ].map(([title, label]) => ({ title, icon: Folder, rows: [label] })),
] as const;
const views = [
  5, 6, 7, 0, 8, 9, 10, 11, 1, 12, 2, 3, 13, 14, 15, 4, 16, 17, 18, 19,
].map((i) => sources[i]);
export function Preview({
  nativeTables,
  profileName,
  profile,
  sample: baseSample,
  voiceDraft,
  auditTotal,
  rights,
  services,
  settings,
  publish,
  close,
  audit,
  versions,
  open,
}: {
  nativeTables: TableChoice[];
  profile: ReturnType<typeof useOfficeProfile>;
  voiceDraft: string;
  auditTotal: string;
  rights: Record<string, string>;
  services: Record<string, string>;
  settings?: Record<string, string>;
  publish: (v: Record<string, string>) => Promise<void>;
  close: () => void;
  audit: () => void;
  sample?: Record<string, string>;
  profileName: string;
  versions: Version[];
  open: Open;
}) {
  const { t } = useTranslation();
  const saved = baseSample ? previewConfig(baseSample, settings) : undefined;
  const sample = saved
    ? effectiveConfig(saved, rights, services, versions)
    : undefined;
  const canLaunch =
    !sample ||
    (!blocked(sample, 1) &&
      sample.storage === '1' &&
      sample.calendar === '1' &&
      sample.block === '1' &&
      sample.tableWrite !== '0');

  const mailOnly =
    sample?.access === '1' &&
    sample.read === '1' &&
    sample.link === '1' &&
    sample.crm === '0';
  const denied =
    sample && [sample.access, sample.read, sample.crm].includes('0');
  const [source, setSource] = useState<(typeof sources)[number]>(
    views[Number(sample?.defaultView) - 1] ?? sources[0],
  );
  const [panel, setPanel] = useState(!!voiceDraft);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dialog = root.current?.closest<HTMLElement>('.office-popup');
    if (!dialog || !panel) return;
    dialog.classList.add('panel');
    return () => dialog.classList.remove('panel');
  }, [panel]);
  const [chat, setChat] = useState(false);
  const [question, setQuestion] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const viewTrigger = useRef<HTMLButtonElement>(null);
  const mailActionTrigger = useRef<HTMLElement | null>(null);
  function closeChat() {
    setQuestion(false);
    setChat(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  const view = views.indexOf(source) + 1;
  const [rows, setRows] = useState<Record<number, string>>({});
  const [marked, setMarked] = useState<string[]>([]);
  const [opened, setOpened] = useState('');
  const [seen, setSeen] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const events = useRef(new Map<string, string>());

  const [selected, setSelected] = useState<Version>();
  const [sent, setSent] = useState(false);
  const [filter, setFilter] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [correction, setCorrection] = useState(false);
  const original = profile.data?.model.preview;
  const [revision, setRevision] = useState(profile.data?.revision);
  const compatible =
    original &&
    original.account === sample?.account &&
    original.revision === sample?.revision
      ? original
      : undefined;
  const [pending, setPending] = useState<Held[]>(compatible?.pending ?? []);
  const [stored, setStored] = useState<Held>();
  const hold = useRef<Held | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  function retain(item = hold.current) {
    return item
      ? [
          ...pending.filter(
            (x) => x.message !== item.message || x.index !== item.index,
          ),
          item,
        ]
      : pending;
  }
  function forget() {
    setPending((old) =>
      old.filter((x) => x.message !== letter?.id || x.index !== action?.index),
    );
    setStored(undefined);
  }
  const [answers, setAnswers] = useState<Record<string, Company>>(
    compatible?.answers ?? {},
  );
  const [rules, setRules] = useState<Record<string, Company>>(
    compatible?.rules ?? {},
  );
  const [action, setAction] = useState<Selection>();
  const [attempt, setAttempt] = useState(0);
  const [questions, setQuestions] = useState<string[]>(
    compatible?.questions ?? [],
  );
  function record(items: Result[]) {
    setResults((old) => [
      ...old,
      ...items.filter((x) => !old.some((o) => o.key === x.key)),
    ]);
  }

  const [results, setResults] = useState<Result[]>(compatible?.results ?? []);
  const caseData = caseProps(profile.data, (item) =>
    setResults((old) =>
      old.some((r) => r.key === item.key) || old.length >= 500
        ? old
        : [...old, item],
    ),
  );
  const boundCase = caseConfig(caseData, profileName);
  const workConfig = sample ?? boundCase;
  const [done, setDone] = useState<Result>();
  const [work, setWork] = useState({ ...workState, ...compatible?.work });
  const [initial, setInitial] = useState(voiceDraft ? 3 : 1);
  const [evidence, setEvidence] = useState('');
  function selectMail(id: string, n: number) {
    visit(n);
    setSent(id === 'M-87');
    setMarked([id]);
    setOpened('');
    setQuery('');
    setFilter('');
    setPanel(n === 4 && id !== 'M-87');
  }
  function respond(key: string, yes: boolean) {
    const item = results.find((t) => t.key === key && t.view === 12);
    if (!item || !sample || blocked(sample, 4)) return;
    setResults((old) =>
      old.map((t) =>
        t.message !== item.message
          ? t
          : t.view === 12
            ? {
                ...t,
                status: yes && t.key === key ? 'Bestätigt' : 'Freigegeben',
              }
            : t.view === 9
              ? { ...t, status: yes ? 'Zusage' : 'Absage' }
              : t,
      ),
    );
    setWork((prev) => ({ ...prev, msg: 'Nur eigene Optionen aktualisiert.' }));
  }
  const [configure, setConfigure] = useState(!!voiceDraft);
  const [hideVoice, setHideVoice] = useState(voiceDraft === 'apply');
  // Keep navigation local to this preview. Never rewind journal entries,
  // authorizations or completed effects when restoring a previous screen.
  const trail = useRef<Array<() => void>>([]);
  function remember(el: HTMLElement) {
    if (chat || configure || action) return;
    const { ak, v } = el.dataset;
    const selector = ak
      ? '[data-ak="' +
        CSS.escape(ak) +
        '"]' +
        (v === undefined ? '' : '[data-v="' + CSS.escape(v) + '"]')
      : '[data-r9-control="AK9.field.s.view"]';
    const dialog = root.current?.closest<HTMLElement>('.office-popup');
    const index = Array.from(dialog?.querySelectorAll(selector) ?? []).indexOf(
      el,
    );
    const y = root.current?.querySelector('.aWork')?.scrollTop ?? 0;
    const detail = root.current?.querySelector('.aContent')?.scrollTop ?? 0;
    trail.current.push(() => {
      setSource(source);
      setMarked(marked);
      setOpened(opened);
      setSent(sent);
      setQuery(query);
      setFilter(filter);
      setFiltering(filtering);
      setRows(rows);
      setPanel(panel);
      setCorrection(correction);
      setSelected(selected);
      setEvidence(evidence);
      setDone(done);
      requestAnimationFrame(() => {
        const node = root.current;
        if (!node) return;
        const previous = node
          .closest<HTMLElement>('.office-popup')
          ?.querySelectorAll<HTMLElement>(selector)[index];
        (previous ?? node.querySelector<HTMLElement>('[data-r9-control="AK9.field.s.view"]'))?.focus({
          preventScroll: true,
        });
        node.querySelector('.aWork')?.scrollTo(0, y);
        node.querySelector('.aContent')?.scrollTo(0, detail);
      });
    });
    if (trail.current.length > 25) trail.current.shift();
  }
  function back() {
    if (!canLeave()) return;
    const restore = trail.current.pop();
    if (restore) {
      reset();
      restore();
    } else if (configure || action || view !== 4 || correction || evidence)
      visit(4);
    else void leave();
  }
  function canLeave() {
    return (
      !root.current?.querySelector('[data-preview-config][data-dirty=true]') ||
      window.confirm('Änderungen verwerfen?')
    );
  }
  function journal(items: Held[]): Journal {
    const { visit, report, switched, merged, archived } = work;
    return {
      revision: sample?.revision ?? '1',
      account: sample?.account ?? '',
      answers,
      rules,
      questions,
      pending: items,
      results,
      work: { visit, report, switched, merged, archived },
    };
  }
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(journal(pending)),
  );
  async function flush() {
    if (saving || profile.busy) return false;
    const preview = journal(retain());
    if (!sample || JSON.stringify(preview) === baseline) return true;
    setSaving(true);
    const ok = await profile.save({ action: 'preview', preview }, revision);
    setSaving(false);
    if (ok) {
      setRevision((revision ?? 0) + 1);
      setBaseline(JSON.stringify(preview));
    }
    setFailed(!ok);
    return ok;
  }
  async function leave(next = close) {
    if (!canLeave()) return;
    if (
      failed &&
      window.confirm(
        'Nicht gespeicherte Änderungen der Vorschau verwerfen und schließen?',
      )
    ) {
      close();
      return;
    }
    if (await flush()) next();
  }
  function setup(n = 1) {
    setInitial(n);
    if (configure) {
      if (canLeave()) reset();
      return;
    }
    if (!sample) return;
    reset();
    setPanel(true);
    setConfigure(true);
  }
  const mail = source === sources[0] && sample;
  const letters = sample
    ? [
        [sample.code + ' · neue Termine', sample.addr],
        ['PO 4720 · Lieferung', sample.addrB],
        ['Abweichung im Beleg', sample.addr],
        ['Anfrage ohne Kundennummer', 'neu@gruppe.example'],
        ['Sammelpostfach', 'team@gruppe.example'],
        ['Zwei Terminvorschläge', sample.addr],
        ['Kontakt nach Wechsel', sample.addr],
        ['Auftrag noch offen', sample.addr],
      ].map(([subject, address], i) => ({
        subject,
        address,
        id: 'M-' + (82 + i),
        sent: i === 5,
      }))
    : [];
  const mailList = mailOnly
    ? letters.map(({ id, address, sent }) => ({
        id,
        address,
        sent,
        subject: 'Nachricht ' + id,
      }))
    : letters;
  const reading = !mailOnly && view === 5;
  const selection = reading ? [opened] : marked.length ? marked : [opened];
  const currentId =
    evidence ||
    (mail || reading
      ? selection.length === 1
        ? selection[0]
        : ''
      : selection[0] || 'M-82');
  const letter = letters.find((l) => l.id === currentId);
  const table = profile.tables.find((t) => t.id === sample?.table);
  const field = table?.fields.find(
    (f) => f.id === sample?.field && f.read && !f.archived,
  );

  const key = JSON.stringify([
    sample?.profile,
    sample?.account,
    letter?.sent,
    letter?.address,
  ]);
  const match =
    letter &&
    (answers[letter.id] ??
      rules[key] ??
      (letter.id === 'M-88' && work.switched ? 'B-42' : undefined));
  const south = match ? match === 'B-42' : letter?.id === 'M-83';
  const time = letter?.id === 'M-88' ? '2026-12-20' : '2026-12-18';
  const uncertain =
    letter &&
    sample &&
    !match &&
    (['M-84', 'M-85', 'M-86'].includes(letter.id) ||
      letter.address === sample.alias ||
      time < sample.validFrom ||
      time > sample.validTo);

  const row = mail || reading ? (letter?.subject ?? '') : (rows[view] ?? '');
  const identity =
    mail || reading ? (letter?.id ?? '') : row ? view + '-' + row : '';
  const launch = (location: number) =>
    identity &&
    canLaunch &&
    !evidence && (
      <Launch
        key={JSON.stringify([
          location,
          identity,
          opened,
          versions.map((v) => [v.flowId, v.revision, v.active]),
        ])}
        events={events}
        versions={versions}
        view={location}
        identity={identity}
        source={row}
        ambiguous={
          !!(mail || reading) &&
          (!!uncertain ||
            (['M-88', 'M-89'].includes(identity) && !match) ||
            (work.archived && !south) ||
            (identity === 'M-82' && south) ||
            (identity === 'M-83' && !south))
        }
        sent={sent}
        opened={identity === opened}
      />
    );
  const matches = (q: string) =>
    letters.filter(
      (l) =>
        l.sent === sent &&
        (l.address + ' ' + l.subject)
          .toLowerCase()
          .includes(q.trim().toLowerCase()),
    );
  const visible = matches(filter);
  function apply() {
    const ids = matches(query).map((l) => l.id);
    setFilter(query);
    setMarked(marked.filter((m) => ids.includes(m)));
    if (!ids.includes(opened)) setOpened('');
    reset();
  }

  const proof =
    !settings &&
    canLaunch &&
    letter?.id === 'M-82' &&
    !south &&
    !correction &&
    profile.data?.proof?.kind === 'proposal'
      ? profile.data.proof
      : undefined;
  const receipt = profile.data?.model.receipts.find(
    (r) => r.message === letter?.id,
  );
  function startPreview(a: Selection, origin?: HTMLButtonElement) {
    if (uncertain && !a.error) {
      setPanel(true);
      setAction(undefined);
      return;
    }
    const active = root.current?.ownerDocument.activeElement;
    mailActionTrigger.current =
      origin ??
      (active instanceof HTMLElement && root.current?.contains(active)
        ? active
        : null);
    const prior = pending.find(
      (x) => x.index === a.index && x.message === letter?.id,
    );
    setStored(prior);
    setAction(
      work.archived && !south
        ? { ...a, error: 'Archivierte Firma. Zuordnung prüfen.' }
        : a,
    );
    setPanel(true);
    setDone(undefined);
    setHideVoice(false);
    setConfigure(false);
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLElement>('.aContent')?.focus(),
    );
  }
  function visit(n: number) {
    reset();
    if (n === 5 && !opened) setOpened(marked[0] || 'M-82');
    setSource(views[n - 1]);
    root.current?.querySelector('.aWork')?.scrollTo(0, 0);
    root.current?.querySelector('.aContent')?.scrollTo(0, 0);
  }
  function reset(cancel = false) {
    if (!cancel && hold.current) setPending(retain());
    setStored(undefined);
    setEvidence('');
    setCorrection(false);
    setDone(undefined);
    setAction(undefined);
    setPanel(false);
    setChat(false);
    setSelected(undefined);
    setHideVoice(false);
    setConfigure(false);
  }
  return (
    <>
      <div className='aTop' data-r9-part='header' data-r9-order='0'>
        <div className='aRow'>
          <Button variant='ghost' type='button' data-office-action='' data-ak='return' data-r9-control='AK9.return' onClick={back}>
            <ArrowLeft />
            <span>Zurück</span>
          </Button>
          <strong>Arbeitsvorschau</strong>
          <small>{profileName}</small>
        </div>
        <div className='aRow'>
          <Button variant='ghost' type='button' data-office-action=''
            className='auditTrigger10'
            data-r9-part='audit'
            data-r9-order='0'
            data-r9-control='Audit10.open'
            aria-label='Audit durchführen'
            onClick={() => void leave(audit)}
          >
            <ShieldCheck />
            <span>Audit</span>
            <em>{auditTotal}</em>
          </Button>
          <Button variant='ghost' type='button' data-office-action=''
            data-ak='config'
            data-r9-control='AK9.config'
            aria-pressed={configure}
            onClick={(e) => {
              if (!root.current?.contains(e.currentTarget))
                remember(e.currentTarget);
              setup();
            }}
          >
            <Settings2 />
            <span>Einrichten</span>
          </Button>
          <Button variant='ghost' type='button' data-office-action=''
            data-ak='close'
            data-r9-control='AK9.close'
            onClick={() => void leave()}
            aria-label='Schließen'
          >
            <X />
            <span>Schließen</span>
          </Button>
        </div>
      </div>
      <div
        ref={root}
        inert={saving}
        className='aRoot'
        onClickCapture={(e) => {
          if (!(e.target instanceof Element)) return;
          const el = e.target.closest<HTMLButtonElement>('button[data-ak]');
          if (
            !el ||
            el.disabled ||
            (el.dataset.ak === 'view' && el.dataset.v === '16')
          )
            return;
          if (
            [
              'why',
              'view',
              'focus',
              'proof',
              'config',
              'sent',
              'source',
              'start',
              'event',
              'resume',
              'resolve',
              'wrong',
              'review',
            ].includes(el.dataset.ak ?? '')
          )
            remember(el);
        }}
      >
        <div
          inert={configure || !!denied}
          className='aNav'
          data-r9-part='workNav'
        >
          <div className='aRow'>
            {sources.slice(0, 5).map((item) => (
              <Button variant='ghost' type='button' data-office-action=''
                key={item.title}
                data-ak='view'
                data-r9-control='AK9.view'
                data-v={views.indexOf(item) + 1}
                aria-pressed={item === source}
                onClick={(e) => {
                  if (item === views[15] && sample && !boundCase) {
                    opener.current = e.currentTarget;
                    setChat(true);
                    return;
                  }
                  visit(views.indexOf(item) + 1);
                }}
              >
                <item.icon />
                <span>{item.title}</span>
              </Button>
            ))}
          </div>
          <OfficeSelect
            label='Ansicht'
            placeholder='—'
            value={source.title}
            options={views.map(({ title }) => ({ id: title, name: title }))}
            onChange={(id) => {
              const n = views.findIndex((view) => view.title === id) + 1;
              const trigger = viewTrigger.current;
              if (n === 16 && sample && !boundCase) {
                opener.current = trigger;
                setChat(true);
                return;
              }
              if (trigger) remember(trigger);
              visit(n || 4);
            }}
            required
            className='min-w-0 flex-1 sm:max-w-60'
            hideLabel
            triggerRef={viewTrigger}
            data-r9-control='AK9.field.s.view'
          />
        </div>
        <div className='aGrid r-work' data-r9-part='workBody'>
          <section
            inert={configure}
            className='aWork'
            data-r9-part='workBody'
            tabIndex={-1}
          >
            <h2>{source.title}</h2>
            {mailOnly ? (
              <>
                <p>Nur E-Mail · Nachricht für den Chat auswählen</p>
                <Button variant='ghost' type='button' data-office-action=''
                  data-ak='chat'
                  disabled={marked.length !== 1}
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    setQuestion(false);
                    setChat(true);
                  }}
                >
                  Im Chat fragen
                </Button>
                <div className='aLetters'>
                  {mailList.map((l) => (
                    <Button variant='ghost' type='button' data-office-action=''
                      key={l.id}
                      data-ak='mark'
                      data-v={l.id}
                      aria-pressed={marked.includes(l.id)}
                      onClick={() => {
                        setMarked(marked.includes(l.id) ? [] : [l.id]);
                        setOpened('');
                        reset();
                      }}
                    >
                      {l.subject} · {l.address}
                    </Button>
                  ))}
                </div>
              </>
            ) : denied ? (
              <p>Keine Lesefreigabe.</p>
            ) : mail && !boundCase ? (
              <>
                <p>{mail.brand} · Mail markieren oder öffnen</p>
                <div className='aRow'>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-ak='box'
                    data-r9-control='AK9.box'
                    data-v='0'
                    aria-pressed={!sent}
                    onClick={() => {
                      setSent(false);
                      setOpened('');
                      setMarked([]);
                      setQuery('');
                      setFilter('');
                      reset();
                    }}
                  >
                    <Mail />
                    <span>Posteingang</span>
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-ak='box'
                    data-r9-control='AK9.box'
                    data-v='1'
                    aria-pressed={sent}
                    onClick={() => {
                      setSent(true);
                      setOpened('');
                      setMarked([]);
                      setQuery('');
                      setFilter('');
                      reset();
                    }}
                  >
                    <CornerDownLeft />
                    <span>Gesendet</span>
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-ak='filter'
                    data-r9-control='AK9.filter'
                    aria-pressed={filtering}
                    onClick={() => {
                      setFiltering(!filtering);
                      setQuery('');
                      setFilter('');
                      reset();
                    }}
                  >
                    <Funnel />
                    <span>Filtern</span>
                  </Button>
                </div>
                {filtering && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      apply();
                    }}
                  >
                    <label className='aField'>
                      Teilname oder Betreff
                      <Input
                        data-r9-control='AK9.field.s.filter'
                        data-ak-field='s.filter'
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <Button variant='ghost' type='submit' data-office-action='' data-ak='apply' data-r9-control='AK9.apply'>
                      Anwenden
                    </Button>
                  </form>
                )}
                <div className='aTools' data-r9-part='actions'>
                  <p>
                    {selection[0]
                      ? [
                          selection.length + ' ausgewählt',
                          letters.find((l) => l.id === selection[0])?.address ??
                            selection[0],
                          letters.find((l) => l.id === selection[0])?.subject,
                          mail.brand,
                        ].join(' · ')
                      : 'Nachricht markieren oder direkt im Chat fragen'}
                  </p>
                  <Tools
                    config={mail}
                    text={letter?.subject ?? ''}
                    key={selection.join()}
                    isolate={(id) => {
                      setMarked([id]);
                      reset();
                    }}
                    ids={selection}
                    sent={sent}
                    active={action}
                    start={startPreview}
                  >
                    <Button variant='ghost' type='button' data-office-action=''
                      className='chat'
                      data-ak='chat'
                      data-r9-control='AK9.chat'
                      onClick={(e) => {
                        opener.current = e.currentTarget;
                        setChat(true);
                      }}
                    >
                      <MessagesSquare />
                      <span>Im Chat fragen</span>
                    </Button>
                  </Tools>
                </div>
                {opened && marked.length > 0 && opened !== marked[0] && (
                  <>
                    <p>
                      Ausgewählt ist {marked.join(', ')}. Geöffnet ist {opened}.
                    </p>
                    <Button variant='ghost' type='button' data-office-action=''
                      data-ak='use'
                      data-r9-control='AK9.use'
                      onClick={() => {
                        setMarked([opened]);
                        reset();
                      }}
                    >
                      Zu {opened} wechseln
                    </Button>
                  </>
                )}
                {selection[0] && (
                  <Button variant='ghost' type='button' data-office-action=''
                    className='mobile9'
                    data-ak='why'
                    data-r9-control='AK9.why'
                    onClick={() => setPanel(true)}
                  >
                    <Network />
                    <span>Warum dieser Kunde?</span>
                  </Button>
                )}
                <div className='aLetters'>
                  {visible.map((l) => {
                    const picked = marked.includes(l.id),
                      read = seen.includes(l.id);
                    return (
                      <div
                        key={l.id}
                        data-r9-part='letter13 letter'
                        className={
                          'aLetter ' +
                          (selection.includes(l.id) ? 'picked' : '')
                        }
                      >
                        <Button variant='ghost' type='button' data-office-action=''
                          className='mark'
                          data-ak='mark'
                          data-r9-control='AK9.mark'
                          data-v={l.id}
                          aria-pressed={picked}
                          title='Auswahl ohne Öffnen'
                          onClick={() => {
                            setMarked(
                              picked
                                ? marked.filter((m) => m !== l.id)
                                : [...marked, l.id],
                            );
                            reset();
                          }}
                        >
                          {picked ? <BadgeCheck /> : <CircleUser />}
                          <span>{picked ? 'Markiert' : 'Markieren'}</span>
                        </Button>
                        <Button variant='ghost' type='button' data-office-action=''
                          className='mailBody'
                          data-ak='open'
                          data-r9-control='AK9.open'
                          data-v={l.id}

                          onClick={() => {
                            setOpened(l.id);
                            if (!read) setSeen([...seen, l.id]);
                            reset();
                          }}
                        >
                          <b>{l.subject}</b>
                          <small>
                            {l.address} · {l.id}
                          </small>
                        </Button>
                        {!['M-85', 'M-87'].includes(l.id) && <Paperclip />}
                        <i
                          title={read ? 'Gelesen' : 'Ungelesen'}
                          className={read ? 'seen' : ''}
                        />
                      </div>
                    );
                  })}
                </div>
                {!visible.length && (
                  <small>Keine Treffer in diesem Ordner.</small>
                )}
                {opened && (
                  <Disclosure>
                    <CollapsibleTrigger>Geöffnet · {opened}</CollapsibleTrigger><CollapsibleContent keepMounted>
                    <Button variant='ghost' type='button' data-office-action=''
                      data-ak='view'
                      data-r9-control='AK9.view'
                      data-v='5'
                      onClick={() => {
                        reset();
                        setSource(views[4]);
                      }}
                    >
                      Zum Lesebereich
                    </Button>
                  </CollapsibleContent></Disclosure>
                )}
                <Tools
                  config={mail}
                  text={letter?.subject ?? ''}
                  automatic
                  ids={selection}
                  sent={sent}
                  active={action}
                  start={startPreview}
                />
              </>
            ) : reading && !boundCase ? (
              <>
                <p>
                  {letter
                    ? letter.id +
                      ' · ' +
                      letter.subject +
                      ' · ' +
                      letter.address
                    : 'Öffne zuerst eine Nachricht im Postfach.'}
                </p>
                {sample && letter && (
                  <Tools
                    config={sample}
                    detail
                    text={letter.subject}
                    ids={[letter.id]}
                    sent={letter.sent}
                    active={action}
                    start={startPreview}
                  />
                )}
              </>
            ) : (
              <>
                {workConfig ? (
                  <WorkViews
                    caseData={caseData}
                    pending={pending}
                    resume={(item) => {
                      if (!sample) return;
                      selectMail(item.message, 4);
                      setPanel(true);
                      setStored(item);
                      const i = item.index,
                        prefix = 'a' + i + '.';
                      const reason =
                        (work.archived && item.company === 'B-17'
                          ? 'Archivierte Firma. Zuordnung prüfen.'
                          : '') ||
                        blocked(sample, i) ||
                        (sample[prefix + 'enabled'] !== '1' ||
                        sample[prefix + 'mode'] === (item.event ? '0' : '1')
                          ? 'Aktion oder Quelle nicht freigegeben.'
                          : '');
                      setAction({
                        index: i,
                        event: item.event,
                        error: reason || undefined,
                      });
                    }}
                    view={view}
                    c={workConfig}
                    results={results}
                    state={work}
                    set={(patch) => setWork((prev) => ({ ...prev, ...patch }))}
                    go={visit}
                    focus={(id, n) => {
                      selectMail(id, n);
                      if (
                        n === 4 &&
                        questions.includes(id) &&
                        results.some((x) => x.view === 18 && x.message === id)
                      ) {
                        setPanel(true);
                        setAction({
                          index: 0,
                          event: false,
                          attachment: true,
                          error: blocked(workConfig, 0) || undefined,
                        });
                      }
                    }}
                    setup={() => setup(7)}
                    questions={questions}
                    versions={versions}
                    table={table?.name ?? ''}
                    tools={workConfig.tools}
                    approver={workConfig.approver}
                    respond={respond}
                    open={(id) => {
                      setEvidence(id || letter?.id || 'M-82');
                      setPanel(true);
                    }}
                    chat={() => {
                      opener.current =
                        document.activeElement instanceof HTMLElement
                          ? document.activeElement
                          : null;
                      setQuestion(view === 11);
                      setChat(true);
                    }}
                    wrong={() => {
                      setCorrection(true);
                      setPanel(true);
                    }}
                    start={(i) =>
                      startPreview({
                        index: i,
                        event: false,
                        error: blocked(workConfig, i) || undefined,
                      })
                    }
                  />
                ) : (
                  <>
                    <p>Wähle einen Mustereintrag für deine Vorschau.</p>
                    {source.rows.map((label) => (
                      <Button variant='ghost' type='button' data-office-action=''
                        key={label}
                        aria-pressed={row === label}
                        onClick={() => {
                          setRows({ ...rows, [view]: label });
                          setPanel(true);
                          setSelected(undefined);
                        }}
                        className='r14-mail'
                      >
                        <source.icon />
                        {label}
                      </Button>
                    ))}
                  </>
                )}
              </>
            )}
          </section>
          <section className='aContent' data-r9-part='workBody' tabIndex={-1}>
            {!configure && (
              <Button variant='ghost' type='button' data-office-action=''
                className='mobile9'
                data-ak='backToMail'
                data-r9-control='AK9.backToMail'
                onClick={() => {
                  if (canLeave()) reset();
                }}
              >
                Zurück zur Auswahl
              </Button>
            )}
            {configure && saved ? (
              <Configure
                saved={saved}
                hideVoice={hideVoice}
                testLink={() => {
                  if (!canLeave()) return;
                  visit(4);
                  if (!letter) {
                    setSent(false);
                    setFilter('');
                    setQuery('');
                    setMarked(['M-82']);
                  }
                  setPanel(true);
                }}
                profileName={profileName}
                views={views.map((x) => x.title)}
                tables={profile.tables}
                versions={versions}
                publish={async (value) => {
                  if (!(await flush())) throw Error('Profilstand prüfen');
                  await publish(value);
                }}
                back={() => {
                  if (canLeave()) reset();
                }}
                focus={(n) => {
                  if (canLeave()) visit(n);
                }}
                initial={initial}
              />
            ) : denied ? (
              <p>Vorschau gesperrt.</p>
            ) : action && sample ? (
              <MailProposal
                key={action.index + '-' + action.event + '-' + attempt}
                restart={() => {
                  forget();
                  setAttempt((a) => a + 1);
                }}
                hold={(item) => {
                  hold.current = item;
                }}
                stored={stored}
                later={() => {
                  reset();
                  setWork((prev) => ({
                    ...prev,
                    msg: 'Unter Rückfragen vorgemerkt.',
                  }));
                }}

                partial={record}
                action={action}
                sample={sample}
                letter={letter}
                company={match}
                results={results}
                close={() => {
                  const trigger = mailActionTrigger.current;
                  mailActionTrigger.current = null;
                  forget();
                  reset(true);
                  requestAnimationFrame(() => {
                    const destination =
                      trigger?.isConnected &&
                      !trigger.closest('[inert], [hidden], :disabled')
                        ? trigger
                        : root.current?.querySelector<HTMLElement>('.aWork');
                    destination?.focus({ preventScroll: true });
                    destination?.scrollIntoView?.({
                      block: 'nearest',
                      inline: 'nearest',
                    });
                  });
                }}
                save={(items) => {
                  forget();
                  if (action.index === 0 && letter) {
                    const classified = [...items, ...results].some(
                      (x) =>
                        x.view === 18 &&
                        x.message === letter.id &&
                        x.summary.includes('Technische Anlage'),
                    );
                    setQuestions((q) =>
                      classified
                        ? q.filter((x) => x !== letter.id)
                        : Array.from(new Set([...q, letter.id])),
                    );
                  }
                  record(items);
                  setAction(undefined);
                  setDone(items[0]);
                }}
              />
            ) : letter && sample && (correction || uncertain) ? (
              <Clarify
                key={letter.id}
                sample={sample}
                address={letter.address}
                suggest={(email) =>
                  record([
                    {
                      key: 'contact:' + email,
                      view: 20,
                      summary:
                        'Kontaktvorschlag · ' +
                        email +
                        ' · Dublettenprüfung offen',
                    },
                  ])
                }
                sent={letter.sent}
                problem={
                  correction
                    ? 'Wähle die richtige Firma für diese Nachricht.'
                    : letter.id === 'M-84'
                      ? 'Einkauf Nord verweist auf K-17. Im Dokument steht K-42.'
                      : 'Die Domain gehört zu zwei Firmen. Die Adresse allein genügt nicht.'
                }
                save={(v, rule) => {
                  setQuestions((q) => q.filter((id) => id !== letter.id));
                  setAnswers({ ...answers, [letter.id]: v });
                  if (rule) setRules({ ...rules, [key]: v });
                  setCorrection(false);
                }}
                close={() => {
                  reset();
                  if (uncertain) {
                    setQuestions((q) =>
                      q.includes(letter.id) ? q : [...q, letter.id],
                    );
                    setMarked([]);
                    setOpened('');
                  }
                }}
              />
            ) : done ? (
              <>
                <h2>{done.summary}</h2>
                <div className='aRow'>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-ak='view'
                    data-r9-control='AK9.view'
                    onClick={() => visit(done.view)}
                  >
                    Ergebnis öffnen
                  </Button>
                  <Button variant='ghost' type='button' data-office-action=''
                    data-ak='home'
                    data-r9-control='AK9.home'
                    onClick={() => reset()}
                  >
                    Zur Auswahl
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2>
                  {evidence
                    ? 'Originalbeleg'
                    : letter
                      ? 'Zuordnung'
                      : 'Was möchtest du prüfen?'}
                </h2>
                <p>
                  {evidence ||
                    (mail && marked.length > 1
                      ? 'Mehrere Nachrichten ausgewählt. Bitte einzeln prüfen.'
                      : letter
                        ? sample?.brand
                        : row ||
                          (mail
                            ? 'Markiere eine Nachricht. Die Mail bleibt ungelesen.'
                            : 'Wähle zuerst einen Eintrag.'))}
                </p>
                {launch(view)}
                {sample && (
                  <>
                    {letter && (
                      <>
                        {
                          <>
                            <div className='aPath' data-r9-part='link'>
                              <Building2 />
                              <b>
                                {[
                                  sample.brand,
                                  south
                                    ? sample.second + ' (K-42)'
                                    : sample.primary + ' (' + sample.num + ')',
                                  south ? 'Werk Köln' : sample.site,
                                  ...(letter.id === 'M-89' && !match
                                    ? []
                                    : [
                                        south ? 'PO 4720' : sample.code,
                                        south ? 'Pos. 42' : 'Pos. 02',
                                      ]),
                                ].join(' › ')}
                              </b>
                            </div>
                            <p>
                              {letter.sent ? 'An ' : 'Von '}
                              {south ? 'Einkauf Süd' : sample.nameA}
                            </p>
                            <Disclosure data-fold='why' defaultOpen={panel || undefined}>
                              <CollapsibleTrigger>
                                Warum dieser Kunde?
                                <ChevronDown />
                              </CollapsibleTrigger><CollapsibleContent keepMounted>
                              <div>
                                {Object.entries({
                                  'Gültige Zuordnung':
                                    (answers[letter.id]
                                      ? 'Einzelfall'
                                      : rules[key]
                                        ? 'Bestätigte Regel'
                                        : 'Exakte Adresse') +
                                    ' · ' +
                                    (letter.id === 'M-88'
                                      ? '2026-12-20'
                                      : '2026-12-18'),
                                  [letter.sent ? 'An' : 'Von']: letter.address,
                                  Nummernkreis: sample.scope,
                                  Beleg: ['M-85', 'M-87'].includes(letter.id)
                                    ? 'Nachricht vom 2026-12-18'
                                    : 'Original · Seite 2, Zeile 2',
                                  'Genaues Ziel':
                                    letter.id === 'M-89' && !match
                                      ? 'Auftrag offen'
                                      : [
                                          table?.name,
                                          (south ? 'PO 4720' : sample.code) +
                                            ' / 02',
                                          field?.name || 'Feld gesperrt',
                                        ]
                                          .filter(Boolean)
                                          .join(' · '),
                                  Ausgeschlossen:
                                    (south ? sample.primary : sample.second) +
                                    ' · anderes Werk',
                                }).map(([label, value]) => (
                                  <div className='aLine' key={label}>
                                    <span>{label}</span>
                                    <b>{value}</b>
                                  </div>
                                ))}
                                <Disclosure>
                                  <CollapsibleTrigger>
                                    Details
                                    <ChevronDown />
                                  </CollapsibleTrigger><CollapsibleContent keepMounted>
                                  <div>
                                    <p>
                                      {sample.account} ·{' '}
                                      {south
                                        ? 'B-42 · K-42'
                                        : 'B-17 · ' + sample.num}
                                    </p>
                                  </div>
                                </CollapsibleContent></Disclosure>
                                <div className='aRow'>
                                  <Button variant='ghost' type='button' data-office-action=''
                                    data-ak='wrong'
                                    data-r9-control='AK9.wrong'
                                    data-v={letter.id}
                                    onClick={() => setCorrection(true)}
                                  >
                                    <Repeat />
                                    <span>Falscher Kunde</span>
                                  </Button>
                                  <Button variant='ghost' type='button' data-office-action=''
                                    data-ak='view'
                                    data-r9-control='AK9.view'
                                    data-v='9'
                                    onClick={() => visit(9)}
                                  >
                                    <span>Firma öffnen</span>
                                  </Button>
                                  <Button variant='ghost' type='button' data-office-action=''
                                    data-ak='view'
                                    data-r9-control='AK9.view'
                                    data-v='17'
                                    onClick={() => visit(17)}
                                  >
                                    <span>Auftrag</span>
                                  </Button>
                                </div>
                                {proof && (
                                  <p>
                                    {proof.companyId} · {proof.contactId} ·{' '}
                                    {proof.orderId} ·{' '}
                                    {proof.original.documentId} ·{' '}
                                    {proof.original.location}
                                  </p>
                                )}
                                {proof && (
                                  <>
                                    <table className='my-3 w-full'>
                                      <thead>
                                        <tr>
                                          <th>Position</th>
                                          <th>Wunsch</th>
                                          <th>Bestätigung</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        <tr>
                                          <td>02</td>
                                          <td>{receipt?.value ?? '–'}</td>
                                          <td>{proof.confirmedDate}</td>
                                        </tr>
                                        <tr>
                                          <td>03</td>
                                          <td>–</td>
                                          <td>2027-01-19</td>
                                        </tr>
                                      </tbody>
                                    </table>
                                    {receipt ? (
                                      <p>
                                        Prüfbeleg · {receipt.id} ·{' '}
                                        {new Date(receipt.at).toLocaleString(
                                          'de-DE',
                                        )}
                                      </p>
                                    ) : (
                                      <Button variant='ghost' type='button' data-office-action=''
                                        disabled={
                                          profile.busy || !profile.data?.canConfirmSample
                                        }
                                        onClick={() =>
                                          void profile.save({
                                            action: 'confirm',
                                            message: letter.id,
                                            row: proof.target.rowId,
                                            value: proof.target.value,
                                            field: proof.target.fieldId,
                                          })
                                        }
                                      >
                                        Wunsch für Position 02 im Muster
                                        übernehmen · {proof.target.value}
                                      </Button>
                                    )}
                                    {!receipt && !profile.data?.canConfirmSample && (
                                      <p role='status'>
                                        {t('officeSecurity.sampleConfirmationBlocked')}
                                      </p>
                                    )}
                                  </>
                                )}
                                {profile.error && (
                                  <p role='alert'>{profile.error}</p>
                                )}
                              </div>
                            </CollapsibleContent></Disclosure>
                            {letter.id === 'M-89' && !match && (
                              <Button variant='ghost' type='button' data-office-action=''
                                data-ak='assign'
                                data-r9-control='AK9.assign'
                                onClick={() =>
                                  setAnswers({
                                    ...answers,
                                    [letter.id]: 'B-17',
                                  })
                                }
                              >
                                <Package />
                                Auftrag zuordnen
                              </Button>
                            )}
                            {evidence ? (
                              <>
                                <p>{letter.subject}</p>
                                {sample.attachments === '1' && (
                                  <div className='aLine'>
                                    <span>PDF · Seite 2</span>
                                    <b>02 · 12.01.2027 angefragt</b>
                                  </div>
                                )}
                                <div className='aLine'>
                                  <span>Zuvor bestätigt</span>
                                  <b>10.01.2027</b>
                                </div>
                                <div className='aRow'>
                                  <Button variant='ghost' type='button' data-office-action=''
                                    data-ak='return'
                                    data-r9-control='AK9.return'
                                    onClick={back}
                                  >
                                    Zurück
                                  </Button>
                                  <Button variant='ghost' type='button' data-office-action=''
                                    data-ak='source'
                                    data-r9-control='AK9.source'
                                    onClick={() => selectMail(evidence, 4)}
                                  >
                                    Zur Mail
                                  </Button>
                                </div>
                              </>
                            ) : (
                              <div className='aRow'>
                                {(
                                  [
                                    [9, 'Kunde', Building2],
                                    [17, 'Auftrag', Package],
                                    [11, 'Aufgaben', ListChecks],
                                    [12, 'Termine', CalendarDays],
                                  ] as const
                                ).map(([v, t, Icon]) => (
                                  <Button variant='ghost' type='button' data-office-action=''
                                    key={v}
                                    data-ak='view'
                                    data-r9-control='AK9.view'
                                    data-v={v}
                                    onClick={() => visit(v)}
                                  >
                                    <Icon />
                                    <span>{t}</span>
                                  </Button>
                                ))}
                              </div>
                            )}
                          </>
                        }
                      </>
                    )}
                    {!evidence && (
                      <div className='aRow'>
                        <Button variant='ghost' type='button' data-office-action=''
                          className={letter ? 'chat' : undefined}
                          data-ak='chat'
                          data-r9-control='AK9.chat'
                          onClick={(e) => {
                            opener.current = e.currentTarget;
                            setChat(true);
                          }}
                        >
                          <MessagesSquare />
                          <span>Im Chat fragen</span>
                        </Button>
                        <Button variant='ghost' type='button' data-office-action=''
                          data-ak='config'
                          data-r9-control='AK9.config'
                          aria-expanded={configure || undefined}
                          onClick={(e) => {
                            if (!root.current?.contains(e.currentTarget))
                              remember(e.currentTarget);
                            setup();
                          }}
                        >
                          <span>Aktionen einrichten</span>
                        </Button>
                      </div>
                    )}
                  </>
                )}
                {!sample &&
                  !mail &&
                  versions.map((v) => (
                    <Button variant='ghost' type='button' data-office-action=''
                      className='r14-mail'
                      key={v.flowId}
                      disabled={!row}
                      aria-pressed={selected === v}
                      onClick={() => setSelected(v)}
                    >
                      <ClipboardList />
                      {v.definition.name} · V{v.revision}
                    </Button>
                  ))}
                {!sample && !versions.length && (
                  <p>Noch kein gespeicherter Ablauf für dieses Fachprofil.</p>
                )}
                {selected && (
                  <div className='aTools'>
                    <strong>
                      {row} › {selected.definition.name}
                    </strong>
                    <p>{selected.definition.instructions}</p>
                    <MappingSummary
                      version={selected}
                      tables={nativeTables}
                      custom={profile.data?.profileId === selected.definition.profileId ? profile.permitted : []}
                    />
                    <Button variant='ghost' type='button' data-office-action='' onClick={() => open(selected)}>
                      Entwurf öffnen
                      <ArrowRight />
                    </Button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
        <div className='aFoot' role='status' data-r9-part='status'>
          <FlaskConical />
          {failed
            ? 'Stand geändert oder Speichern fehlgeschlagen. Entwurf bleibt geöffnet.'
            : saving
              ? 'Muster wird gesichert …'
              : work.msg ||
                'Nur Muster · keine echte Änderung und kein Versand'}
        </div>
      </div>
      {chat && sample && (!denied || mailOnly) && (
        <MailChat
          launch={mailOnly ? null : launch(16)}
          profileName={profileName}
          navigate={(target) => {
            setQuestion(false);
            selectMail(
              'M-82',
              target === 'correct' ? 4 : target === 'customer' ? 9 : 17,
            );
            if (target === 'correct') setCorrection(true);
            requestAnimationFrame(() =>
              root.current
                ?.querySelector<HTMLElement>(
                  target === 'correct' ? '.aContent' : '.aWork',
                )
                ?.focus(),
            );
          }}
          selection={question && letter ? [letter.id] : selection}
          question={question}
          sourceBlocked={
            !!uncertain ||
            !!(work.archived && !south) ||
            (letter?.id === 'M-82' && south) ||
            (letter?.id === 'M-83' && !south)
          }
          letters={mailList}
          sample={sample}
          profile={profile}
          close={closeChat}
        />
      )}
    </>
  );
}
