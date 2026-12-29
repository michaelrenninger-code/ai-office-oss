import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createUserAdministrationService,
  userAdministrationServiceToken,
  type Auth,
} from '@nocobase/app-plugin-authentication';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import {
  createNotificationManager,
  createNotificationRegistry,
  notificationServiceToken,
  notificationTemplateRegistryToken,
  NotificationTemplateRegistry,
  type NotificationNotifyInput,
} from '@nocobase/app-plugin-notification/server';
import {
  createInAppStore,
  InAppChannel,
  inAppNotificationStoreToken,
} from '@nocobase/app-plugin-notification-in-app/server';
import type { Application } from '@nocobase/app-server/application';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { I18nRuntime } from '@nocobase/i18n';
import { createJobExecutorService } from '@nocobase/jobs';
import { createLogger } from '@nocobase/logging';
import { ServiceContainer } from '@nocobase/service-provider';
import { expect, it, onTestFinished, vi } from 'vitest';
import crmTasks from '../../database/main/migrations/202610080001_crm_tasks.js';
import preferenceUsageMigration from '../../database/main/migrations/202612260022_office_preference_usage.js';
import { explainPersonalNotice } from '../../server/providers/crm/office-notice-policy.js';
import { readPreferenceUsage } from '../../server/providers/crm/office-preference-usage.js';
import { notificationLocales } from '../../server/locales/crm-notifications/index.js';
import { registerCrmResources } from '../../server/providers/crm/authorization.js';
import CrmProvider, { crmToken } from '../../server/providers/crm/index.js';
import { registerCrmNotificationTemplates } from '../../server/providers/crm/notification-templates.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import { deferNotice } from '../../server/providers/crm/office-vorgang-notice.js';
import { entityGrant } from '../../server/providers/crm/resources.js';
import { CrmService } from '../../server/providers/crm/service.js';

const owner = 'test-owner';
const deputy = 'test-deputy';
const date = '2026-03-02T00:45:00.000Z';
const dueAt = '2026-03-02T00:15:00.000Z';
const kind = 'crm.task-starting';

