import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import type { Application } from '@nocobase/app-server/application';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerAdoptionRoutes } from '../../server/providers/crm/office-adoption-routes.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import {
  deferNotice,
  resumeNotices,
} from '../../server/providers/crm/office-vorgang-notice.js';
import { CrmService } from '../../server/providers/crm/service.js';
import CrmProvider, { crmToken } from '../../server/providers/crm/index.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import { type Actor } from '../../server/providers/crm/authorization.js';
import {
  CrmError,
  defaultSettings,
  fieldsFor,
} from '../../server/providers/crm/schema.js';
import {
  previewTaskAdoption,
  changeTaskAdoption,
  activeTaskAdoption,
} from '../../server/providers/crm/office-task-adoption.js';

const task = {
  id: 'hv15-one',
  ownerId: 'owner',
  status: 'open',
  name: 'Review',
  dueAt: '2090-10-10T12:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
};
async function isTaskAdopted(
  db: Parameters<typeof activeTaskAdoption>[0],
  actor: Actor,
  row: Parameters<typeof activeTaskAdoption>[2],
) {
  return Boolean(await activeTaskAdoption(db, actor, row));
}

const databases: ReturnType<typeof createDatabaseManager>[] = [];
afterEach(async () => {
  vi.useRealTimers();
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
  const builder = db.builder();
  await ledger.up({ builder } as never);
  for (const [table, fields] of Object.entries({
    user: ['id', 'disabledAt', 'deletedAt'],
    authorizationPermissionSetAssignments: [
      'id',
      'subjectId',
      'subjectType',
      'permissionSetKey',
    ],
    authorizationPermissionSets: ['key', 'revision'],
    crmTasks: [...Object.keys(task), 'completedAt', 'internalParticipants'],
  }))
    await builder.createCollection(table, (c) => {
      for (const field of fields) c.string(field);
    });
  const q = db.query();
  await q
    .insertInto('user')
    .values([{ id: 'owner' }, { id: 'other' }])
    .execute();
  await q
    .insertInto('authorizationPermissionSets')
    .values({ key: 'member', revision: '1' })
    .execute();
  await q
    .insertInto('crmTasks')
    .values([
      { ...task, internalParticipants: '["other"]' },
      { ...task, id: 'hv15-two' },
      { ...task, id: 'native', internalParticipants: '["other"]' },
    ])
    .execute();
  const rules = { deny: '', restrict: '', hide: '', during: async () => {} };
  const actor = {
    id: 'owner',
    scope: {
      authorize: async ({
        action,
        resource,
      }: {
        action: string;
        resource: { id: string };
      }) => {
        expect(resource.id).toBe('crmTasks');
        await rules.during();
        if (action === rules.deny) return { effect: 'deny' };
        return {
          effect: 'conditional',
          conditions: {
            type: 'database',
            fields: fieldsFor('tasks').filter(
              (f) => action !== rules.hide || f !== 'dueAt',
            ),
            scope:
              action === rules.restrict
                ? {
                    root: {
                      kind: 'condition',
                      path: ['ownerId'],
                      operator: '$eq',
                      value: 'other',
                    },
                  }
                : true,
          },
        };
      },
    },
  } as unknown as Actor;
  const preview = () => previewTaskAdoption(db, actor, task.id);
  const command = async () => ({
    taskId: task.id,
    token: (await preview()).token,
    action: 'activate',
    confirmed: true,
  });
  const change = (input: unknown) => changeTaskAdoption(db, actor, input);
  const check = () => isTaskAdopted(db, actor, task);
  const history = async () =>
    (
      await q
        .selectFrom('officeEditorLedger')
        .select('kind')
        .orderBy('revision')
        .execute()
    ).map((row) => row.kind);
  return { db, q, actor, rules, preview, command, change, check, history };
}

it('keeps imports blocked until individual confirmation and rejects replay after withdrawal', async () => {
  const { db, actor, preview, command, change, check, history } = await setup();
  expect(await check()).toBe(false);
  const replaced = await preview();
  const start = await command();
  expect(replaced).toMatchObject({
    taskId: task.id,
    ownerId: task.ownerId,
    name: task.name,
    dueAt: task.dueAt,
    updatedAt: task.updatedAt,
    active: false,
  });
  expect(replaced.token).not.toBe(start.token);
  await expect(change({ ...start, token: replaced.token })).rejects.toThrow(
    'conflict',
  );
  expect(await check()).toBe(false);
  for (const patch of [
    { confirmed: false },
    { confirmed: undefined },
    { all: true },
    { taskId: [task.id] },
    { taskId: 'hv15-two' },
    { token: crypto.randomUUID() },
  ])
    await expect(change({ ...start, ...patch })).rejects.toThrow();
  expect(await change(start)).toEqual(await change(start));
  const active = await preview();
  expect(active.active).toBe(true);
  expect(await check()).toBe(true);
  expect(await isTaskAdopted(db, { ...actor, id: 'other' }, task)).toBe(false);
  for (const patch of [
    { id: 'hv15-two' },
    { id: 'native' },
    { ownerId: 'other' },
    { updatedAt: task.dueAt },
    { dueAt: task.updatedAt },
    { status: 'completed' },
  ])
    expect(await isTaskAdopted(db, actor, { ...task, ...patch })).toBe(false);
  const stop = { ...start, token: active.token, action: 'revoke' };
  expect(await change(stop)).toEqual(await change(stop));
  expect(await check()).toBe(false);
  await expect(change(start)).rejects.toThrow('conflict');
  expect(await history()).toEqual([
    'preview',
    'preview',
    'active',
    'active',
    'revoked',
  ]);
  const stored = JSON.stringify(
    await db.query().selectFrom('officeEditorLedger').selectAll().execute(),
  );
  for (const token of [replaced.token, start.token, active.token])
    expect(stored).not.toContain(token);
  const fresh = await command();
  expect(fresh.token).not.toBe(start.token);
  await change(fresh);
  await expect(change(stop)).rejects.toThrow('conflict');
  expect(await check()).toBe(true);
});

it('requires a personal request and the current owner even with unrestricted scopes', async () => {
  const { db, actor, history } = await setup();
  for (const by of [
    { ...actor, id: 'other' },
    { ...actor, via: 'capture' as const },
    { ...actor, decisions: {} },
    { ...actor, quiet: true },
  ])
    await expect(previewTaskAdoption(db, by, task.id)).rejects.toThrow(
      'forbidden',
    );
  for (const id of ['native', 'hv15-', 'hv15-missing'])
    await expect(previewTaskAdoption(db, actor, id)).rejects.toThrow(
      'forbidden',
    );
  expect(await history()).toEqual([]);
});

it.each([
  { ownerId: 'other' },
  { dueAt: task.updatedAt },
  { updatedAt: task.dueAt },
  { status: 'completed' },
  { status: 'cancelled' },
  { completedAt: task.updatedAt },
  { dueAt: null },
  { name: 'Changed' },
])(
  'checks the live task before confirmation and reminder %o',
  async (patch) => {
    const { q, command, change, check, history } = await setup();
    const start = await command();
    const edit = (values: Record<string, unknown>) =>
      q.updateTable('crmTasks').set(values).where('id', '=', task.id).execute();
    await edit(patch);
    await expect(change(start)).rejects.toThrow();
    await edit({ ...task, completedAt: null });
    await change(start);
    await edit(patch);
    expect(await check()).toBe(false);
    expect(await history()).toEqual(['preview', 'active']);
  },
);

it.each(['read', 'update'])(
  'enforces native %s permissions, record scopes and field restrictions',
  async (action) => {
    const { rules, command, change, check, preview } = await setup();
    const start = await command();
    for (const key of ['deny', 'restrict', 'hide'] as const) {
      rules[key] = action;
      await expect(change(start)).rejects.toThrow('forbidden');
      await expect(preview()).rejects.toThrow('forbidden');
      rules[key] = '';
    }
    await change(start);
    for (const key of ['deny', 'restrict', 'hide'] as const) {
      rules[key] = action;
      expect(await check()).toBe(false);
      rules[key] = '';
    }
  },
);

it('detects changed grants during authorization, role revisions and disabled users', async () => {
  const { q, rules, command, change, check, history } = await setup();
  const start = await command();
  rules.during = async () => {
    await q
      .updateTable('authorizationPermissionSets')
      .set({ revision: '2' })
      .where('key', '=', 'member')
      .execute();
  };
  await expect(change(start)).rejects.toThrow('conflict');
  expect(await history()).toEqual(['preview']);
  rules.during = async () => {};
  await expect(change(start)).rejects.toThrow('conflict');
  await change(await command());
  expect(await check()).toBe(true);
  await q
    .updateTable('authorizationPermissionSets')
    .set({ revision: '3' })
    .where('key', '=', 'member')
    .execute();
  expect(await check()).toBe(false);
  await change(await command());
  await q
    .updateTable('user')
    .set({ disabledAt: task.updatedAt })
    .where('id', '=', 'owner')
    .execute();
  expect(await check()).toBe(false);
});

it('serializes duplicate confirmations and fails closed on a malformed ledger entry', async () => {
  const { q, command, change, history, check } = await setup();
  const start = await command();
  const [first, second] = await Promise.all([change(start), change(start)]);
  expect(first).toEqual(second);
  expect(await history()).toEqual(['preview', 'active']);
  expect(await check()).toBe(true);
  await q
    .updateTable('officeEditorLedger')
    .set({ entry: '{}' })
    .where('kind', '=', 'active')
    .execute();
  expect(await check()).toBe(false);
  await expect(change(start)).rejects.toThrow('conflict');
});

it('does not transfer an approval to a new owner or restore it after reopening', async () => {
  const { q, db, actor, command, change, check } = await setup();
  await change(await command());
  const next = {
    ...task,
    ownerId: 'other',
    updatedAt: '2026-01-02T10:00:00.000Z',
  };
  await q.updateTable('crmTasks').set(next).where('id', '=', task.id).execute();
  expect(await isTaskAdopted(db, { ...actor, id: 'other' }, next)).toBe(false);
  expect(await check()).toBe(false);
  const reopened = { ...task, updatedAt: '2026-01-03T10:00:00.000Z' };
  await q
    .updateTable('crmTasks')
    .set({ ...reopened, status: 'completed' })
    .where('id', '=', task.id)
    .execute();
  await q
    .updateTable('crmTasks')
    .set(reopened)
    .where('id', '=', task.id)
    .execute();
  expect(await isTaskAdopted(db, actor, reopened)).toBe(false);
  await change(await command());
  expect(await isTaskAdopted(db, actor, reopened)).toBe(true);
});

it('protects direct preview and confirmation calls and keeps replay scoped to live rights', async () => {
  const { db, q, actor, rules, history } = await setup();
  const router = new Hono<CrmEnv>();
  router.onError(crmErrorHandler);
  router.use('/tasks/*', async (c, next) => {
    const id = c.req.header('X-Test-User');
    if (!id) throw new CrmError('unauthorized', 401);
    c.set('actor', { ...actor, id });
    c.set('auth', {
      user: { id },
      session: { token: c.req.header('X-Api-Key') ?? 'synthetic-session' },
      credential: c.req.header('X-Test-Credential'),
    } as CrmEnv['Variables']['auth']);
    await next();
  });
  const app = {
    container: { has: () => false, resolve: () => ({ database: db }) },
  } as unknown as Application;
  registerAdoptionRoutes(app, router);

  const key = Date.now() + '.' + randomUUID();
  const request = (
    path: string,
    input: unknown,
    user = 'owner',
    operationKey = key,
    credential = '',
    apiKey = '',
  ) =>
    router.request('/tasks/' + path, {
      method: 'POST',
      headers: {
        'X-Test-User': user,
        'X-Test-Credential': credential,
        'X-Api-Key': apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': operationKey,
      },
      body: JSON.stringify(input),
    });
  const input = { taskId: task.id };
  expect((await request('adoptionPreview', input, '')).status).toBe(401);
  expect((await request('adoptionPreview', input, 'other')).status).toBe(403);
  expect(
    (await request('adoptionPreview', input, 'owner', key, 'test')).status,
  ).toBe(403);
  expect(
    (await request('adoptionPreview', input, 'owner', key, '', 'synthetic-key'))
      .status,
  ).toBe(403);
  expect(await history()).toEqual([]);

  const preview = await request('adoptionPreview', input);
  expect(preview.status).toBe(200);
  expect(preview.headers.get('Cache-Control')).toBe('private, no-store');
  const {
    data: { token },
  } = (await preview.json()) as { data: { token: string } };
  const confirmation = { ...input, token, action: 'activate', confirmed: true };
  expect((await request('adoption', confirmation, 'owner', '')).status).toBe(
    400,
  );
  expect(
    (await request('adoption', { ...confirmation, confirmed: false })).status,
  ).toBe(400);
  expect(
    (await request('adoption', { ...confirmation, taskId: 'hv15-two' })).status,
  ).toBe(409);
  expect((await request('adoption', confirmation, 'other')).status).toBe(403);
  expect(await history()).toEqual(['preview']);

  const result = await request('adoption', confirmation);
  expect(result.status).toBe(200);
  expect(await (await request('adoption', confirmation)).json()).toEqual(
    await result.json(),
  );
  rules.deny = 'update';
  expect((await request('adoption', confirmation)).status).toBe(403);
  expect(await history()).toEqual(['preview', 'active']);
  const rows = await q.selectFrom('officeEditorLedger').selectAll().execute();
  expect(JSON.stringify(rows)).not.toContain(token);
});

it('dispatches only confirmed imports to the owner, checks live rules and fences quiet-time recovery', async () => {
  const { db, q, actor, rules, preview, command, change } = await setup();
  const crm = new CrmService(db, {
    for: () => actor.scope,
  } as CrmService['authz']);
  vi.spyOn(crm, 'settings').mockResolvedValue({
    ...defaultSettings,
    notifyTaskReminders: true,
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  await evidenceMigration.up({ builder: db.builder() } as never);
  await db.builder().createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
  });
  const quiet = Date.parse('2090-10-10T02:00:00Z');
  const awake = Date.parse('2090-10-10T08:00:00Z');
  vi.setSystemTime(quiet);
  await q
    .insertInto('userPreferences')
    .values([
      {
        userId: 'owner',
        key: 'office.r14.default',
        value: JSON.stringify({ profile: 'p' }),
      },
      {
        userId: 'owner',
        key: 'office.r14.p.4.1.aaaaaaaaaaaa',
        value: JSON.stringify({
          Ereignis: 'Aufgabe fällig',
          Kanäle: 'In der App',
          Zeitzone: 'UTC',
          'Ruhezeit ab': '22:00',
          'Ruhezeit bis': '07:00',
        }),
      },
    ])
    .execute();
  const seen = new Set<string>();
  const deliver = vi.fn(async ({ key }: { key: string }) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  crm.deliver = deliver;
  const pending = () =>
    q.selectFrom('officeEvidenceEvents').selectAll().execute();
  const scan = (id: string) =>
    q
      .selectFrom('crmTasks')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  const imported = await scan(task.id);
  const native = await scan('native');
  const resume = (now: number) =>
    resumeNotices(q, now, (row, recipient) => crm.remindTask(row, recipient));
  expect(await crm.remindTask(imported, 'owner')).toBe(false);
  expect(await pending()).toHaveLength(0);

  await change(await command());
  expect(await crm.remindTask(imported, 'other')).toBe(false);
  expect(await pending()).toHaveLength(0);
  expect(await crm.remindTask(imported, 'owner')).toBe(false);
  expect(await crm.remindTask(imported, 'owner')).toBe(false);
  expect(await crm.remindTask(native, 'owner')).toBe(false);
  expect(await pending()).toHaveLength(2);
  expect(await resume(quiet)).toBe(0);
  expect(deliver).not.toHaveBeenCalled();

  const reviewed = await preview();
  await change({
    taskId: task.id,
    token: reviewed.token,
    action: 'revoke',
    confirmed: true,
  });
  await change(await command());
  await deferNotice(q, task.id, task.dueAt, 'other');
  vi.setSystemTime(awake);
  expect(await resume(awake)).toBe(1);
  expect(await pending()).toHaveLength(0);
  expect(deliver).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ recordId: 'native', recipientId: 'owner' }),
  );

  vi.setSystemTime(quiet);
  expect(await crm.remindTask(imported, 'owner')).toBe(false);
  rules.deny = 'update';
  vi.setSystemTime(awake);
  expect(await resume(awake)).toBe(0);
  expect(deliver).toHaveBeenCalledTimes(1);

  rules.deny = '';
  vi.setSystemTime(quiet);
  expect(await crm.remindTask(imported, 'owner')).toBe(false);
  vi.setSystemTime(awake);
  expect(await resume(awake)).toBe(1);
  expect(await resume(awake)).toBe(0);
  expect(await crm.remindTask(imported, 'owner')).toBe(false);
  expect(await crm.remindTask(native, 'other')).toBe(true);
  expect(await crm.remindTask(imported, 'other')).toBe(false);
  expect(seen).toEqual(
    new Set([
      'task:native:' + task.dueAt + ':owner',
      'task:native:' + task.dueAt + ':other',
      'task:' + task.id + ':' + task.dueAt + ':owner',
    ]),
  );
});

