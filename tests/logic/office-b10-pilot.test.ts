import { createQueueService } from '@nocobase/queue';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { digest } from '../../server/providers/crm/c-profile.js';
import { captureOfficeBEvent } from '../../server/providers/crm/office-b-events.js';
import {
  isolatedOfficeResponse,
  officeResponseApprovalId,
} from '../../server/providers/crm/office-b-response.js';
import {
  isolatedOfficePilot,
  type OfficePilotApproval,
  type OfficePilotPort,
  type OfficePilotWake,
} from '../../server/providers/crm/office-pilot.js';
import { isolatedOfficePilotWorker } from '../../server/providers/crm/office-worker-pilot.js';
import { fixture } from './helpers/office-b-fixture.js';
import { setup, sources } from './helpers/office-response-fixture.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
const lane = { mandateId: 'm1', capability: 'personalDraft' } as const;

async function authorized(
  f: Fixture,
  content = 'Wir bestätigen die Bestellung.',
) {
  const { actor, plan } = await setup(f, content);
  let now = 100002;
  let eligible = true;
  let canManage = true;
  let response = plan;
  const execution = {
    current: async () => f.grant,
    now: () => now,
    readResponse: async () => response,
    canManage: async (_query, id, mandateId) =>
      canManage && id === actor.id && mandateId === lane.mandateId,
    canExecute: async (_query, approval) =>
      eligible &&
      approval.auditId === 'verified-audit' &&
      approval.binding.revision === f.run.binding.revision,
    resolveRun: async () => f.run,
  } satisfies OfficePilotPort;
  const grant = {
    capability: lane.capability,
    id: randomUUID(),
    scope: 'isolated',
    binding: structuredClone(f.run.binding),
    accountId: f.run.event.accountId,
    startsAt: 100000,
    expiresAt: 180000,
    approvedBy: actor.id,
    auditId: 'verified-audit',
    auditorId: 'auditor-test',
    budgetInMicros: 0,
    stopMethod: 'stop',
    maxEventAgeMs: 70000,
    stage: 4,
    maxRuns: 1,
    maxFailures: 1,
    entry: { ...f.run.event, source: 'mail' },
    requestId: officeResponseApprovalId(f.run, plan),
  } satisfies Extract<OfficePilotApproval, { stage: 4 }>;
  const wake = { ...lane, approvalId: grant.id, event: grant.entry };
  async function next(
    sequence: number,
    approvalId: string,
  ): Promise<OfficePilotWake> {
    now += 1;
    const source = {
      mandateId: lane.mandateId,
      accountId: grant.accountId,
      source: 'mail',
    } as const;
    const messageId = 'e' + sequence;
    const capture = await captureOfficeBEvent(
      f.database(),
      {
        ...source,
        allowed: true,
        stopped: false,
        startAt: 100000,
        startSequence: 0,
        maxAgeMs: 70000,
        maxCatchUp: 3,
        maxChainDepth: 0,
      },
      {
        ...source,
        sequence,
        occurredAt: now,
        origin: 'synthetic',
        chainDepth: 0,
        messageId,
        direction: 'incoming',
      },
      now,
    );
    if (capture.status !== 'accepted') throw Error('Fixture event unavailable');
    await f
      .q()
      .insertInto('officeMessageTargets')
      .values({
        id: digest(actor.id, source.accountId, messageId),
        ownerId: actor.id,
        profileId: grant.binding.profileId,
        accountId: source.accountId,
        messageId,
        operationId: 'op' + sequence,
        revision: 1,
        due: '',
        zone: '',
        at: new Date(now).toISOString(),
        selection: JSON.stringify({
          companyId: sources.companyId,
          contactId: sources.contactId,
        }),
      })
      .execute();
    f.run.event = {
      source: 'mail',
      accountId: source.accountId,
      eventId: messageId,
    };
    f.run.runId = 'run-' + sequence;
    f.run.effect.occurrenceId = messageId;
    response = {
      ...plan,
      message: { ...plan.message, id: messageId, version: messageId },
    };
    f.grant.run = structuredClone(f.run);
    f.grant.approvedRequestId = officeResponseApprovalId(f.run, response);
    f.grant.allowedEntries = [{ via: 'event', event: { ...f.run.event } }];
    f.grant.assignment.operationId = 'op' + sequence;
    f.grant.assignment.continueEventId = capture.event.id;
    return { ...lane, approvalId, event: { ...f.run.event, source: 'mail' } };
  }
  return {
    grant,
    wake,
    actor,
    localResponse: (via: 'click' | 'event' = 'event') =>
      isolatedOfficeResponse(
        f.database(),
        actor,
        f.run,
        execution,
        via === 'click'
          ? { via, actorId: actor.id, selectionId: f.run.binding.definitionId }
          : { via, event: f.run.event },
      ),
    execution,
    next,
    pilot: () => isolatedOfficePilot(f.database(), actor, execution),
    advance: (by: number) => {
      now += by;
      f.advance(by);
    },
    revoke: () => {
      eligible = false;
    },
    revokeManagement: () => {
      canManage = false;
    },
    recurring: (
      pilotReceipt: string,
      patch: Partial<Extract<OfficePilotApproval, { stage: 5 }>> = {},
    ) => {
      const { entry: _entry, requestId: _requestId, ...common } = grant;
      return {
        ...common,
        id: randomUUID(),
        stage: 5,
        maxRuns: 2,
        maxFailures: 1,
        startsAt: now,
        pilotReceipt,
        ...patch,
      } satisfies Extract<OfficePilotApproval, { stage: 5 }>;
    },
  };
}