async function fixture() {
  const folder = await mkdtemp(join(tmpdir(), 'office-notice-native-'));
  const open = () =>
    createDatabaseManager({
      default: 'main',
      connections: {
        main: sqlite({ filename: join(folder, 'notices.sqlite') }),
      },
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
  let db = open();
  let closeRuntime: (() => Promise<void>) | undefined;
  onTestFinished(async () => {
    try {
      await closeRuntime?.();
    } finally {
      try {
        await db.destroy();
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    }
  });
  await db.connect();
  const builder = db.builder();
  let q = db.query();
  await builder.createCollection('user', (c) => {
    c.string('id');
    c.primary('id');
    for (const name of ['name', 'username', 'email', 'kind', 'description'])
      c.string(name);
    c.boolean('emailVerified').defaultTo(false);
    for (const name of ['disabledAt', 'deletedAt', 'createdAt', 'updatedAt'])
      c.datetimeTz(name).nullable();
  });
  await q
    .insertInto('user')
    .values(
      [owner, deputy].map((id) => ({
        id,
        name: id,
        email: id + '@fixture.test',
        kind: 'person',
        createdAt: date,
        updatedAt: date,
      })),
    )
    .execute();
  await db
    .createMigrator({
      sources: ['authorization', 'notification', 'notification-in-app'].map(
        (name) => ({
          packageName: name,
          directory: resolve(
            `node_modules/@nocobase/app-plugin-${name}/dist/database/migrations`,
          ),
        }),
      ),
    })
    .latest();
  for (const name of ['crmHistory', 'crmOutbox', 'crmActivities'])
    await builder.createCollection(name, (c) => c.string('entity'));
  await crmTasks.up({ builder, query: q } as never);
  await evidenceMigration.up({ builder } as never);
  await preferenceUsageMigration.up({ builder } as never);
  await builder.createCollection('crmSettings', (c) => {
    c.string('id');
    c.json('value');
  });
  await builder.createCollection('crmUserPreferences', (c) => {
    c.string('id');
    c.string('locale');
  });
  await builder.createCollection('userPreferences', (c) => {
    c.string('id');
    c.datetimeTz('updatedAt');
    c.string('userId');
    c.string('key');
    c.json('value');
  });
  const i18n = new I18nRuntime({
    defaultLocale: 'en-US',
    locales: Object.keys(notificationLocales),
  });
  i18n.registry.register('crm-notifications', notificationLocales);
  await i18n.init();

  const auth = () => {
    const authorization = createAppAuthorization({
      connection: db.connection(),
    });
    registerCrmResources(authorization);
    return authorization;
  };
  const initialAuth = auth();
  const openRead = entityGrant('tasks', { view: { records: 'allRecords' } });
  for (const id of [owner, deputy]) {
    await initialAuth.permissionSets.create({
      key: id,
      title: id,
      grants: [openRead],
    });
    await initialAuth.permissionSets.assign({
      permissionSet: id,
      subject: { type: 'user', id },
    });
  }

  const start = async (enableChannel: boolean) => {
    const container = new ServiceContainer();
    const jobs = createJobExecutorService(undefined, {
      appName: 'office-notice-test',
      storagePath: folder,
    });
    const authorization = auth();
    const service = new CrmService(db, authorization);
    const registry =
      createNotificationRegistry().registerChannelType(InAppChannel);
    const kinds = new NotificationTemplateRegistry();
    const inbox = createInAppStore(db);
    container.instance(inAppNotificationStoreToken, inbox);
    // get() uses the native account repository and needs no sign-in runtime.
    container.instance(
      userAdministrationServiceToken,
      createUserAdministrationService({
        connection: db.connection(),
        auth: {} as Auth,
      }),
    );
    container.instance(notificationTemplateRegistryToken, kinds);
    const releaseKinds = registerCrmNotificationTemplates({ container, i18n });
    const manager = createNotificationManager({
      database: db,
      executor: jobs.getJobExecutor('notification'),
      logger: createLogger({ level: 'silent' }),
      registry,
      kinds,
      container,
      config: {
        channels: enableChannel ? { inbox: { type: 'in-app' } } : {},
        retry: { maxAttempts: 1 },
      },
    });
    closeRuntime = async () => {
      try {
        await manager.close();
      } finally {
        releaseKinds?.();
        await jobs.shutdown();
      }
    };
    container.instance(notificationServiceToken, manager);
    container.instance(crmToken, service);
    const provider = new CrmProvider({ container } as Application);
    service.deliver = (message) => provider.deliver(message);
    await manager.start();
    return { authorization, manager, inbox, provider, service };
  };

  return {
    start,
    query: () => q,
    removeUsage: () =>
      preferenceUsageMigration.down!({ builder: db.builder() } as never),
    async restart() {
      await closeRuntime?.();
      closeRuntime = undefined;
      await db.destroy();
      db = open();
      await db.connect();
      q = db.query();
      return start(true);
    },
    async interruptBeforeDeferredCleanup(
      run: () => Promise<number>,
      interruption: Error,
    ) {
      // Only the scan's query is interrupted. The Notification service
      // persists its receipt and inbox item through the normal connection.
      const scanQuery = db.query();
      const deleteFrom = scanQuery.deleteFrom.bind(scanQuery);
      const cleanup = vi
        .spyOn(scanQuery, 'deleteFrom')
        .mockImplementation((table) => {
          if (table === 'officeEvidenceEvents') throw interruption;
          return deleteFrom(table);
        });
      const query = vi.spyOn(db, 'query').mockReturnValueOnce(scanQuery);
      try {
        return await run();
      } finally {
        query.mockRestore();
        cleanup.mockRestore();
      }
    },
    async task(
      id: string,
      options: { due?: string; participants?: string[] } = {},
    ) {
      await q
        .insertInto('crmTasks')
        .values({
          id,
          name: 'Synthetische Aufgabe',
          ownerId: owner,
          createdById: owner,
          status: 'open',
          dueAt: options.due ?? dueAt,
          updatedAt: date,
          createdAt: date,
          internalParticipants: JSON.stringify(
            options.participants ?? [deputy],
          ),
        })
        .execute();
    },
  };
}

function request(
  taskId: string,
  recipients: string[],
  key: string,
): NotificationNotifyInput {
  return {
    to: recipients,
    data: { entity: 'tasks', name: 'Synthetische Aufgabe' },
    target: { type: 'route', path: '/tasks/' + taskId },
    source: { type: 'crm.tasks', referenceId: taskId },
    idempotencyKey: key,
  };
}

it('keeps one native notification and one inbox entry per bundled recipient across failure and manual retry after reopening the database', async () => {
  const f = await fixture();
  const first = await f.start(true);
  await f.task('bundle');
  const failure = vi
    .spyOn(first.inbox, 'deliver')
    .mockRejectedValueOnce(new Error('Synthetic local inbox unavailable'));
  const key = 'fixture:bundle';
  const notice = request('bundle', [owner, deputy, deputy], key);
  const receipts = await Promise.all([
    first.manager.notify(kind, notice),
    first.manager.notify(kind, notice),
  ]);
  expect(new Set(receipts.map((r) => r.send?.notificationId)).size).toBe(1);
  await vi.waitFor(async () => {
    expect(await first.manager.getByIdempotencyKey(key)).toMatchObject({
      status: 'partial',
      summary: { total: 2, accepted: 1, failed: 1 },
    });
  });
  expect(failure).toHaveBeenCalledTimes(2);
  const before = await first.manager.getByIdempotencyKey(key);
  const failed = before?.deliveries.find(
    (delivery) => delivery.status === 'failed',
  );
  expect(failed?.error?.category).toBe('storage');
  if (!failed) throw new Error('Expected the native failed delivery');

  const recovered = await f.restart();
  await recovered.manager.retryDelivery({
    deliveryId: failed.id,
    reason: 'Synthetic local inbox restored',
  });
  await vi.waitFor(async () => {
    expect(await recovered.manager.getByIdempotencyKey(key)).toMatchObject({
      notificationId: before?.notificationId,
      status: 'completed',
      summary: { total: 2, failed: 0, accepted: 2 },
    });
  });
  await recovered.manager.notify(kind, notice);
  const completed = await recovered.manager.getByIdempotencyKey(key);
  expect(
    completed?.deliveries.map((delivery) => delivery.attemptCount).sort(),
  ).toEqual([1, 2]);
  expect(await recovered.manager.store.listAttempts(failed.id)).toMatchObject([
    { status: 'failed' },
    { status: 'accepted' },
  ]);
  expect(await recovered.manager.store.listRetryAudits(failed.id)).toHaveLength(
    1,
  );
  expect(await recovered.inbox.list({ userId: owner })).toHaveLength(1);
  expect(await recovered.inbox.list({ userId: deputy })).toHaveLength(1);
  expect(
    await f.query().selectFrom('notificationDispatches').select('id').execute(),
  ).toEqual([{ id: before?.notificationId }]);
});

it('runs the CRM reminder pass through a required channel outage and delivers each eligible deferred reminder once after restart', async () => {
  const f = await fixture();
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date(date));
  const failing = await f.start(false);
  const targets = [
    { id: 'keep', recipient: owner },
    { id: 'revoke-deputy', recipient: deputy },
    { id: 'stand-in', recipient: deputy },
    { id: 'complete', recipient: owner },
  ];
  for (const { id, recipient } of targets) {
    await f.task(id);
    await deferNotice(f.query(), id, dueAt, recipient);
    await deferNotice(f.query(), id, dueAt, recipient);
  }
  const pending = () =>
    f.query().selectFrom('officeEvidenceEvents').select('id').execute();
  const rows = await pending();
  expect(rows).toHaveLength(targets.length);
  const outage = vi.spyOn(failing.manager, 'notify');
  expect(await failing.provider.remindTasks()).toBe(0);
  expect(outage).toHaveBeenCalledTimes(targets.length);
  expect(await pending()).toEqual(rows);
  expect(
    await f.query().selectFrom('notificationDispatches').select('id').execute(),
  ).toEqual([]);

  await failing.authorization.permissionSets.update(deputy, {
    key: deputy,
    grants: [entityGrant('tasks', { view: { records: 'recordsIOwn' } })],
  });
  await f
    .query()
    .updateTable('crmTasks')
    .set({ ownerId: deputy })
    .where('id', '=', 'stand-in')
    .execute();
  await f
    .query()
    .updateTable('crmTasks')
    .set({ status: 'completed', completedAt: date })
    .where('id', '=', 'complete')
    .execute();
  const recovered = await f.restart();
  expect(await recovered.provider.remindTasks()).toBe(2);
  expect(await recovered.provider.remindTasks()).toBe(0);
  expect(await pending()).toEqual([]);
  for (const [id, recipient] of [
    ['keep', owner],
    ['stand-in', deputy],
  ]) {
    await vi.waitFor(async () => {
      expect(
        await recovered.manager.getByIdempotencyKey(
          `crm:task:${id}:${dueAt}:${recipient}`,
        ),
      ).toMatchObject({
        status: 'completed',
        summary: { total: 1, accepted: 1 },
      });
    });
    expect(await recovered.inbox.list({ userId: recipient })).toMatchObject([
      { sourceType: 'crm.tasks', sourceId: id },
    ]);
  }
  expect(
    await f.query().selectFrom('notificationDispatches').select('id').execute(),
  ).toHaveLength(2);
});

it.each([
  {
    transition: 'spring clock jump',
    initial: '2026-03-28T23:05:00.000Z',
    due: '2026-03-28T23:15:00.000Z',
    quietChecks: [
      '2026-03-29T00:59:00.000Z',
      '2026-03-29T01:00:00.000Z',
      '2026-03-29T01:14:59.999Z',
    ],
    release: '2026-03-29T01:15:00.000Z',
  },
  {
    transition: 'autumn repeated hour',
    initial: '2026-10-24T22:05:00.000Z',
    due: '2026-10-24T22:15:00.000Z',
    quietChecks: [
      '2026-10-25T00:06:00.000Z',
      '2026-10-25T01:00:00.000Z',
      '2026-10-25T01:06:00.000Z',
      '2026-10-25T02:14:59.999Z',
    ],
    release: '2026-10-25T02:15:00.000Z',
  },
])(
  'defers native reminders before and through the $transition, then rechecks completion after a channel outage and restart',
  async ({ initial, due, quietChecks, release }) => {
    const f = await fixture();
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date(initial));
    const failing = await f.start(false);
    const notify = vi.spyOn(failing.manager, 'notify');
    const rule = {
      Ereignis: 'Aufgabe fällig',
      Kanäle: 'In der App',
      Zeitzone: 'Europe/Berlin',
    };
    await f
      .query()
      .insertInto('userPreferences')
      .values(
        [
          ['default', { profile: 'Personal' }],
          [
            'personal.4.1',
            { ...rule, 'Ruhezeit ab': '23:30', 'Ruhezeit bis': '02:10' },
          ],
          [
            'personal.4.1.aaaaaaaaaaaa',
            { ...rule, 'Ruhezeit ab': '02:05', 'Ruhezeit bis': '03:15' },
          ],
        ].map(([key, value]) => ({
          userId: owner,
          key: 'office.r14.' + key,
          value: JSON.stringify(value),
        })),
      )
      .execute();
    const eligible = 'still-open-after-quiet';
    const completed = 'completed-during-outage';
    for (const id of [eligible, completed])
      await f.task(id, { due, participants: [] });
    const pending = () =>
      f
        .query()
        .selectFrom('officeEvidenceEvents')
        .select('id')
        .orderBy('id')
        .execute();
    const dispatches = () =>
      f.query().selectFrom('notificationDispatches').select('id').execute();

    // The first pass finds an upcoming task; later passes use its durable queue entry.
    expect(await failing.provider.remindTasks()).toBe(0);
    const deferredRows = await pending();
    expect(deferredRows).toHaveLength(2);
    for (const at of quietChecks) {
      vi.setSystemTime(new Date(at));
      expect(await failing.provider.remindTasks()).toBe(0);
      expect(await pending()).toEqual(deferredRows);
    }
    expect(notify).not.toHaveBeenCalled();

    vi.setSystemTime(new Date(release));
    expect(await failing.provider.remindTasks()).toBe(0);
    const key = (id: string) => `crm:task:${id}:${due}:${owner}`;
    expect(
      notify.mock.calls.map(([, input]) => input.idempotencyKey).sort(),
    ).toEqual([key(eligible), key(completed)].sort());
    expect(await pending()).toEqual(deferredRows);
    expect(await dispatches()).toEqual([]);

    await f
      .query()
      .updateTable('crmTasks')
      .set({ status: 'completed', completedAt: release })
      .where('id', '=', completed)
      .execute();
    const recovered = await f.restart();
    const submit = vi.spyOn(recovered.manager, 'notify');
    expect(await recovered.provider.remindTasks()).toBe(1);
    expect(await recovered.provider.remindTasks()).toBe(0);
    expect(await pending()).toEqual([]);
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      kind,
      expect.objectContaining({ to: [owner], idempotencyKey: key(eligible) }),
    );
    await vi.waitFor(async () => {
      expect(
        await recovered.manager.getByIdempotencyKey(key(eligible)),
      ).toMatchObject({
        status: 'completed',
        deliveries: [{ status: 'accepted', attemptCount: 1 }],
      });
    });
    const receipt = await recovered.manager.getByIdempotencyKey(key(eligible));
    expect(await recovered.inbox.list({ userId: owner })).toMatchObject([
      {
        notificationId: receipt?.notificationId,
        sourceType: 'crm.tasks',
        sourceId: eligible,
      },
    ]);
    expect(
      await recovered.manager.getByIdempotencyKey(key(completed)),
    ).toBeUndefined();
    expect(await dispatches()).toEqual([{ id: receipt?.notificationId }]);
  },
);