it('requires a new review after its challenge expires without stopping an active adoption', async () => {
  const { preview, change, command, check } = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(10_000);
  const initial = await command();
  vi.setSystemTime(10_000 + 10 * 60 * 1000);
  await expect(change(initial)).rejects.toThrow('conflict');
  await change(await command());
  const active = await preview();
  vi.setSystemTime(10_000 + 20 * 60 * 1000);
  await expect(
    change({ ...initial, token: active.token, action: 'revoke' }),
  ).rejects.toThrow('conflict');
  expect(await check()).toBe(true);
});
it('keeps an adopted reminder when quiet hours change during the deferred handoff', async () => {
  const { db, q, actor, command, change } = await setup();
  const crm = new CrmService(db, {
    for: () => actor.scope,
  } as CrmService['authz']);
  vi.spyOn(crm, 'settings').mockResolvedValue({
    ...defaultSettings,
    notifyTaskReminders: true,
  });
  const deliver = vi.fn(async () => true);
  crm.deliver = deliver;
  await evidenceMigration.up({ builder: db.builder() } as never);
  await db.builder().createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
  });
  const rule = {
    Ereignis: 'Aufgabe fällig',
    Kanäle: 'In der App',
    Zeitzone: 'Europe/Berlin',
    'Ruhezeit ab': '22:00',
    'Ruhezeit bis': '07:00',
  };
  await q
    .insertInto('userPreferences')
    .values([
      {
        userId: 'owner',
        key: 'office.r14.default',
        value: JSON.stringify({ profile: 'p' }),
      },
      { userId: 'owner', key: 'office.r14.p.4.1', value: JSON.stringify(rule) },
    ])
    .execute();
  const dueAt = '2026-03-29T04:30:00.000Z';
  await q
    .updateTable('crmTasks')
    .set({ dueAt })
    .where('id', '=', task.id)
    .execute();
  const container = new ServiceContainer();
  container.instance(crmToken, crm);
  const provider = new CrmProvider({ container } as Application);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-03-29T03:59:59Z'));
  await change(await command());
  const pending = () =>
    q.selectFrom('officeEvidenceEvents').select('id').execute();
  expect(await provider.remindTasks()).toBe(0);
  expect(await pending()).toEqual([]);
  expect(deliver).not.toHaveBeenCalled();
  vi.setSystemTime(new Date('2026-03-29T04:15:00Z'));
  expect(await provider.remindTasks()).toBe(0);
  const queued = await pending();
  expect(queued).toHaveLength(1);

  vi.setSystemTime(new Date('2026-03-29T05:00:00Z'));
  await expect(
    resumeNotices(q, Date.now(), async (row, recipient) => {
      await q
        .updateTable('userPreferences')
        .set({
          value: JSON.stringify({ ...rule, 'Ruhezeit bis': '08:00' }),
        })
        .where('userId', '=', 'owner')
        .where('key', '=', 'office.r14.p.4.1')
        .execute();
      return crm.remindTask(row, recipient);
    }),
  ).resolves.toBe(0);
  expect(await pending()).toEqual(queued);
  expect(deliver).not.toHaveBeenCalled();
  vi.setSystemTime(new Date('2026-03-29T06:00:00Z'));
  expect(await provider.remindTasks()).toBe(1);
  expect(await provider.remindTasks()).toBe(0);
  expect(await pending()).toHaveLength(0);
  expect(deliver).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ recordId: task.id, recipientId: 'owner' }),
  );
});
