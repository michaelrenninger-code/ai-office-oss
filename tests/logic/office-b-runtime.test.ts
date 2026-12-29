import { fixture } from './helpers/office-b-fixture.js';
import { assignedOfficeMessage } from '../../server/providers/crm/office-b-profile.js';
import { officeRequestId } from '../../server/providers/crm/office-b-runtime.js';
import {
  prepareOfficeTarget,
  type OfficeTargetAdapter,
  type OfficeTargetReceipt,
} from '../../server/providers/crm/office-b-targets.js';
import { digest } from '../../server/providers/crm/c-profile.js';
import { expect, it } from 'vitest';
it('I-02 E V3a/d serializes workers and reconciles the original target after restart', async () => {
  await using f = await fixture();
  f.grant.resolved = false;
  await expect(f.step().reserve()).rejects.toMatchObject({ status: 403 });
  expect(await f.state()).toBeUndefined();
  f.grant.resolved = true;
  const winners = (
    await Promise.all([f.step().reserve(), f.step().reserve()])
  ).filter((x) => x !== null);
  expect(winners).toHaveLength(1);
  const pending = await f.step().begin(winners[0]!);
  f.remote
    .prepare('insert into receipts values (?,?)')
    .run(pending.key, 'ack1');
  await f.restart();
  f.advance(31000);
  expect(await f.step().reserve()).toBeNull();
  await expect(f.step().finish(pending, 'late')).rejects.toMatchObject({
    status: 409,
  });
  const lookup = async (key: string) => ({
    status: 'accepted' as const,
    key,
    receipt: String(
      f.remote.prepare('select receipt from receipts where id=?').get(key)
        ?.receipt,
    ),
  });
  f.grant.approved = false;
  await expect(f.step().reconcile(lookup)).rejects.toMatchObject({
    status: 403,
  });
  f.grant.approved = true;
  expect(await f.step().reconcile(lookup)).toBe('completed');
  expect(await f.state()).toMatchObject({
    status: 'completed',
    receipts: ['ack1'],
  });
  expect(await f.step().inspect()).toMatchObject({
    receipt: 'ack1',
    attempt: 1,
  });
  expect(await f.step().reserve()).toBeNull();
  f.run.binding.revision++;
  f.grant.run = structuredClone(f.run);
  await expect(f.step().reserve()).rejects.toMatchObject({ status: 409 });
  expect(f.remote.prepare('select * from receipts').all()).toHaveLength(1);
});
it('F V3b/c blocks unknown acceptance and requires a newly fenced retry under protection', async () => {
  await using f = await fixture();
  const api = f.step();
  const lease = await api.reserve();
  const pending = await api.begin(lease!);
  await api.finish(pending, undefined);
  await f.restart();
  const next = f.step();
  expect(await next.reconcile(async () => ({ status: 'unknown' }))).toBe(
    'uncertain',
  );
  expect(
    await next.reconcile(async () => ({
      status: 'accepted',
      key: 'other',
      receipt: 'fake',
    })),
  ).toBe('uncertain');
  expect(await next.reserve()).toBeNull();
  expect(
    await next.reconcile(async (key) => ({
      status: 'absent',
      key,
      protectedUntil: 200000,
    })),
  ).toBe('retry');
  expect(await next.reserve()).toBeNull();
  f.advance(1001);
  const second = await next.reserve();
  expect(second?.key).toBe(pending.key);
  f.grant.stopped = true;
  await expect(next.begin(second!)).rejects.toMatchObject({ status: 403 });
  f.grant.stopped = false;
  f.grant.targetVersion = 'other';
  await expect(next.begin(second!)).rejects.toMatchObject({ status: 403 });
  f.grant.targetVersion = 'dep1';
  const retry = await next.begin(second!);
  await next.finish(retry, 'ack2');
  expect(await next.inspect()).toEqual({
    status: 'completed',
    attempt: 2,
    receipt: 'ack2',
  });
});

