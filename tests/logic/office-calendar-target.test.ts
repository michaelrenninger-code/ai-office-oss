import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
// @vitest-environment node
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import {
  authenticationToken,
  type Auth,
} from '@nocobase/app-plugin-authentication';
import {
  createAppAuthorization,
  defineDatabasePermission,
} from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import { ServiceContainer } from '@nocobase/service-provider';
import type { PermissionGrant } from '@nocobase/authorization/core';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import type { Knex } from 'knex';
import { afterEach, expect, it } from 'vitest';
import crmTasks from '../../database/main/migrations/202610080001_crm_tasks.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import trials from '../../database/main/migrations/202612180004_office_trials.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import {
  sourceDefaults,
  outputDefaults,
} from '../../client/pages/settings/office-draft.js';
import {
  crmActor,
  registerCrmResources,
} from '../../server/providers/crm/authorization.js';
import { entityGrant } from '../../server/providers/crm/resources.js';
import { CrmService } from '../../server/providers/crm/service.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  flowDefinition,
  saveOfficeFlow,
} from '../../server/providers/crm/office-flows.js';
import {
  runTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import type { CalendarReservationTarget } from '../../server/providers/crm/office-calendar-reservation.js';
import {
  calendarReservationResult,
  officeCalendarReservationPath,
  type CalendarReservationCommand,
  type PersistedCalendarReservation,
} from '../../server/providers/crm/office-calendar-reservation-contract.js';
import { inspectOfficeCalendarTarget } from '../../server/providers/crm/office-calendar-target.js';
import {
  calendarTargetResult,
  officeCalendarTargetPath,
  type CalendarTargetCommand,
} from '../../server/providers/crm/office-calendar-target-contract.js';
import { CrmError } from '../../server/providers/crm/schema.js';
import { registerCalendarTargetRoutes } from '../../server/routes/office-calendar-target.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  for (const db of databases.splice(0)) await db.destroy();
});
const owner = 'synthetic-owner';
const neighbor = 'synthetic-neighbor';
const role = 'calendar-test';
const manage: PermissionGrant = {
  resource: { type: 'crm', id: 'settings' },
  actions: [{ action: 'manage' }],
};
const start = '2026-10-24T23:45:00.000Z';
const end = '2026-10-25T01:45:00.000Z';