async function draftCount(f: Fixture) {
  return (
    await f
      .q()
      .selectFrom('officeEditorLedger')
      .select('stream')
      .where('kind', '=', 'office-b-test-personal-draft')
      .execute()
  ).length;
}

it('B10-P4 persists one isolated draft across duplicate workers and database reopen', async () => {
  await using f = await fixture();
  const { grant, wake, pilot } = await authorized(f);
  expect(await pilot().execute(wake)).toBe('inactive');
  await expect(pilot().enqueue(wake)).rejects.toMatchObject({ status: 403 });
  await pilot().approve(grant);
  expect(await draftCount(f)).toBe(0);
  const admission = await Promise.all([
    pilot().enqueue(wake),
    pilot().enqueue(wake),
  ]);
  expect(admission.sort()).toEqual(['duplicate', 'queued']);
  await f.restart();
  const parallel = await Promise.all([
    pilot().execute(wake),
    pilot().execute(wake),
  ]);
  expect(parallel).toContain('completed');
  await f.restart();
  expect(await pilot().execute(wake)).toBe('completed');
  const outcome = await pilot().outcome(wake);
  expect(outcome).toMatchObject({
    status: 'completed',
    receipt: expect.any(String),
  });
  expect(await pilot().inspect(lane)).toMatchObject({
    status: 'exhausted',
    runs: 1,
    failures: 0,
    pilotReceipt: outcome?.receipt,
  });
  expect(await draftCount(f)).toBe(1);
  expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
});

it('B10-P5 requires distinct approval, exact observed revision, a fresh anchor, and run limits', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, recurring, next } = await authorized(f);
  await expect(
    pilot().approve(recurring('uncorroborated')),
  ).rejects.toMatchObject({ status: 403 });
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  expect(await pilot().execute(wake)).toBe('completed');
  const saved = (await pilot().outcome(wake))?.receipt;
  if (!saved) throw Error('Pilot receipt required');
  await expect(
    pilot().approve(
      recurring(saved, { binding: { ...grant.binding, rightsId: 'changed' } }),
    ),
  ).rejects.toMatchObject({ status: 403 });
  const operate = recurring(saved);
  await pilot().approve(operate);
  await expect(
    pilot().enqueue({
      ...wake,
      approvalId: operate.id,
      event: { ...wake.event, accountId: 'foreign' },
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(await pilot().enqueue({ ...wake, approvalId: operate.id })).toBe(
    'duplicate',
  );
  expect(await pilot().execute({ ...wake, approvalId: operate.id })).toBe(
    'inactive',
  );
  for (const sequence of [2, 3]) {
    const event = await next(sequence, operate.id);
    expect(await pilot().enqueue(event)).toBe('queued');
    expect(await pilot().execute(event)).toBe('completed');
  }
  const tooMany = await next(4, operate.id);
  await expect(pilot().enqueue(tooMany)).rejects.toMatchObject({ status: 403 });
  expect(await pilot().inspect(lane)).toMatchObject({
    status: 'exhausted',
    runs: 2,
  });
  expect(await draftCount(f)).toBe(3);
});

it.each(['account', 'mandate', 'definition', 'global'] as const)(
  'B10-P4 stops before the draft when the %s stop becomes effective after admission',
  async (scope) => {
    await using f = await fixture();
    const { grant, wake, pilot } = await authorized(f);
    await pilot().approve(grant);
    await pilot().enqueue(wake);
    f.grant.stops[scope] = true;
    expect(await pilot().execute(wake)).toBe('failed');
    expect(await pilot().inspect(lane)).toMatchObject({
      status: 'stopped',
      runs: 1,
      failures: 1,
    });
    expect(await draftCount(f)).toBe(0);
  },
);

it('B10-P4 keeps a pause through reopen, denies revocation and terminal stop', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, revoke, revokeManagement } = await authorized(f);
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  await pilot().control(lane, grant.id, 'pause');
  await f.restart();
  expect(await pilot().execute(wake)).toBe('inactive');
  revoke();
  await expect(pilot().control(lane, grant.id, 'resume')).rejects.toMatchObject(
    { status: 403 },
  );
  await pilot().control(lane, grant.id, 'stop');
  await pilot().control(lane, grant.id, 'resume');
  expect(await pilot().execute(wake)).toBe('cancelled');
  expect(await draftCount(f)).toBe(0);
  revokeManagement();
  await expect(pilot().inspect(lane)).rejects.toMatchObject({ status: 403 });
});

