import { resultRules } from './office-result-rules.js';
import { z } from 'zod';

export const officeAgentSlot = z
  .string()
  .regex(/^[a-f0-9]{12}$/u)
  .describe('Persistent profile agent slot, assigned by the server.');

export const officeSkills = [
  'Extraktion',
  'Abgleich',
  'Formulierung',
  'Recherche',
] as const;
const continuation = z.enum(['Weiter', 'Rückfrage', 'Stopp']);
export const stepRoutes = z.strictObject({
  next: z.uuid().optional(),
  yes: z.uuid().optional(),
  no: z.uuid().optional(),
  many: z.uuid().optional(),
  unknown: z.uuid().optional(),
  onSignal: z.uuid().optional(),
});
export const officeStep = z.strictObject({
  resultRules: resultRules.optional(),
  routes: stepRoutes
    .optional()
    .describe(
      'Forward edges of a reviewed read-only workflow. Reference existing step UUIDs only.',
    ),
  id: z.uuid().describe('Stable step identity within the flow revision.'),
  type: z.enum([
    'Regel',
    'Agent',
    'Entscheidung',
    'Rückfrage',
    'Warten',
    'Zielaktion',
  ]),
  instruction: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .describe('Task or decision text for this step.'),
  skills: z
    .array(z.enum(officeSkills))
    .max(4)
    .refine((a) => a.length === new Set(a).size)
    .optional(),
  scope: z
    .array(z.enum(['Schlüssel', 'Wert', 'Beleg', 'Mailtext', 'Anhang']))
    .min(1)
    .max(5)
    .refine((a) => a.length === new Set(a).size),
  agent: z
    .string()
    .trim()
    .max(140)
    .describe('Exact legacy name of the selected profile agent.'),
  agentSlot: officeAgentSlot.optional(),
  model: z
    .enum(['Vom Agenten', 'Kompakt', 'Analyse', 'Lokal'])
    .describe(
      'Inherit the model or require the named model class from the agent grant.',
    ),
  action: z
    .enum(['Lesen', 'Vorschlag'])
    .describe('Read input or prepare a proposal within the agent grant.'),
  pdf: z
    .boolean()
    .describe(
      'Require the profile agent to use the approved PDF knowledge source.',
    ),
  rule: z.enum(['Eindeutiger Treffer', 'Antwort erhalten']),
  yes: continuation.describe('Branch for a single match or an observed reply.'),
  no: continuation.describe('Branch for no match or an absent reply.'),
  many: continuation.describe('Branch for multiple matches.'),
  unknown: z.enum(['Rückfrage', 'Stopp']).optional(),
  days: z
    .number()
    .int()
    .min(1)
    .max(3650)
    .describe('Delay in whole days for a wait step.'),
  stop: z.enum([
    'Fachliche Antwort',
    'Manuell erledigt',
    'Nachweis liegt vor',
    'Nie',
  ]),
  after: continuation.describe('Continuation once the waiting period expires.'),
});
type Step = z.infer<typeof officeStep>;

export function officeStepDefaults() {
  return {
    agent: '',
    model: 'Vom Agenten',
    action: 'Vorschlag',
    pdf: false,
    scope: ['Schlüssel', 'Wert', 'Beleg'],
    rule: 'Eindeutiger Treffer',
    yes: 'Weiter',
    no: 'Rückfrage',
    many: 'Rückfrage',
    days: 2,
    stop: 'Fachliche Antwort',
    after: 'Weiter',
  } satisfies Omit<Step, 'id' | 'type' | 'instruction'>;
}

export function officeStepTypes(kind: string) {
  return officeStep.shape.type.options.filter(
    (type) => kind !== 'automation' || type !== 'Agent',
  );
}

export const officeSteps = z
  .array(officeStep)
  .min(1)
  .max(50)
  .refine((steps) => new Set(steps.map((s) => s.id)).size === steps.length);
const id = z.uuid();
const edge = stepRoutes.extend({ from: id });
export const officeGraph = z.strictObject({
  entry: id,
  edges: z.array(edge).max(50),
});
export type OfficeGraph = z.infer<typeof officeGraph>;
export type Edge = z.infer<typeof edge>;
type Route = Exclude<keyof Edge, 'from'>;

