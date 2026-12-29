import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { officeRequestId } from '../../server/providers/crm/office-b-runtime.js';
import {
  applyOfficeTarget,
  inspectOfficeTarget,
  prepareOfficeTarget,
  type OfficeTargetInput,
  type OfficeTargetPlan,
} from '../../server/providers/crm/office-b-targets.js';
import { reservations } from '../../server/providers/crm/office-fall-process.js';
import { fixture } from './helpers/office-b-fixture.js';
import {
  calendarAdapter,
  initializeCalendar,
} from './office-b8-calendar-store.js';

const zone = 'Europe/Berlin';
const startAt = '2026-10-24T23:45:00.000Z';
const endAt = '2026-10-25T01:15:00.000Z';

function prepare(input: OfficeTargetInput): OfficeTargetPlan {
  const result = prepareOfficeTarget(input);
  if (result.status !== 'ready') throw new Error(result.reason);
  return result.plan;
}

async function setup() {
  const runtime = await fixture();
  const path = join(
    await mkdtemp(join(tmpdir(), 'office-b8-calendar-')),
    'calendar.sqlite',
  );
  const db = new DatabaseSync(path);
  initializeCalendar(db);
  const { run, grant } = runtime;
  const calendarId = randomUUID();
  run.effect.actionId = 'reserve';
  run.effect.targetId = calendarId;
  grant.run = structuredClone(run);
  db.prepare('INSERT INTO calendars VALUES (?, ?, ?, ?, ?, ?, ?, 1)').run(
    calendarId,
    run.binding.mandateId,
    run.binding.actorId,
    run.binding.profileId,
    run.event.accountId,
    zone,
    run.binding.dependencyId,
  );

  // Reuse the A preview service to resolve a local appointment across the DST
  // transition. The calendar write test has independent UTC expectations.
  const [preview] =
    reservations(
      run.event.eventId,
      calendarId,
      [{ id: 'B8-K', day: '2026-10-25', time: '01:45', zone, minutes: 90 }],
      [],
    ) ?? [];
  if (preview?.start === undefined || preview.end === undefined)
    throw new Error('Missing A calendar preview');
  const request: OfficeTargetInput = {
    run,
    sourceVersion: 'event-1',
    targetVersion: run.binding.dependencyId,
    basis: { kind: 'timeWindow', referenceId: randomUUID() },
    action: {
      kind: 'reserve',
      calendarId,
      startAt: new Date(preview.start).toISOString(),
      endAt: new Date(preview.end).toISOString(),
      zone,
    },
  };
  const addEvent = (input: OfficeTargetInput, missingReply = false) => {
    if (!input.basis) throw new Error('Missing source evidence');
    const { source, eventId } = input.run.event;
    db.prepare('INSERT INTO source_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      calendarId,
      source,
      eventId,
      input.sourceVersion,
      input.basis.kind,
      input.basis.referenceId,
      Number(missingReply),
      Number(missingReply),
    );
  };
  addEvent(request);
  const plan = prepare(request);
  grant.approvedRequestId = officeRequestId(plan);
  return {
    ...runtime,
    db,
    path,
    request,
    plan,
    target: calendarAdapter(db),
    calendarId,
    addEvent,
    rows: () => db.prepare('SELECT * FROM slots ORDER BY starts').all(),
    access: (allowed: boolean) =>
      db
        .prepare('UPDATE calendars SET allowed = ? WHERE id = ?')
        .run(Number(allowed), calendarId),
    async [Symbol.asyncDispose]() {
      db.close();
      await runtime[Symbol.asyncDispose]();
    },
  };
}

const authorize = async () => true;

