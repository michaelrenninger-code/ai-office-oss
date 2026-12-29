import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseConnection, QueryAdapter } from '@nocobase/db';
import type { Knex } from 'knex';
import { z } from 'zod';
import {
  assertFields,
  compileFilter,
  conditions,
  requireCapability,
  type Actor,
} from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import {
  calendarTargetCommand,
  type CalendarTargetCommand,
  type CalendarTargetResult,
} from './office-calendar-target-contract.js';
import { editorRevision } from './office-editor-check.js';
import { flowDefinition } from './office-flows.js';
import {
  permittedPreview,
  profilePermits,
  profileRightsKey,
} from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { activationCurrent, policyStamp } from './office-modul-activation.js';
import { readProfile } from './office-profile.js';
import { validScheduleZone } from './office-schedule.js';
import { trialReport } from './office-trials.js';
import { CrmError, toText } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';
import { isEndOfDay, zoneOffsetMinutes } from './zone-time.js';

const minute = 60_000;
const taskPageSize = 128;
const testedInterval = z.tuple([
  z.literal('test-calendar'),
  z.number().int(),
  z.number().int(),
]);
const checkedKey = randomBytes(32);

function conflict(): never {
  throw new CrmError('conflict', 409);
}
function forbidden(): never {
  throw new CrmError('forbidden', 403);
}

