import { quantities } from '../../server/providers/crm/office-measure.js';
// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  advanceOfficeGraph,
  officeGraphIssue,
  type GraphCheckpoint,
  type GraphEvent,
  type GraphIdentity,
  type GraphPorts,
} from '../../server/providers/crm/office-b7-graph.js';
import type { TrialBrief } from '../../server/providers/crm/office-b-trial-brief.js';
import { officeGraphFixture } from './office-b7-graph-fixture.js';

const { graph, definition, ids } = officeGraphFixture();
const identity = {
  ownerId: 'owner-a',
  profileId: 'profile-a',
  flowId: 'flow-a',
  revision: 1,
  eventId: 'event-a',
};

function harness(matches: number | undefined = undefined) {
  const checkpoints = new Map<string, GraphCheckpoint>();
  const key = ({ ownerId, profileId, flowId, eventId }: GraphIdentity) =>
    JSON.stringify([ownerId, profileId, flowId, eventId]);
  const review = vi.fn(async (brief: TrialBrief) => ({
    stepId: brief.stepId,
    text: `${brief.task} (${brief.source.content})`,
    ...(brief.stepId === ids.first ? { matches } : {}),
  }));
  const checkCurrent = vi.fn<GraphPorts['checkCurrent']>(async () => true);
  const brief = vi.fn<GraphPorts['brief']>((step, source) => ({
    stepId: step.id,
    slot: '123456789abc',
    skills: ['Abgleich'],
    role: 'isoliert',
    task: step.instruction,
    goal: 'Ergebnis anzeigen',
    action: 'Lesen',
    source,
  }));
  const ports: GraphPorts = {
    async load(binding) {
      return structuredClone(checkpoints.get(key(binding)));
    },
    async save(binding, sequence, next) {
      const current = checkpoints.get(key(binding));
      if ((current?.sequence ?? null) !== sequence) return false;
      checkpoints.set(key(binding), structuredClone(next));
      return true;
    },
    review,
    checkCurrent,
    brief,
  };
  const run = (
    event: GraphEvent,
    now = 0,
    binding = identity,
    evidence = 'Quellbeleg',
  ) =>
    advanceOfficeGraph(
      { identity: binding, definition, graph, event, evidence, now },
      ports,
    );
  return { review, checkCurrent, brief, ports, run };
}

const start = { type: 'start' } as const;
const received = 'Fachliche Antwort' as const;
const day = 86_400_000;

function calls(h: ReturnType<typeof harness>) {
  return h.review.mock.calls.map(([packet]) => packet.stepId);
}