async function setup() {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  const builder = db.builder();
  const q = db.query();
  await builder.createCollection('user', (c) => {
    c.string('id');
    c.primary('id');
    c.datetimeTz('disabledAt').nullable();
    c.datetimeTz('deletedAt').nullable();
  });
  await q
    .insertInto('user')
    .values([{ id: owner }, { id: neighbor }])
    .execute();
  await db
    .createMigrator({
      sources: [
        {
          packageName: 'authorization',
          directory: resolve(
            'node_modules/@nocobase/app-plugin-authorization/dist/database/migrations',
          ),
        },
      ],
    })
    .latest();
  for (const name of ['crmHistory', 'crmOutbox', 'crmActivities'])
    await builder.createCollection(name, (c) => c.string('entity'));
  await crmTasks.up({ builder, query: q } as never);
  for (const migration of [
    bindingSchema,
    versions,
    profiles,
    states,
    trials,
    ledger,
  ])
    await migration.up({ builder } as never);
  await builder.createCollection('crmSettings', (c) => {
    c.string('id');
    c.json('value');
  });
  await q
    .insertInto('crmSettings')
    .values({ id: 'business', value: JSON.stringify({ timeZone: 'UTC' }) })
    .execute();
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.string('updatedAt');
    c.json('value');
  });
  const authorization = createAppAuthorization({ connection: db.connection() });
  registerCrmResources(authorization);
  const viewTasks = entityGrant('tasks', { view: { records: 'allRecords' } });
  await authorization.permissionSets.create({
    key: role,
    title: 'Calendar scenario',
    grants: [manage, viewTasks],
  });
  for (const id of [owner, neighbor])
    await authorization.permissionSets.assign({
      permissionSet: role,
      subject: { type: 'user', id },
    });
  const service = new CrmService(db, authorization);
  const actor = (id = owner) => crmActor(authorization, { id });
  const profileId = randomUUID(),
    flowId = randomUUID(),
    eventId = randomUUID();
  const reference = { profileId, flowId, revision: 1, eventId };
  const rights = 'office.r14.' + profileId + '.5.0';
  const services = 'office.r14.' + profileId + '.2.0';
  await q
    .insertInto('userPreferences')
    .values([
      {
        userId: owner,
        key: rights,
        value: JSON.stringify({
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Mailtext, Anhänge, Aufgabe',
        }),
      },
      {
        userId: owner,
        key: services,
        value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Kalender' }),
      },
    ])
    .execute();
  const definition = flowDefinition.parse({
    name: 'Synthetische Terminprüfung',
    profileId,
    profileName: 'Testprofil',
    kind: 'automation',
    start: 'event',
    event: 'E-Mail eingegangen',
    instructions: 'Beleg prüfen',
    goals: ['O5'],
    mapping: [],
    sourceSettings: {
      ...sourceDefaults,
      trigger: { event: 'E-Mail eingegangen', sourceId: 'test-mailbox' },
    },
    outputSettings: outputDefaults,
  });
  await saveOfficeFlow(db, actor(), {
    flowId,
    expectedRevision: 0,
    definition,
  });
  const trial = (
    id = eventId,
    day = '2026-10-25',
    time = '01:45',
    minutes = 120,
  ) =>
    trialInput.parse({
      ...reference,
      eventId: id,
      trigger: definition.event,
      source: 'Testbeleg',
      triggerFacts: {
        kind: 'mail',
        sourceId: 'test-mailbox',
        direction: 'in',
        messageId: 'test-message',
        version: 'test-v1',
      },
      facts: { matches: 1, elapsed: 0, signal: 'Keines' },
      actionPreview: {
        action: 'reserve',
        readback: 'matching',
        targetAccess: 'allowed',
        day,
        time,
        zone: 'Europe/Berlin',
        minutes,
        availability: 'available',
      },
    });
  await expect(runTrial(db, actor(), trial())).resolves.toMatchObject({
    status: 'completed',
    actionPreview: {
      scope: 'synthetic',
      action: 'reserve',
      readback: 'verified',
    },
  });
  const insertTask = async (
    id: string,
    dueAt: string,
    ownerId = owner,
    status = 'open',
  ) => {
    await q
      .insertInto('crmTasks')
      .values({
        id,
        dueAt,
        ownerId,
        createdById: ownerId,
        name: 'Private fixture ' + id,
        description: 'Unpublished fixture content',
        createdAt: start,
        updatedAt: start,
        status,
      })
      .execute();
  };
  const check = {
    action: 'check',
    target: 'own-crm-tasks',
    trial: reference,
    displayZone: 'Europe/Berlin',
  } as const;
  const inspect = (input: CalendarTargetCommand = check, id = owner) =>
    inspectOfficeCalendarTarget(service, actor(id), input);
  return {
    q,
    service,
    authorization,
    actor,
    insertTask,
    inspect,
    check,
    services,
    trial,
    definition,
    viewTasks,
  };
}

