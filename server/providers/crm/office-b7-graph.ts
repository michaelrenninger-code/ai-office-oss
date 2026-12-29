import { CrmError } from './schema.js';
import { validStepResult } from './office-result-rules.js';
import {
  officeGraph,
  officeGraphIssue,
  type Edge,
  type OfficeGraph,
} from './office-routing.js';
export {
  officeGraph,
  officeGraphIssue,
  type OfficeGraph,
} from './office-routing.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  IsolatedReviewer,
  TrialBrief,
  TrialSource,
} from './office-b-trial-brief.js';
import {
  officeDecisionBranch,
  officeSteps,
  type officeStep,
} from './office-steps.js';

type Step = z.infer<typeof officeStep>;
const id = z.uuid();
const sequence = z.number().int().min(1);
const matches = z.number().int().min(0).max(100000);
const signal = z.enum([
  'Fachliche Antwort',
  'Manuell erledigt',
  'Nachweis liegt vor',
]);
const text = z.string().trim().min(1).max(4000);
const facts = z.strictObject({
  matches: matches.optional(),
  reply: z.boolean().optional(),
});
const graphEvent = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start') }),
  z.strictObject({ type: z.literal('continue'), sequence }),
  z.strictObject({
    type: z.literal('answer'),
    sequence,
    text: text.optional(),
    matches: matches.optional(),
    reply: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('tick'), sequence }),
  z.strictObject({ type: z.literal('signal'), sequence, signal }),
  z.strictObject({ type: z.literal('cancel'), sequence }),
]);
const reviewAnswer = z.strictObject({
  stepId: id,
  text,
  matches: matches.optional(),
});
class GraphContextConflict extends CrmError {
  constructor(message: string) {
    super('conflict', 409);
    this.message = message;
  }
}
export type GraphEvent = z.infer<typeof graphEvent>;
export type GraphIdentity = {
  ownerId: string;
  profileId: string;
  flowId: string;
  revision: number;
  eventId: string;
};
type Status =
  | 'ready'
  | 'reviewing'
  | 'question'
  | 'waiting'
  | 'completed'
  | 'stopped'
  | 'blocked'
  | 'cancelled';
export type GraphCheckpoint = {
  identity: GraphIdentity;
  plan: string;
  cursor: string;
  sequence: number;
  status: Status;
  visited: string[];
  evidence?: string;
  value?: string;
  facts: z.infer<typeof facts>;
  reason?: string;
  next?: string;
  waitingUntil?: number;
};
export type GraphResult = Pick<
  GraphCheckpoint,
  | 'cursor'
  | 'sequence'
  | 'status'
  | 'visited'
  | 'reason'
  | 'waitingUntil'
  | 'value'
>;
export type GraphPorts = {
  // The key must omit revision and compare-and-swap must be atomic, including creation.
  load(identity: GraphIdentity): Promise<GraphCheckpoint | undefined>;
  save(
    identity: GraphIdentity,
    previousSequence: number | null,
    next: GraphCheckpoint,
  ): Promise<boolean>;
  checkCurrent(identity: GraphIdentity, stepId: string): Promise<boolean>;
  brief(
    step: Step,
    source: TrialSource,
  ): TrialBrief | undefined | Promise<TrialBrief | undefined>;
  review: IsolatedReviewer;
};

export type GraphInput = {
  identity: GraphIdentity;
  definition: { kind: string; goals: string[]; steps?: Step[] };
  graph: OfficeGraph;
  event: GraphEvent;
  now: number;
  authorizationContext?: string;
  evidence?: string;
  facts?: z.infer<typeof facts>;
};

function terminal(status: Status) {
  return (
    status === 'completed' ||
    status === 'stopped' ||
    status === 'blocked' ||
    status === 'cancelled'
  );
}

function publicResult(state: GraphCheckpoint): GraphResult {
  const { cursor, sequence, status, visited, reason, waitingUntil } = state;
  return {
    cursor,
    sequence,
    status,
    visited: [...visited],
    reason,
    waitingUntil,
    ...(status === 'completed' && { value: state.value }),
  };
}