describe('B7-G / isolierte verzweigte Agentenketten', () => {
  it.each([
    [0, ids.zero],
    [1, ids.one],
    [2, ids.many],
  ])(
    'führt bei %i Treffern nur den ausgewählten Zweig und die gemeinsame Zielkante aus',
    async (matches, candidate) => {
      const h = harness(matches);
      const first = await h.run(start);
      if (candidate === ids.zero) {
        expect(first).toMatchObject({
          status: 'question',
          cursor: ids.question,
        });
        expect(calls(h)).toEqual([ids.first]);
        const done = await h.run({
          type: 'answer',
          sequence: first.sequence,
          text: 'Klärung',
        });
        expect(done.status).toBe('completed');
      } else if (candidate === ids.many) {
        expect(first).toMatchObject({ status: 'waiting', cursor: ids.wait });
        const tooSoon = await h.run(
          { type: 'tick', sequence: first.sequence },
          day,
        );
        expect(tooSoon.sequence).toBe(first.sequence);
        const done = await h.run(
          { type: 'tick', sequence: first.sequence },
          2 * day,
        );
        expect(done.status).toBe('completed');
      } else {
        expect(first.status).toBe('completed');
      }
      expect(calls(h)).toEqual([ids.first, candidate, ids.join]);
      expect(h.brief.mock.calls.map(([step]) => step.id)).toEqual(calls(h));
      expect(h.review.mock.calls[0][0].source).toEqual({
        kind: 'Beleg',
        content: 'Quellbeleg',
      });
      expect(h.review.mock.calls[2][0].source.kind).toBe('Wert');
      expect(h.review.mock.calls[2][0].source.content).toBe(
        h.review.mock.calls[1][0].task +
          ' (' +
          h.review.mock.calls[1][0].source.content +
          ')',
      );
    },
  );

  it('bindet vorzeitiges Warteende und doppelte Eingaben an den wartenden Cursor', async () => {
    const h = harness(2);
    const waiting = await h.run(start);
    const response = {
      type: 'signal',
      signal: received,
      sequence: waiting.sequence,
    } as const;
    const results = await Promise.all([
      h.run(response, day),
      h.run(response, day),
    ]);
    expect(results.some((result) => result.status === 'completed')).toBe(true);
    await h.run(response, day);
    expect(calls(h)).toEqual([ids.first, ids.one, ids.join]);
  });

  it('never decides without evidence or calls a step with missing data', async () => {
    const missingAnswer = harness();
    const paused = await missingAnswer.run(start);
    expect(paused).toMatchObject({ status: 'question', cursor: ids.decision });
    expect(calls(missingAnswer)).toEqual([ids.first]);
    const corrected = await missingAnswer.run({
      type: 'answer',
      sequence: paused.sequence,
      matches: 1,
    });
    expect(corrected.status).toBe('completed');
    expect(calls(missingAnswer)).toEqual([ids.first, ids.one, ids.join]);

    const missingSource = harness(1);
    const blocked = await missingSource.run(start, 0, identity, '  ');
    expect(blocked.status).toBe('blocked');
    expect(missingSource.brief).not.toHaveBeenCalled();
    expect(missingSource.review).not.toHaveBeenCalled();
  });

  it('rejects unknown and cyclic references before reading source data', () => {
    const unknown = structuredClone(graph);
    unknown.edges.find((edge) => edge.from === ids.first)!.next =
      '00000000-0000-4000-8000-000000000099';
    expect(
      officeGraphIssue(unknown, definition.steps, definition.kind),
    ).toBeTruthy();
    const cycle = structuredClone(graph);
    cycle.edges.find((edge) => edge.from === ids.join)!.next = ids.first;
    expect(
      officeGraphIssue(cycle, definition.steps, definition.kind),
    ).toBeTruthy();
    expect(officeGraphIssue(graph, definition.steps, definition.kind)).toBe('');
  });

  it('bei doppeltem Start und späterer Revision höchstens eine Review-Kette ausführt', async () => {
    const h = harness(1);
    const result = await Promise.all([h.run(start), h.run(start)]);
    expect(result.some((row) => row.status === 'completed')).toBe(true);
    await expect(
      h.run(start, 0, { ...identity, revision: 2 }),
    ).rejects.toThrow();
    expect(calls(h)).toEqual([ids.first, ids.one, ids.join]);
  });

  it('nimmt nach einem bestätigten Schritt am ersten offenen Cursor wieder auf', async () => {
    const h = harness(1);
    h.checkCurrent.mockImplementation(async (_binding, stepId) => {
      if (stepId === ids.decision) throw Error('local interruption');
      return true;
    });
    await expect(h.run(start)).rejects.toThrow('local interruption');
    const saved = await h.ports.load(identity);
    expect(saved).toMatchObject({ status: 'ready', cursor: ids.decision });
    h.checkCurrent.mockResolvedValue(true);
    const resumed = await h.run({
      type: 'continue',
      sequence: saved!.sequence,
    });
    expect(resumed.status).toBe('completed');
    expect(calls(h)).toEqual([ids.first, ids.one, ids.join]);
  });

  it('stoppt am ausgewählten Folgeschritt, wenn dessen Rechte entzogen sind', async () => {
    const h = harness(1);
    h.checkCurrent.mockImplementation(
      async (_binding, stepId) => stepId !== ids.one,
    );
    const state = await h.run(start);
    expect(state).toMatchObject({ status: 'blocked', cursor: ids.one });
    expect(state.value).toBeUndefined();
    expect(calls(h)).toEqual([ids.first]);
    expect(h.brief.mock.calls.map(([step]) => step.id)).toEqual([ids.first]);
  });

  it('verwirft eine Quittung nach dem Wechsel der Prüffassung', async () => {
    const h = harness(1);
    let revision = identity.revision;
    h.checkCurrent.mockImplementation(
      async (binding) => binding.revision === revision,
    );
    h.review.mockImplementationOnce(async (packet) => {
      revision++;
      return { stepId: packet.stepId, text: 'Alte Antwort', matches: 1 };
    });
    const state = await h.run(start);
    expect(state).toMatchObject({ status: 'blocked', cursor: ids.first });
    expect(state.value).toBeUndefined();
    expect(calls(h)).toEqual([ids.first]);
  });

  it('blockiert bei einer falschen Schrittquittung vor jeder Entscheidung', async () => {
    const h = harness(1);
    h.review.mockResolvedValueOnce({
      stepId: ids.one,
      text: 'Fremder Schritt',
      matches: 1,
    });
    const state = await h.run(start);
    expect(state).toMatchObject({ status: 'blocked', cursor: ids.first });
    expect(state.value).toBeUndefined();
    expect(calls(h)).toEqual([ids.first]);
  });

  it('erlaubt keine Fortsetzung mit einem geänderten Graph für denselben Eingang', async () => {
    const h = harness(2);
    const wait = await h.run(start);
    const modified = structuredClone(graph);
    modified.edges.find((candidate) => candidate.from === ids.wait)!.onSignal =
      ids.zero;
    await expect(
      advanceOfficeGraph(
        {
          identity,
          definition,
          graph: modified,
          now: day,
          event: { type: 'tick', sequence: wait.sequence },
        },
        h.ports,
      ),
    ).rejects.toThrow('andere Prüffassung');
    expect(calls(h)).toEqual([ids.first]);
  });

  it('akzeptiert nach einem Abbruch keine offene Review-Quittung mehr', async () => {
    const h = harness(1);
    let allowReply!: () => void;
    const hold = new Promise<void>((resolve) => {
      allowReply = resolve;
    });
    let started!: () => void;
    const inReview = new Promise<void>((resolve) => {
      started = resolve;
    });
    h.review.mockImplementationOnce(async ({ stepId }) => {
      started();
      await hold;
      return { stepId, text: 'Offene Antwort', matches: 1 };
    });
    const running = h.run(start);
    await inReview;
    const claimed = await h.ports.load(identity);
    expect(claimed?.status).toBe('reviewing');
    const cancelled = await h.run({
      type: 'cancel',
      sequence: claimed!.sequence,
    });
    expect(cancelled.status).toBe('cancelled');
    allowReply();
    expect((await running).status).toBe('cancelled');
    expect(calls(h)).toEqual([ids.first]);
  });

  it('sperrt einen ungewissen Review nach Neustart ohne zweiten Modellaufruf', async () => {
    const h = harness(1);
    const save = h.ports.save;
    h.ports.save = (binding, sequence, next) => {
      if (next.cursor === ids.decision) throw Error('lost checkpoint write');
      return save(binding, sequence, next);
    };
    await expect(h.run(start)).rejects.toThrow('lost checkpoint write');
    h.ports.save = save;
    const saved = await h.ports.load(identity);
    expect(saved?.status).toBe('reviewing');
    const resumed = await h.run({
      type: 'continue',
      sequence: saved!.sequence,
    });
    expect(resumed.status).toBe('blocked');
    expect(calls(h)).toEqual([ids.first]);
  });
});

