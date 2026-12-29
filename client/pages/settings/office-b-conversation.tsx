import './office-b13-conversation.css';
import { DeveloperRequest } from './office-developer-request.js';
import { PlanTarget } from './office-plan-target.js';
import { officeReplyChoices } from './office-b12-choice.js';
import { triggerText } from '../../locales/office-trigger.js';
import { skillPrompts } from './office-step-skills.js';
import { officeSkills } from '../../../server/providers/crm/office-steps.js';
import { planOfficeRequest, profileQuestion } from './office-b-plan.js';
import { officeEvents, officeQuestions } from './office-b-walk.js';
import { useContext, useEffect, useEffectEvent } from 'react';
import { OfficeProgress } from './office-b-progress.js';
import { settingRequest } from './office-setting-request.js';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from '@nocobase/i18n/client';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Layers,
  Monitor,
  Table2,
  FileText,
  Mail,
  ListChecks,
  Send,
  MessageCircle,
  MessageSquarePlus,
  CircleHelp,
  MessagesSquare,
  Workflow,
  Settings2,
  SlidersHorizontal,
  Search,
  ShieldCheck,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import { Textarea } from '#components/ui/textarea';
import { useCrmApi } from '../../components/crm/api.js';
import { flowProposalText } from '../../locales/office-flow-proposal.js';
import {
  officeSettings,
  settingChange,
  type Setting,
} from '../../../server/providers/crm/office-b-settings.js';
import { useOfficeDialogText } from './office-b-editor.js';
import { useTrialAccess } from './office-trial-access.js';
import { Scene } from '../profile-preview/EditorScene.js';
import type {
  Definition,
  FlowProposalInput,
  FlowProposalResult,
  Version,
} from './office-draft.js';
import { OfficeStructure } from './office-b-structure.js';
import { flowDifferences } from './office-flow-changes.js';

