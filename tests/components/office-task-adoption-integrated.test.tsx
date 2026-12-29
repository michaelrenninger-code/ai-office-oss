import '@testing-library/jest-dom/vitest';
import { renderWithApp } from '@nocobase/app-testing/client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { createAppAuthorization } from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { ServiceContainer } from '@nocobase/service-provider';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Hono } from 'hono';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  type CrmRecord,
  type Metadata,
} from '../../client/components/crm/api.js';
import deDE from '../../client/locales/de-DE.js';
import { TaskAdoption } from '../../client/components/crm/task-adoption.js';
import tasks from '../../database/main/migrations/202610080001_crm_tasks.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import {
  crmActor,
  registerCrmResources,
} from '../../server/providers/crm/authorization.js';
import CrmProvider, { crmToken } from '../../server/providers/crm/index.js';
import { registerAdoptionRoutes } from '../../server/providers/crm/office-adoption-routes.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import { entityGrant } from '../../server/providers/crm/resources.js';
import { CrmError } from '../../server/providers/crm/schema.js';
import { CrmService } from '../../server/providers/crm/service.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';

const owner = 'synthetic-owner';
const successor = 'synthetic-successor';
const role = 'adoption-owner';
const taskId = 'hv15-synthetic';
const taskName = 'Synthetische Altaufgabe';
const beforeSwitch = '2026-10-25T00:30:00.000Z';
const afterSwitch = '2026-10-25T01:30:00.000Z';
const awake = '2026-10-25T02:31:00.000Z';
const dueAt = '2026-10-25T02:15:00.000Z';
const nextDue = '2026-10-26T02:15:00.000Z';
const openLabel = 'Erinnerungen prüfen';
const approveLabel = 'Übernehmen und Erinnerungen aktivieren';
const revokeLabel = 'Übernahme widerrufen';
const inactiveLabel = 'Erinnerungen sind deaktiviert.';
const activeLabel = 'Erinnerungen sind aktiviert.';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'office-task-adoption-'));
  const filename = join(directory, 'office.sqlite');
  const database = () =>
    createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename }) },
      metadataStore: new InMemoryCollectionMetadataStore(),
    });
  let db = database();
  onTestFinished(async () => {
    try {
      await db.destroy();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  await db.connect();
  const builder = db.builder();
  let q = db.query();
  await builder.createCollection('user', (c) => {
    c.string('id');
    c.primary('id');
    c.datetimeTz('disabledAt').nullable();
    c.datetimeTz('deletedAt').nullable();
  });
  await q
    .insertInto('user')
    .values([{ id: owner }, { id: successor }])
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
  await tasks.up({ builder, query: q } as never);
  for (const migration of [ledger, evidenceMigration])
    await migration.up({ builder } as never);
  await builder.createCollection('crmSettings', (c) => {
    c.string('id');
    c.json('value');
  });
  await builder.createCollection('userPreferences', (c) => {
    c.string('userId');
    c.string('key');
    c.json('value');
  });
  await q
    .insertInto('crmSettings')
    .values({
      id: 'business',
      value: JSON.stringify({
        notifyTaskReminders: true,
        taskReminderMinutes: 120,
        timeZone: 'Europe/Berlin',
      }),
    })
    .execute();
  for (const userId of [owner, successor]) {
    const rule = {
      Ereignis: 'Aufgabe fällig',
      Kanäle: 'In der App',
      Zeitzone: 'Europe/Berlin',
    };
    await q
      .insertInto('userPreferences')
      .values([
        {
          userId,
          key: 'office.r14.default',
          value: JSON.stringify({ profile: 'fixture' }),
        },
        {
          userId,
          key: 'office.r14.fixture.4.1',
          value: JSON.stringify({
            ...rule,
            'Ruhezeit ab': '22:00',
            'Ruhezeit bis': '02:45',
          }),
        },
        {
          userId,
          key: 'office.r14.fixture.4.1.aaaaaaaaaaaa',
          value: JSON.stringify({
            ...rule,
            'Ruhezeit ab': '02:30',
            'Ruhezeit bis': '03:30',
          }),
        },
      ])
      .execute();
  }
  await q
    .insertInto('crmTasks')
    .values({
      id: taskId,
      name: taskName,
      ownerId: owner,
      createdById: owner,
      dueAt,
      createdAt: beforeSwitch,
      updatedAt: beforeSwitch,
      status: 'open',
      internalParticipants: JSON.stringify([successor]),
    })
    .execute();
  const createAuthorization = () => {
    const current = createAppAuthorization({ connection: db.connection() });
    registerCrmResources(current);
    return current;
  };
  let authorization = createAuthorization();
  const view = { records: 'allRecords' } as const;
  const readOnly = entityGrant('tasks', { view });
  const editable = entityGrant('tasks', {
    view,
    edit: { records: 'recordsIOwn' },
  });
  for (const key of [role, 'adoption-successor'])
    await authorization.permissionSets.create({
      key,
      title: key,
      grants: [editable],
    });
  for (const [id, permissionSet] of [
    [owner, role],
    [successor, 'adoption-successor'],
  ] as const)
    await authorization.permissionSets.assign({
      permissionSet,
      subject: { type: 'user', id },
    });
  const actor = (id: string) => crmActor(authorization, { id });
  const delivered = new Set<string>();
  const sink = vi.fn(async ({ key }: { key: string }) => {
    if (delivered.has(key)) return false;
    delivered.add(key);
    return true;
  });
  const boot = () => {
    const service = new CrmService(db, authorization);
    service.deliver = sink;
    const container = new ServiceContainer();
    container.instance(crmToken, service);
    const app = { container } as Application;
    const router = new Hono<CrmEnv>();
    router.onError(crmErrorHandler);
    // Only session establishment is simulated. The CRM actor resolves live
    // permission sets and the real adoption routes commit to SQLite.
    router.use('/tasks/*', async (c, next) => {
      const id = c.req.header('X-Synthetic-Session');
      if (id !== owner && id !== successor)
        throw new CrmError('unauthorized', 401);
      c.set('actor', actor(id));
      c.set('auth', {
        user: { id },
        session: { token: 'fixture' },
      } as CrmEnv['Variables']['auth']);
      await next();
    });
    registerAdoptionRoutes(app, router);
    return { router, service, provider: new CrmProvider(app) };
  };
  return {
    actor,
    boot,
    async restart() {
      await db.destroy();
      db = database();
      await db.connect();
      q = db.query();
      authorization = createAuthorization();
      return boot();
    },
    async contendOnNextDecision() {
      const current = await q
        .selectFrom('officeEditorLedger')
        .selectAll()
        .where('kind', '=', 'active')
        .executeTakeFirstOrThrow();
      // Reproduce a writer hitting the revision already committed by its
      // competitor. SQLite supplies the real primary-key constraint error.
      const collision = vi.fn(async () => {
        await q.insertInto('officeEditorLedger').values(current).execute();
        throw new Error('Expected the ledger revision to collide');
      });
      const transaction = vi.spyOn(db, 'transaction');
      transaction.mockImplementationOnce(collision);
      return { collision, restore: () => transaction.mockRestore() };
    },
    delivered,
    sink,
    pending: () => q.selectFrom('officeEvidenceEvents').select('id').execute(),
    activeCount: async () =>
      (
        await q
          .selectFrom('officeEditorLedger')
          .select('kind')
          .where('kind', '=', 'active')
          .execute()
      ).length,
    ownerCanEdit: (enabled: boolean) =>
      authorization.permissionSets.update(role, {
        key: role,
        grants: [enabled ? editable : readOnly],
      }),
    reassign: () =>
      q
        .updateTable('crmTasks')
        .set({
          ownerId: successor,
          dueAt: nextDue,
          updatedAt: awake,
        })
        .where('id', '=', taskId)
        .execute(),
  };
}

it('renders individual adoption and rereads it through the real routes, with quiet-time restart, permission changes and withdrawal', async () => {
  const f = await fixture();
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.setSystemTime(new Date(beforeSwitch));
  let backend = f.boot();
  let session = owner;
  let loseResponse = true;
  let stalePreview = true;
  const confirmations: { key: string | null; body: string }[] = [];
  const responses: number[] = [];
  let concurrentReceipts: unknown;
  const user = userEvent.setup();
  const widget = (task: CrmRecord, canEdit = true) => (
    <TaskAdoption
      task={task}
      meta={
        {
          userId: session,
          settings: { timeZone: 'Europe/Berlin' },
          permissions: {
            tasks: {
              read: { fields: '*' },
              update: canEdit && { fields: ['dueAt'] },
            },
          },
        } as unknown as Metadata
      }
    />
  );
  const read = () => backend.service.get(f.actor(session), 'tasks', taskId);
  const original = await read();
  const rendered = await renderWithApp(widget(original), {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    namespace: 'crm',
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          subscribe: () => () => undefined,
          get: () => ({ data: { user: { id: session } } }),
        },
      });
    },
    async fetch(request) {
      const path = new URL(request.url).pathname.replace(/^.*\/api\//, '/');
      const headers = new Headers(request.headers);
      headers.set('X-Synthetic-Session', session);
      const body = await request.text();
      const send = () =>
        backend.router.request(path, { method: request.method, headers, body });
      if (path === '/tasks/adoptionPreview' && stalePreview) {
        stalePreview = false;
        const response = await send();
        const { data } = await response.json();
        return Response.json({ data: { ...data, dueAt: nextDue } });
      }
      if (path === '/tasks/adoption') {
        confirmations.push({ key: headers.get('Idempotency-Key'), body });
        if (loseResponse) {
          loseResponse = false;
          const results = await Promise.all([send(), send()]);
          responses.push(...results.map(({ status }) => status));
          concurrentReceipts = await Promise.all(
            results.map((result) => result.json()),
          );
          backend = await f.restart();
          throw new TypeError('Synthetic response interruption after commit');
        }
        const response = await send();
        responses.push(response.status);
        return response;
      }
      return send();
    },
  });
  const open = () =>
    user.click(screen.getByRole('button', { name: openLabel }));
  const click = async (name: string) =>
    user.click(await screen.findByRole('button', { name }));
  const close = async () => {
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: openLabel })).toHaveFocus());
  };

  expect(await backend.provider.remindTasks()).toBe(0);
  expect(await f.pending()).toEqual([]);
  await open();
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('button', { name: approveLabel })).toBeNull();
  await close();
  await open();
  expect(await screen.findByText(inactiveLabel)).toBeVisible();
  expect(screen.getByText(taskName)).toBeVisible();
  expect(confirmations).toEqual([]);
  expect(await f.activeCount()).toBe(0);
  await click(approveLabel);
  expect(await screen.findByRole('alert')).toBeVisible();
  const contention = await f.contendOnNextDecision();
  try {
    await click(approveLabel);
    expect(await screen.findByText(activeLabel)).toBeVisible();
    await waitFor(() => expect(screen.getByText(activeLabel)).toHaveFocus());
    expect(contention.collision).toHaveBeenCalledOnce();
  } finally {
    contention.restore();
  }
  expect(confirmations).toHaveLength(2);
  expect(responses).toEqual([200, 200, 200]);
  const adopted = { data: { taskId, ownerId: owner, dueAt, active: true } };
  expect(concurrentReceipts).toMatchObject([adopted, adopted]);
  expect(confirmations[0]?.key).toMatch(/^\d{13}\./);
  expect(confirmations[0]).toEqual(confirmations[1]);
  expect(await f.activeCount()).toBe(1);
  expect(await read()).toEqual(original);

  await close();
  await open();
  expect(
    await screen.findByRole('button', { name: revokeLabel }),
  ).toBeVisible();
  expect(await backend.provider.remindTasks()).toBe(0);
  const deferred = await f.pending();
  expect(deferred).toHaveLength(1);
  vi.setSystemTime(new Date(afterSwitch));
  expect(await backend.provider.remindTasks()).toBe(0);
  expect(await f.pending()).toEqual(deferred);
  expect(f.sink).not.toHaveBeenCalled();
  vi.setSystemTime(new Date(awake));
  backend = await f.restart();
  expect(await backend.provider.remindTasks()).toBe(1);
  expect(await backend.provider.remindTasks()).toBe(0);
  expect(await f.pending()).toEqual([]);
  expect([...f.delivered]).toEqual([`task:${taskId}:${dueAt}:${owner}`]);

  await close();
  await open();
  expect(
    await screen.findByRole('button', { name: revokeLabel }),
  ).toBeVisible();
  await f.ownerCanEdit(false);
  await click(revokeLabel);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(taskName)).toBeNull();
  expect(screen.queryByRole('button', { name: revokeLabel })).toBeNull();
  expect(responses.at(-1)).toBe(403);
  rendered.rerender(widget(await read(), false));
  expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  await f.ownerCanEdit(true);

  await f.reassign();
  rendered.rerender(widget(await read()));
  expect(screen.queryByRole('button', { name: openLabel })).toBeNull();
  session = successor;
  vi.setSystemTime(new Date('2026-10-26T01:30:00.000Z'));
  rendered.rerender(widget(await read()));
  await open();
  expect(await screen.findByText(inactiveLabel)).toBeVisible();
  expect(screen.queryByRole('button', { name: revokeLabel })).toBeNull();
  expect(await backend.provider.remindTasks()).toBe(0);
  expect(await f.pending()).toEqual([]);
  await click(approveLabel);
  expect(await screen.findByText(activeLabel)).toBeVisible();
  expect(await backend.provider.remindTasks()).toBe(0);
  expect(await f.pending()).toHaveLength(1);
  await close();
  await open();
  await click(revokeLabel);
  expect(await screen.findByText(inactiveLabel)).toBeVisible();
  await close();
  await open();
  expect(
    await screen.findByRole('button', { name: approveLabel }),
  ).toBeVisible();
  vi.setSystemTime(new Date('2026-10-26T02:31:00.000Z'));
  backend = await f.restart();
  expect(await backend.provider.remindTasks()).toBe(0);
  expect(await f.pending()).toEqual([]);
  expect(f.sink).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ recipientId: owner, recordId: taskId }),
  );
});
