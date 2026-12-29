import type { Application } from '@nocobase/app-server/application';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  notificationServiceToken,
  type NotificationNotifyInput,
  type NotificationService,
} from '@nocobase/app-plugin-notification/server';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { ServiceContainer } from '@nocobase/service-provider';
import { resolve } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import crmTasks from '../../database/main/migrations/202610080001_crm_tasks.js';
import { registerCrmResources } from '../../server/providers/crm/authorization.js';
import CrmProvider, { crmToken } from '../../server/providers/crm/index.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import { explainPersonalNotice } from '../../server/providers/crm/office-notice-policy.js';
import { entityGrant } from '../../server/providers/crm/resources.js';
import { CrmService } from '../../server/providers/crm/service.js';

const owner = 'test-owner';
const participant = 'test-participant';
const revoked = 'test-revoked';
const disabled = 'test-disabled';
const changed = 'test-rule-changed';
const people = [owner, participant, revoked, disabled, changed];
const taskId = 'test-native-task';
const before = '2026-03-01T23:40:00.000Z';
const dueAt = '2026-03-02T00:10:00.000Z';
const release = '2026-03-02T00:45:00.000Z';
const personRule = {
  Ereignis: 'Aufgabe fällig',
  Kanäle: 'In der App',
  Zeitzone: 'UTC',
  'Ruhezeit ab': '22:00',
  'Ruhezeit bis': '00:45',
};

async function fixture() {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  onTestFinished(() => db.destroy());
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
    .values(people.map((id) => ({ id })))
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
  await evidenceMigration.up({ builder } as never);
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
    c.primary(['userId', 'key']);
  });
  await builder.createCollection('crmUserPreferences', (c) => {
    c.string('id');
    c.string('locale');
  });
  await builder.createCollection('crmSettings', (c) => {
    c.string('id');
    c.json('value');
    c.primary('id');
  });
  const putSettings = (enabled: boolean) => ({
    id: 'business',
    value: JSON.stringify({
      taskReminderMinutes: 45,
      timeZone: 'UTC',
      notifyTaskReminders: enabled,
    }),
  });
  await q.insertInto('crmSettings').values(putSettings(true)).execute();
  await q
    .insertInto('crmTasks')
    .values({
      id: taskId,
      name: 'Synthetische native Aufgabe',
      ownerId: owner,
      createdById: owner,
      createdAt: before,
      updatedAt: before,
      dueAt,
      status: 'open',
      internalParticipants: JSON.stringify(people.slice(1)),
    })
    .execute();

  const put = async (userId: string, key: string, value: unknown) =>
    q
      .insertInto('userPreferences')
      .values({
        userId,
        key: 'office.r14.' + key,
        value: JSON.stringify(value),
      })
      .execute();
  for (const user of people) {
    await put(user, 'default', { profile: 'Personal' });
    await put(
      user,
      'personal.4.1',
      user === participant
        ? {
            ...personRule,
            Zeitzone: 'Europe/Berlin',
            'Ruhezeit bis': '02:00',
          }
        : personRule,
    );
  }
  await put(participant, 'personal.4.1.aaaaaaaaaaaa', {
    ...personRule,
    Kanäle: 'E-Mail',
  });
  await put(participant, 'personal.archive.4.1', { aaaaaaaaaaaa: '1' });
  const authorization = createAppAuthorization({ connection: db.connection() });
  registerCrmResources(authorization);
  const title = 'Synthetic reminder reader';
  const view = entityGrant('tasks', { view: { records: 'allRecords' } });
  for (const id of people) {
    await authorization.permissionSets.create({
      key: id,
      title,
      grants: [view],
    });
    await authorization.permissionSets.assign({
      permissionSet: id,
      subject: { type: 'user', id },
    });
  }
  const service = new CrmService(db, authorization);
  const container = new ServiceContainer();
  container.instance(crmToken, service);
  const delivered = new Set<string>();
  const notify = vi.fn(
    async (_kind: string, input: NotificationNotifyInput) => {
      if (input.idempotencyKey) delivered.add(input.idempotencyKey);
      return { kind: _kind, skipped: [] };
    },
  );
  container.instance(notificationServiceToken, {
    notify,
    getByIdempotencyKey: async (key: string) =>
      delivered.has(key) ? { notificationId: key } : undefined,
  } as unknown as NotificationService);
  const provider = new CrmProvider({ container } as Application);
  service.deliver = (message) => provider.deliver(message);
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date(before));

  return {
    service,
    db,
    q,
    put,
    notify,
    scan: () => provider.remindTasks(),
    pending: () => q.selectFrom('officeEvidenceEvents').select('id').execute(),
    async disableAccount() {
      await q
        .updateTable('user')
        .set({ disabledAt: new Date().toISOString() })
        .where('id', '=', disabled)
        .execute();
    },
    async revokeRead() {
      await authorization.permissionSets.update(revoked, {
        key: revoked,
        grants: [entityGrant('tasks', { view: { records: 'recordsIOwn' } })],
      });
    },
    async remindersOff() {
      await q
        .updateTable('crmSettings')
        .set(putSettings(false))
        .where('id', '=', 'business')
        .execute();
    },
  };
}

