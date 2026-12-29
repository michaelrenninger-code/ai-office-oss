import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import {
  captureOfficeBEvent,
  readOfficeBEvent,
  stillMissingOfficeBReply,
  type OfficeBSourceEvent,
  type OfficeBSourcePolicy,
} from '../../server/providers/crm/office-b-events.js';
import type { OfficeRun } from '../../server/providers/crm/office-b-contract.js';
import {
  changeOfficeBRun,
  openOfficeBRun,
  readOfficeBRun,
} from '../../server/providers/crm/office-b-transitions.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.destroy();
});

async function setup() {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  await ledger.up({ builder: db.builder() } as Parameters<typeof ledger.up>[0]);
  return db;
}

const now = Date.parse('2026-10-25T02:30:00Z');
const policy: OfficeBSourcePolicy = {
  mandateId: 'm1',
  accountId: 'a1',
  source: 'mail',
  stopped: false,
  allowed: true,
  startAt: now - 7_200_000,
  startSequence: 0,
  maxAgeMs: 7_200_000,
  maxCatchUp: 5,
  maxChainDepth: 0,
};
const envelope = {
  mandateId: 'm1',
  accountId: 'a1',
  sequence: 1,
  occurredAt: now,
  origin: 'synthetic',
  chainDepth: 0,
} as const;
const mail = {
  ...envelope,
  source: 'mail',
  direction: 'incoming',
  messageId: 'e1',
} as const;

it('H4-T01 · captures simultaneous mail/a1/e1 deliveries once before handoff', async () => {
  const db = await setup();
  const handoff = vi.fn();
  const results = await Promise.all(
    [mail, mail].map(async (message) => {
      const result = await captureOfficeBEvent(db, policy, message, now);
      if (result.status === 'accepted') handoff(result.event.id);
      return result;
    }),
  );
  expect(results.map((result) => result.status).sort()).toEqual([
    'accepted',
    'duplicate',
  ]);
  expect(handoff).toHaveBeenCalledTimes(1);
  const event = await readOfficeBEvent(db.query(), 'm1', {
    source: 'mail',
    accountId: 'a1',
    eventId: 'e1',
  });
  expect(event?.id).toBe(handoff.mock.calls[0]?.[0]);
  expect(
    await readOfficeBEvent(db.query(), 'm2', {
      source: 'mail',
      accountId: 'a1',
      eventId: 'e1',
    }),
  ).toBeUndefined();
});

it('H4-T02 · normalizes the source references and rejects cross-mandate variants', async () => {
  const db = await setup();
  const localTime = '2026-10-25T02:30';
  const at = Date.parse(localTime + ':00Z') - 7_200_000;
  const inputs = [
    mail,
    { ...envelope, source: 'sentMail', messageId: 'e1', direction: 'outgoing' },
    { ...envelope, source: 'file', objectId: 'object-a', version: 'v1' },
    {
      ...envelope,
      source: 'record',
      recordId: 'record-a',
      previousVersion: '1',
      version: '2',
      committed: true,
    },
    {
      ...envelope,
      source: 'time',
      scheduleId: 'office-hour',
      timeZone: 'Europe/Berlin',
      repeatedTime: 'earlier',
      missingTime: 'skip',
      localTime,
      scheduledAt: at,
      occurredAt: at,
    },
    {
      ...envelope,
      source: 'missingReply',
      threadId: 'thread-a',
      contactId: 'contact-a',
      requestedAt: now - 120_000,
      dueAt: now - 60_000,
    },
  ] satisfies OfficeBSourceEvent[];
  for (const input of inputs) {
    const source = { ...policy, source: input.source };
    expect(
      await captureOfficeBEvent(
        db,
        source,
        { ...input, mandateId: 'foreign' },
        now,
      ),
    ).toEqual({ status: 'blocked', reason: 'source-access' });
    const result = await captureOfficeBEvent(db, source, input, now);
    expect(result.status).toBe('accepted');
    if (
      result.status === 'accepted' &&
      result.event.source === 'missingReply'
    ) {
      const unanswered = {
        threadId: 'thread-a',
        contactId: 'contact-a',
        dueAt: now - 60_000,
        lastReplyAt: null,
      };
      expect(stillMissingOfficeBReply(result.event, unanswered, now)).toBe(
        true,
      );
      expect(
        stillMissingOfficeBReply(
          result.event,
          { ...unanswered, lastReplyAt: now },
          now,
        ),
      ).toBe(false);
    }
  }
});