it('keeps the existing false result for direct outages and unrelated deferred delivery errors', async () => {
  const f = await fixture();
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date(date));
  const failing = await f.start(false);
  const id = 'unrelated-delivery-error';
  const key = `task:${id}:${dueAt}:${owner}`;
  await f.task(id);
  const notify = vi.spyOn(failing.manager, 'notify');
  await expect(
    failing.provider.deliver({
      entity: 'tasks',
      recordId: id,
      recipientId: owner,
      event: 'starting',
      key,
    }),
  ).resolves.toBe(false);
  expect(notify).toHaveBeenCalledOnce();
  expect(
    await failing.manager.getByIdempotencyKey('crm:' + key),
  ).toBeUndefined();

  await deferNotice(f.query(), id, dueAt, owner);
  notify.mockRejectedValueOnce(
    new Error('Synthetic unrelated delivery failure'),
  );
  expect(await failing.provider.remindTasks()).toBe(0);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(
    await f.query().selectFrom('officeEvidenceEvents').select('id').execute(),
  ).toEqual([]);
  expect(
    await failing.manager.getByIdempotencyKey('crm:' + key),
  ).toBeUndefined();
});

it.each([false, true])(
  'reconciles an accepted deferred reminder with a lost response after reopening SQLite (cleanup interrupted: %s)',
  async (interruptCleanup) => {
    const f = await fixture();
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date(date));
    const first = await f.start(true);
    const id = 'accepted-without-response';
    const key = `crm:task:${id}:${dueAt}:${owner}`;
    const dispatches = () =>
      f.query().selectFrom('notificationDispatches').select('id').execute();
    const pending = () =>
      f.query().selectFrom('officeEvidenceEvents').select('id').execute();
    await f.task(id);
    await deferNotice(f.query(), id, dueAt, owner);
    const originalPending = await pending();
    expect(originalPending).toHaveLength(1);

    const notify = first.manager.notify.bind(first.manager);
    const loseResponse = vi
      .spyOn(first.manager, 'notify')
      .mockImplementationOnce(async (kindId, input) => {
        await notify(kindId, input);
        await vi.waitFor(async () => {
          expect((await first.manager.getByIdempotencyKey(key))?.status).toBe(
            'completed',
          );
          expect(await first.inbox.list({ userId: owner })).toHaveLength(1);
        });
        throw new TypeError(
          'Synthetic response loss after native inbox acceptance',
        );
      });
    if (interruptCleanup) {
      const interruption = new Error(
        'Synthetic stop before deferred queue cleanup',
      );
      await expect(
        f.interruptBeforeDeferredCleanup(
          () => first.provider.remindTasks(),
          interruption,
        ),
      ).rejects.toBe(interruption);
      expect(await pending()).toEqual(originalPending);
    } else {
      expect(await first.provider.remindTasks()).toBe(0);
      expect(await pending()).toEqual([]);
    }
    expect(loseResponse).toHaveBeenCalledExactlyOnceWith(
      kind,
      expect.objectContaining({ idempotencyKey: key, to: [owner] }),
    );
    await expect(loseResponse.mock.results[0]?.value).rejects.toThrow(
      'Synthetic response loss after native inbox acceptance',
    );
    const receipt = await first.manager.getByIdempotencyKey(key);
    expect(receipt).toMatchObject({
      status: 'completed',
      deliveries: [{ status: 'accepted', attemptCount: 1 }],
    });
    const inbox = await first.inbox.list({ userId: owner });
    expect(inbox).toMatchObject([
      { notificationId: receipt?.notificationId, sourceId: id },
    ]);

    // A separate deferred task still needs a first submission. Its original
    // participant has lost read access by the time the worker starts again.
    const revokedId = 'revoked-before-first-handoff';
    const revokedKey = `crm:task:${revokedId}:${dueAt}:${deputy}`;
    await f.task(revokedId);
    await deferNotice(f.query(), revokedId, dueAt, deputy);
    await first.authorization.permissionSets.update(deputy, {
      key: deputy,
      grants: [entityGrant('tasks', { view: { records: 'recordsIOwn' } })],
    });

    const recovered = await f.restart();
    const readReceipt = vi.spyOn(recovered.manager, 'getByIdempotencyKey');
    const submit = vi.spyOn(recovered.manager, 'notify');
    expect(await recovered.provider.remindTasks()).toBe(0);
    expect(await recovered.provider.remindTasks()).toBe(0);
    if (interruptCleanup) expect(readReceipt).toHaveBeenCalledWith(key);
    expect(submit).not.toHaveBeenCalled();
    expect(await pending()).toEqual([]);
    expect(await recovered.manager.getByIdempotencyKey(key)).toEqual(receipt);
    expect(
      await recovered.manager.getByIdempotencyKey(revokedKey),
    ).toBeUndefined();
    expect(await recovered.inbox.list({ userId: owner })).toEqual(inbox);
    expect(await recovered.inbox.list({ userId: deputy })).toEqual([]);
    expect(await dispatches()).toEqual([{ id: receipt?.notificationId }]);
  },
);