it('checks only legible own open timed task points in the tested half-open interval', async () => {
  const { q, insertTask, inspect, check } = await setup();
  await insertTask('private-neighbor', start, neighbor);
  await insertTask('private-completed', start, owner, 'completed');
  await insertTask('private-end', end);
  await insertTask('private-day-only', '2026-10-24T23:59:59.999Z');
  const first = await inspect();
  expect(calendarTargetResult.parse(first)).toMatchObject({
    reservation: 'blocked',
    blocker: 'nativeTaskCalendarHasNoReservationIntervals',
    availability: 'unknown',
    taskPoints: 'noneVisible',
    slot: {
      startAt: start,
      endAt: end,
      minutes: 120,
      localStart: '2026-10-25T01:45:00.000+02:00',
      localEnd: '2026-10-25T02:45:00.000+01:00',
    },
  });
  const readback = {
    ...check,
    action: 'readback',
    snapshot: first.snapshot,
  } as const;
  await expect(inspect(readback)).resolves.toMatchObject({
    action: 'readback',
    snapshot: first.snapshot,
  });
  await q
    .updateTable('crmTasks')
    .set({ dueAt: '2026-10-25T00:15:00.000Z' })
    .where('id', '=', 'private-neighbor')
    .execute();
  await expect(inspect(readback)).resolves.toMatchObject({
    taskPoints: 'noneVisible',
  });
  await insertTask('private-owned', start);
  await expect(inspect(readback)).rejects.toMatchObject({ status: 409 });
  const current = await inspect();
  expect(current).toMatchObject({
    taskPoints: 'present',
    reservation: 'blocked',
    availability: 'unknown',
  });
  expect(JSON.stringify(current)).not.toMatch(
    /private-|fixture content|synthetic-owner|test-message/,
  );
  expect(await q.selectFrom('crmTasks').select('id').execute()).toHaveLength(5);
  expect(
    await q.selectFrom('officeTrials').select('eventId').execute(),
  ).toEqual([{ eventId: check.trial.eventId }]);
  expect(
    await q.selectFrom('officeFlowStates').select('state').execute(),
  ).toEqual([]);
});

