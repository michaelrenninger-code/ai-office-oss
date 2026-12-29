import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { digest } from '../../server/providers/crm/c-profile.js';
import { captureOfficeBEvent } from '../../server/providers/crm/office-b-events.js';
import {
  assignmentAction,
  assignmentReviewRequest,
} from '../../server/providers/crm/office-pilot-assignment.js';
import {
  isolatedOfficePilot,
  type OfficePilotApproval,
  type OfficePilotPort,
} from '../../server/providers/crm/office-pilot.js';
import { fixture } from './helpers/office-b-fixture.js';
import { setup } from './helpers/office-response-fixture.js';

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function authorized(f: Fixture) {
  const { actor } = await setup(f, 'synthetic');
  f.run.effect.actionId = assignmentAction;
  f.grant.run = structuredClone(f.run);
  const checks: NonNullable<OfficePilotApproval['checks']> = [
    'companyId',
    'contactId',
    'roleId',
  ];
  const requestId = assignmentReviewRequest(f.run, checks);
  f.grant.approvedRequestId = requestId;
  let now = 100002;
  const grant = {
    id: randomUUID(),
    scope: 'isolated',
    capability: 'assignmentReview',
    checks,
    binding: structuredClone(f.run.binding),
    approvedBy: actor.id,
    auditorId: 'auditor',
    auditId: 'signed-review',
    accountId: f.run.event.accountId,
    budgetInMicros: 0,
    stopMethod: 'stop',
    startsAt: 100000,
    expiresAt: 170000,
    maxEventAgeMs: 65000,
    maxRuns: 1,
    maxFailures: 1,
    stage: 4,
    requestId,
    entry: { ...f.run.event, source: 'mail' },
  } satisfies Extract<OfficePilotApproval, { stage: 4 }>;
  const lane = {
    mandateId: grant.binding.mandateId,
    capability: grant.capability,
  };
  const wake = { ...lane, approvalId: grant.id, event: grant.entry };
  const port: OfficePilotPort = {
    current: async () => f.grant,
    now: () => now,
    canManage: async (_q, id, mandate) =>
      actor.id === id && mandate === lane.mandateId,
    canExecute: async (_q, g) =>
      g.auditId === grant.auditId &&
      g.binding.profileId === grant.binding.profileId &&
      g.binding.revision === grant.binding.revision,
    resolveRun: async () => structuredClone(f.run),
    readResponse: async () => {
      throw Error('Personal-draft path must not run');
    },
  };
  return {
    grant,
    wake,
    lane,
    pilot: () => isolatedOfficePilot(f.database(), actor, port),
    advance: () => ++now,
  };
}

it('B11-Pilot persists only the configured reference checks and reconciles duplicate wakes across restarts', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, lane } = await authorized(f);
  await pilot().approve(grant);
  expect(
    (await Promise.all([pilot().enqueue(wake), pilot().enqueue(wake)])).sort(),
  ).toEqual(['duplicate', 'queued']);
  await f.restart();
  await Promise.all([pilot().execute(wake), pilot().execute(wake)]);
  await f.restart();
  expect(await pilot().execute(wake)).toBe('completed');
  expect(await pilot().reviewResult(wake)).toEqual({
    requestId: grant.requestId,
    verdict: 'needsReview',
    fields: [
      { field: 'companyId', status: 'available' },
      { field: 'contactId', status: 'available' },
      { field: 'roleId', status: 'missing' },
    ],
  });
  expect(await pilot().inspect(lane)).toMatchObject({
    status: 'exhausted',
    runs: 1,
    failures: 0,
  });
  expect(
    await f
      .q()
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', '=', 'office-pilot-assignment-review')
      .execute(),
  ).toHaveLength(1);
  expect(
    await f
      .q()
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', '=', 'office-b-test-personal-draft')
      .execute(),
  ).toHaveLength(0);
  expect(f.remote.prepare('select * from receipts').all()).toEqual([]);
  f.grant.stops.mandate = true;
  await expect(pilot().reviewResult(wake)).rejects.toMatchObject({
    status: 403,
  });
});