const ruleKey = 'office.r14.personal.4.1';
const otherRuleKey = ruleKey + '.abcdef123456';
const selectorKey = 'office.r14.default';
const rule = {
  Ereignis: 'Aufgabe fällig',
  Kanäle: 'In der App',
  Zeitzone: 'UTC',
  'Ruhezeit ab': '22:00',
  'Ruhezeit bis': '00:45',
};

async function usageFixture() {
  const f = await fixture();
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => vi.useRealTimers());
  vi.setSystemTime(new Date(date));
  for (const [key, value] of [
    [selectorKey, { profile: 'Personal' }],
    [ruleKey, rule],
    [otherRuleKey, { ...rule }],
    ['office.r14.personal.archive.4.1', { abcdef123456: '1' }],
  ] as const) {
    await f
      .query()
      .insertInto('userPreferences')
      .values({
        id: 'fixture:' + key,
        userId: owner,
        key,
        value: JSON.stringify(value),
        updatedAt: date,
      })
      .execute();
  }
  return {
    ...f,
    last: () => readPreferenceUsage(f.query(), owner, ruleKey),
    async change(key: string, value: unknown, updatedAt: string) {
      await f
        .query()
        .updateTable('userPreferences')
        .set({ value: JSON.stringify(value), updatedAt })
        .where('userId', '=', owner)
        .where('key', '=', key)
        .execute();
    },
  };
}