export function officeRouteRequirements(step: {
  type: string;
  yes: string;
  no: string;
  many: string;
  unknown?: string;
  rule: string;
  after: string;
  stop: string;
}) {
  const allowed = new Map<Route, 'required' | 'optional'>();
  if (step.type === 'Zielaktion') return allowed;
  if (step.type === 'Entscheidung') {
    if (step.yes !== 'Stopp') allowed.set('yes', 'required');
    if (step.no !== 'Stopp') allowed.set('no', 'required');
    if (step.rule === 'Eindeutiger Treffer' && step.many !== 'Stopp')
      allowed.set('many', 'required');
    if (step.unknown === 'Rückfrage') allowed.set('unknown', 'optional');
  } else if (step.type === 'Warten') {
    if (step.after !== 'Stopp') allowed.set('next', 'required');
    if (step.stop !== 'Nie') allowed.set('onSignal', 'required');
  } else {
    allowed.set('next', 'required');
  }
  return allowed;
}

export function officeGraphIssue(
  graph: OfficeGraph,
  steps: Step[] | undefined,
  kind: string,
  pendingBindings = false,
): string {
  if (
    kind !== 'workflow' ||
    !officeGraph.safeParse(graph).success ||
    !officeSteps.safeParse(steps).success ||
    !steps
  )
    return 'Nur isolierte Workflows mit gültigen Schritten sind ausführbar.';
  const nodes = new Map(steps.map((step) => [step.id, step]));
  const edges = new Map(graph.edges.map((row) => [row.from, row]));
  if (
    !nodes.has(graph.entry) ||
    edges.size !== graph.edges.length ||
    graph.edges.some((row) => !nodes.has(row.from))
  )
    return 'Graph enthält unbekannte oder doppelte Schrittreferenzen.';
  for (const step of steps) {
    if (
      step.type === 'Agent' &&
      ((!step.agentSlot && !pendingBindings) ||
        !step.agent ||
        step.action !== 'Lesen' ||
        step.pdf ||
        step.skills?.length === 0 ||
        !step.scope.some((scope) => scope === 'Beleg' || scope === 'Wert'))
    )
      return 'Der Agentenschritt überschreitet die Berechtigung der Leseprobe.';
    const allowed = officeRouteRequirements(step);
    const row = edges.get(step.id);
    if (
      row &&
      Object.entries(row).some(
        ([key, target]) =>
          key !== 'from' &&
          target !== undefined &&
          (!nodes.has(target) || !allowed.has(key as Route)),
      )
    )
      return 'Übergang fehlt, ist widersprüchlich oder verweist auf einen unbekannten Schritt.';
    if ([...allowed].some(([key, need]) => need === 'required' && !row?.[key]))
      return 'Übergang für einen ausführbaren Zweig fehlt.';
  }
  const checked = new Set<string>();
  const checking = new Set<string>();
  function cyclic(stepId: string): boolean {
    if (checking.has(stepId)) return true;
    if (checked.has(stepId)) return false;
    checking.add(stepId);
    const row = edges.get(stepId);
    if (
      row &&
      Object.entries(row).some(
        ([key, target]) =>
          key !== 'from' && target !== undefined && cyclic(target),
      )
    )
      return true;
    checking.delete(stepId);
    checked.add(stepId);
    return false;
  }
  if (cyclic(graph.entry)) return 'Graph enthält einen Zyklus.';
  if (checked.size !== steps.length)
    return 'Graph enthält nicht erreichbare Schritte.';
  if (
    !steps.some((step) => step.type === 'Zielaktion') ||
    !steps.some((step) => step.type === 'Agent')
  )
    return 'Graph benötigt einen Agenten und eine Zielaktion.';
  return '';
}

export function storedGraph(steps?: Step[]): OfficeGraph | undefined {
  if (!steps?.some((s) => s.routes)) return;
  return {
    entry: steps[0].id,
    edges: steps.flatMap((s) =>
      s.routes ? [{ from: s.id, ...s.routes }] : [],
    ),
  };
}