it('B8-K reads the exact committed calendar slot after response loss and a restart without creating a duplicate', async () => {
  await using f = await setup();
  const originalSubmit = f.target.submit;
  const originalRead = f.target.read;
  let disconnected = false;
  const submit = vi
    .spyOn(f.target, 'submit')
    .mockImplementation(async (plan) => {
      await originalSubmit(plan);
      disconnected = true;
      throw new Error('Connection lost after local calendar commit');
    });
  vi.spyOn(f.target, 'read').mockImplementation(async (plan) =>
    disconnected ? { status: 'unknown' } : originalRead(plan),
  );

  const results = await Promise.all([
    f.step().deliver(f.request, f.target),
    f.step().deliver(f.request, f.target),
  ]);
  expect(results).toContainEqual({
    status: 'uncertain',
    receipt: undefined,
    attempt: 1,
  });
  expect(submit).toHaveBeenCalledTimes(1);

  const [row] = f.rows();
  expect(f.rows()).toHaveLength(1);
  expect(row).toMatchObject({
    calendarId: f.calendarId,
    mandate: f.run.binding.mandateId,
    startAt,
    endAt,
    starts: Date.parse(startAt),
    ends: Date.parse(endAt),
    zone,
  });

  await f.restart();
  using reopened = new DatabaseSync(f.path);
  const target = calendarAdapter(reopened);
  f.grant.approved = false;
  await expect(f.step().recover(f.request, target)).rejects.toMatchObject({
    status: 403,
  });
  f.grant.approved = true;
  f.access(false);
  expect(await f.step().recover(f.request, target)).toBe('uncertain');
  f.access(true);
  expect(await f.step().recover(f.request, target)).toBe('completed');
  expect(await f.step().inspect()).toEqual({
    status: 'completed',
    receipt: row.id,
    attempt: 1,
  });

  const replay = prepare({
    ...f.request,
    run: { ...f.run, runId: randomUUID() },
  });
  const replaySubmit = vi.spyOn(target, 'submit');
  expect(await applyOfficeTarget(replay, target, authorize)).toMatchObject({
    status: 'accepted',
    receipt: {
      effectKey: row.effectKey,
      resultId: row.id,
      resultVersion: row.version,
    },
  });
  expect(replaySubmit).toHaveBeenCalledTimes(0);
  expect(f.rows()).toEqual([row]);

  // A receipt that echoes the request would miss this change in the target.
  reopened
    .prepare('UPDATE slots SET zone = ? WHERE id = ?')
    .run('Europe/London', row.id);
  expect(await inspectOfficeTarget(f.plan, target)).toEqual({
    status: 'uncertain',
    reason: 'conflictingReceipt',
  });
});

it('B8-K serializes competing writes after both callers saw an available slot and permits adjoining intervals', async () => {
  await using f = await setup();
  using second = new DatabaseSync(f.path);
  const competing = calendarAdapter(second);
  const other = structuredClone(f.request);
  other.run.event.eventId = randomUUID();
  other.run.effect.caseId = randomUUID();
  if (other.action.kind !== 'reserve') throw new Error('Expected reservation');
  other.action.startAt = '2026-10-25T02:05:00+02:00';
  other.action.endAt = '2026-10-25T02:05:00+01:00';
  f.addEvent(other);
  const otherPlan = prepare(other);

  // Release both writers only once each independent connection has checked the
  // empty calendar; a stale precheck alone would allow an overlap here.
  const checked = Promise.withResolvers<void>();
  let writers = 0;
  for (const target of [f.target, competing]) {
    const submit = target.submit;
    vi.spyOn(target, 'submit').mockImplementation(async (plan) => {
      if (++writers === 2) checked.resolve();
      await checked.promise;
      return submit(plan);
    });
  }
  const results = await Promise.all([
    applyOfficeTarget(f.plan, f.target, authorize),
    applyOfficeTarget(otherPlan, competing, authorize),
  ]);
  expect(writers).toBe(2);
  expect(results.map(({ status }) => status).sort()).toEqual([
    'accepted',
    'notAccepted',
  ]);
  const [winner] = f.rows();
  expect(f.rows()).toHaveLength(1);
  const losingPlan = winner.effectKey === f.plan.effectKey ? otherPlan : f.plan;
  expect(await applyOfficeTarget(losingPlan, competing, authorize)).toEqual({
    status: 'blocked',
    reason: 'calendarConflict',
  });
  expect(await inspectOfficeTarget(losingPlan, competing)).toEqual({
    status: 'notAccepted',
    repeatable: true,
  });

  const adjoining = structuredClone(other);
  adjoining.run.event.eventId = randomUUID();
  adjoining.run.effect.caseId = randomUUID();
  if (adjoining.action.kind !== 'reserve' || typeof winner.ends !== 'number')
    throw new Error('Missing persisted end of the winning slot');
  adjoining.action.startAt = new Date(winner.ends).toISOString();
  adjoining.action.endAt = '2026-10-25T02:30:00.000Z';
  f.addEvent(adjoining);
  expect(
    await applyOfficeTarget(prepare(adjoining), competing, authorize),
  ).toMatchObject({
    status: 'accepted',
    receipt: {
      observed: {
        startAt: adjoining.action.startAt,
        endAt: adjoining.action.endAt,
      },
    },
  });
  const [first, next] = f.rows();
  expect(next.starts).toBe(first.ends);
});