it('R22-W1.R records the in-app acceptance time for the exact applied revision and survives restart', async () => {
  const f = await usageFixture();
  const running = await f.start(true);
  await f.task('personal-use', {
    due: '2026-03-02T00:55:00.000Z',
    participants: [],
  });
  const handoff = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const deliver = running.inbox.deliver.bind(running.inbox);
  vi.spyOn(running.inbox, 'deliver').mockImplementationOnce(async (...args) => {
    handoff.resolve();
    await resume.promise;
    return deliver(...args);
  });
  const receiptKey = 'crm:task:personal-use:2026-03-02T00:55:00.000Z:' + owner;
  try {
    expect(
      await explainPersonalNotice(f.query(), owner, Date.now()),
    ).toMatchObject({
      decision: 'deliver',
      reason: 'allowed',
    });
    expect(await f.last()).toBeNull();
    expect(await running.provider.remindTasks()).toBe(1);
    await handoff.promise;
    expect(await f.last()).toBeNull();
    expect(await running.manager.getByIdempotencyKey(receiptKey)).toMatchObject(
      {
        summary: { accepted: 0 },
      },
    );
    vi.setSystemTime(new Date('2026-03-02T00:46:00.000Z'));
  } finally {
    resume.resolve();
  }
  await vi.waitFor(async () => {
    expect(await running.manager.getByIdempotencyKey(receiptKey)).toMatchObject(
      {
        summary: { accepted: 1 },
      },
    );
  });
  const result = await running.manager.getByIdempotencyKey(receiptKey);
  const deliveryId = result?.deliveries[0]?.id;
  if (!deliveryId) throw new Error('Expected the native in-app delivery');
  const attempts = await running.manager.store.listAttempts(deliveryId);
  const acceptedAt = attempts[0]?.finishedAt;
  expect(acceptedAt).toMatch(/^2026-03-02T00:46:/u);
  expect(await f.last()).toBe(acceptedAt);
  expect(await readPreferenceUsage(f.query(), owner, otherRuleKey)).toBeNull();
  expect(await readPreferenceUsage(f.query(), deputy, ruleKey)).toBeNull();
  const restarted = await f.restart();
  expect(await restarted.provider.remindTasks()).toBe(0);
  expect(await f.last()).toBe(acceptedAt);
  vi.setSystemTime(new Date('2026-03-02T00:48:00.000Z'));
  await f.task('personal-use-later', {
    due: '2026-03-02T01:00:00.000Z',
    participants: [],
  });
  expect(await restarted.provider.remindTasks()).toBe(1);
  await vi.waitFor(async () =>
    expect(await f.last()).toMatch(/^2026-03-02T00:48:/u),
  );
  const proofRows = await f
    .query()
    .selectFrom('officePreferenceUsage')
    .selectAll()
    .execute();
  expect(proofRows).toHaveLength(2);
  expect(JSON.stringify(proofRows)).not.toMatch(
    /test-owner|personal-use|Aufgabe|personal\.4\.1/u,
  );
  await f.change(ruleKey, rule, '2026-03-02T00:47:00.000Z');
  expect(await f.last()).toBeNull();
  await f.removeUsage();
  await expect(
    f.query().selectFrom('officePreferenceUsage').select('id').execute(),
  ).rejects.toThrow();
  expect(await f.last()).toBeNull();
});