function sameIdentity(a: GraphIdentity, b: GraphIdentity) {
  return (
    a.ownerId === b.ownerId &&
    a.profileId === b.profileId &&
    a.flowId === b.flowId &&
    a.eventId === b.eventId &&
    a.revision === b.revision
  );
}

// This runner has no scheduler, provider, tool or target adapter. All movement
// is explicit, and the only completed output is a read-only O1 test value.
export async function advanceOfficeGraph(
  input: GraphInput,
  ports: GraphPorts,
): Promise<GraphResult> {
  const { definition, identity, now } = input;
  if (
    process.env.NODE_ENV !== 'test' ||
    definition.goals.length !== 1 ||
    definition.goals[0] !== 'O1'
  )
    throw Error('Graph ist nur für isolierte O1-Proben zugelassen.');
  if (!Number.isSafeInteger(now) || now < 0 || now > 8_640_000_000_000_000)
    throw Error('Ungültige Testzeit.');
  const event = graphEvent.parse(input.event);
  const graph = officeGraph.parse(input.graph);
  const steps = officeSteps.parse(definition.steps);
  const issue = officeGraphIssue(graph, steps, definition.kind);
  if (issue) throw Error(issue);
  const plan = createHash('sha256')
    .update(
      JSON.stringify({ graph, steps, context: input.authorizationContext }),
    )
    .digest('hex');
  const stepIndex = new Map(steps.map((step) => [step.id, step]));
  const edgeIndex = new Map(graph.edges.map((row) => [row.from, row]));
  const read = async () => {
    const current = await ports.load(identity);
    if (
      current &&
      (!sameIdentity(current.identity, identity) || current.plan !== plan)
    )
      throw new GraphContextConflict(
        'Der Eingang ist an eine andere Prüffassung gebunden.',
      );
    return current;
  };
  let state = await read();
  if (!state) {
    if (event.type !== 'start') throw Error('Prüflauf fehlt.');
    if (!(await ports.checkCurrent(identity, graph.entry)))
      throw Error('Rechte oder Fassung sind nicht mehr gültig.');
    state = {
      identity: { ...identity },
      plan,
      sequence: 1,
      status: 'ready',
      cursor: graph.entry,
      visited: [],
      evidence: text.safeParse(input.evidence).data,
      facts: facts.parse(input.facts ?? {}),
    };
    if (!(await ports.save(identity, null, state))) {
      const existing = await read();
      if (!existing) throw Error('Reservierter Prüflauf fehlt.');
      if (!(await ports.checkCurrent(identity, existing.cursor)))
        throw Error('Prüflauf gesperrt.');
      return publicResult(existing);
    }
  } else {
    const current = await ports.checkCurrent(identity, state.cursor);
    if (
      !current &&
      (terminal(state.status) ||
        event.type === 'start' ||
        event.sequence !== state.sequence)
    )
      throw Error('Prüflauf gesperrt.');
    if (
      event.type === 'start' ||
      terminal(state.status) ||
      event.sequence !== state.sequence
    )
      return publicResult(state);
    if (!current && event.type !== 'cancel') {
      const blocked = closed(
        state,
        'blocked',
        'Rechte oder Fassung sind nicht mehr gültig.',
      );
      return publicResult(await save(state, blocked));
    }
    if (event.type === 'cancel')
      return publicResult(
        await save(state, closed(state, 'cancelled', 'Prüflauf abgebrochen.')),
      );
    if (event.type === 'continue' && state.status === 'reviewing') {
      // A caller resuming an unacknowledged review must not resubmit it.
      return publicResult(
        await save(
          state,
          closed(state, 'blocked', 'Letzter Aufruf ohne bestätigte Quittung.'),
        ),
      );
    }
    const update = resume(
      stepIndex.get(state.cursor)!,
      edgeIndex.get(state.cursor),
      state,
      event,
      now,
    );
    if (update) {
      const saved = await save(state, update);
      if (saved !== update) return publicResult(saved);
      state = saved;
    } else if (state.status !== 'ready' || event.type !== 'continue') {
      return publicResult(state);
    }
  }

  while (state.status === 'ready') {
    const step = stepIndex.get(state.cursor)!;
    const row = edgeIndex.get(state.cursor);
    let next: GraphCheckpoint;
    if (!(await ports.checkCurrent(identity, step.id))) {
      next = closed(
        state,
        'blocked',
        'Rechte oder Fassung sind nicht mehr gültig.',
      );
    } else if (step.type === 'Agent') {
      const source = trialSource(step, state);
      if (!source) {
        next = closed(state, 'blocked', 'Freigegebene Schritteingabe fehlt.');
      } else {
        const claim = change(state, { status: 'reviewing' });
        const saved = await save(state, claim);
        if (saved !== claim) return publicResult(saved);
        state = claim;
        next = await review(step, state, row?.next, source);
      }
    } else {
      next = advance(step, row, state, now);
    }
    const saved = await save(state, next);
    if (saved !== next) return publicResult(saved);
    state = saved;
  }
  return publicResult(state);

  async function save(
    previous: GraphCheckpoint,
    next: GraphCheckpoint,
  ): Promise<GraphCheckpoint> {
    if (await ports.save(identity, previous.sequence, next)) return next;
    const latest = await read();
    if (!latest) throw Error('Prüflauf fehlt nach konkurrierender Änderung.');
    if (!(await ports.checkCurrent(identity, latest.cursor)))
      throw Error('Prüflauf gesperrt.');
    return latest;
  }

  async function review(
    step: Step,
    claim: GraphCheckpoint,
    target: string | undefined,
    source: TrialSource,
  ) {
    const packet = await ports.brief(step, { ...source });
    if (
      !packet ||
      packet.stepId !== step.id ||
      packet.slot !== step.agentSlot ||
      !packet.skills.length ||
      (step.skills &&
        packet.skills.some((skill) => !step.skills?.includes(skill))) ||
      packet.action !== 'Lesen' ||
      packet.source.kind !== source.kind ||
      packet.source.content !== source.content
    )
      return closed(
        claim,
        'blocked',
        'Agent oder Schritteingabe ist nicht freigegeben.',
      );
    if (
      (await read())?.sequence !== claim.sequence ||
      !(await ports.checkCurrent(identity, step.id))
    )
      return closed(
        claim,
        'blocked',
        'Rechte oder Fassung sind nicht mehr gültig.',
      );
    let rawReply: unknown;
    try {
      rawReply = await ports.review(packet);
    } catch {
      return closed(
        claim,
        'blocked',
        'Letzter Aufruf ohne bestätigte Quittung.',
      );
    }
    if (!(await ports.checkCurrent(identity, step.id)))
      return closed(
        claim,
        'blocked',
        'Rechte oder Fassung sind nicht mehr gültig.',
      );
    const answer = reviewAnswer.safeParse(rawReply);
    if (!answer.success || answer.data.stepId !== step.id)
      return closed(
        claim,
        'blocked',
        'Ungültige Quittung des Agentenschritts.',
      );
    if (!validStepResult(step.resultRules, source.content, answer.data.text))
      return closed(
        claim,
        'blocked',
        'Kategorie, Pflichtfeld oder Beleg fehlt.',
      );
    return advanceTo(claim, target, {
      value: answer.data.text,
      evidence: undefined,
      facts: { ...claim.facts, matches: answer.data.matches },
    });
  }
}