it.each([0, 1, 3])(
  'B7-N asks again after the waiting branch and evaluates a new count of %i',
  async (count) => {
    const h = harness(3);
    const reviewId = '00000000-0000-4000-8000-000000000022';
    const decision = definition.steps.find((s) => s.type === 'Entscheidung')!;
    const nested = {
      ...definition,
      steps: [
        ...definition.steps.slice(0, -1),
        {
          ...decision,
          id: reviewId,
          instruction: 'Bestätigte Konten prüfen',
          no: 'Stopp' as const,
          many: 'Stopp' as const,
        },
        definition.steps.at(-1)!,
      ],
    };
    const plan = {
      entry: graph.entry,
      edges: [
        ...graph.edges.map((row) =>
          row.from === ids.many ? { from: ids.many, next: reviewId } : row,
        ),
        { from: reviewId, yes: ids.join },
      ],
    };
    const run = (event: GraphEvent, now: number) =>
      advanceOfficeGraph(
        {
          identity,
          definition: nested,
          graph: plan,
          event,
          now,
          evidence: 'Erstbeleg',
        },
        h.ports,
      );
    const wait = await run(start, 0);
    expect(wait.status).toBe('waiting');
    const ask = await run({ type: 'tick', sequence: wait.sequence }, 2 * day);
    expect(ask).toMatchObject({ status: 'question', cursor: reviewId });
    expect(calls(h)).toEqual([ids.first, ids.many]);
    const answer = {
      type: 'answer' as const,
      sequence: ask.sequence,
      matches: count,
      text: 'Geprüfte Auswahl',
    };
    const outcome = await run(answer, 2 * day + 1);
    expect(outcome.status).toBe(count === 1 ? 'completed' : 'stopped');
    expect(await run(answer, 2 * day + 2)).toEqual(outcome);
    expect(calls(h)).toEqual([
      ids.first,
      ids.many,
      ...(count === 1 ? [ids.join] : []),
    ]);
    if (count === 1)
      expect(h.review.mock.calls[2][0].source).toEqual({
        kind: 'Wert',
        content: 'Geprüfte Auswahl',
      });
  },
);