it('B8-K checks calendar identity, mandate and configured time zone and rereads rights and versions before writing', async () => {
  await using f = await setup();
  const wrongCalendar = structuredClone(f.request);
  const foreign = randomUUID();
  if (wrongCalendar.action.kind !== 'reserve')
    throw new Error('Expected reservation');
  wrongCalendar.action.calendarId = foreign;
  expect(prepareOfficeTarget(wrongCalendar)).toEqual({
    status: 'blocked',
    reason: 'calendarMismatch',
  });
  wrongCalendar.run.effect.targetId = foreign;
  f.db
    .prepare(
      `
    INSERT INTO calendars (id, mandate, owner, profile, account, zone, version, allowed)
    SELECT ?, 'foreign', owner, profile, account, zone, version, allowed
    FROM calendars WHERE id = ?
  `,
    )
    .run(foreign, f.calendarId);
  f.db
    .prepare(
      `
    INSERT INTO source_events SELECT ?, source, eventId, version, basisKind, basisId, contactReady, replyMissing
    FROM source_events WHERE calendarId = ?
  `,
    )
    .run(foreign, f.calendarId);
  expect(await inspectOfficeTarget(prepare(wrongCalendar), f.target)).toEqual({
    status: 'uncertain',
    reason: 'acceptanceUnknown',
  });
  const wrongZone = structuredClone(f.request);
  if (wrongZone.action.kind !== 'reserve')
    throw new Error('Expected reservation');
  wrongZone.action.zone = 'Europe/London';
  expect(await f.target.check(prepare(wrongZone))).toEqual({
    status: 'blocked',
  });
  wrongZone.action.zone = '+01:00';
  expect(prepareOfficeTarget(wrongZone)).toEqual({
    status: 'blocked',
    reason: 'invalidTargetInput',
  });

  const originalSubmit = f.target.submit;
  const submit = vi.spyOn(f.target, 'submit');
  for (const [change, status] of [
    [() => f.access(false), 'uncertain'],
    [
      () =>
        f.db.exec("UPDATE calendars SET version = 'changed' WHERE allowed = 1"),
      'notAccepted',
    ],
    [
      () => f.db.exec("UPDATE source_events SET version = 'changed'"),
      'notAccepted',
    ],
  ] as const) {
    submit.mockImplementationOnce(async (plan) => {
      change();
      await originalSubmit(plan);
    });
    const result = await applyOfficeTarget(f.plan, f.target, authorize);
    expect(result.status).toBe(status);
    expect(f.rows()).toEqual([]);
    f.access(true);
    f.db
      .prepare('UPDATE calendars SET version = ? WHERE id = ?')
      .run(f.plan.targetVersion, f.calendarId);
    f.db
      .prepare('UPDATE source_events SET version = ?')
      .run(f.plan.sourceVersion);
  }
  expect(submit).toHaveBeenCalledTimes(3);
  const approved = await applyOfficeTarget(f.plan, f.target, authorize);
  expect(approved).toMatchObject({ status: 'accepted' });
  for (const key of ['mandateId', 'actorId', 'profileId'] as const) {
    const outsider = structuredClone(f.request);
    outsider.run.binding[key] = randomUUID();
    const plan = prepare(outsider);
    expect(await f.target.check(plan)).toEqual({ status: 'blocked' });
    expect(await inspectOfficeTarget(plan, f.target)).toEqual({
      status: 'uncertain',
      reason: 'acceptanceUnknown',
    });
  }
  expect(await inspectOfficeTarget(prepare(wrongCalendar), f.target)).toEqual({
    status: 'uncertain',
    reason: 'acceptanceUnknown',
  });
  expect(f.rows()).toHaveLength(1);
});

it.each([
  ['mail', 'timeWindow'],
  ['sentMail', 'calendarRelation'],
  ['file', 'explicitAppointment'],
  ['record', 'targetCalendar'],
  ['time', 'explicitTimeWindow'],
  ['missingReply', 'separateAppointmentApproval'],
])(
  'B-03 reserves from %s only with the stored %s evidence',
  async (source, kind) => {
    await using f = await setup();
    const request = structuredClone(f.request);
    request.run.event = {
      ...request.run.event,
      source,
      eventId: randomUUID(),
    };
    request.basis = { kind, referenceId: randomUUID() };
    f.addEvent(request, source === 'missingReply');
    expect(prepareOfficeTarget({ ...request, basis: undefined })).toEqual({
      status: 'blocked',
      reason: kind,
    });
    const unbound = prepare({
      ...request,
      basis: { kind, referenceId: randomUUID() },
    });
    expect(await applyOfficeTarget(unbound, f.target, authorize)).toEqual({
      status: 'blocked',
      reason: 'bindingChanged',
    });
    const plan = prepare(request);
    if (source === 'missingReply') {
      const reply = f.db.prepare(
        'UPDATE source_events SET replyMissing = ? WHERE eventId = ?',
      );
      reply.run(0, request.run.event.eventId);
      expect(await applyOfficeTarget(plan, f.target, authorize)).toEqual({
        status: 'blocked',
        reason: 'replyNotMissing',
      });
      reply.run(1, request.run.event.eventId);
    }
    expect(f.rows()).toEqual([]);
    const result = await applyOfficeTarget(plan, f.target, authorize);
    expect(result).toMatchObject({
      status: 'accepted',
      receipt: { observed: { calendarId: f.calendarId, startAt, endAt, zone } },
    });
    expect(await inspectOfficeTarget(plan, f.target)).toEqual(result);
    expect(f.rows()).toHaveLength(1);
  },
);