function change(
  state: GraphCheckpoint,
  patch: Partial<GraphCheckpoint>,
): GraphCheckpoint {
  return { ...state, ...patch, sequence: state.sequence + 1 };
}

function closed(
  state: GraphCheckpoint,
  status: 'blocked' | 'cancelled' | 'stopped',
  reason: string,
) {
  return change(state, {
    status,
    reason,
    evidence: undefined,
    value: undefined,
    facts: {},
    next: undefined,
    waitingUntil: undefined,
  });
}

function advanceTo(
  state: GraphCheckpoint,
  target: string | undefined,
  patch: Partial<GraphCheckpoint> = {},
) {
  if (!target || target === state.cursor || state.visited.includes(target))
    return closed(state, 'blocked', 'Kein gültiger Folgeschritt.');
  return change(state, {
    ...patch,
    status: 'ready',
    cursor: target,
    visited: [...state.visited, state.cursor],
    reason: undefined,
    next: undefined,
    waitingUntil: undefined,
  });
}

function trialSource(
  step: Step,
  state: GraphCheckpoint,
): TrialSource | undefined {
  if (state.value && step.scope.includes('Wert'))
    return { kind: 'Wert', content: state.value };
  // After the first value, the original source is discarded. Data does not
  // flow back into a later branch which was granted only the original scope.
  if (!state.value && state.evidence && step.scope.includes('Beleg'))
    return { kind: 'Beleg', content: state.evidence };
}