it('R22-W1.R leaves no successful use for deferral, native failure, or a switch before acceptance', async () => {
  const f = await usageFixture();
  const running = await f.start(true);
  const original = '2026-03-02T00:42:00.000Z';
  vi.setSystemTime(new Date(original));
  await f.task('failure', {
    due: '2026-03-02T00:58:00.000Z',
    participants: [],
  });
  expect(await running.provider.remindTasks()).toBe(0);
  expect(await f.last()).toBeNull();
  vi.setSystemTime(new Date(date));
  vi.spyOn(running.inbox, 'deliver').mockRejectedValueOnce(
    new Error('Synthetic local inbox unavailable'),
  );
  expect(await running.provider.remindTasks()).toBe(1);
  await vi.waitFor(async () => {
    expect(
      await running.manager.getByIdempotencyKey(
        'crm:task:failure:2026-03-02T00:58:00.000Z:' + owner,
      ),
    ).toMatchObject({ status: 'failed' });
  });
  expect(await f.last()).toBeNull();

  const deliver = running.inbox.deliver.bind(running.inbox);
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.mocked(running.inbox.deliver).mockImplementationOnce(async (...args) => {
    entered.resolve();
    await resume.promise;
    return deliver(...args);
  });
  await f.task('switch', {
    due: '2026-03-02T00:56:00.000Z',
    participants: [],
  });
  try {
    expect(await running.provider.remindTasks()).toBe(1);
    await entered.promise;
    await f.change(
      selectorKey,
      { profile: 'Other' },
      '2026-03-02T00:46:00.000Z',
    );
    await f.change(
      selectorKey,
      { profile: 'Personal' },
      '2026-03-02T00:47:00.000Z',
    );
  } finally {
    resume.resolve();
  }
  await vi.waitFor(async () => {
    expect(
      await running.manager.getByIdempotencyKey(
        'crm:task:switch:2026-03-02T00:56:00.000Z:' + owner,
      ),
    ).toMatchObject({ status: 'completed' });
  });
  expect(await f.last()).toBeNull();
});