// Stored revisions use the editor's forward-only layout. Validate every edge,
// including unselected branches, before simulating a single evidence path.
export function storedRouteIssue(
  graph: OfficeGraph,
  steps: Step[],
  kind: string,
) {
  if (!validSequence(kind, steps)) return 'Reihenfolge oder Endziel prüfen.';
  const issue = officeGraphIssue(graph, steps, kind, true);
  if (issue) return issue;
  const indices = new Map(steps.map((s, i) => [s.id, i]));
  if (
    !steps.every((s, i) =>
      s.type === 'Zielaktion'
        ? !s.routes
        : !!s.routes &&
          Object.values(s.routes).every(
            (to) => to !== undefined && (indices.get(to) ?? -1) > i,
          ),
    )
  )
    return 'Gespeicherte Übergänge müssen zu einem nachfolgenden Schritt führen.';
  return '';
}
const signals = [
  'Keines',
  'Fachliche Antwort',
  'Manuell erledigt',
  'Nachweis liegt vor',
] as const;
export const trialFacts = z.strictObject({
  matches: z.number().int().min(0).max(100000),
  elapsed: z.number().int().min(0).max(3650),
  signal: z.enum(signals),
});
export function validSequence(kind: string, steps?: Step[]) {
  if (!steps) return true;
  return (
    steps.at(-1)?.type === 'Zielaktion' &&
    !steps.slice(0, -1).some((s) => s.type === 'Zielaktion') &&
    (kind === 'automation'
      ? !steps.some((s) => s.type === 'Agent')
      : steps.some((s) => s.type === 'Agent')) &&
    steps.every((s) => s.type !== 'Agent' || !!s.agent)
  );
}
export function officeDecisionBranch(
  step: Step,
  matches: number | undefined,
  reply: boolean | undefined,
): 'yes' | 'no' | 'many' | 'unknown' {
  if (step.rule === 'Antwort erhalten') {
    if (reply === undefined) return 'unknown';
    return reply ? 'yes' : 'no';
  }
  if (matches === undefined) return 'unknown';
  if (matches > 1) return 'many';
  return matches === 1 ? 'yes' : 'no';
}

// Only synthetic facts are accepted. Missing evidence cannot advance a decision.
export function simulateSteps(
  steps: Step[],
  facts?: z.infer<typeof trialFacts>,
  knowledge?: import('./office-knowledge.js').Knowledge,
) {
  const graph = storedGraph(steps);
  if (graph) {
    const issue = storedRouteIssue(graph, steps, 'workflow');
    if (issue) return issue;
  }
  return simulatePath(steps, facts, knowledge);
}

function simulatePath(
  steps: Step[],
  facts?: z.infer<typeof trialFacts>,
  knowledge?: import('./office-knowledge.js').Knowledge,
  visitDeadline?: (days: number) => void,
) {
  const positions = new Map(steps.map((s, index) => [s.id, index]));
  let elapsed = facts?.elapsed ?? 0;
  let signal = facts?.signal;
  let index = 0;
  while (index < steps.length) {
    const s = steps[index];
    let edge: Route = 'next';
    const prefix = 'Schritt ' + (index + 1) + ' · ';
    let next: Step['yes'] = 'Weiter';
    if (s.type === 'Agent' && s.skills?.length === 0)
      return prefix + 'Keine Skills gewählt.';
    if (s.type === 'Agent' && s.pdf && !knowledge)
      return prefix + 'Freigegebene Wissensquelle nicht nachgewiesen';
    if (s.type === 'Rückfrage') {
      if (signal !== 'Fachliche Antwort')
        return prefix + 'Rückfrage · ' + s.instruction;
      signal = undefined;
    }
    if (s.type === 'Entscheidung') {
      if (!facts)
        return (
          prefix +
          (s.unknown
            ? s.unknown + ' · ' + s.instruction
            : 'Testdaten zur Entscheidung fehlen')
        );
      const branch = officeDecisionBranch(
        s,
        facts.matches,
        signal === 'Fachliche Antwort',
      );
      if (branch !== 'unknown') {
        next = s[branch];
        edge = branch;
      }
    }
    if (s.type === 'Warten') {
      if (visitDeadline && facts)
        visitDeadline(facts.elapsed - elapsed + s.days);
      if (signal === s.stop && (!s.routes || elapsed < s.days)) {
        signal = undefined;
        edge = 'onSignal';
      } else {
        if (elapsed < s.days)
          return prefix + 'Wartezeit offen · ' + (s.days - elapsed) + ' Tage';
        elapsed -= s.days;
        next = s.after;
      }
    }
    if (next !== 'Weiter') return prefix + next + ' · ' + s.instruction;
    if (s.routes) {
      const target = positions.get(s.routes[edge] ?? '');
      if (target === undefined || target <= index)
        return prefix + 'Ungültiger Übergang.';
      index = target;
    } else index++;
  }
  return undefined;
}