function continuation(
  state: GraphCheckpoint,
  mode: Step['yes'],
  step: Step,
  target: string | undefined,
) {
  if (mode === 'Stopp') return closed(state, 'stopped', step.instruction);
  if (mode === 'Rückfrage')
    return change(state, {
      status: 'question',
      next: target,
      reason: step.instruction,
      waitingUntil: undefined,
    });
  return advanceTo(state, target);
}

function advance(
  step: Step,
  row: Edge | undefined,
  state: GraphCheckpoint,
  now: number,
): GraphCheckpoint {
  if (step.type === 'Entscheidung') {
    const branch = officeDecisionBranch(
      step,
      state.facts.matches,
      state.facts.reply,
    );
    if (branch !== 'unknown')
      return continuation(state, step[branch], step, row?.[branch]);
    if (step.unknown)
      return continuation(state, step.unknown, step, row?.unknown);
    return closed(state, 'blocked', 'Testdaten zur Entscheidung fehlen.');
  }
  if (step.type === 'Rückfrage')
    return continuation(state, 'Rückfrage', step, row?.next);
  if (step.type === 'Warten')
    return change(state, {
      status: 'waiting',
      reason: step.instruction,
      waitingUntil: now + step.days * 86_400_000,
    });
  if (step.type === 'Zielaktion') {
    if (!state.value)
      return closed(state, 'blocked', 'Wert für das Ziel fehlt.');
    return change(state, {
      status: 'completed',
      evidence: undefined,
      facts: {},
      visited: [...state.visited, step.id],
    });
  }
  return advanceTo(state, row?.next);
}

function resume(
  step: Step,
  row: Edge | undefined,
  state: GraphCheckpoint,
  event: GraphEvent,
  now: number,
) {
  if (state.status === 'waiting') {
    if (
      state.waitingUntil === undefined ||
      (event.type !== 'tick' && event.type !== 'signal')
    )
      return;
    if (now >= state.waitingUntil)
      return continuation(state, step.after, step, row?.next);
    if (event.type === 'signal' && event.signal === step.stop)
      return advanceTo(state, row?.onSignal);
  }
  if (state.status === 'question' && event.type === 'answer') {
    if (
      event.text === undefined &&
      event.matches === undefined &&
      event.reply === undefined
    )
      return;
    const answerFacts = {
      ...state.facts,
      matches: event.matches ?? state.facts.matches,
      reply: event.reply ?? true,
    };
    const corrected = {
      value: event.text ?? state.value,
      ...(event.text !== undefined && { evidence: undefined }),
      facts: answerFacts,
    };
    if (!state.next) {
      if (
        officeDecisionBranch(step, answerFacts.matches, answerFacts.reply) ===
        'unknown'
      )
        return;
      return change(state, {
        status: 'ready',
        ...corrected,
        reason: undefined,
      });
    }
    return advanceTo(state, state.next, corrected);
  }
}