type Catalog = ReturnType<typeof officeSettings>;
type Choice = FlowProposalResult['sources'][number];
type Value = string | number | boolean;
export type OfficeDeskNavigation = {
  stage: number;
  request: number;
  stepId?: string;
};
export type OfficeBlueprint = { intent: string; target: string };
export type OfficeDraftReview = {
  checked: boolean;
  findings: number;
  findingsDetails?: string[];
  failed: boolean;
  audit: () => void;
  save: () => void;
};
type Props = {
  desk?: {
    dirty: boolean;
    checkDraft?: OfficeDraftReview;
    blueprint?: OfficeBlueprint;
    navigation?: OfficeDeskNavigation;
    consumeNavigation: (request: number) => boolean;
  };

  version: Version;
  goals: string[];
  focusStage: (i: number) => void;
  apply: (d: Definition) => void;
  manual: (i: number, target?: 'rules') => void;
  details: (stage: number) => void;
  remember: (paths?: string[]) => void;
  resume?: string[];
  advance: (paths: string[], next: Definition) => void;
  showRules?: boolean;
  country?: () => void;
  close: () => void;
  refresh: () => void;
};
const endpoint = 'systemSettings/officeFlows/proposal';
export function OfficeConversation({
  desk,
  version,
  goals,
  focusStage,
  details,
  resume,
  remember,
  advance,
  apply,
  manual,
  country,
  showRules,
  close,
  refresh,
}: Props) {
  const officeText = useOfficeDialogText();
  const { i18n } = useTranslation();
  const copy = flowProposalText(i18n.language);
  const api = useCrmApi();
  const plan = useContext(PlanTarget);
  const d = version.definition;
  const [brief, setBrief] = useState('');
  const [chain, setChain] = useState(false);
  const reviewBase = {
    ...d,
    instructions: d.instructions.trim()
      ? d.instructions
      : desk?.blueprint?.intent ||
        officeText(
          'Prüfe den bereitgestellten Beleg und zeige das Ergebnis mit Quellen.',
          'Review the supplied evidence and show the result with citations.',
        ),
  };
  const base = {
    formContext: true as const,
    flowId: version.flowId,
    expectedRevision: version.revision,
    definition: chain ? reviewBase : d,
    changes: null,
  };
  const [answered, setAnswered] = useState<string[] | undefined>(resume);
  const [customEvent, setCustomEvent] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Setting>();
  const [value, setValue] = useState<Value[]>([]);
  const [event, setEvent] = useState(d.event);
  const [labels, setLabels] = useState<Map<string, string>>(() => new Map());
  const [choices, setChoices] = useState<Choice[]>([]);
  const [search, setSearch] = useState('');
  const [next, setNext] = useState<number | null>(null);
  const [review, setReview] = useState<FlowProposalResult>();
  const reviewedInput = useRef<FlowProposalInput>(null);
  const [task, setTask] = useState<
    'catalog' | 'choices' | 'preview' | 'accept'
  >();
  const busy = !!task;
  const [error, setError] = useState('');
  const [stepFilter, setStepFilter] = useState<string>();
  const [section, setSection] = useState<number>();
  const [intent, setIntent] = useState<'clarify' | 'supplement'>();
  const [supplement, setSupplement] = useState('');
  const [revisionWish, setRevisionWish] = useState<string>();
  const [contextNote, setContextNote] = useState('');
  const [note, setNote] = useState('');
  const pending = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const clear = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setBrief('');
    setChain(false);
    setCatalog(undefined);
    setAnswered(undefined);
    setReview(undefined);
    reviewedInput.current = null;
    setChoices([]);
    setLabels(new Map());
    setValue([]);
    setTask(undefined);
    setSelected(undefined);
    setError('');
    setFilter('');
    setNote('');
    setIntent(undefined);
    setSupplement('');
    setContextNote('');
    setRevisionWish(undefined);
    setSearch('');
    setSection(undefined);
    setStepFilter(undefined);
  }, [
    setReview,
    setRevisionWish,
    setIntent,
    setSupplement,
    setContextNote,
    setBrief,
  ]);
  useTrialAccess(d.profileId, clear);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  useLayoutEffect(() => {
    if (heading.current?.getClientRects().length) {
      heading.current.focus({ preventScroll: true });
      const panel = heading.current.closest<HTMLElement>('.guided-office');
      if (panel && (selected || review)) panel.scrollTop = 0;
    }
  }, [selected, review]);
  const names: Record<string, string> = {
    manual: officeText('Manuell', 'Manual'),
    both: officeText('Manuell und Ereignis', 'Manual and event'),
    event: officeText('Ereignis', 'Event'),
    dialog: officeText('Gespräch', 'Conversation'),
  };
  const firstAgent = d.steps?.find((step) => step.type === 'Agent');
  // The flow-level agent mirrors the first agent step on the server.
  // Compare that normalized view without concealing any changed step.
  const comparable = firstAgent
    ? { ...d, agent: firstAgent.agent, agentSlot: firstAgent.agentSlot }
    : d;
  function display(v: unknown, field?: Setting): string {
    if (Array.isArray(v)) return v.map((x) => display(x, field)).join(', ');
    if (typeof v === 'boolean') return copy.text(v ? 'yes' : 'no');
    if (typeof v !== 'number' && typeof v !== 'string') return '';
    if (field?.key === 'removeSteps' || field?.key === 'stepOrder') {
      const index = d.steps?.findIndex((step) => step.id === v) ?? -1;
      const step = d.steps?.[index];
      if (step)
        return String(index + 1) + ' · ' + (step.instruction || step.type);
    }
    if (field?.key === 'removeMappings') {
      const index = d.mapping.findIndex(
        (m) =>
          m.binding &&
          'profile:' + m.binding.table + ':' + m.binding.field === v,
      );
      return index >= 0
        ? officeText('Zuordnung ', 'Mapping ') + (index + 1)
        : officeText('Feldzuordnung', 'Field mapping');
    }
    if (field?.reference)
      return (
        labels.get(String(v)) ??
        (field.key === 'readTables'
          ? officeText('Gebundene Tabelle', 'Bound table')
          : String(v))
      );
    if (field?.key === 'documentSkill')
      return v === 'none'
        ? officeText('Keine PDF-Ablage', 'No PDF filing')
        : v === 'invoice'
          ? officeText('Rechnung prüfen und zuordnen', 'Check and match invoice')
          : officeText(
              'Bestellpositionen und Firma prüfen',
              'Check order lines and company',
            );
    if (field?.key === 'goals')
      return goals[Number(String(v).slice(1)) - 1] ?? '';
    return field?.key === 'start' && Object.hasOwn(names, v)
      ? names[v]
      : String(v);
  }
  function title(f: Setting) {
    const index = d.steps?.findIndex((step) => step.id === f.stepId) ?? -1;
    const step = d.steps?.[index];
    return (
      (step ? String(index + 1) + ' · ' + step.type + ' · ' : '') +
      (f.key === 'addSteps'
        ? officeText('Schritt einfügen', 'Add step')
        : f.key === 'moveSteps'
          ? officeText('Schritt verschieben', 'Move step')
          : copy.field(f.key))
    );
  }
  async function request(
    input: FlowProposalInput,
    receive: (r: FlowProposalResult, s: Catalog) => void,
    query = '',
  ) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setTask(
      input.changes
        ? review
          ? 'accept'
          : 'preview'
        : query
          ? 'choices'
          : 'catalog',
    );
    setError('');
    try {
      const { data } = await api<{ data: FlowProposalResult }>(
        endpoint + query,
        'POST',
        input,
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const current = officeSettings(data.schema, input);
      if (
        data.definition.kind !== d.kind ||
        data.definition.profileId !== d.profileId
      )
        throw Error();
      receive(data, current);
    } catch (e) {
      if (controller.signal.aborted) return;
      const status = (e as { status?: number }).status;
      if (status === 409 || status === 403 || status === 401) {
        clear();
        refresh();
        setError(
          status === 409
            ? copy
                .text('conflict')
                .replace('{revision}', String(version.revision))
            : officeText(
                'Zugriff geändert. Öffne den aktuellen Stand.',
                'Access changed. Reopen the current draft.',
              ),
        );
      } else
        setError(
          officeText(
            'Der Entwurf konnte nicht geprüft werden. Prüfe die Pflichtfelder und ihre Kombination.',
            'Could not check the draft. Review the required fields and their combination.',
          ),
        );
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setTask(undefined);
      }
    }
  }
  const countryRequest =
    /^nur\s+deutschland\s+und\s+österreich(?:,?\s+sonst\s+alles\s+gleich)?[.!]?$/iu.test(
      filter.trim(),
    );
  const blockedCountry = officeText(
    'Der Länderfilter benötigt einen gespeicherten, passenden Firmenablauf. Prüfe Quelle und Stand im Formular.',
    'The country filter requires a compatible saved company flow. Check the source and revision in the form.',
  );
  function acceptName(name: string) {
    if (!name.trim()) return;
    apply({ ...d, name: name.trim() });
    plan?.record?.(copy.field('name'), name.trim());
    setNote('');
  }
  function beginChain(message: string) {
    void request({ ...base, definition: reviewBase }, (_, c) => {
      const field = c.fields.find(
        (f) =>
          f.structured?.kind === 'addSteps' &&
          f.structured.types.includes(
            d.kind === 'automation' ? 'Regel' : 'Agent',
          ) &&
          f.structured.types.includes('Zielaktion'),
      );
      if (!field) {
        setError(copy.text('recheck'));
        return;
      }
      setCatalog(c);
      setChain(true);
      setBrief(message.trim());
      setFilter('');
      plan?.record?.(
        officeText('Gestaltung', 'Design'),
        desk?.blueprint
          ? officeText('Vorlage mit Agent gestalten', 'Design from template')
          : officeText('Prüfkette entwerfen', 'Design a review chain'),
      );
      choose(field, c.context);
    });
  }
  function load() {
    if (countryRequest) {
      if (country) country();
      else setError(blockedCountry);
      return;
    }
    if (
      canDesignChain &&
      /[→\n]|\b(?:danach|anschließend|then)\b/iu.test(filter) &&
      !profileIssue
    ) {
      beginChain(filter);
      return;
    }
    void request(base, (_, c) => setCatalog(c));
  }
  function findRevision(wish: string) {
    if (!wish.trim() || busy) return;
    void request({ ...base, definition: d }, (_, current) => {
      // Only leave the current question once its replacement catalog is available.
      setCatalog(current);
      setChain(false);
      setSelected(undefined);
      setReview(undefined);
      reviewedInput.current = null;
      setSection(undefined);
      setStepFilter(undefined);
      setIntent(undefined);
      setAnswered(undefined);
      remember(undefined);
      setFilter(wish.trim());
      setSupplement('');
      setRevisionWish(undefined);
      heading.current?.focus({ preventScroll: true });
    });
  }
  function options(
    f: Setting,
    q: string,
    offset = 0,
    context = catalog?.context,
  ) {
    const params = new URLSearchParams({
      sourceFor: f.reference ?? '',
      q,
      offset: String(offset),
      limit: '20',
    });
    void request(
      base,
      (r, c) => {
        if (c.context !== context) {
          clear();
          setError(
            copy
              .text('conflict')
              .replace('{revision}', String(version.revision)),
          );
          return;
        }
        setChoices((old) => (offset ? [...old, ...r.sources] : r.sources));
        setLabels((old) => {
          const next = new Map(old);
          for (const row of r.sources) next.set(row.id, row.label);
          return next;
        });
        setNext(c.next);
      },
      '?' + params.toString(),
    );
  }
  const questions = officeQuestions(catalog?.fields ?? []);
  function nextQuestion(c: Catalog, paths: string[]) {
    const sequence = officeQuestions(c.fields);
    const valid = paths.filter((path) => sequence.some((f) => f.path === path));
    setAnswered(valid);
    remember(valid);
    setCatalog(c);
    setIntent(undefined);
    const next = sequence.find((f) => !valid.includes(f.path));
    if (next) choose(next, c.context);
    else {
      setSelected(undefined);
      setReview(undefined);
    }
  }
  function begin(paths: string[]) {
    void request(base, (_, c) => {
      queueMicrotask(() => {
        if (heading.current) nextQuestion(c, paths);
      });
    });
  }
  const continueWalk = useEffectEvent(() => {
    if (resume) begin(resume);
  });
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) continueWalk();
    });
    return () => {
      active = false;
    };
  }, []);
  const openSection = useEffectEvent(() => {
    const nav = desk?.navigation;
    if (!nav || !desk?.consumeNavigation(nav.request)) return;
    clear();
    remember(undefined);
    setStepFilter(nav.stepId);
    setSection(nav.stage);
    if (nav.stage < 3 && d.name.trim()) {
      void request({ ...base, definition: d }, (_, c) => setCatalog(c));
    }
    heading.current?.focus({ preventScroll: true });
  });
  const navigationRequest = desk?.navigation?.request;
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) openSection();
    });
    return () => {
      active = false;
    };
  }, [navigationRequest]);
  function choose(f: Setting, context = catalog?.context) {
    setCustomEvent(false);
    setReview(undefined);
    setError('');
    setChoices([]);
    setLabels(new Map());
    setNext(null);
    setSearch('');
    setSelected(f);
    setEvent(d.event);
    focusStage(f.stage);
    setValue(
      f.multiple && Array.isArray(f.current)
        ? f.current.filter((v): v is string => typeof v === 'string')
        : f.reference
          ? []
          : typeof f.current === 'string' ||
              typeof f.current === 'number' ||
              typeof f.current === 'boolean'
            ? [f.current]
            : [],
    );
    if (f.reference) {
      const query = assignment?.value ?? '';
      setSearch(query);
      options(f, query, 0, context);
    } else if (assignment && !f.structured) {
      const raw = assignment.value;
      if (f.options.length) {
        const matches = f.options.filter(
          (o) => display(o, f).toLowerCase() === raw.toLowerCase(),
        );
        setValue(matches.length === 1 ? matches : []);
      } else if (f.schema.type === 'number' || f.schema.type === 'integer') {
        setValue(raw && Number.isFinite(Number(raw)) ? [Number(raw)] : []);
      } else setValue([raw]);
    }
  }
  function browseStage(target: number) {
    if (!desk) {
      details(target);
      return;
    }
    setSelected(undefined);
    setReview(undefined);
    setIntent(undefined);
    setStepFilter(undefined);
    setAnswered(undefined);
    remember(undefined);
    setFilter('');
    setSection(target);
    focusStage(target);
    heading.current?.focus({ preventScroll: true });
  }
  function back() {
    if (intent) {
      setIntent(undefined);
      return;
    }
    setError('');
    if (review) {
      setReview(undefined);
      return;
    }
    if (answered && catalog) {
      if (answered.length) nextQuestion(catalog, answered.slice(0, -1));
      else {
        setAnswered(undefined);
        setCatalog(undefined);
        setSelected(undefined);
      }
      return;
    }
    if (selected) {
      if (chain) {
        setChain(false);
        setCatalog(undefined);
      }
      setSelected(undefined);
      setChoices([]);
      setLabels(new Map());
      return;
    }
    if (catalog || section !== undefined) {
      setStepFilter(undefined);
      setCatalog(undefined);
      setFilter('');
      setSection(undefined);
      return;
    }
    close();
  }
  const starts =
    selected?.path === 'start' && ['event', 'both'].includes(String(value[0]));
  function readStructure(
    sourceFor: string,
    q: string,
    offset: number,
    receive: (rows: Choice[], next: number | null) => void,
  ) {
    const params = new URLSearchParams({
      sourceFor,
      q,
      offset: String(offset),
      limit: '20',
    });
    void request(
      base,
      (result, current) => {
        if (current.context === catalog?.context)
          receive(result.sources, current.next);
        else {
          clear();
          setError(copy.text('recheck'));
        }
      },
      '?' + params.toString(),
    );
  }
  function propose(
    v: unknown = selected?.multiple ? value : value[0],
    field = selected,
    context = catalog?.context,
  ) {
    if (!field || !context) return;
    const changes = settingChange(field, v);
    if (field.path === 'start')
      Object.assign(changes, { event: starts ? event.trim() : '' });
    const input = {
      ...base,
      changes: changes as FlowProposalInput['changes'],
      guided: { path: field.path, context },
    };
    void request(input, (r) => {
      if (!flowDifferences(comparable, r.definition).length) {
        setError(
          officeText(
            'Dieser Wert ist bereits eingestellt.',
            'Already set to this value.',
          ),
        );
        return;
      }
      setIntent(undefined);
      reviewedInput.current = input;
      setReview(r);
    });
  }
  function proposeTask(instruction: string) {
    void request(base, (_, current) => {
      const field = current.fields.find((item) => item.path === 'instructions');
      if (!field) {
        setError(copy.text('recheck'));
        return;
      }
      const updated = [d.instructions.trim(), instruction]
        .filter(Boolean)
        .join('\n');
      setCatalog(current);
      choose(field, current.context);
      setValue([updated]);
      // Finish the catalog request before starting the independently authorized preview.
      queueMicrotask(() => {
        if (heading.current) propose(updated, field, current.context);
      });
    });
  }
  const groups = [
    officeText('Start und Quelle', 'Start and source'),
    officeText('Auftrag und Schritte', 'Task and steps'),
    officeText('Ergebnis', 'Output'),
  ];
  const assignment = settingRequest(filter);
  const list = catalog?.fields.filter((f) =>
    assignment
      ? [title(f), copy.field(f.key), f.path].some(
          (label) => label.toLowerCase() === assignment.key.toLowerCase(),
        )
      : filter.trim()
        ? title(f)
            .toLocaleLowerCase()
            .includes(filter.trim().toLocaleLowerCase())
        : f.stage === section && (!stepFilter || f.stepId === stepFilter),
  );
  const profileIssue = profileQuestion(filter, d.profileName);
  const freeTask =
    !profileIssue &&
    !countryRequest &&
    !assignment &&
    filter.trim().length > 8 &&
    !list?.length &&
    catalog?.fields.find((f) => f.path === 'instructions');
  const parsed = freeTask ? planOfficeRequest(filter, d.kind) : undefined;
  const suggestions: { field: Setting; values: Value[]; event?: string }[] = [];
  if (parsed && !parsed.question) {
    function suggest(
      path: string,
      proposal: Value | Value[] | undefined,
      trigger?: string,
    ) {
      const field = catalog?.fields.find(
        (f) => f.path === path && !f.reference && !f.stepId,
      );
      if (!field || proposal === undefined) return;
      const values = Array.isArray(proposal) ? proposal : [proposal];
      if (
        field.options.length &&
        values.some((v) => !field.options.includes(v))
      )
        return;
      if (
        JSON.stringify(field.current) === JSON.stringify(proposal) &&
        (!trigger || trigger === d.event)
      )
        return;
      suggestions.push({ field, values, event: trigger });
    }
    if (parsed.event) suggest('start', parsed.start, parsed.event);
    if (
      parsed.goals.length > 1 ||
      parsed.goals[0] !== 'O1' ||
      parsed.format ||
      /zeig|auskunft|beantworte/iu.test(filter)
    )
      suggest('goals', parsed.goals);
    suggest('sourceSettings.origin', parsed.origin);
    suggest('sourceSettings.time', parsed.time);
    if (parsed.time) suggest('sourceSettings.repeat', parsed.repeat);
    suggest('outputSettings.format', parsed.format);
    suggest('outputSettings.folder', parsed.folder);
    suggest('documentSkill', parsed.skill);
  }
  const ruleLink =
    (/^(regeln?|rules?)$/iu.test(filter.trim()) ||
      (section === 1 && !filter.trim())) &&
    catalog?.capabilities.some(
      (c) => c.control === 'rules' && c.path === 'ruleIds',
    );
  const number =
    selected?.schema.type === 'integer' || selected?.schema.type === 'number';
  const canSubmit =
    selected &&
    (selected.multiple
      ? value.length >= (selected.schema.minItems ?? 0) &&
        value.length <= (selected.schema.maxItems ?? Infinity)
      : value[0] !== undefined &&
        String(value[0]).trim().length >= (selected.schema.minLength ?? 0)) &&
    (!number ||
      (typeof value[0] === 'number' &&
        (selected.schema.type !== 'integer' || Number.isInteger(value[0])) &&
        value[0] >= (selected.schema.minimum ?? -Infinity) &&
        value[0] <= (selected.schema.maximum ?? Infinity))) &&
    (!starts || event.trim());
  const trigger = selected?.path === 'event';
  const triggerValue = trigger ? String(value[0] ?? '') : event;
  const conflict =
    selected?.path === 'goals' && d.mapping.length > 0 && !value.includes('O2');
  const unchanged =
    selected &&
    !selected.reference &&
    JSON.stringify(selected.multiple ? value : value[0]) ===
      JSON.stringify(selected.current) &&
    (!starts || event === d.event);
  const goalDetails: Record<string, [typeof Layers, string]> = {
    O1: [Monitor, officeText('Ergebnis direkt ansehen', 'View the result here')],
    O2: [Table2, officeText('Werte Feldern zuordnen', 'Map values to fields')],
    O3: [FileText, officeText('Datei und Ablage festlegen', 'Set file and folder')],
    O4: [Mail, officeText('Nachricht vorbereiten', 'Prepare a message')],
    O5: [ListChecks, officeText('Aufgabe oder Termin planen', 'Plan a task or event')],
    O6: [Send, officeText('Empfänger und Umfang wählen', 'Select recipient and scope')],
  };
  const activeStep = selected?.stepId
    ? d.steps?.find((s) => s.id === selected.stepId)
    : undefined;
  const approvedSkills =
    questions.find((f) => f.stepId === activeStep?.id && f.key === 'skills')
      ?.options ?? [];
  const prompts = skillPrompts(officeText);
  const designQuestion = (f: Setting) => {
    if (activeStep?.type === 'Agent') {
      if (f.key === 'agent')
        return officeText(
          'Welcher Fachagent übernimmt diesen Schritt?',
          'Which agent handles this step?',
        );
      if (f.key === 'skills')
        return officeText(
          'Welche Fähigkeiten braucht der Fachagent hier?',
          'Which skills does this step require?',
        );
      if (f.key === 'instruction')
        return officeText(
          'Was soll der Fachagent konkret tun?',
          'What should the agent do?',
        );
    }
    switch (f.path) {
      case 'instructions':
        return officeText(
          'Welchen Auftrag soll ich ausführen?',
          'What task should I perform?',
        );
      case 'start':
        return officeText('Wie soll der Ablauf starten?', 'How should the flow start?');
      case 'event':
        return officeText('Was löst den Ablauf aus?', 'What triggers this flow?');
      case 'sourceSettings.origin':
        return officeText(
          'Woher kommen die Informationen?',
          'Where should the information come from?',
        );
      case 'sourceSettings.readTables':
        return officeText('Welche Tabellen darf ich lesen?', 'Which tables may I read?');
      case 'name':
        return officeText('Wie soll der Ablauf heißen?', 'What is the flow called?');
      default:
        return title(f);
    }
  };
  function describeDifference(
    path: string[],
    value: unknown,
    definition: Definition,
  ) {
    if (path[2] === 'routes' && typeof value === 'string') {
      const index = definition.steps?.findIndex((s) => s.id === value) ?? -1;
      return index < 0
        ? officeText('Ziel fehlt', 'Missing destination')
        : String(index + 1) + ' · ' + definition.steps![index].instruction;
    }
    if (path[0] === 'stepOrder' && Array.isArray(value)) {
      return value
        .map((id) => {
          const step = definition.steps?.find((item) => item.id === id);
          return step?.instruction || step?.type || '';
        })
        .filter(Boolean)
        .join(' → ');
    }
    const field = questions.find((item) => item.path === path.join('.'));
    return display(value, field);
  }
  function differenceTitle(path: string[], proposed: Definition) {
    if (path[2] === 'resultRules')
      return (
        String((proposed.steps?.findIndex((s) => s.id === path[1]) ?? -1) + 1) +
        ' · ' +
        (path[3] === 'categories'
          ? officeText('Erlaubte Kategorien', 'Allowed categories')
          : officeText(
              'Pflichtfelder mit Originalbeleg',
              'Required fields with evidence',
            ))
      );
    if (path[2] === 'routes') {
      const key = path[3];
      const name = {
        yes: officeText('Ein Treffer', 'One match'),
        no: officeText('Kein Treffer', 'No matches'),
        many: officeText('Mehrere Treffer', 'Multiple matches'),
        next: officeText('Danach', 'Next'),
        unknown: officeText('Unklar', 'Unknown'),
        onSignal: officeText('Bei Antwort', 'On reply'),
      }[key];
      return (
        String((proposed.steps?.findIndex((s) => s.id === path[1]) ?? -1) + 1) +
        ' · ' +
        name
      );
    }
    if (path[0] === 'stepOrder')
      return officeText('Reihenfolge der Schritte', 'Step order');
    const key = path.at(-1) ?? '';
    if (
      path[0] === 'sourceSettings' &&
      path[1] === 'trigger' &&
      (key === 'tenantId' ||
        key === 'sourceId' ||
        key === 'date' ||
        key === 'zone' ||
        key === 'dst' ||
        key === 'event' ||
        key === 'owner')
    ) {
      return copy.field('trigger') + ' · ' + triggerText(i18n.language)(key);
    }
    const label = key === 'id' ? officeText('Kennung', 'Identifier') : copy.field(key);
    if (path[0] === 'steps') {
      const after = proposed.steps?.findIndex((s) => s.id === path[1]) ?? -1;
      const i =
        after >= 0
          ? after
          : (comparable.steps?.findIndex((s) => s.id === path[1]) ?? -1);
      if (i >= 0) return officeText('Schritt ', 'Step ') + (i + 1) + ' · ' + label;
    }
    return selected && key === selected.key ? title(selected) : label;
  }
  const canDesignChain =
    !d.steps?.length && d.goals.length === 1 && d.goals[0] === 'O1';
  const taskReplies =
    version.revision || desk?.blueprint || d.instructions.trim()
      ? officeReplyChoices(d.kind, officeText).filter(
          ({ instruction }, i) =>
            !d.instructions.includes(instruction) &&
            (d.kind !== 'workflow' ||
              i !== 0 ||
              /bestell|auftragspost|position|\borders?\b/iu.test(
                [d.name, d.instructions, desk?.blueprint?.intent].join(' '),
              ) ||
              (!desk?.blueprint && !version.revision)),
        )
      : [];
  const reviewStage = desk && section !== undefined && section >= 3;
  const draftReview = desk?.checkDraft;
  function questionHeading() {
    if (reviewStage)
      return section === 4
        ? officeText('Entwurf speichern', 'Save draft')
        : officeText('Gesamten Entwurf prüfen', 'Review the full draft');
    if (review)
      return officeText('Passt diese Änderung?', 'Does this change look right?');
    if (selected) {
      if (chain && selected.structured?.kind === 'addSteps')
        return officeText(
          'Wie soll der Ablauf funktionieren?',
          'How should the process work?',
        );
      if (answered && selected.path === 'goals')
        return officeText('Was soll am Ende entstehen?', 'What should the result be?');
      return answered || activeStep?.type === 'Agent'
        ? designQuestion(selected)
        : title(selected);
    }
    if (answered && catalog)
      return officeText('Passen die Bausteine zusammen?', 'Do the parts fit together?');
    if (desk && catalog && !filter.trim() && section !== undefined)
      return groups[section];
    if (assignment && list && list.length > 1)
      return officeText(
        'Wo soll die Änderung gelten?',
        'Where should the change apply?',
      );
    if (!d.name.trim())
      return d.kind === 'chat'
        ? officeText('Wie soll der Fachchat heißen?', 'What is the chat called?')
        : officeText('Wie soll der Ablauf heißen?', 'What is the flow called?');
    if (!version.revision && !d.instructions.trim())
      return officeText('Wie möchtest du starten?', 'How would you like to start?');
    return officeText('Was möchtest du anpassen?', 'What would you like to adjust?');
  }
  const differences = review
    ? flowDifferences(comparable, review.definition).sort(
        (a, b) =>
          Number(b.path[0] === 'stepOrder') - Number(a.path[0] === 'stepOrder'),
      )
    : [];
  return (
    <div className='guide-main guide-conversation'>
      <div className='guide-thread'>
        <MessagesSquare aria-hidden='true' />
        <b>{officeText('Gespräch', 'Conversation')}</b>
        <span>{d.profileName}</span>
      </div>
      <div className='guide-hero'>
        <span className='desk-art'>
          <Scene n={0} />
        </span>
        <div className='guide-kicker'>
          <Sparkles />
          {officeText('Entwickleragent', 'Developer agent')} ·{' '}
          {version.revision ? 'V' + version.revision : officeText('Neu', 'New')}
        </div>
        <h2 tabIndex={-1} ref={heading}>
          {questionHeading()}
        </h2>
      </div>
      {!reviewStage && (
        <OfficeProgress
          step={review ? 2 : catalog ? 1 : 0}
          task={task}
          blocked={!!error || (!!review && !review.preview.ok)}
          navigate={
            desk && !busy
              ? (target) => {
                  if (target === 0) {
                    clear();
                    remember(undefined);
                    setStepFilter(undefined);
                  } else if (target === 1 && review) setReview(undefined);
                }
              : undefined
          }
        />
      )}
      <div className='guide-body'>
        {d.name.trim() &&
          !(chain && selected && !review) &&
          (desk || !catalog) && (
            <form
              className='conversation-message'
              onSubmit={(e) => {
                e.preventDefault();
                if (busy) return;
                if (!catalog && !reviewStage) load();
                else if (review || selected || reviewStage) {
                  if (!supplement.trim()) return;
                  if (selected?.path === 'instructions') {
                    const updated = [
                      String(value[0] ?? '').trim(),
                      supplement.trim(),
                    ]
                      .filter(Boolean)
                      .join('\n');
                    setReview(undefined);
                    reviewedInput.current = null;
                    setValue([updated]);
                    setSupplement('');
                    plan?.record?.(
                      officeText('Ergänzung', 'Addition'),
                      supplement.trim(),
                    );
                    propose(updated);
                    return;
                  }
                  setContextNote(supplement.trim());
                  plan?.record?.(
                    officeText('Zusatzinfo', 'Additional detail'),
                    supplement.trim(),
                  );
                  setSupplement('');
                } else findRevision(supplement);
              }}
            >
              <label htmlFor='guide-search'>
                {review || selected || reviewStage
                  ? officeText(
                      'Zusatzinfo für dieses Gespräch',
                      'Additional detail for this conversation',
                    )
                  : officeText(
                      'Dein Änderungswunsch oder deine Zusatzinfo',
                      'Your request or additional detail',
                    )}
              </label>
              <div className='conversation-entry'>
                <Textarea
                  rows={1}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  id='guide-search'
                  value={!catalog && !reviewStage ? filter : supplement}
                  maxLength={8000}
                  placeholder={officeText('Antwort schreiben …', 'Write a reply …')}
                  onChange={(e) => {
                    setError('');
                    if (!catalog && !reviewStage) setFilter(e.target.value);
                    else setSupplement(e.target.value);
                  }}
                />
                <Button
                  type='submit'
                  disabled={
                    busy ||
                    !(!catalog && !reviewStage ? filter : supplement).trim()
                  }
                >
                  <Send />
                  {officeText('Senden', 'Send')}
                </Button>
              </div>
              {contextNote && (
                <p role='status'>
                  {officeText('Gesprächsnotiz', 'Conversation note')} · {contextNote}
                </p>
              )}
            </form>
          )}
        {!catalog && !reviewStage && d.name.trim() && filter.trim() && !busy && (
          <DeveloperRequest
            key={version.flowId + '/' + version.revision}
            version={version}
            goal={filter}
            refresh={refresh}
            apply={(next) => {
              plan?.record?.(copy.field('instructions'), filter.trim());
              apply(next);
            }}
          />
        )}
        {desk && stepFilter && catalog && !selected && !filter.trim() && (
          <p className='office-decision-hint'>
            {d.steps?.find((step) => step.id === stepFilter)?.instruction ||
              officeText('Schritteinstellungen', 'Step settings')}
          </p>
        )}
        {answered && catalog && (
          <p role='status' className='office-decision-hint'>
            {officeText('Besprochen', 'Reviewed')} · {answered.length} /{' '}
            {questions.length}{' '}
            {selected?.path !== 'goals' && (
              <>
                {' '}
                ·{' '}
                {display(
                  d.goals,
                  questions.find((f) => f.path === 'goals'),
                )}
              </>
            )}
          </p>
        )}
        {selected?.structured && (
          <div hidden={!!review}>
            <OfficeStructure
              key={selected.path}
              chain={chain}
              brief={brief}
              reviewing={!!review}
              blueprint={desk?.blueprint}
              action={selected.structured}
              definition={d}
              busy={busy}
              language={i18n.language}
              read={readStructure}
              propose={propose}
            />
          </div>
        )}
        {reviewStage ? null : !d.name.trim() ? (
          <form
            className='guide-composer guide-name'
            onSubmit={(e) => {
              e.preventDefault();
              acceptName(note);
            }}
          >
            <label htmlFor='guide-name'>
              {officeText('Deine Antwort', 'Your reply')}
            </label>
            <div className='conversation-entry'>
              <Input
                id='guide-name'
                placeholder={
                  d.kind === 'chat'
                    ? officeText('z. B. Fragen zu Angeboten', 'e.g. Quote questions')
                    : d.kind === 'automation'
                      ? officeText('z. B. Rechnungen ablegen', 'e.g. File invoices')
                      : officeText('z. B. Bestellungen prüfen', 'e.g. Check orders')
                }
                aria-label={copy.field('name')}
                value={note}
                maxLength={140}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button
                type='submit'
                disabled={!note.trim()}
                aria-label={officeText('Senden · Namen übernehmen', 'Send · Use name')}
              >
                <Send />
                {officeText('Senden', 'Send')}
              </Button>
            </div>
            <div className='conversation-replies'>
              {officeReplyChoices(d.kind, officeText).map(({ name }, i) => (
                <Button
                  key={name}
                  type='button'
                  size='sm'
                  variant='outline'
                  className='conversation-reply'
                  onClick={() => acceptName(name)}
                >
                  <i aria-hidden='true'>{i + 1}</i>
                  <span>{name}</span>
                  {i === 0 && <small>{officeText('Empfohlen', 'Recommended')}</small>}
                </Button>
              ))}
            </div>
          </form>
        ) : !catalog ? (
          <div className='conversation-replies'>
            {canDesignChain && (
              <Button
                type='button'
                className='guide-command'
                variant='ghost'
                disabled={busy}
                onClick={() => beginChain(filter)}
              >
                <i aria-hidden='true'>{1}</i>
                <span>
                  {desk?.blueprint
                    ? officeText('Vorlage mit Agent gestalten', 'Design from template')
                    : officeText('Prüfkette entwerfen', 'Design a review chain')}
                  <em>{officeText('Empfohlen', 'Recommended')}</em>
                  <small>
                    {officeText(
                      'Eigene Aufgaben, Entscheidungen und Wartezeiten aus einer Beschreibung vorbereiten.',
                      'Plan custom tasks, decisions and waits from a description.',
                    )}
                  </small>
                </span>
                <ChevronRight />
              </Button>
            )}
            {taskReplies.map(({ label, instruction }, i) => (
              <Button
                key={label}
                type='button'
                className='conversation-reply'
                variant='outline'
                disabled={busy}
                onClick={() => proposeTask(instruction)}
              >
                <i aria-hidden='true'>{(canDesignChain ? 2 : 1) + i}</i>
                <span>{label}</span>
                {!canDesignChain && !i && (
                  <small>{officeText('Empfohlen', 'Recommended')}</small>
                )}
              </Button>
            ))}
            <Button
              type='button'
              className='guide-command'
              variant='ghost'
              disabled={busy}
              onClick={() => {
                setFilter('');
                begin([]);
              }}
            >
              <i aria-hidden='true'>
                {(canDesignChain ? 2 : 1) + taskReplies.length}
              </i>
              <span>
                {officeText('Schritt für Schritt gestalten', 'Design step by step')}
                {!canDesignChain && !taskReplies.length && (
                  <em>{officeText('Empfohlen', 'Recommended')}</em>
                )}
                <small>
                  {officeText(
                    'Ziel wählen, alle Einstellungen durchgehen und prüfen',
                    'Choose a goal, review every setting and check the draft',
                  )}
                </small>
              </span>
              <ChevronRight />
            </Button>
            <Button
              type='button'
              variant='ghost'
              className='guide-command'
              disabled={busy}
              onClick={() => {
                setFilter('');
                void request(base, (_, c) => setCatalog(c));
              }}
            >
              <i aria-hidden='true'>
                {(canDesignChain ? 3 : 2) + taskReplies.length}
              </i>
              <span>
                {officeText('Alle Einstellungen anzeigen', 'Show all settings')}
                <small>
                  {officeText(
                    'Aktuelle Auswahl für dieses Profil',
                    'Current choices for this profile',
                  )}
                </small>
              </span>
              <ChevronRight />
            </Button>
          </div>
        ) : answered && !selected ? (
          <div className='guide-library'>
            {catalog.capabilities.some(
              (c) => c.target?.selection === 'profile',
            ) && (
              <Button
                type='button'
                variant='ghost'
                className='guide-command'
                onClick={() => details(0)}
              >
                <Layers />
                <span>
                  {officeText('Profil auswählen', 'Choose profile')}
                  <small>{d.profileName}</small>
                </span>
                <ChevronRight />
              </Button>
            )}
            {country &&
              catalog.capabilities.some(
                (c) => c.target?.surface === 'countryReview',
              ) && (
                <Button
                  type='button'
                  variant='ghost'
                  className='guide-command'
                  onClick={country}
                >
                  <SlidersHorizontal />
                  <span>
                    {officeText('Länderfilter prüfen', 'Review country filter')}
                  </span>
                  <ChevronRight />
                </Button>
              )}
            {[...groups, officeText('Zusammenspiel prüfen', 'Check dependencies')].map(
              (label, i) => (
                <Button
                  type='button'
                  key={label}
                  variant='ghost'
                  className='guide-command'
                  onClick={() => browseStage(i)}
                >
                  {i === 3 ? <ShieldCheck /> : <SlidersHorizontal />}
                  <span>
                    {label}
                    <small>
                      {
                        [
                          officeText('Profil und Auslöser', 'Profile and trigger'),
                          officeText(
                            'Reihenfolge, Regeln und Verzweigungen',
                            'Order, rules and branches',
                          ),
                          officeText(
                            'Ziele und Feldzuordnung',
                            'Goals and field mapping',
                          ),
                          officeText(
                            'Gesamten Entwurf ohne Aktivierung prüfen',
                            'Check the full draft without activation',
                          ),
                        ][i]
                      }
                    </small>
                  </span>
                  <ChevronRight />
                </Button>
              ),
            )}
          </div>
        ) : !selected ? (
          <div className='guide-library'>
            <Input
              value={filter}
              aria-label={officeText('Einstellungen suchen', 'Search settings')}
              placeholder={officeText('Einstellung suchen', 'Find a setting')}
              onChange={(e) => {
                setError('');
                setFilter(e.target.value);
              }}
            />
            {!filter.trim() && (
              <div className='guide-groups'>
                {groups.map((label, i) => (
                  <Button
                    key={label}
                    type='button'
                    variant='ghost'
                    aria-pressed={section === i}
                    onClick={() => {
                      setStepFilter(undefined);
                      setSection(i);
                      focusStage(i);
                    }}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            )}
            {section === undefined && !filter.trim() && (
              <p>
                {officeText(
                  'Wähle einen Bereich oder suche nach einem Feld.',
                  'Choose a section or search for a field.',
                )}
              </p>
            )}
            {!desk && section !== undefined && !filter.trim() && (
              <Button
                type='button'
                variant='ghost'
                className='guide-command'
                onClick={() => details(section)}
              >
                {section === 1 ? (
                  <Workflow />
                ) : section === 0 ? (
                  <Settings2 />
                ) : (
                  <SlidersHorizontal />
                )}
                <span>
                  {
                    [
                      officeText('Start und Zeitplan', 'Start and schedule'),
                      officeText(
                        'Schritte einfügen und verschieben',
                        'Add and move steps',
                      ),
                      officeText('Ziele und Felder zuordnen', 'Map targets and fields'),
                    ][section]
                  }
                  <small>
                    {officeText(
                      'Hier im Gespräch bearbeiten',
                      'Edit in this conversation',
                    )}
                  </small>
                </span>
                <ChevronRight />
              </Button>
            )}
            {list?.map((f) => (
              <Button
                type='button'
                variant='ghost'
                key={f.path}
                className='guide-command'
                onClick={() => choose(f)}
              >
                {f.stepId ? (
                  <Workflow />
                ) : f.stage === 2 ? (
                  <SlidersHorizontal />
                ) : (
                  <Layers />
                )}
                <span>
                  {title(f)}
                  <small>
                    {f.structured
                      ? officeText('Im Entwurf prüfen', 'Review in draft')
                      : f.reference
                        ? officeText('Aktuelle Auswahl abrufen', 'Load current choices')
                        : display(f.current, f) || copy.text('empty')}
                  </small>
                </span>
                <ChevronRight />
              </Button>
            ))}
            {desk && section !== undefined && !filter.trim() && (
              <Button
                type='button'
                variant='outline'
                onClick={() => details(section)}
              >
                <SlidersHorizontal />
                {officeText('Weitere Konfiguration öffnen', 'Open additional settings')}
              </Button>
            )}
            {countryRequest &&
              (country ? (
                <Button
                  type='button'
                  variant='ghost'
                  className='guide-command'
                  onClick={country}
                >
                  <SlidersHorizontal />
                  <span>
                    {officeText('Länderfilter prüfen', 'Review country filter')}
                    <small>
                      {officeText(
                        'Nur Deutschland und Österreich',
                        'Only Germany and Austria',
                      )}
                    </small>
                  </span>
                  <ChevronRight />
                </Button>
              ) : (
                <p role='status'>{blockedCountry}</p>
              ))}
            {ruleLink && !showRules && !!filter.trim() && (
              <p role='status'>
                {officeText(
                  'Für dieses Profil ist keine Regel zur Auswahl freigegeben.',
                  'There are no approved rules to choose in this profile.',
                )}
              </p>
            )}
            {ruleLink && showRules && (
              <Button
                type='button'
                variant='ghost'
                className='guide-command'
                onClick={() => manual(1, 'rules')}
              >
                <SlidersHorizontal />
                <span>
                  {officeText('Regeln auswählen', 'Choose rules')}
                  <small>
                    {officeText(
                      'Im Formular für dieses Profil',
                      'In the form for this profile',
                    )}
                  </small>
                </span>
                <ChevronRight />
              </Button>
            )}
            {profileIssue && <p role='alert'>{profileIssue}</p>}
            {parsed?.question &&
              !parsed.question.startsWith('Welches Ergebnis') && (
                <p role='status'>{parsed.question}</p>
              )}
            {suggestions.length > 0 && (
              <p>
                {officeText(
                  'Welchen Teil möchtest du zuerst prüfen?',
                  'Which part would you like to review first?',
                )}
              </p>
            )}
            {suggestions.map(({ field, values, event: trigger }) => (
              <Button
                key={field.path}
                type='button'
                variant='ghost'
                className='guide-command'
                data-suggestion={field.path}
                onClick={() => {
                  choose(field);
                  setValue(values);
                  if (trigger) setEvent(trigger);
                }}
              >
                {field.stage === 0 ? (
                  <Settings2 />
                ) : field.stage === 1 ? (
                  <Workflow />
                ) : (
                  <SlidersHorizontal />
                )}
                <span>
                  {title(field)}
                  <small>
                    {trigger
                      ? [display(values, field), trigger].join(' · ')
                      : display(values, field)}
                  </small>
                </span>
                <ChevronRight />
              </Button>
            ))}
            {freeTask &&
              (!parsed?.question ||
                parsed.question.startsWith('Welches Ergebnis')) && (
                <Button
                  type='button'
                  variant='ghost'
                  className='guide-command'
                  onClick={() => {
                    choose(freeTask);
                    setValue([filter.trim()]);
                  }}
                >
                  <MessageCircle />
                  <span>
                    {officeText('Als Auftrag vorschlagen', 'Propose as task')}
                    <small>
                      {officeText(
                        'Text zur Prüfung übernehmen. Noch nichts speichern.',
                        'Use this text for review without saving.',
                      )}
                    </small>
                  </span>
                  <ChevronRight />
                </Button>
              )}
            {!countryRequest &&
              !ruleLink &&
              !freeTask &&
              !profileIssue &&
              (section !== undefined || filter.trim()) &&
              !list?.length && (
                <p role='status'>
                  {officeText(
                    'Keine passende Einstellung. Probiere einen anderen Begriff.',
                    'No setting found. Try a different term.',
                  )}
                </p>
              )}
          </div>
        ) : review ? (
          <div className='guide-proof'>
            {comparable.sourceSettings?.trigger &&
              !review.definition.sourceSettings?.trigger &&
              comparable.event === review.definition.event && (
                <p role='status'>
                  {copy.text('triggerDetailsRemoved')} {review.definition.event}
                </p>
              )}
            <dl>
              {differences.map((diff) => (
                <div
                  key={JSON.stringify(diff.path)}
                  className='guide-difference'
                >
                  <dt>{differenceTitle(diff.path, review.definition)}</dt>
                  <dd>
                    <small>{copy.text('before')}</small>
                    <strong>
                      {describeDifference(diff.path, diff.before, comparable) ||
                        '—'}
                    </strong>
                  </dd>
                  <dd aria-hidden='true'>
                    <ArrowRight />
                  </dd>
                  <dd>
                    <small>{officeText('Vorschlag', 'Proposal')}</small>
                    <strong>
                      {describeDifference(
                        diff.path,
                        diff.after,
                        review.definition,
                      ) || '—'}
                    </strong>
                  </dd>
                </div>
              ))}
            </dl>
            <p role='status'>
              <ShieldCheck />
              {review.preview.ok && review.proof
                ? officeText(
                    'Probe bestanden. Die Änderung bleibt im Formular, bis du speicherst.',
                    'Preview passed. The change stays in the form until saved.',
                  )
                : review.preview.reason || copy.text('recheck')}
            </p>
            <Button
              type='button'
              disabled={
                busy ||
                revisionWish !== undefined ||
                !review.preview.ok ||
                !review.proof
              }
              onClick={() => {
                const input = reviewedInput.current;
                if (!input) return;
                void request(input, (r) => {
                  if (
                    r.proof &&
                    r.proof === review.proof &&
                    r.preview.ok &&
                    !flowDifferences(r.definition, review.definition).length
                  ) {
                    plan?.record?.(
                      title(selected),
                      display(selected.multiple ? value : value[0], selected) ||
                        officeText('Übernommen', 'Applied'),
                    );
                    if (answered)
                      advance([...answered, selected.path], r.definition);
                    else apply(r.definition);
                  } else {
                    setReview(undefined);
                    setError(copy.text('recheck'));
                  }
                });
              }}
            >
              <Check />
              {officeText('In den Entwurf übernehmen', 'Apply to draft')}
            </Button>
          </div>
        ) : selected.structured ? null : (
          <form
            className='guide-answer'
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit && !busy && !conflict) propose();
            }}
          >
            {!selected.reference &&
              !answered &&
              !(unchanged && selected.key === 'instruction') && (
                <p>
                  {copy.text('current')} ·{' '}
                  {display(selected.current, selected) || copy.text('empty')}
                </p>
              )}
            {selected.reference && (
              <div className='guide-reference'>
                <Input
                  aria-label={officeText('Auswahl durchsuchen', 'Search choices')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      options(selected, search);
                    }
                  }}
                />
                <Button
                  type='button'
                  disabled={busy}
                  onClick={() => options(selected, search)}
                >
                  <Search />
                  {officeText('Suchen', 'Search')}
                </Button>
              </div>
            )}
            {selected.multiple &&
              (!answered ||
                selected.reference ||
                selected.options.length > 1) && (
                <p role='status'>
                  {officeText('Ausgewählt', 'Selected')} · {value.length}
                  {selected.schema.maxItems !== undefined
                    ? ' / ' +
                      (selected.reference
                        ? selected.schema.maxItems
                        : Math.min(
                            selected.options.length,
                            selected.schema.maxItems,
                          ))
                    : ''}
                  {value.length > 0 && ' · ' + display(value, selected)}
                </p>
              )}
            {trigger || starts ? (
              <div className='guide-library'>
                {officeEvents(d.event).map((option) => (
                  <Button
                    type='button'
                    variant='ghost'
                    className='guide-command'
                    key={option}
                    aria-pressed={!customEvent && triggerValue === option}
                    onClick={() => {
                      setCustomEvent(false);
                      if (trigger) setValue([option]);
                      else setEvent(option);
                    }}
                  >
                    {triggerValue === option && !customEvent ? (
                      <Check />
                    ) : (
                      <Workflow />
                    )}
                    <span>{option}</span>
                    <ChevronRight />
                  </Button>
                ))}
                <Button
                  type='button'
                  variant='ghost'
                  className='guide-command'
                  aria-pressed={customEvent}
                  onClick={() => {
                    setCustomEvent(true);
                    if (trigger) setValue([]);
                    else setEvent('');
                  }}
                >
                  <MessageSquarePlus />
                  <span>{officeText('Eigenes Ereignis', 'Custom event')}</span>
                  <ChevronRight />
                </Button>
              </div>
            ) : null}
            {selected.reference || selected.options.length > 0 ? (
              <>
                <div
                  className={
                    selected.path === 'goals'
                      ? 'office-goal-choices'
                      : 'contents'
                  }
                >
                  {(selected.reference
                    ? choices.map((c) => ({ id: c.id, label: c.label }))
                    : selected.options.map((id) => ({
                        id,
                        label: display(id, selected),
                      }))
                  ).map(({ id, label }) => {
                    const hint =
                      selected.path === 'goals'
                        ? goalDetails[String(id)]
                        : undefined;
                    const Icon = hint?.[0] ?? Layers;
                    return (
                      <Button
                        type='button'
                        variant='ghost'
                        key={String(id)}
                        aria-label={hint ? label : undefined}
                        className='guide-command'
                        aria-pressed={value.includes(id)}
                        disabled={
                          busy ||
                          (selected.multiple &&
                            !value.includes(id) &&
                            value.length >=
                              (selected.schema.maxItems ?? Infinity))
                        }
                        onClick={() =>
                          setValue((old) =>
                            selected.multiple
                              ? old.includes(id)
                                ? old.filter((x) => x !== id)
                                : [...old, id]
                              : [id],
                          )
                        }
                      >
                        {value.includes(id) && !hint ? <Check /> : <Icon />}
                        <span>
                          {label}
                          {hint && <small>{hint[1]}</small>}
                        </span>
                        {hint && value.includes(id) ? (
                          <Check />
                        ) : (
                          <ChevronRight />
                        )}
                      </Button>
                    );
                  })}
                </div>
                {selected.reference && !busy && !choices.length && (
                  <p>
                    {officeText(
                      'Keine freigegebene Auswahl gefunden.',
                      'No permitted choices found.',
                    )}
                  </p>
                )}
                {selected.reference && next !== null && (
                  <Button
                    type='button'
                    disabled={busy}
                    variant='outline'
                    onClick={() => options(selected, search, next)}
                  >
                    {officeText('Weitere anzeigen', 'Show more')}
                  </Button>
                )}
              </>
            ) : trigger && !customEvent ? null : (
              <Textarea
                value={String(value[0] ?? '')}
                aria-label={title(selected)}
                maxLength={selected.schema.maxLength}
                onChange={(e) =>
                  setValue(
                    number
                      ? e.target.value.trim() &&
                        Number.isFinite(Number(e.target.value))
                        ? [Number(e.target.value)]
                        : []
                      : [e.target.value],
                  )
                }
              />
            )}
            {selected.path === 'instructions' && !selected.reference && (
              <div
                className='conversation-replies'
                role='group'
                aria-label={officeText('Auftrag ergänzen', 'Add to the task')}
              >
                {officeReplyChoices(d.kind, officeText).map(
                  ({ label, instruction }, i) => {
                    const before = String(value[0] ?? '');
                    const after = [before.trim(), instruction]
                      .filter(Boolean)
                      .join('\n');
                    return (
                      <Button
                        type='button'
                        key={label}
                        size='sm'
                        variant='outline'
                        disabled={
                          busy ||
                          before.includes(instruction) ||
                          after.length > (selected.schema.maxLength ?? Infinity)
                        }
                        className='conversation-reply'
                        onClick={() => {
                          setValue([after]);
                          propose(after);
                        }}
                      >
                        <i aria-hidden='true'>{i + 1}</i>
                        <span>{label}</span>
                        {i === 0 && (
                          <small>{officeText('Empfohlen', 'Recommended')}</small>
                        )}
                      </Button>
                    );
                  },
                )}
              </div>
            )}
            {selected.key === 'instruction' &&
              activeStep?.type === 'Agent' &&
              officeSkills.map((skill) => {
                const line = prompts[skill];
                const before = String(value[0] ?? '');
                if (
                  !approvedSkills.includes(skill) ||
                  (activeStep.skills && !activeStep.skills.includes(skill)) ||
                  before.includes(line)
                )
                  return null;
                const after = [before.trim(), line].filter(Boolean).join('\n');
                return (
                  <Button
                    key={skill}
                    type='button'
                    className='guide-command'
                    variant='ghost'
                    data-prompt={skill}
                    disabled={
                      busy || after.length > (selected.schema.maxLength ?? 8000)
                    }
                    onClick={() => setValue([after])}
                  >
                    <Sparkles />
                    <span>
                      {officeText('Ergänzen', 'Append')} · {skill}
                      <small>{line}</small>
                    </span>
                    <ChevronRight />
                  </Button>
                );
              })}
            {number && (
              <small>
                {selected.schema.type === 'integer'
                  ? officeText('Ganze Zahl', 'Whole number')
                  : officeText('Zahl', 'Number')}
                {selected.schema.minimum !== undefined
                  ? ' ≥ ' + selected.schema.minimum
                  : ''}
                {selected.schema.maximum !== undefined
                  ? ' ≤ ' + selected.schema.maximum
                  : ''}
              </small>
            )}
            {starts && customEvent && (
              <Input
                aria-label={copy.field('event')}
                placeholder={copy.field('event')}
                value={event}
                onChange={(e) => setEvent(e.target.value)}
              />
            )}
            {conflict && (
              <p role='alert'>
                {officeText(
                  'Die vorhandenen Feldzuordnungen brauchen das Ziel „Tabellenänderung“. Behalte es bei oder prüfe die Zuordnungen.',
                  'Existing mappings need the table update goal. Keep it or review your mappings.',
                )}
              </p>
            )}
            {answered && (
              <Button
                variant='ghost'
                type='button'
                className='guide-command'
                disabled={busy}
                onClick={() =>
                  nextQuestion(catalog, [...answered, selected.path])
                }
              >
                <Check />
                <span>
                  {officeText('So belassen', 'Keep as is')}
                  <small>
                    {display(selected.current, selected) ||
                      officeText('Keine Vorgabe', 'No default')}
                  </small>
                </span>
                <ArrowRight />
              </Button>
            )}
            {!(answered && unchanged) && (
              <Button type='submit' disabled={!canSubmit || busy || conflict}>
                <ShieldCheck />
                {officeText('Vorschlag prüfen', 'Check proposal')}
              </Button>
            )}
          </form>
        )}
        {selected && !review && (
          <div className='office-dialog-notes'>
            <div className='office-decision-actions'>
              <Button
                variant='ghost'
                type='button'
                disabled={busy}
                aria-expanded={intent === 'clarify'}
                onClick={() =>
                  setIntent(intent === 'clarify' ? undefined : 'clarify')
                }
              >
                <CircleHelp />
                {officeText('Rückfrage', 'Ask a question')}
              </Button>
              <Button
                variant='ghost'
                type='button'
                disabled={busy}
                aria-expanded={intent === 'supplement'}
                onClick={() =>
                  setIntent(intent === 'supplement' ? undefined : 'supplement')
                }
              >
                <MessageSquarePlus />
                {officeText('Nur ergänzen', 'Add context only')}
              </Button>
            </div>
            {intent === 'clarify' && (
              <div className='office-decision-conversation'>
                <strong>
                  {officeText('Was ändert sich hier?', 'What changes here?')}
                </strong>
                <p>
                  {title(selected)} ·{' '}
                  {selected.stepId
                    ? officeText(
                        'Nur dieser Schritt ist ausgewählt.',
                        'Only this step is selected.',
                      )
                    : officeText(
                        'Diese Einstellung gilt für den Ablauf.',
                        'This setting applies to the flow.',
                      )}{' '}
                  {selected.path === 'start'
                    ? officeText(
                        'Die Startart bestimmt auch den Auslöser.',
                        'The start mode also determines the trigger.',
                      )
                    : null}
                </p>
                <p>
                  {officeText(
                    'Vor der Übernahme siehst du alle Unterschiede. Den Entwurf speicherst du nach der Prüfung.',
                    'Review all differences before applying. Save the draft after review.',
                  )}
                </p>
              </div>
            )}
            {intent === 'supplement' && (
              <form
                className='office-decision-writing'
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!busy && supplement.trim()) {
                    setContextNote(supplement.trim());
                    setIntent(undefined);
                  }
                }}
              >
                <label htmlFor='office-note'>
                  {officeText('Gesprächsnotiz', 'Conversation note')}
                </label>
                <p>
                  {officeText(
                    'Nur in diesem Gespräch sichtbar. Ändert keine Einstellung.',
                    'Only visible in this conversation. No setting changes.',
                  )}
                </p>
                <Textarea
                  id='office-note'
                  maxLength={1000}
                  value={supplement}
                  onChange={(e) => setSupplement(e.target.value)}
                />
                <Button type='submit' disabled={!supplement.trim() || busy}>
                  {officeText('Notiz merken', 'Keep note')}
                </Button>
              </form>
            )}
            {!desk && contextNote && intent !== 'supplement' && (
              <p className='office-decision-hint'>
                {officeText('Gesprächsnotiz', 'Conversation note')} · {contextNote}
              </p>
            )}
          </div>
        )}
        {desk &&
          d.name.trim() &&
          (selected || answered || reviewStage) &&
          (revisionWish === undefined ? (
            <div className='office-decision-actions'>
              {review && (
                <Button
                  type='button'
                  variant='outline'
                  disabled={busy}
                  onClick={() => {
                    reviewedInput.current = null;
                    setReview(undefined);
                  }}
                >
                  <Undo2 />
                  {officeText('Vorschlag bearbeiten', 'Edit proposal')}
                </Button>
              )}
              <Button
                type='button'
                variant='ghost'
                disabled={busy}
                onClick={() => setRevisionWish('')}
              >
                <MessageSquarePlus />
                {officeText(
                  'Anderen Änderungswunsch eingeben',
                  'Request another change',
                )}
              </Button>
            </div>
          ) : (
            <form
              className='office-decision-writing'
              onSubmit={(e) => {
                e.preventDefault();
                findRevision(revisionWish);
              }}
            >
              <label htmlFor='office-revision-wish'>
                {officeText('Was möchtest du ändern?', 'What would you like to change?')}
              </label>
              <Textarea
                id='office-revision-wish'
                autoFocus
                maxLength={8000}
                value={revisionWish}
                onChange={(e) => setRevisionWish(e.target.value)}
              />
              <div className='office-decision-actions'>
                <Button
                  type='submit'
                  variant='outline'
                  disabled={busy || !revisionWish.trim()}
                >
                  <Search />
                  {officeText('Passende Einstellungen finden', 'Find matching settings')}
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  disabled={busy}
                  onClick={() => setRevisionWish(undefined)}
                >
                  {officeText('Abbrechen', 'Cancel')}
                </Button>
              </div>
            </form>
          ))}
        {desk && (reviewStage || (!catalog && !review && d.name.trim())) && (
          <section
            aria-label={officeText('Entwurfsstand', 'Draft status')}
            className='conversation-draft-status text-sm'
          >
            <strong>
              {desk.dirty || !version.revision
                ? officeText('Ungesicherter Entwurf', 'Unsaved draft')
                : officeText('Gespeicherte Fassung', 'Saved version') +
                  ' · V' +
                  version.revision}
            </strong>
            <p className='break-words'>
              {d.name} · {d.profileName} · {d.steps?.length ?? 0}{' '}
              {officeText('Schritte', 'steps')}
            </p>
            {draftReview?.failed && (
              <p role='alert'>
                {officeText(
                  'Die letzte Aktion ist fehlgeschlagen. Prüfe den aktuellen Stand.',
                  'The last action failed. Check the current state.',
                )}
              </p>
            )}
            {draftReview?.checked && (
              <p role='status'>
                {draftReview.findings
                  ? officeText('Offene Befunde', 'Open findings') +
                    ' · ' +
                    draftReview.findings
                  : officeText('Feldprüfung ohne Befund.', 'Field checks passed.')}
              </p>
            )}
            {!!draftReview?.findingsDetails?.length && (
              <ul className='list-disc pl-5'>
                {Array.from(new Set(draftReview.findingsDetails)).map(
                  (entry) => (
                    <li key={entry}>{entry}</li>
                  ),
                )}
              </ul>
            )}
            {draftReview && (!draftReview.checked || !draftReview.findings) && (
              <Button
                type='button'
                variant='outline'
                disabled={busy || revisionWish !== undefined}
                onClick={
                  draftReview.checked ? draftReview.save : draftReview.audit
                }
              >
                <ShieldCheck />
                {draftReview.checked
                  ? officeText('Geprüften Entwurf speichern', 'Save checked draft')
                  : officeText('Entwurf hier prüfen', 'Check draft here')}
              </Button>
            )}
            {reviewStage && !draftReview && desk.dirty && (
              <p>
                {officeText(
                  'Vervollständige zuerst Start, Schritte und Ergebnis.',
                  'Complete the start, steps and output first.',
                )}
              </p>
            )}
          </section>
        )}
        {error && <p role='alert'>{error}</p>}
        <footer>
          {(!desk || catalog || section !== undefined || intent) && (
            <Button
              type='button'
              variant='ghost'
              onClick={back}
              disabled={busy}
            >
              <ArrowLeft />
              {officeText('Zurück', 'Back')}
            </Button>
          )}
          {answered && selected && (
            <Button
              variant='ghost'
              type='button'
              disabled={busy}
              onClick={() => details(selected.stage)}
            >
              <SlidersHorizontal />
              {officeText('Details im Dialog', 'Details in conversation')}
            </Button>
          )}
          {catalog && (!desk || answered) && (
            <Button
              type='button'
              variant='ghost'
              disabled={busy}
              onClick={() => {
                if (desk) {
                  clear();
                  remember(undefined);
                }
                close();
              }}
            >
              <Undo2 />
              {answered
                ? officeText('Durchgang beenden', 'End walkthrough')
                : officeText('Verwerfen', 'Discard')}
            </Button>
          )}
          {!desk && (
            <Button
              type='button'
              variant='ghost'
              disabled={busy}
              onClick={() => manual(selected?.stage ?? section ?? 0)}
            >
              <MessageCircle />
              {officeText('Zum Formular', 'Open form')}
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
}