it('H4-T03 · maintains cursor order and excludes historical, late, external and feedback input', async () => {
  const db = await setup();
  const check = (
    input: Extract<OfficeBSourceEvent, { source: 'mail' }>,
    source = policy,
  ) => captureOfficeBEvent(db, source, input, now);
  expect(
    await check({ ...mail, occurredAt: policy.startAt - 1 }),
  ).toMatchObject({ reason: 'historical' });
  expect(await check({ ...mail, sequence: 2 })).toMatchObject({
    reason: 'gap',
  });
  expect(await check({ ...mail, sequence: 6 })).toMatchObject({
    reason: 'catch-up',
  });
  expect(await check({ ...mail, chainDepth: 1 })).toMatchObject({
    reason: 'chain',
  });
  for (const origin of [
    'preview',
    'sync',
    'import',
    'copy',
    'undo',
    'office',
    'live',
  ] as const) {
    expect(
      await captureOfficeBEvent(db, policy, { ...mail, origin }, now),
    ).toMatchObject({ reason: origin === 'live' ? 'external' : 'excluded' });
  }
  expect(
    await check({ ...mail, occurredAt: now - 2 }, { ...policy, maxAgeMs: 1 }),
  ).toMatchObject({ reason: 'expired' });
  const next = { ...mail, sequence: 2, messageId: 'e2' };
  expect(
    await check(next, { ...policy, startAt: policy.startAt + 1 }),
  ).toMatchObject({ reason: 'anchor-changed' });
  expect(await check(next, { ...policy, stopped: true })).toMatchObject({
    reason: 'stopped',
  });
  expect(await check(next, { ...policy, allowed: false })).toMatchObject({
    reason: 'source-access',
  });
  expect(await check(next)).toMatchObject({ status: 'accepted' });
});

it('H4-T04 · plans one occurrence in a repeated hour and applies the explicit spring gap policy', async () => {
  const db = await setup();
  const source = { ...policy, source: 'time' as const };
  const time = {
    ...envelope,
    source: 'time',
    scheduleId: 's1',
    timeZone: 'Europe/Berlin',
    localTime: '2026-10-25T02:30',
    repeatedTime: 'later',
    missingTime: 'skip',
    scheduledAt: now - 3_600_000,
    occurredAt: now - 3_600_000,
  } as const;
  expect(await captureOfficeBEvent(db, source, time, now)).toMatchObject({
    status: 'accepted',
  });
  const firstHour = {
    ...time,
    occurredAt: now - 7_200_000,
    scheduledAt: now - 7_200_000,
    sequence: 2,
  };
  expect(await captureOfficeBEvent(db, source, firstHour, now)).toMatchObject({
    status: 'blocked',
  });
  expect(
    await captureOfficeBEvent(
      db,
      source,
      { ...firstHour, repeatedTime: 'earlier' },
      now,
    ),
  ).toMatchObject({ status: 'duplicate' });

  const springAt = Date.parse('2026-03-29T01:30:00Z');
  const wrongMinute = {
    ...time,
    localTime: '2026-03-29T02:30',
    occurredAt: springAt,
    scheduledAt: springAt,
    missingTime: 'next-valid',
    repeatedTime: 'earlier',
    accountId: 'invalid-minute',
  } as const;
  expect(
    await captureOfficeBEvent(
      db,
      { ...source, accountId: wrongMinute.accountId, startAt: springAt },
      wrongMinute,
      springAt,
    ),
  ).toMatchObject({ status: 'blocked' });
  const springSource = { ...source, accountId: 'spring', startAt: springAt };
  const spring = {
    ...time,
    accountId: 'spring',
    localTime: '2026-03-29T02:30',
    occurredAt: springAt,
    scheduledAt: springAt,
  };
  expect(
    await captureOfficeBEvent(db, springSource, spring, springAt),
  ).toMatchObject({ status: 'blocked' });
  expect(
    await captureOfficeBEvent(
      db,
      springSource,
      { ...spring, missingTime: 'shift' },
      springAt,
    ),
  ).toMatchObject({ status: 'accepted' });
});

const run: OfficeRun = {
  binding: {
    version: 1,
    actorId: 'operator',
    mandateId: 'm1',
    profileId: 'p1',
    rightsId: 'current',
    kind: 'automation',
    definitionId: 'a',
    revision: 1,
    dependencyId: 'v1',
  },
  runId: 'run-1',
  event: { source: 'mail', accountId: 'a1', eventId: 'e1' },
  effect: {
    caseId: 'case-1',
    actionId: 'action-1',
    targetId: 'target-1',
    occurrenceId: 'occasion-1',
  },
};
const key = { ...run.binding, event: run.event };
const guard = {
  mandateId: 'm1',
  approvalCurrent: true,
  rightsCurrent: true,
  dataCurrent: true,
  stopped: false,
};