it('R22-W1.R ignores quiet tests and discards a pending proof after the recipient grant is revoked', async () => {
  const f = await usageFixture();
  const running = await f.start(true);
  const due = '2026-03-02T00:56:00.000Z';
  await f.task('revoke-usage', { due, participants: [] });
  const key = 'crm:task:revoke-usage:' + due + ':' + owner;
  expect(
    await running.service.quietly(() => running.provider.remindTasks()),
  ).toBe(0);
  expect(await running.manager.getByIdempotencyKey(key)).toBeUndefined();
  expect(await f.last()).toBeNull();

  const deliver = running.inbox.deliver.bind(running.inbox);
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.spyOn(running.inbox, 'deliver').mockImplementationOnce(async (...args) => {
    entered.resolve();
    await resume.promise;
    return deliver(...args);
  });
  try {
    expect(await running.provider.remindTasks()).toBe(1);
    await entered.promise;
    await running.authorization.permissionSets.update(owner, {
      key: owner,
      grants: [],
    });
  } finally {
    resume.resolve();
  }
  await vi.waitFor(async () => {
    expect(await running.manager.getByIdempotencyKey(key)).toMatchObject({
      status: 'completed',
    });
  });
  expect(await f.last()).toBeNull();
  await running.authorization.permissionSets.update(owner, {
    key: owner,
    grants: [entityGrant('tasks', { view: { records: 'allRecords' } })],
  });
  expect(await f.last()).toBeNull();
});