it('B10-D stops a routed review before the next agent if the returned value lacks its citation', async () => {
  const h = harness(1);
  const restricted = {
    ...definition,
    steps: definition.steps.map((row, i) =>
      i
        ? row
        : {
            ...row,
            resultRules: { categories: ['Offen'], fields: ['Nummer'] },
          },
    ),
  };
  h.review.mockImplementationOnce(async ({ stepId }) => ({
    stepId,
    matches: 1,
    text: JSON.stringify({
      category: 'Offen',
      evidence: 'Offen',
      values: [{ field: 'Nummer', value: '77', quote: 'Nummer 77' }],
    }),
  }));
  const result = await advanceOfficeGraph(
    {
      identity,
      definition: restricted,
      graph,
      event: start,
      evidence: 'Offen. Nummer 17.',
      now: 0,
    },
    h.ports,
  );
  expect(result.status).toBe('blocked');
  expect(calls(h)).toEqual([ids.first]);
  expect(result.value).toBeUndefined();
  expect((await h.ports.load(identity))?.evidence).toBeUndefined();
});

it('T08 checks the chosen slot before sending a step to its isolated reviewer', async () => {
  const h = harness(1);
  h.brief.mockImplementationOnce((step, source) => ({
    stepId: step.id,
    slot: 'aaaaaaaaaaaa',
    role: 'Abgleich',
    skills: ['Abgleich'],
    goal: 'Test',
    task: step.instruction,
    action: 'Lesen',
    source,
  }));
  expect((await h.run(start)).status).toBe('blocked');
  expect(h.review).not.toHaveBeenCalled();
});
it('T04 T08 uses exact delivery totals through a question and a single join after replay', async () => {
  const h = harness();
  const split = quantities(
    { version: 1, original: 'kg', display: 't', precision: 3 },
    ['400', '599.9999'],
  );
  expect(split.total).toEqual({ value: '1.000', unit: 't', rounded: true });
  const source = JSON.stringify(split.rows.map((r) => r.canonical));
  h.review.mockImplementationOnce(async ({ stepId, source }) => {
    const rows = JSON.parse(
      source.content,
    ) as (typeof split.rows)[number]['canonical'][];
    const received = rows.reduce((n, r) => n + BigInt(r.numerator), 0n);
    const oneTonne = quantities(
      { version: 1, original: 't', display: 't', precision: 3 },
      ['1'],
    ).rows[0].canonical;
    return {
      stepId,
      text: 'Fehlmenge prüfen',
      matches: received === BigInt(oneTonne.numerator) ? 1 : 0,
    };
  });
  const pending = await h.run(start, 0, identity, source);
  expect(pending.status).toBe('question');
  const answer = {
    type: 'answer' as const,
    sequence: pending.sequence,
    text: 'Restlieferung angefordert',
  };
  const done = await h.run(answer);
  expect(done.status).toBe('completed');
  expect(await h.run(answer)).toEqual(done);
  expect(calls(h)).toEqual([ids.first, ids.zero, ids.join]);
});