it('B-P2 / I-04 requires explicit continuation and holds an existing lease after reassignment', async () => {
  await using f = await fixture();
  const api = f.step();
  const event = f.grant.assignment.continueEventId;
  f.grant.assignment.continueEventId = 'other';
  await expect(api.reserve()).rejects.toMatchObject({ status: 403 });
  expect(await f.state()).toBeUndefined();
  f.grant.assignment.continueEventId = event;
  f.grant.manuallyCompleted = true;
  await expect(api.reserve()).rejects.toMatchObject({ status: 403 });
  f.grant.manuallyCompleted = false;
  const lease = await api.reserve();
  await f
    .q()
    .updateTable('officeMessageTargets')
    .set({ revision: 2, operationId: 'corrected' })
    .where('messageId', '=', 'e1')
    .execute();
  await expect(api.begin(lease!)).rejects.toMatchObject({ status: 403 });
  expect(f.remote.prepare('select * from receipts').all()).toHaveLength(0);
});

it.each(['click', 'chat', 'event'] as const)(
  'E/P6 %s binds the confirmed request through H4, H5, loss of response and restart',
  async (entry) => {
    await using f = await fixture();
    const request = {
      run: f.run,
      sourceVersion: 'v1',
      targetVersion: 'dep1',
      action: {
        kind: 'recognize' as const,
        ownerId: 'u1',
        title: 'Korrektur prüfen',
        dueAt: '2026-12-29T11:00:00Z',
        zone: 'Europe/Berlin',
      },
    };
    const prepared = prepareOfficeTarget(request);
    if (prepared.status !== 'ready') throw Error('Missing target');
    f.grant.approvedRequestId = officeRequestId(prepared.plan);
    let unavailable = false;
    let count = 0;
    const target: OfficeTargetAdapter = {
      scope: 'synthetic',
      deduplication: 'atomicPersistent',
      check: async () => ({
        status: 'ready',
        sourceVersion: 'v1',
        targetVersion: 'dep1',
        taskState: 'open',
      }),
      read: async (plan) => {
        if (unavailable) return { status: 'unknown' };
        const row = f.remote
          .prepare('select receipt from receipts where id=?')
          .get(plan.effectKey);
        return row
          ? {
              status: 'accepted',
              receipt: JSON.parse(String(row.receipt)) as OfficeTargetReceipt,
            }
          : { status: 'notAccepted', final: true };
      },
      submit: async (plan) => {
        count++;
        const receipt = {
          effectKey: plan.effectKey,
          mandateId: 'm1',
          targetId: 'list1',
          targetVersion: 'dep1',
          resultId: 'proposal1',
          resultVersion: '1',
          observed: plan.expected,
        };
        f.remote
          .prepare(
            'insert into receipts values (?,?) on conflict(id) do nothing',
          )
          .run(plan.effectKey, JSON.stringify(receipt));
        unavailable = true;
        throw Error('lost');
      },
    };
    const api = f.step(entry);
    await expect(
      api.deliver(
        { ...request, action: { ...request.action, ownerId: 'u2' } },
        target,
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(count).toBe(0);
    expect(await api.deliver(request, target)).toMatchObject({
      status: 'uncertain',
    });
    await f.restart();
    unavailable = false;
    expect(await f.step().recover(request, target)).toBe('completed');
    expect(
      await f
        .step(entry === 'chat' ? 'click' : 'chat')
        .deliver(request, target),
    ).toMatchObject({ receipt: 'proposal1', status: 'completed' });
    expect(count).toBe(1);
    expect(await f.state()).toMatchObject({
      status: 'completed',
      receipts: ['proposal1'],
    });
  },
);
it('G stops each scope and rolls local work back with a failed receipt', async () => {
  await using f = await fixture();
  const api = f.step();
  for (const key of ['global', 'account', 'mandate', 'definition'] as const) {
    f.grant.stops[key] = true;
    await expect(api.reserve()).rejects.toMatchObject({ status: 403 });
    f.grant.stops[key] = false;
  }
  expect(await f.state()).toBeUndefined();
  const lease = await api.reserve();
  const local = async (receipt: string) =>
    api.local(lease!, async (q, key) => {
      await q
        .insertInto('officeAssignmentLog')
        .values({
          id: 'test',
          target: key,
          ownerId: 'u1',
          at: new Date().toISOString(),
          effect: '{}',
        })
        .execute();
      return receipt;
    });
  await expect(local('')).rejects.toThrow();
  const rows = () =>
    f.q().selectFrom('officeAssignmentLog').selectAll().execute();
  expect(await rows()).toHaveLength(0);
  await local('local1');
  expect(await rows()).toHaveLength(1);
  expect(await f.state()).toMatchObject({ receipts: ['local1'] });
});

it('B-UI05 accepts one scoped decision and rejects a stale or expanded answer', async () => {
  const { changeOfficeBRun } =
    await import('../../server/providers/crm/office-b-transitions.js');
  await using f = await fixture();
  const api = f.step();
  const lease = await api.reserve();
  const key = { ...f.run.binding, event: f.run.event };
  const guard = {
    mandateId: 'm1',
    rightsCurrent: true,
    approvalCurrent: true,
    dataCurrent: true,
    stopped: false,
  };
  const form = {
    id: 'q1',
    revision: 3,
    prompt: 'Ziel?',
    reason: 'Zuordnung',
    mode: 'selection' as const,
    min: 1,
    max: 1,
    optionalText: true,
    options: [{ id: 'one', label: 'Eins', consequence: 'Nur Vorschlag' }],
  };
  const asked = await changeOfficeBRun(
    f.q(),
    key,
    2,
    {
      kind: 'ask',
      question: {
        options: ['one'],
        id: 'q1',
        stepId: 'step1',
        form,
        onInvalid: 'pause',
        expiresAt: 110000,
      },
    },
    guard,
    100002,
  );
  expect(asked.status).toBe('changed');
  await expect(api.begin(lease!)).rejects.toMatchObject({ status: 409 });
  const answer = {
    profileId: f.run.binding.profileId,
    subject: 'run' as const,
    subjectId: 'l1',
    stepId: 'step1',
    questionId: 'q1',
    revision: 3,
    answerId: crypto.randomUUID(),
    optionIds: ['one'],
    text: 'Geprüft',
  };
  for (const patch of [
    { optionIds: ['two'] },
    { profileId: 'p2' },
    { revision: 2 },
    { optionIds: ['one', 'one'] },
  ]) {
    expect(
      (
        await changeOfficeBRun(
          f.q(),
          key,
          3,
          { kind: 'respond', response: { ...answer, ...patch } },
          guard,
          100003,
        )
      ).status,
    ).toBe('denied');
  }
  expect(
    (
      await changeOfficeBRun(
        f.q(),
        key,
        3,
        { kind: 'respond', response: answer },
        guard,
        100004,
      )
    ).status,
  ).toBe('changed');
  expect(
    (
      await changeOfficeBRun(
        f.q(),
        key,
        3,
        { kind: 'respond', response: answer },
        guard,
        100005,
      )
    ).status,
  ).toBe('conflict');
  expect(await f.state()).toMatchObject({
    status: 'running',
    response: answer,
    receipts: [],
  });
});

it('I-04 leaves the three C2 choices inactive and never redirects a previously reserved message', async () => {
  await using f = await fixture();
  const api = f.step();
  const lease = await api.reserve();
  const replace = (id: string) => ({
    mode: 'replace',
    account: { id, revision: '1' },
  });
  await f
    .q()
    .insertInto('officeProfileTransferPlans')
    .values({
      profileId: f.run.binding.profileId,
      ownerId: 'u1',
      sourceId: 'a6000000-0000-4000-8000-000000000022',
      revision: 1,
      excludedAccounts: JSON.stringify(['a1']),
      choices: JSON.stringify({
        inbox: { ...replace('a2'), omitHistory: true },
        drafts: replace('a3'),
        filing: { mode: 'off' },
      }),
    })
    .execute();
  await expect(api.begin(lease!)).rejects.toMatchObject({ status: 403 });
  const state = await f.state();
  expect(state?.run.event.accountId).toBe('a1');
  expect(state?.receipts).toEqual([]);
  const runs = await f
    .q()
    .selectFrom('officeEditorLedger')
    .select('stream')
    .where('kind', '=', 'office-b-run')
    .execute();
  expect(new Set(runs.map((r) => r.stream)).size).toBe(1);
  expect(f.remote.prepare('select * from receipts').all()).toHaveLength(0);
});

it('F joins the shared limit to the effect, preventing execution by the losing worker', async () => {
  const { officeEffectIdentity } =
    await import('../../server/providers/crm/office-b-identity.js');
  const { reserveOfficeCost } =
    await import('../../server/providers/crm/office-cost-reservation.js');
  await using f = await fixture();
  const operationId = officeEffectIdentity(f.run);
  const operation = (id: string) =>
    reserveOfficeCost(f.database(), {
      operationId: id,
      mandateId: 'm1',
      personId: 'u1',
      profileId: f.run.binding.profileId,
      runId: 'l1',
      price: {
        modelId: 'isolated',
        version: '1',
        input: '1',
        output: '0',
        tools: '0',
      },
      maximum: { input: 1, output: 0, tools: 0, retries: 0 },
      limits: { day: '1', mandate: '1', profile: '1', person: '1', run: '1' },
    });
  f.grant.budget = { kind: 'reserved', operationId };
  await expect(f.step().reserve()).rejects.toMatchObject({ status: 403 });
  const results = await Promise.allSettled([
    operation(operationId),
    operation('other'),
  ]);
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  if (results[0]!.status === 'fulfilled')
    expect(await f.step().reserve()).not.toBeNull();
  else await expect(f.step().reserve()).rejects.toMatchObject({ status: 403 });
});

it('B-P6 separates two owners of the same incoming ID through restart and profile withdrawal', async () => {
  await using f = await fixture();
  const other = structuredClone(f.run);
  const profileId = 'a6000000-0000-4000-8000-000000000002';
  Object.assign(other.binding, { actorId: 'u2', profileId, mandateId: 'm2' });
  const config = {
    name: 'Veranstaltungsplanung',
    icon: '',
    color: '',
    id: profileId,
    revision: 1,
    scope: 'm2',
    labels: [],
    companies: [],
    contacts: [],
    accounts: ['a1'],
    domains: [],
    excluded: [],
    draft: false,
  };
  await f
    .q()
    .insertInto('officeProfileBindings')
    .values({
      id: profileId,
      ownerId: 'u2',
      scope: 'm2',
      revision: 1,
      config: JSON.stringify(config),
    })
    .execute();
  await f
    .q()
    .insertInto('officeMessageTargets')
    .values({
      id: digest('u2', 'a1', 'e1'),
      ownerId: 'u2',
      profileId,
      accountId: 'a1',
      messageId: 'e1',
      operationId: 'op2',
      revision: 1,
      due: '',
      zone: '',
      at: new Date(100001).toISOString(),
      selection: '{}',
    })
    .execute();
  await f.restart();
  for (const [run, operationId] of [
    [other, 'op2'],
    [f.run, 'op1'],
  ] as const) {
    expect(await assignedOfficeMessage(f.q(), run)).toMatchObject({
      operationId,
    });
    for (const swap of [
      { actorId: other.binding.actorId },
      { profileId },
      { mandateId: 'm2' },
    ]) {
      const mixed = { ...f.run, binding: { ...f.run.binding, ...swap } };
      expect(await assignedOfficeMessage(f.q(), mixed)).toBeUndefined();
    }
  }
  await f
    .q()
    .updateTable('officeProfileBindings')
    .where('id', '=', profileId)
    .set({
      revision: 2,
      config: JSON.stringify({ ...config, revision: 2, draft: true }),
    })
    .execute();
  expect(await assignedOfficeMessage(f.q(), other)).toBeUndefined();
  expect(await assignedOfficeMessage(f.q(), f.run)).toMatchObject({
    operationId: 'op1',
  });
  expect(await f.state()).toBeUndefined();
});