it('reads bounded pages past date-only points and rechecks snapshots under current task rights', async () => {
  const { q, service, authorization, insertTask, inspect, check } =
    await setup();
  for (let index = 0; index < 260; index++) {
    await insertTask(
      'day-' + String(index).padStart(3, '0'),
      '2026-10-24T23:59:59.999Z',
    );
  }
  await insertTask('late-timed', '2026-10-25T00:30:00.000Z');
  await insertTask('late-foreign', '2026-10-25T00:30:00.000Z', neighbor);
  await q
    .updateTable('crmTasks')
    .set({ createdById: neighbor })
    .where('id', '=', 'late-timed')
    .execute();
  const client = await service.database.connection().client<Knex>();
  const taskReads: { sql: string; bindings: unknown[] }[] = [];
  const capture = (query: (typeof taskReads)[number]) => {
    if (/^select .*from [`"]crm_tasks[`"]/iu.test(query.sql))
      taskReads.push(query);
  };
  client.on('query', capture);
  const first = await inspect().finally(() => client.off('query', capture));
  expect(first).toMatchObject({
    taskPoints: 'present',
    reservation: 'blocked',
  });
  expect(taskReads).toHaveLength(3);
  for (const { sql, bindings } of taskReads) {
    expect(sql).toMatch(/order by [`"]id[`"] asc limit \?$/iu);
    expect(bindings.at(-1)).toBe(128);
  }
  expect(taskReads.slice(1).map(({ bindings }) => bindings.at(-2))).toEqual([
    'day-127',
    'day-255',
  ]);
  const readback = (snapshot: string) =>
    inspect({ ...check, action: 'readback', snapshot });
  const move = (id: string, dueAt: string) =>
    q.updateTable('crmTasks').set({ dueAt }).where('id', '=', id).execute();

  await move('late-foreign', '2026-10-25T00:40:00.000Z');
  await expect(readback(first.snapshot)).resolves.toMatchObject({
    snapshot: first.snapshot,
  });
  await move('late-timed', '2026-10-25T00:50:00.000Z');
  await expect(readback(first.snapshot)).rejects.toMatchObject({ status: 409 });
  const changed = await inspect();

  await authorization.permissionSets.update(role, {
    key: role,
    grants: [
      manage,
      defineDatabasePermission((p) =>
        p
          .collection('crmTasks')
          .read((r) =>
            r
              .fields('id', 'ownerId', 'dueAt', 'status')
              .recordAccess('recordsICreated'),
          ),
      ).build(),
    ],
  });
  await expect(readback(changed.snapshot)).rejects.toMatchObject({
    status: 409,
  });
  const narrowed = await inspect();
  expect(narrowed.taskPoints).toBe('noneVisible');
  await move('late-timed', '2026-10-25T01:00:00.000Z');
  await expect(readback(narrowed.snapshot)).resolves.toMatchObject({
    snapshot: narrowed.snapshot,
    taskPoints: 'noneVisible',
  });
});

it('rejects foreign, superseded or altered trials and revoked task or calendar rights', async () => {
  const {
    q,
    service,
    authorization,
    actor,
    inspect,
    check,
    services,
    definition,
    trial,
    viewTasks,
  } = await setup();
  const first = await inspect();
  const readback = {
    ...check,
    action: 'readback',
    snapshot: first.snapshot,
  } as const;
  await expect(inspect(check, neighbor)).rejects.toMatchObject({ status: 409 });
  await expect(
    inspect({ ...check, trial: { ...check.trial, profileId: randomUUID() } }),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    inspect({ ...readback, displayZone: 'UTC' }),
  ).rejects.toMatchObject({ status: 409 });
  const newEvent = randomUUID();
  await runTrial(service.database, actor(), trial(newEvent));
  await expect(
    inspect({ ...readback, trial: { ...check.trial, eventId: newEvent } }),
  ).rejects.toMatchObject({ status: 409 });

  await authorization.permissionSets.update(role, {
    key: role,
    grants: [
      manage,
      defineDatabasePermission((p) =>
        p.collection('crmTasks').read(['id', 'ownerId', 'status']),
      ).build(),
    ],
  });
  await expect(inspect()).rejects.toMatchObject({ status: 403 });
  await authorization.permissionSets.update(role, {
    key: role,
    grants: [manage, viewTasks],
  });
  await q
    .updateTable('userPreferences')
    .set({ value: JSON.stringify({ 'Verbundene Dienste': 'Mail' }) })
    .where('key', '=', services)
    .execute();
  await expect(inspect(readback)).rejects.toMatchObject({ status: 403 });
  await q
    .updateTable('userPreferences')
    .set({ value: JSON.stringify({ 'Verbundene Dienste': 'Mail, Kalender' }) })
    .where('key', '=', services)
    .execute();
  await saveOfficeFlow(service.database, actor(), {
    flowId: check.trial.flowId,
    expectedRevision: 1,
    definition,
  });
  await expect(inspect(readback)).rejects.toMatchObject({ status: 409 });
});

it('runs the opt-in read route with a live personal session, no caching and no write command', async () => {
  const { service, actor, check } = await setup();
  const container = new ServiceContainer();
  container.instance(crmToken, service);
  const cookie = 'synthetic-session=personal';
  const session = {
    session: { id: 'personal' },
    user: { id: owner, kind: 'person' },
  };
  let alive = true;
  container.instance(authenticationToken, {
    getSession: async (headers: Headers) =>
      alive && headers.get('cookie') === cookie ? session : null,
  } as unknown as Auth);
  const router = new Hono<CrmEnv>();
  router.onError(crmErrorHandler);
  router.use(officeCalendarTargetPath, async (c, next) => {
    if (c.req.header('cookie') === cookie) {
      c.set('actor', actor());
      c.set('auth', session as unknown as CrmEnv['Variables']['auth']);
    }
    await next();
  });
  registerCalendarTargetRoutes({ container } as Application, router);
  const request = (body: object, headers = { cookie }) =>
    router.request(officeCalendarTargetPath, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  expect((await request(check, { cookie: '' })).status).toBe(401);
  expect((await request({ ...check, action: 'reserve' })).status).toBe(400);
  const response = await request(check);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({
    data: { reservation: 'blocked', taskPoints: 'noneVisible' },
  });
  alive = false;
  expect((await request(check)).status).toBe(403);
});

function reservationRoute(
  { service, actor }: Awaited<ReturnType<typeof setup>>,
  target?: CalendarReservationTarget,
) {
  const container = new ServiceContainer();
  container.instance(crmToken, service);
  const cookie = 'synthetic-session=personal';
  const session = {
    session: { id: 'personal' },
    user: { id: owner, kind: 'person' },
  };
  let alive = true;
  container.instance(authenticationToken, {
    getSession: async (headers: Headers) =>
      alive && headers.get('cookie') === cookie ? session : null,
  } as unknown as Auth);
  const router = new Hono<CrmEnv>();
  router.onError(crmErrorHandler);
  router.use(officeCalendarReservationPath, async (c, next) => {
    if (c.req.header('cookie') === cookie) {
      c.set('actor', actor());
      c.set('auth', session as unknown as CrmEnv['Variables']['auth']);
    }
    await next();
  });
  registerCalendarTargetRoutes({ container } as Application, router, target);
  return {
    revokeSession: () => {
      alive = false;
    },
    request: (command: CalendarReservationCommand, personal = true) =>
      router.request(officeCalendarReservationPath, {
        method: 'POST',
        headers: {
          cookie: personal ? cookie : '',
          'content-type': 'application/json',
        },
        body: JSON.stringify(command),
      }),
  };
}

async function reservationResult(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return calendarReservationResult.parse((await response.json()).data);
}

async function calendarFixture() {
  // A separate store stands in for the actual calendar, including its access
  // check and transaction lock. No rows are written to the CRM task calendar.
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  databases.push(db);
  await db.connect();
  const client = await db.connection().client<Knex>();
  await client.schema.createTable('appointments', (table) => {
    table.string('requestKey', 64).primary();
    table.string('reservationId', 36).notNullable().unique();
    table.string('startAt', 24).notNullable();
    table.string('endAt', 24).notNullable();
  });
  let allowed = true;
  let unreadable = false;
  const target: CalendarReservationTarget = {
    withCalendar: ({ actorId }, use) =>
      client.transaction(async (trx) => {
        if (!allowed || actorId !== owner) throw new CrmError('forbidden', 403);
        const appointments = () =>
          trx<PersistedCalendarReservation>('appointments');
        return use({
          calendarKey: 'fixture:shared-calendar',
          read: (requestKey) =>
            unreadable
              ? Promise.resolve(undefined)
              : appointments().where({ requestKey }).first(),
          overlaps: async ({ startAt, endAt }) =>
            Boolean(
              await appointments()
                .where('startAt', '<', endAt)
                .where('endAt', '>', startAt)
                .first('reservationId'),
            ),
          insert: async (request) => {
            await appointments().insert({
              ...request,
              reservationId: randomUUID(),
            });
          },
        });
      }),
  };
  return {
    target,
    revoke: () => {
      allowed = false;
    },
    breakReadback: () => {
      unreadable = true;
    },
    rows: () => client<PersistedCalendarReservation>('appointments').select(),
  };
}

it('keeps the manual reservation endpoint blocked without a configured calendar', async () => {
  const fixture = await setup();
  const { request } = reservationRoute(fixture);
  const check = { action: 'check', trial: fixture.check.trial } as const;
  expect((await request(check, false)).status).toBe(401);
  for (const command of [
    check,
    { ...check, action: 'reserve', confirmation: '0'.repeat(64) },
    { ...check, action: 'readback' },
  ] satisfies CalendarReservationCommand[]) {
    expect(await reservationResult(await request(command))).toEqual({
      status: 'blocked',
      reason: 'calendarTargetUnavailable',
    });
  }
});

it('serializes competing calendar reservations and reads the committed receipt on retry', async () => {
  const fixture = await setup();
  const calendar = await calendarFixture();
  const { request } = reservationRoute(fixture, calendar.target);
  const secondEvent = randomUUID();
  await runTrial(
    fixture.service.database,
    fixture.actor(),
    fixture.trial(secondEvent, '2026-10-25', '01:50', 115),
  );
  const firstTrial = fixture.check.trial;
  const secondTrial = { ...firstTrial, eventId: secondEvent };
  const secondStart = '2026-10-24T23:50:00.000Z';
  const confirmation = async (trial: typeof firstTrial, startAt: string) => {
    const checked = await reservationResult(
      await request({ action: 'check', trial }),
    );
    if (checked.status !== 'available')
      throw new Error('Expected available interval');
    expect(checked).toMatchObject({ startAt, endAt: end });
    return checked.confirmation;
  };
  const [first, second] = await Promise.all([
    confirmation(firstTrial, start),
    confirmation(secondTrial, secondStart),
  ]);
  expect(
    (
      await request({
        action: 'reserve',
        trial: secondTrial,
        confirmation: first,
      })
    ).status,
  ).toBe(409);
  expect(await calendar.rows()).toEqual([]);
  const commands = [
    { action: 'reserve', trial: firstTrial, confirmation: first },
    { action: 'reserve', trial: secondTrial, confirmation: second },
  ] as const;
  const results = await Promise.all(
    commands.map(async (cmd) => reservationResult(await request(cmd))),
  );
  expect(results.map((result) => result.status).sort()).toEqual([
    'occupied',
    'reserved',
  ]);
  const winner = results.findIndex((result) => result.status === 'reserved');
  const stored = await calendar.rows();
  expect(stored).toHaveLength(1);
  expect(results[winner]).toEqual({
    status: 'reserved',
    reservationId: stored[0]?.reservationId,
    startAt: winner === 0 ? start : secondStart,
    endAt: end,
  });
  expect(await reservationResult(await request(commands[winner]!))).toEqual(
    results[winner],
  );
  expect(
    await reservationResult(
      await request({
        action: 'readback',
        trial: commands[winner]!.trial,
      }),
    ),
  ).toEqual(results[winner]);
  expect(
    await reservationResult(
      await request({
        action: 'readback',
        trial: commands[1 - winner]!.trial,
      }),
    ),
  ).toEqual({ status: 'missing' });
  expect(await calendar.rows()).toEqual(stored);
  expect(await fixture.q.selectFrom('crmTasks').select('id').execute()).toEqual(
    [],
  );
});

it('requires current calendar, settings and session access and rolls back unreadable reservations', async () => {
  const fixture = await setup();
  const calendar = await calendarFixture();
  const { request, revokeSession } = reservationRoute(fixture, calendar.target);
  const trial = fixture.check.trial;
  const checked = await reservationResult(
    await request({ action: 'check', trial }),
  );
  if (checked.status !== 'available')
    throw new Error('Expected available interval');
  const reserve = {
    action: 'reserve',
    trial,
    confirmation: checked.confirmation,
  } as const;

  calendar.breakReadback();
  expect((await request(reserve)).status).toBe(409);
  expect(await calendar.rows()).toEqual([]);

  await fixture.authorization.permissionSets.update(role, {
    key: role,
    grants: [],
  });
  expect((await request(reserve)).status).toBe(403);
  await fixture.authorization.permissionSets.update(role, {
    key: role,
    grants: [manage],
  });
  const result = await reservationResult(
    await request({ action: 'check', trial }),
  );
  if (result.status !== 'available')
    throw new Error('Expected available interval');
  calendar.revoke();
  expect(
    (await request({ ...reserve, confirmation: result.confirmation })).status,
  ).toBe(403);
  expect((await request({ action: 'readback', trial })).status).toBe(403);
  revokeSession();
  expect((await request({ action: 'check', trial })).status).toBe(403);
  expect(await calendar.rows()).toEqual([]);
});

it('rolls back a calendar insert when the personal session is revoked before commit', async () => {
  const fixture = await setup();
  const calendar = await calendarFixture();
  const route = reservationRoute(fixture, {
    withCalendar: (access, use) =>
      calendar.target.withCalendar(access, (transaction) =>
        use({
          ...transaction,
          insert: async (request) => {
            await transaction.insert(request);
            route.revokeSession();
          },
        }),
      ),
  });
  const trial = fixture.check.trial;
  const checked = await reservationResult(
    await route.request({ action: 'check', trial }),
  );
  if (checked.status !== 'available')
    throw new Error('Expected available interval');
  const response = await route.request({
    action: 'reserve',
    trial,
    confirmation: checked.confirmation,
  });
  expect(response.status).toBe(403);
  expect(await calendar.rows()).toEqual([]);
});