it('R22-W1.R does not attribute a deduplicated reminder to either of two racing rule revisions', async () => {
  const f = await usageFixture();
  const running = await f.start(true);
  const due = '2026-03-02T00:56:00.000Z';
  await f.task('competing-revisions', { due, participants: [] });
  const task = await f
    .query()
    .selectFrom('crmTasks')
    .selectAll()
    .where('id', '=', 'competing-revisions')
    .executeTakeFirstOrThrow();
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const notify = running.manager.notify.bind(running.manager);
  vi.spyOn(running.manager, 'notify').mockImplementationOnce(
    async (...args) => {
      entered.resolve();
      await resume.promise;
      return notify(...args);
    },
  );
  const original = running.service.remindTask(task, owner);
  try {
    await Promise.race([
      entered.promise,
      original.then(() => {
        throw new Error('Expected the first handoff');
      }),
    ]);
    await f.change(ruleKey, rule, '2026-03-02T00:46:00.000Z');
    expect(await running.service.remindTask(task, owner)).toBe(true);
  } finally {
    resume.resolve();
    await original;
  }
  await vi.waitFor(async () => {
    expect(
      await running.manager.getByIdempotencyKey(
        'crm:task:competing-revisions:' + due + ':' + owner,
      ),
    ).toMatchObject({ status: 'completed', summary: { accepted: 1 } });
  });
  expect(await running.inbox.list({ userId: owner })).toHaveLength(1);
  expect(await f.last()).toBeNull();
});
