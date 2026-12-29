import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { compileFilter, conditions, outputFields } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { commercialScope } from './office-profile-selection.js';
import { originals } from './office-native-records.js';
import type {
  OriginalCandidate,
  OriginalContext,
} from './office-original-contract.js';
import { readProfile } from './office-profile.js';
import { validScheduleZone } from './office-schedule.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';
import { isEndOfDay } from './zone-time.js';

const nativePage = {
  resource: { type: 'page', id: 'crm-tasks' },
  action: 'access',
} as const;
const profileConfig = z.object({
  id: z.uuid(),
  scope: z.string().min(1),
  draft: z.literal(false),
  personalOnly: z.never().optional(),
  tasks: z.array(z.uuid()).min(1).max(5_000),
  companies: z.array(z.uuid()).max(5_000),
});
const registryConfig = z.object({ 'Verbundene Dienste': z.string() });
const businessConfig = z.object({ timeZone: z.string().optional() });
const instant = z.iso.datetime({ offset: true });
const nativeFields = [
  'id',
  'name',
  'dueAt',
  'ownerId',
  'status',
  'companyId',
  'updatedAt',
] as const;
const fingerprint = (...values: unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');

async function calendarBinding(q: QueryAdapter, ctx: OriginalContext) {
  const { actor, profileId, db } = ctx;
  const profile = await readProfile(db, actor, profileId);
  if (
    !profile.canReadTables ||
    !profile.revision ||
    profile.model.info?.private !== false
  )
    return;
  const binding = await q
    .selectFrom('officeProfileBindings')
    .select(['scope', 'revision', 'config'])
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .executeTakeFirst();
  const config = profileConfig.safeParse(jsonValue(binding?.config)).data;
  if (!config || config.id !== profileId || config.scope !== binding?.scope)
    return;
  const service = await q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', `office.r14.${profileId}.2.0`)
    .executeTakeFirst();
  const services = registryConfig.safeParse(jsonValue(service?.value)).data;
  if (
    !services?.['Verbundene Dienste']
      .split(',')
      .some((value) => value.trim() === 'Kalender')
  )
    return;
  const settings = await q
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', 'business')
    .executeTakeFirst();
  const business = businessConfig.safeParse(
    settings ? jsonValue(settings.value) : {},
  ).data;
  if (
    !business ||
    (business.timeZone !== undefined && !validScheduleZone(business.timeZone))
  )
    return;
  return {
    config,
    zone: business.timeZone,
    version: fingerprint(binding, profile.revision, service, business.timeZone),
  };
}

function calendarPoint(raw: unknown, zone?: string) {
  const value =
    raw instanceof Date
      ? raw
      : instant.safeParse(raw).success
        ? new Date(String(raw))
        : undefined;
  if (!value || !Number.isFinite(value.getTime())) return null;
  // Date-only CRM deadlines use the last millisecond of the local business
  // day. With no saved zone, never treat a possible sentinel as a time.
  if (zone && isEndOfDay(value, zone)) return;
  if (
    !zone &&
    value.getUTCSeconds() === 59 &&
    value.getUTCMilliseconds() === 999
  )
    return null;
  return value.toISOString();
}

/** A CRM calendar task has one timestamp and no native duration or recurrence. */
export async function readCalendarOriginals(
  ctx: OriginalContext,
): Promise<OriginalCandidate[]> {
  const result = await readTourCalendar(ctx);
  // A caller asking for the flat list cannot account for occupied instants.
  return result && !result.occupied.length ? result.events : [];
}

export async function readTourCalendar(
  ctx: OriginalContext,
  register?: (verify: () => Promise<boolean>) => void,
) {
  const { actor, db, check, context, mail, calendar } = ctx;
  const identity = actor.scope.identity;
  if (
    check !== 'np-visit-change' ||
    mail ||
    context?.entity === 'contacts' ||
    actor.origin ||
    actor.via ||
    actor.transaction ||
    actor.decisions ||
    identity.principal?.type !== 'user' ||
    identity.principal.id !== actor.id ||
    identity.keyScope ||
    !(await actor.scope.can(nativePage))
  )
    return;
  const q = db.query();
  try {
    const grants = await grantSnapshot(q, actor.id);
    const binding = await calendarBinding(q, ctx);
    if (!binding) return;
    const { config, zone } = binding;
    const read = await conditions(actor, 'tasks', 'read');
    const visibleFields = outputFields('tasks', read);
    if (!nativeFields.every((field) => visibleFields.includes(field))) return;
    // If even one bound task is no longer readable, it could be the
    // intervening appointment. A shorter itinerary cannot prove free time.
    // Count only authorized IDs. Closed tasks and date-only reminders can
    // still be accounted for without turning them into timed appointments.
    const allIds = new Set(config.tasks);
    const checkCoverage = async () => {
      if (allIds.size !== config.tasks.length) return;
      const access = await commercialScope(
        q,
        actor,
        { profileId: ctx.profileId, mandate: config.scope },
        [],
        config.tasks,
      );
      const occupied: number[] = [];
      for (let offset = 0; offset < config.tasks.length; offset += 400) {
        const ids = config.tasks.slice(offset, offset + 400);
        const accessible = q
          .selectFrom('crmTasks')
          .where((eb) => compileFilter(eb, read.scope))
          .where('ownerId', '=', actor.id)
          .where('id', 'in', ids);
        const members = await accessible.select(['id', 'companyId']).execute();
        if (
          members.length !== ids.length ||
          members.some(
            (row) =>
              !access.allows(
                'tasks',
                String(row.id),
                typeof row.companyId === 'string' ? row.companyId : null,
              ),
          )
        )
          return;
        // A linked lead or opportunity is not an authorized stop in this
        // reader. Consider its time only, never its title or linked record.
        const linked = await accessible
          .select('dueAt')
          .where('status', '=', 'open')
          .where('dueAt', 'is not', null)
          .where((eb) =>
            eb.or([
              eb('leadId', 'is not', null),
              eb('opportunityId', 'is not', null),
            ]),
          )
          .orderBy('id')
          .execute();
        for (const row of linked) {
          const time = calendarPoint(row.dueAt, zone);
          if (time === null) return;
          if (time) occupied.push(Date.parse(time));
        }
      }
      return occupied;
    };
    const occupied = await checkCoverage();
    if (!occupied) return;
    const selected = q
      .selectFrom('crmTasks')
      .select(nativeFields)
      .where((eb) => compileFilter(eb, read.scope))
      .where('id', 'in', config.tasks)
      .where('ownerId', '=', actor.id)
      .where('status', '=', 'open')
      .where('leadId', 'is', null)
      .where('opportunityId', 'is', null)
      .where('dueAt', 'is not', null);
    const find = (
      context ? selected.where('companyId', '=', context.id) : selected
    )
      .orderBy('dueAt')
      .orderBy('id');
    const rows = await find.execute();
    const companyIds = [
      ...new Set(
        rows.flatMap(({ companyId }) =>
          typeof companyId === 'string' && config.companies.includes(companyId)
            ? [companyId]
            : [],
        ),
      ),
    ];
    const companyScope = () =>
      companyIds.length
        ? originals(
            q,
            actor,
            { mandate: config.scope, profileId: ctx.profileId },
            'companies',
            companyIds,
          )
        : undefined;
    const companies = await companyScope();
    if (
      rows.some(
        ({ companyId }) =>
          companyId != null &&
          (typeof companyId !== 'string' || !companies?.has(companyId)),
      )
    )
      return;
    const companyRevision = fingerprint(companies && [...companies.values()]);
    // A definite all-day deadline is not a timed visit. An undecodable
    // instant cannot safely be discarded as if it were an all-day deadline.
    if (rows.some((row) => calendarPoint(row.dueAt, zone) === null)) return;
    const candidates = rows.flatMap((row): OriginalCandidate[] => {
      const id = z.uuid().safeParse(row.id).data;
      const start = calendarPoint(row.dueAt, zone);
      if (
        !id ||
        !start ||
        typeof row.name !== 'string' ||
        row.ownerId !== actor.id ||
        row.status !== 'open'
      )
        return [];
      const company =
        typeof row.companyId === 'string'
          ? companies?.get(row.companyId)
          : undefined;
      if (row.companyId != null && !company) return [];
      return [
        {
          kind: 'calendar',
          id,
          label: row.name.trim() || id,
          version: fingerprint(binding.version, row, company?.version),
          fields: { start },
          calendar: { taskId: id, start },
          refs: [`crm:tasks:${id}`],
        },
      ];
    });
    if (
      calendar &&
      !candidates.some(
        ({ id, calendar: candidate }) =>
          id === calendar.taskId &&
          Date.parse(candidate!.start) === Date.parse(calendar.start),
      )
    )
      return;
    if (!candidates.length) return;
    const verify = async () => {
      const currentCompanies = await companyScope();
      return (
        (await calendarBinding(q, ctx))?.version === binding.version &&
        (await actor.scope.can(nativePage)) &&
        fingerprint(rows) === fingerprint(await find.execute()) &&
        fingerprint(occupied) ===
          fingerprint((await checkCoverage()) ?? null) &&
        companyRevision ===
          fingerprint(currentCompanies && [...currentCompanies.values()]) &&
        (await grantSnapshot(q, actor.id)) === grants
      );
    };
    if (register) register(verify);
    else if (!(await verify())) return;
    return { events: candidates, occupied };
  } catch (error) {
    if (error instanceof CrmError && error.status === 403) return;
    throw error;
  }
}