async function keepCalendarReadConsistent(connection: DatabaseConnection) {
  // PostgreSQL defaults to a new snapshot per statement. Set isolation before
  // any read so changes between pages cannot produce a mixed calendar view.
  if (connection.dialect === 'postgres') {
    const client = await connection.client<Knex>();
    await client.raw('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  }
  // MySQL opens the transaction with the session default. The database
  // adapter does not expose a per-transaction isolation option.
  if (connection.dialect === 'mysql') {
    const client = await connection.client<Knex>();
    const [session] = await client.select<{ isolationLevel: string }[]>(
      client.raw('@@transaction_isolation AS ??', ['isolationLevel']),
    );
    const isolation = session?.isolationLevel;
    if (isolation !== 'REPEATABLE-READ' && isolation !== 'SERIALIZABLE')
      conflict();
  }
}

function localIso(at: number, zone: string) {
  const offset = zoneOffsetMinutes(zone, new Date(at));
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  return (
    new Date(at + offset * minute).toISOString().slice(0, -1) +
    (offset < 0 ? '-' : '+') +
    hours +
    ':' +
    minutes
  );
}

export async function boundCalendarTrial(
  q: QueryAdapter,
  actor: Actor,
  trial: CalendarTargetCommand['trial'],
) {
  const { flowId, revision, profileId, eventId } = trial;
  const [latest, state] = await Promise.all([
    q
      .selectFrom('officeFlowVersions')
      .select('revision')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('revision', 'desc')
      .executeTakeFirst(),
    q
      .selectFrom('officeFlowStates')
      .select(['state', 'revision', 'sequence'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst(),
  ]);
  const active =
    state?.state === 'active' && Number(state.revision) === revision;
  if (
    (state?.state === 'archived' && Number(state.revision) === revision) ||
    (!active && Number(latest?.revision) !== revision)
  )
    conflict();
  const saved = await q
    .selectFrom('officeFlowVersions')
    .select(['ownerId', 'definition'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .where('revision', '=', revision)
    .executeTakeFirst();
  if (!saved || saved.ownerId !== actor.id) conflict();
  const definition = flowDefinition.safeParse(jsonValue(saved.definition));
  if (!definition.success || definition.data.profileId !== profileId)
    conflict();
  const d = definition.data;
  if (d.sourceSettings?.companyCountries || !d.goals.includes('O5'))
    forbidden();
  if (
    active &&
    !(await activationCurrent(q, actor.id, {
      flowId,
      revision,
      profileId,
      sequence: Number(state.sequence),
    }))
  )
    forbidden();

  // This settings capability was resolved with the live request actor before
  // entering SQLite's single-connection transaction. Recheck its grant fence.
  const reader = { query: () => q };
  const profile = await readProfile(reader, actor, profileId);
  const rights = profileRightsKey(profileId);
  const serviceKey = 'office.r14.' + profileId + '.2.0';
  const preferences = await q
    .selectFrom('userPreferences')
    .select(['key', 'value'])
    .where('userId', '=', actor.id)
    .where('key', 'in', [rights, serviceKey])
    .execute();
  const services = z
    .object({ 'Verbundene Dienste': z.string() })
    .safeParse(
      jsonValue(preferences.find((row) => row.key === serviceKey)?.value),
    );
  const agent = await editorRevision(reader, actor, d, true);
  if (
    !permittedPreview(
      d,
      jsonValue(preferences.find((row) => row.key === rights)?.value),
    ) ||
    !services.success ||
    !services.data['Verbundene Dienste']
      .split(',')
      .some((value) => value.trim() === 'Kalender') ||
    !(await profilePermits(reader, actor, d, profile.model.sample, active)) ||
    agent.issue ||
    (usesKnowledge(d) && !(await sheet(reader, actor, d)))
  )
    forbidden();

  const receipt = await q
    .selectFrom('officeTrials')
    .select(['ownerId', 'report'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .where('revision', '=', revision)
    .where('eventId', '=', eventId)
    .executeTakeFirst();
  if (!receipt || receipt.ownerId !== actor.id) conflict();
  const parsed = trialReport.safeParse(jsonValue(receipt.report));
  const preview = parsed.success && parsed.data.actionPreview;
  if (
    !parsed.success ||
    parsed.data.status !== 'completed' ||
    !preview ||
    preview.action !== 'reserve' ||
    preview.effect !== 'tentativeSlot' ||
    preview.target.adapter !== 'calendar' ||
    preview.readback !== 'verified' ||
    preview.flowRevision !== revision
  )
    conflict();
  let value: unknown;
  try {
    value = JSON.parse(preview.target.id);
  } catch {
    conflict();
  }
  const interval = testedInterval.safeParse(value);
  if (!interval.success) conflict();
  const [, start, end] = interval.data;
  const minutes = (end - start) / minute;
  if (
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > 480 ||
    start % minute !== 0 ||
    !Number.isFinite(new Date(start).getTime()) ||
    !Number.isFinite(new Date(end).getTime())
  )
    conflict();
  return {
    start,
    end,
    minutes,
    stamp: [
      latest?.revision,
      state?.state,
      state?.revision,
      state?.sequence,
      profile.revision,
      await policyStamp(q, actor.id, profileId),
      agent.stamp,
      d,
      preview,
    ],
  };
}

/** Read the real CRM task calendar. A matching snapshot is never a reservation receipt. */
export async function inspectOfficeCalendarTarget(
  service: Pick<CrmService, 'database' | 'settings'>,
  actor: Actor,
  input: CalendarTargetCommand,
): Promise<CalendarTargetResult> {
  const parsed = calendarTargetCommand.safeParse(input);
  if (!parsed.success) throw new CrmError('invalidInput');
  const command = parsed.data;
  if (
    !actor.id ||
    actor.origin ||
    actor.via ||
    actor.quiet ||
    actor.decisions ||
    actor.scope?.identity.principal?.id !== actor.id ||
    actor.scope.identity.keyScope
  )
    forbidden();
  const db = service.database;
  const grants = await grantSnapshot(db.query(), actor.id);
  await requireCapability(actor, 'manage', 'settings');
  const read = await conditions(actor, 'tasks', 'read');
  assertFields({ id: true, ownerId: true, dueAt: true, status: true }, read);
  const authorized = { ...actor, capabilities: { 'settings.manage': true } };
  const inspected = await db.transaction(async (connection) => {
    await keepCalendarReadConsistent(connection);
    const q = connection.query;
    if ((await grantSnapshot(q, actor.id)) !== grants) conflict();
    const planned = await boundCalendarTrial(q, authorized, command.trial);
    const { start, end, minutes } = planned;
    const { timeZone } = await service.settings(q);
    if (!validScheduleZone(timeZone)) conflict();
    const zone = command.displayZone ?? timeZone;
    const startAt = new Date(start).toISOString();
    const endAt = new Date(end).toISOString();
    const candidates = q
      .selectFrom('crmTasks')
      .select(['id', 'ownerId', 'dueAt'])
      .where((eb) => compileFilter(eb, read.scope))
      .where('ownerId', '=', actor.id)
      .where('status', '=', 'open')
      .where('dueAt', '>=', startAt)
      .where('dueAt', '<', endAt)
      .orderBy('id')
      .limit(taskPageSize);
    const binding = JSON.stringify([
      command.target,
      command.trial,
      actor.id,
      grants,
      read.scope,
      planned.stamp,
      timeZone,
      zone,
    ]);
    // Keep the existing snapshot encoding while streaming its last array.
    const digest = createHmac('sha256', checkedKey)
      .update(binding.slice(0, -1))
      .update(',[');
    let hasPoint = false;
    let afterId: string | undefined;
    while (true) {
      const page = await (
        afterId === undefined
          ? candidates
          : candidates.where('id', '>', afterId)
      ).execute();
      for (const row of page) {
        if (row.ownerId !== actor.id) continue;
        const due = Date.parse(toText(row.dueAt));
        if (!Number.isFinite(due)) conflict();
        if (isEndOfDay(new Date(due), timeZone)) continue;
        if (hasPoint) digest.update(',');
        digest.update(JSON.stringify([row.id, due]));
        hasPoint = true;
      }
      if (page.length < taskPageSize) break;
      const lastId = page.at(-1)?.id;
      if (typeof lastId !== 'string') conflict();
      afterId = lastId;
    }
    const snapshot = digest.update(']]').digest('hex');
    const confirmed = await boundCalendarTrial(q, authorized, command.trial);
    if (
      JSON.stringify(confirmed.stamp) !== JSON.stringify(planned.stamp) ||
      (await service.settings(q)).timeZone !== timeZone
    )
      conflict();
    if (
      (await grantSnapshot(q, actor.id)) !== grants ||
      (command.action === 'readback' &&
        !timingSafeEqual(
          Buffer.from(command.snapshot, 'hex'),
          Buffer.from(snapshot, 'hex'),
        ))
    )
      conflict();
    return {
      snapshot,
      slot: {
        startAt,
        endAt,
        localStart: localIso(start, zone),
        localEnd: localIso(end, zone),
        zone,
        minutes,
      },
      taskPoints: hasPoint ? ('present' as const) : ('noneVisible' as const),
    };
  });
  if ((await grantSnapshot(db.query(), actor.id)) !== grants) conflict();
  return {
    ...inspected,
    checkedAt: new Date().toISOString(),
    action: command.action,
    target: command.target,
    availability: 'unknown',
    reservation: 'blocked',
    blocker: 'nativeTaskCalendarHasNoReservationIntervals',
  };
}