it.each(['revision', 'rights', 'budget', 'expiry'] as const)(
  'B10-P4 blocks changed %s after admission',
  async (change) => {
    await using f = await fixture();
    const { grant, wake, pilot, advance, revoke } = await authorized(f);
    await pilot().approve(grant);
    await pilot().enqueue(wake);
    if (change === 'revision') f.run.binding.revision++;
    if (change === 'rights') revoke();
    if (change === 'budget')
      f.grant.budget = { kind: 'reserved', operationId: 'a-paid-reservation' };
    if (change === 'expiry') advance(grant.expiresAt - 100002);
    expect(await pilot().execute(wake)).toBe('failed');
    expect(await draftCount(f)).toBe(0);
  },
);

it('B10-P4 consumes a real queue wake only after opt-in and resumes after lost wake', async () => {
  await using f = await fixture();
  const { grant, wake, pilot } = await authorized(f);
  await pilot().approve(grant);
  const storagePath = await mkdtemp(join(tmpdir(), 'office-b10-queue-'));
  const queue = createQueueService(undefined, {
    appName: 'office-b10-test',
    storagePath,
  });
  const before = isolatedOfficePilotWorker(queue, pilot());
  await expect(before.dispatch(wake)).rejects.toThrow();
  await f.restart();
  const worker = isolatedOfficePilotWorker(queue, pilot());
  const unregister = worker.consume();
  try {
    await queue.setup();
    await worker.dispatch(wake);
    await expect
      .poll(async () => (await pilot().outcome(wake))?.status)
      .toBe('completed');
    await worker.dispatch(wake);
    expect(await draftCount(f)).toBe(1);
  } finally {
    await unregister();
    await queue.shutdown();
  }
});

it('B10-P4 holds an ambiguous response for a person and saves no draft', async () => {
  await using f = await fixture();
  const { grant, wake, pilot } = await authorized(f, 'Unklar.');
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  expect(await pilot().execute(wake)).toBe('waiting');
  await f.restart();
  expect(await pilot().execute(wake)).toBe('waiting');
  expect(await draftCount(f)).toBe(0);
  await pilot().control(lane, grant.id, 'stop');
  expect(await pilot().outcome(wake)).toEqual({
    status: 'cancelled',
    receipt: undefined,
  });
  expect(await f.state()).toMatchObject({ status: 'ended' });
});

it('B10-P4 interrupted transport leaves work for an explicit new wake', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, execution } = await authorized(f);
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  const controller = new AbortController();
  const read = execution.readResponse;
  execution.readResponse = async () => {
    controller.abort();
    return read();
  };
  await expect(pilot().execute(wake, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(await pilot().outcome(wake)).toMatchObject({ status: 'queued' });
  expect(await draftCount(f)).toBe(0);
  execution.readResponse = read;
  await f.restart();
  expect(await pilot().execute(wake)).toBe('completed');
  expect(await draftCount(f)).toBe(1);
});

it('B10-P5 stop reconciles a committed draft and leaves unused capacity disabled', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, recurring, localResponse, next } =
    await authorized(f);
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  await pilot().execute(wake);
  const saved = (await pilot().outcome(wake))?.receipt;
  if (!saved) throw Error('Pilot receipt required');
  const operate = recurring(saved);
  await pilot().approve(operate);
  const pending = await next(2, operate.id);
  await pilot().enqueue(pending);
  // Reproduce a worker exit after the reused service's business transaction
  // committed and before the queue coordinator saved its final status.
  const applied = await localResponse().start();
  expect(applied).toMatchObject({ status: 'completed' });
  await f.restart();
  await pilot().control(lane, operate.id, 'stop');
  expect(await pilot().outcome(pending)).toMatchObject({
    status: 'completed',
    receipt: expect.any(String),
  });
  expect(await pilot().inspect(lane)).toMatchObject({
    status: 'stopped',
    runs: 1,
  });
  await expect(
    pilot().enqueue(await next(3, operate.id)),
  ).rejects.toMatchObject({ status: 403 });
  expect(await draftCount(f)).toBe(2);
});