it('releases each native recipient by their own clock and discards revoked recipients and channel conflicts', async () => {
  const f = await fixture();
  expect(await f.scan()).toBe(0);
  expect(await f.pending()).toHaveLength(people.length);
  expect(f.notify).not.toHaveBeenCalled();
  await f.revokeRead();
  await f.disableAccount();
  await f.put(changed, 'personal.4.1.aaaaaaaaaaaa', {
    ...personRule,
    Kanäle: 'E-Mail',
  });
  vi.setSystemTime(new Date(release));
  expect(await f.scan()).toBe(1);
  expect(await f.pending()).toHaveLength(1);
  expect(f.notify).toHaveBeenCalledExactlyOnceWith(
    'crm.task-starting',
    expect.objectContaining({ to: [owner] }),
  );
  vi.setSystemTime(new Date('2026-03-02T01:00:00.000Z'));
  expect(await f.scan()).toBe(1);
  expect(await f.scan()).toBe(0);
  expect(await f.pending()).toEqual([]);
  expect(
    f.notify.mock.calls.map(([, input]) => ({
      to: input.to,
      key: input.idempotencyKey,
      source: input.source,
    })),
  ).toEqual(
    [owner, participant].map((id) => ({
      to: [id],
      key: `crm:task:${taskId}:${dueAt}:${id}`,
      source: { type: 'crm.tasks', referenceId: taskId },
    })),
  );
});

it('stops a deferred native reminder if the stored selector becomes unreadable, with the global switch still authoritative', async () => {
  const f = await fixture();
  expect(await f.scan()).toBe(0);
  await f.q
    .updateTable('userPreferences')
    .set({ value: JSON.stringify({ profile: '../invalid' }) })
    .where('userId', '=', owner)
    .where('key', '=', 'office.r14.default')
    .execute();
  expect(await explainPersonalNotice(f.q, owner, Date.now())).toMatchObject({
    decision: 'blocked',
    reason: 'invalidProfile',
  });
  vi.setSystemTime(new Date(release));
  expect(await f.scan()).toBe(3);
  const handedOff = f.notify.mock.calls.map(([, input]) => input.to[0]);
  expect(handedOff.sort()).toEqual([revoked, disabled, changed].sort());
  expect(await f.pending()).toHaveLength(1);
  await f.remindersOff();
  vi.setSystemTime(new Date('2026-03-02T01:00:00.000Z'));
  expect(await f.scan()).toBe(0);
  expect(await f.pending()).toEqual([]);
  expect(f.notify).toHaveBeenCalledTimes(3);
});

function afterResult<T extends object>(
  builder: T,
  effect: () => Promise<void>,
): T {
  return new Proxy(builder, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target);
      if (typeof member !== 'function') return member;
      if (key === 'execute')
        return async () => {
          const result: unknown = await Reflect.apply(member, target, []);
          await effect();
          return result;
        };
      return (...args: unknown[]) =>
        afterResult(Reflect.apply(member, target, args) as T, effect);
    },
  });
}

it('stops the real reminder handoff when its native assignment changes during the preference read', async () => {
  const f = await fixture();
  vi.setSystemTime(new Date(release));
  const task = await f.q
    .selectFrom('crmTasks')
    .selectAll()
    .executeTakeFirstOrThrow();
  const revokeTarget = vi.fn(async () => {
    await f.q
      .updateTable('crmTasks')
      .set({ ownerId: participant })
      .where('id', '=', taskId)
      .execute();
  });
  const selectFrom = f.q.selectFrom.bind(f.q);
  const select = vi.spyOn(f.q, 'selectFrom').mockImplementation((table) => {
    const query = selectFrom(table);
    return table === 'userPreferences'
      ? afterResult(query, revokeTarget)
      : query;
  });
  const query = vi.spyOn(f.db, 'query').mockReturnValue(f.q);
  try {
    expect(await f.service.remindTask(task, owner)).toBe(false);
    expect(revokeTarget).toHaveBeenCalledExactlyOnceWith();
    expect(f.notify).not.toHaveBeenCalled();
    expect(await f.pending()).toEqual([]);
  } finally {
    query.mockRestore();
    select.mockRestore();
  }
});