it('H4-T05 · freezes the run revision, opens a single question and rechecks rights before accepting an answer', async () => {
  const db = await setup();
  const query = db.query();
  expect(await openOfficeBRun(query, run, 2, guard)).toEqual({
    status: 'denied',
  });
  await captureOfficeBEvent(db, policy, mail, now);
  expect(await readOfficeBRun(query, key)).toBeUndefined();
  expect(await openOfficeBRun(query, run, 2, guard)).toMatchObject({
    state: { status: 'ready' },
  });
  const updated = { ...run, binding: { ...run.binding, revision: 2 } };
  expect(await openOfficeBRun(query, updated, 2, guard)).toEqual({
    status: 'conflict',
  });
  await changeOfficeBRun(query, key, 1, { kind: 'begin' }, guard, now);
  await changeOfficeBRun(
    query,
    key,
    2,
    {
      kind: 'ask',
      question: {
        id: 'q1',
        options: ['allow'],
        expiresAt: now + 100,
        onInvalid: 'end',
      },
    },
    guard,
    now,
  );
  const answer = { kind: 'answer', questionId: 'q1', option: 'allow' } as const;
  expect(await changeOfficeBRun(query, key, 2, answer, guard, now)).toEqual({
    status: 'conflict',
  });
  expect(
    await changeOfficeBRun(
      query,
      key,
      3,
      answer,
      { ...guard, rightsCurrent: false },
      now,
    ),
  ).toEqual({ status: 'denied' });
  expect(await readOfficeBRun(query, key)).toMatchObject({
    status: 'ended',
    receipts: [],
  });
});

it('H4-T06 · resumes from a receipt, blocks ambiguous retry and allows only an authorized receipt after cancellation', async () => {
  const db = await setup();
  const query = db.query();
  await captureOfficeBEvent(db, policy, mail, now);
  await openOfficeBRun(query, run, 2, guard);
  const change = (
    revision: number,
    command: Parameters<typeof changeOfficeBRun>[3],
    currentGuard = guard,
  ) => changeOfficeBRun(query, key, revision, command, currentGuard, now);
  await change(1, { kind: 'begin' });
  await change(2, { kind: 'receipt', step: 1, receipt: 'r1' });
  await change(3, { kind: 'pause' });
  await change(4, { kind: 'resume' });
  await change(5, { kind: 'begin' });
  expect(await change(6, { kind: 'receipt', step: 1, receipt: 'r1' })).toEqual({
    status: 'conflict',
  });
  await change(6, { kind: 'uncertain' });
  expect(await change(7, { kind: 'resume' })).toEqual({ status: 'conflict' });
  await change(7, { kind: 'cancel' });
  expect(await change(8, { kind: 'begin' })).toEqual({ status: 'conflict' });
  const receipt = { kind: 'receipt', step: 2, receipt: 'r2' } as const;
  expect(await change(8, receipt, { ...guard, rightsCurrent: false })).toEqual({
    status: 'denied',
  });
  expect(await change(8, receipt)).toMatchObject({
    state: { status: 'ended', receipts: ['r1', 'r2'] },
  });
});

it('T08 requires the selected step identity on restart, including after a revoked grant', async () => {
  const db = await setup();
  await captureOfficeBEvent(db, policy, mail, now);
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  await openOfficeBRun(db.query(), run, ids, guard);
  const change = (
    revision: number,
    command: Parameters<typeof changeOfficeBRun>[3],
    current = guard,
  ) => changeOfficeBRun(db.query(), key, revision, command, current, now);
  await change(1, { kind: 'begin' });
  const first = { kind: 'receipt' as const, step: 1, receipt: 'first' };
  expect((await change(2, first)).status).toBe('conflict');
  expect((await change(2, { ...first, stepId: ids[1] })).status).toBe(
    'conflict',
  );
  expect((await change(2, { ...first, stepId: ids[0] })).status).toBe(
    'changed',
  );
  expect(
    (await change(3, { kind: 'begin' }, { ...guard, rightsCurrent: false }))
      .status,
  ).toBe('denied');
  expect(await readOfficeBRun(db.query(), key)).toMatchObject({
    status: 'blocked',
    stepIds: ids,
    receipts: ['first'],
  });
  await change(4, { kind: 'resume' });
  await change(5, { kind: 'begin' });
  const last = {
    kind: 'receipt' as const,
    step: 2,
    receipt: 'last',
    stepId: ids[1],
  };
  expect(await change(6, last)).toMatchObject({
    state: { status: 'completed', receipts: ['first', 'last'] },
  });
  expect((await change(6, last)).status).toBe('conflict');
});