// The editor only emits forward edges. No user supplied jumps or back edges.
export function graphIssue(steps: Step[] | undefined, kind: string) {
  if (!steps) return '';
  if (
    !validSequence(kind, steps) ||
    new Set(steps.map((s) => s.id)).size !== steps.length
  )
    return 'Reihenfolge oder Endziel prüfen.';
  const graph = storedGraph(steps);
  if (graph) {
    const issue = storedRouteIssue(graph, steps, kind);
    if (issue) return issue;
  }
  for (const [i, s] of steps.entries()) {
    const prefix = 'Schritt ' + (i + 1) + ' · ';
    if (!s.instruction.trim() || !s.scope.length)
      return prefix + 'Auftrag oder Eingaben fehlen.';
    if (
      s.type === 'Entscheidung' &&
      ![
        s.yes,
        s.no,
        ...(s.rule === 'Eindeutiger Treffer' ? [s.many] : []),
      ].includes('Weiter')
    )
      return prefix + 'Kein Pfad zum Ergebnis.';
    if (s.type === 'Warten' && s.stop === 'Nie' && s.after !== 'Weiter')
      return prefix + 'Kein Ausgang nach der Wartezeit.';
    if (s.type === 'Agent' && (!steps[i + 1] || s.skills?.length === 0))
      return prefix + 'Übergang oder Skills fehlen.';
  }
  // A single input supplies the match count, elapsed time and consumable
  // signal. On explicit routes a wait can select different successors before
  // and after expiry. Each observed deadline starts another time partition.
  const possible = [0, 1, 2].some((matches) =>
    signals.some((signal) => {
      const times = new Set([graph ? 0 : 3650]);
      const visitDeadline = graph
        ? (day: number) => {
            if (day <= 3650) times.add(day);
          }
        : undefined;
      for (const elapsed of times) {
        if (
          !simulatePath(
            steps,
            { elapsed, matches, signal },
            { edition: '1', stamp: '' },
            visitDeadline,
          )
        )
          return true;
      }
      return false;
    }),
  );
  if (!possible) return 'Kein Pfad zum Ergebnis mit derselben Eingabe.';
  return '';
}

// A drawing lookup is a read-only fork. The two questions cannot reach
// the comparison step, even if a caller claims a reply was already received.
export function drawingLookup(d: {
  businessCheck?: { id: string };
  steps?: Array<{
    id: string;
    type: string;
    action: string;
    pdf: boolean;
    resultRules?: unknown;
    routes?: Step['routes'];
    rule: string;
    unknown?: string;
    yes: string;
    no: string;
    many: string;
  }>;
  goals: string[];
  kind: string;
}) {
  const s = d.steps;
  if (
    d.businessCheck?.id !== 'demometal-project' ||
    d.kind !== 'workflow' ||
    d.goals.length !== 1 ||
    d.goals[0] !== 'O1' ||
    !s ||
    s.length !== 8 ||
    s.some((step) => step.resultRules || step.pdf)
  )
    return false;
  const [extract, count, decision, none, one, many, summary, end] = s;
  return (
    [extract, count, one, summary].every(
      (step) => step.type === 'Agent' && step.action === 'Lesen',
    ) &&
    extract.routes?.next === count.id &&
    count.routes?.next === decision.id &&
    decision.type === 'Entscheidung' &&
    decision.rule === 'Eindeutiger Treffer' &&
    decision.unknown === 'Rückfrage' &&
    decision.yes === 'Weiter' &&
    decision.no === 'Weiter' &&
    decision.many === 'Weiter' &&
    decision.routes?.no === none.id &&
    decision.routes.yes === one.id &&
    decision.routes.many === many.id &&
    none.type === 'Rückfrage' &&
    many.type === 'Rückfrage' &&
    [none, one, many].every((step) => step.routes?.next === summary.id) &&
    summary.routes?.next === end.id &&
    end.type === 'Zielaktion' &&
    !end.routes
  );
}