function replyFor(
  question: Awaited<
    ReturnType<ReturnType<typeof isolatedOfficePilot>['question']>
  >,
) {
  return {
    profileId: question.profileId,
    subject: 'run' as const,
    subjectId: question.runId,
    stepId: question.stepId,
    questionId: question.question.id,
    revision: question.question.revision,
    answerId: randomUUID(),
    optionIds: ['correction'],
  };
}

it('B10-P accepts one fresh person-bound answer after reopen and reads its receipt', async () => {
  await using f = await fixture();
  const { grant, wake, pilot } = await authorized(f, 'Unklar.');
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  expect(await pilot().execute(wake)).toBe('waiting');
  await f.restart();
  const question = await pilot().question(wake);
  const reply = replyFor(question);
  for (const patch of [
    { questionId: 'earlier-question' },
    { revision: reply.revision - 1 },
    { subjectId: 'foreign-run' },
    { profileId: 'foreign-profile' },
    { optionIds: ['unlisted'] },
  ]) {
    await expect(
      pilot().answer(wake, { ...reply, ...patch }),
    ).rejects.toMatchObject({ status: 403 });
  }
  const entries = f.grant.allowedEntries;
  f.grant.allowedEntries = entries.filter((entry) => entry.via !== 'click');
  await expect(pilot().question(wake)).rejects.toMatchObject({ status: 403 });
  await expect(pilot().answer(wake, reply)).rejects.toMatchObject({
    status: 403,
  });
  f.grant.allowedEntries = entries;
  expect(await draftCount(f)).toBe(0);
  const results = await Promise.allSettled([
    pilot().answer(wake, reply),
    pilot().answer(wake, reply),
  ]);
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(
    1,
  );
  const outcome = await pilot().outcome(wake);
  expect(outcome).toEqual({
    status: 'completed',
    receipt: (await f.state())?.receipts[0],
  });
  expect(await f.state()).toMatchObject({
    response: { answerId: reply.answerId, optionIds: ['correction'] },
  });
  expect(await pilot().execute(wake)).toBe('completed');
  expect(await draftCount(f)).toBe(1);
});

it.each(['expiry', 'rights', 'revision', 'pause', 'stop'] as const)(
  'B10-P rejects a waiting answer after %s',
  async (change) => {
    await using f = await fixture();
    const { grant, wake, pilot, revoke, advance } = await authorized(
      f,
      'Unklar.',
    );
    const approval = { ...grant, expiresAt: 100010 };
    await pilot().approve(approval);
    await pilot().enqueue(wake);
    await pilot().execute(wake);
    const reply = replyFor(await pilot().question(wake));
    if (change === 'expiry') advance(8);
    if (change === 'rights') revoke();
    if (change === 'revision') f.run.binding.revision++;
    if (change === 'pause' || change === 'stop')
      await pilot().control(lane, grant.id, change);
    await expect(pilot().answer(wake, reply)).rejects.toMatchObject({
      status: change === 'stop' ? 409 : 403,
    });
    expect(await draftCount(f)).toBe(0);
  },
);

it('B10-P a wake reconciles an answered question after the effect committed', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, localResponse } = await authorized(f, 'Unklar.');
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  await pilot().execute(wake);
  const question = await pilot().question(wake);
  const result = await localResponse('click').answer(replyFor(question));
  if (result.status !== 'completed') throw Error('Expected completed reply');
  expect(await pilot().outcome(wake)).toMatchObject({ status: 'waiting' });
  await f.restart();
  expect(await pilot().execute(wake)).toBe('completed');
  expect(await pilot().outcome(wake)).toEqual({
    status: 'completed',
    receipt: result.receipt,
  });
  expect(await draftCount(f)).toBe(1);
});

it('B10-P4 rolls back a local operation that reaches its approval deadline during the transaction', async () => {
  await using f = await fixture();
  f.grant.approvedUntil = 100010;
  const step = f.step();
  const lease = await step.reserve();
  if (!lease) throw Error('Expected reservation');
  await expect(
    step.local(lease, async (q) => {
      await q
        .insertInto('officeEditorLedger')
        .values({
          stream: 'expired',
          revision: 1,
          kind: 'test',
          entry: '{}',
          createdAt: new Date().toISOString(),
        })
        .execute();
      f.advance(8);
      return 'expired';
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await f
      .q()
      .selectFrom('officeEditorLedger')
      .select('stream')
      .where('stream', '=', 'expired')
      .execute(),
  ).toEqual([]);
});