it('B11-Pilot rejects wrong capability, foreign profile, an unapproved check set and loss of assignment after admission', async () => {
  await using f = await fixture();
  const { grant, wake, pilot } = await authorized(f);
  await expect(
    pilot().approve({ ...grant, checks: undefined }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    pilot().approve({ ...grant, checks: ['roleId', 'roleId'] }),
  ).rejects.toThrow();
  await expect(
    pilot().approve({
      ...grant,
      binding: { ...grant.binding, profileId: randomUUID() },
    }),
  ).rejects.toMatchObject({ status: 403 });
  await pilot().approve(grant);
  f.run.effect.actionId = 'draft';
  await expect(pilot().enqueue(wake)).rejects.toMatchObject({ status: 403 });
  f.run.effect.actionId = assignmentAction;
  f.grant.approvedRequestId = assignmentReviewRequest(f.run, ['roleId']);
  await expect(pilot().enqueue(wake)).rejects.toMatchObject({ status: 403 });
  f.grant.approvedRequestId = grant.requestId;
  await pilot().enqueue(wake);
  await f
    .q()
    .updateTable('officeMessageTargets')
    .set({ profileId: randomUUID() })
    .where('messageId', '=', f.run.event.eventId)
    .execute();
  expect(await pilot().execute(wake)).toBe('failed');
  expect(
    await f
      .q()
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', '=', 'office-pilot-assignment-review')
      .execute(),
  ).toHaveLength(0);
});

it('B11-Pilot stage five requires the observed report and the same reviewed check list; a fresh synthetic occurrence yields its own report', async () => {
  await using f = await fixture();
  const { grant, wake, pilot, lane, advance } = await authorized(f);
  await pilot().approve(grant);
  await pilot().enqueue(wake);
  expect(await pilot().execute(wake)).toBe('completed');
  const observed = (await pilot().outcome(wake))?.receipt;
  if (!observed) throw Error('Missing receipt');
  const { entry, requestId: _requestId, ...common } = grant;
  const recurring = {
    ...common,
    id: randomUUID(),
    stage: 5 as const,
    startsAt: advance(),
    maxRuns: 2,
    pilotReceipt: observed,
  };
  await expect(
    pilot().approve({ ...recurring, pilotReceipt: 'unverified' }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    pilot().approve({ ...recurring, checks: ['companyId'] }),
  ).rejects.toMatchObject({ status: 403 });
  await pilot().approve(recurring);
  const at = advance();
  const messageId = 'fresh-2';
  const base = {
    mandateId: lane.mandateId,
    source: 'mail' as const,
    accountId: entry.accountId,
  };
  const captured = await captureOfficeBEvent(
    f.database(),
    {
      ...base,
      allowed: true,
      stopped: false,
      startAt: 100000,
      startSequence: 0,
      maxAgeMs: 60000,
      maxCatchUp: 3,
      maxChainDepth: 0,
    },
    {
      ...base,
      sequence: 2,
      occurredAt: at,
      origin: 'synthetic',
      chainDepth: 0,
      messageId,
      direction: 'incoming',
    },
    at,
  );
  if (captured.status !== 'accepted') throw Error('Missing event');
  await f
    .q()
    .insertInto('officeMessageTargets')
    .values({
      id: digest(grant.approvedBy, base.accountId, messageId),
      ownerId: grant.approvedBy,
      profileId: grant.binding.profileId,
      accountId: base.accountId,
      messageId,
      operationId: 'op-2',
      revision: 1,
      at: new Date(at).toISOString(),
      due: '',
      zone: '',
      selection: '{}',
    })
    .execute();
  f.run.event = { ...entry, eventId: messageId };
  f.run.runId = 'run-2';
  f.run.effect.occurrenceId = messageId;
  f.grant.run = structuredClone(f.run);
  f.grant.allowedEntries = [{ via: 'event', event: f.run.event }];
  f.grant.assignment = {
    ...f.grant.assignment,
    operationId: 'op-2',
    continueEventId: captured.event.id,
  };
  f.grant.approvedRequestId = assignmentReviewRequest(f.run, grant.checks);
  const second = {
    ...lane,
    approvalId: recurring.id,
    event: { ...entry, eventId: messageId },
  };
  await pilot().enqueue(second);
  expect(await pilot().execute(second)).toBe('completed');
  expect(
    (await pilot().reviewResult(second)).fields.every(
      (f) => f.status === 'missing',
    ),
  ).toBe(true);
  expect((await pilot().outcome(second))?.receipt).not.toBe(observed);
  expect(await pilot().inspect(lane)).toMatchObject({
    runs: 1,
    status: 'active',
  });
});

it.each([true, false])(
  'B11-Pilot reports the availability of the selected role for an active flag of %s',
  async (active) => {
    await using f = await fixture();
    const { grant, wake, pilot } = await authorized(f);
    const roleId = randomUUID();
    const q = f.q();
    const saved = await q
      .selectFrom('officeProfileBindings')
      .select('config')
      .where('id', '=', grant.binding.profileId)
      .executeTakeFirstOrThrow();
    const config = JSON.parse(String(saved.config));
    config.labels = [
      {
        id: roleId,
        name: 'Auditor',
        kind: 'role',
        icon: 'neutral',
        color: 'slate',
        active,
        related: [],
      },
    ];
    await q
      .updateTable('officeProfileBindings')
      .where('id', '=', grant.binding.profileId)
      .set({ config: JSON.stringify(config) })
      .execute();
    await q
      .updateTable('officeMessageTargets')
      .where('messageId', '=', f.run.event.eventId)
      .set({
        selection: JSON.stringify({
          companyId: config.companies[0],
          contactId: config.contacts[0],
          roleId,
        }),
      })
      .execute();
    await pilot().approve(grant);
    await pilot().enqueue(wake);
    expect(await pilot().execute(wake)).toBe('completed');
    expect(await pilot().reviewResult(wake)).toMatchObject({
      verdict: active ? 'complete' : 'needsReview',
      fields: [
        { status: 'available' },
        { status: 'available' },
        { status: active ? 'available' : 'unavailable' },
      ],
    });
  },
);
