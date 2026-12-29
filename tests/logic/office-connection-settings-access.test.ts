// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import scheduler from '@nocobase/app-plugin-scheduler/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const worker = scheduler.serviceProviders.find(
  (provider) => provider.name === 'SchedulerProvider',
);
if (!worker?.prototype.start)
  throw new Error('Registered scheduler provider missing');

const imap = {
  type: 'imap-smtp',
  imap: { host: 'imap.example.test', port: 993, secure: true },
  smtp: { host: 'smtp.example.test', port: 465, secure: true },
};

const test = createAppTest({
  createServer: createStandaloneServer,
  scope: 'test',
  server: {
    env: { APP_SAMPLE_DATA: 'false', OFFICE_SAMPLE_ROUND: '0' },
  },
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost', sampleData: false },
    auth: {
      secret: 'isolated-access-fixture-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    mail: {
      providers: {
        'fixture-selectable': imap,
        'fixture-disabled': { ...imap, enabled: false },
      },
    },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

const paths = {
  schedules: '/scheduler/schedules',
  mailSettings: '/mail/settings/overview',
  mailAccounts: '/mail/accounts',
  mailProviders: '/mail/providers',
  personalKeys: '/apiKeys',
  systemKeys: '/systemApiKeys',
};
const requestOrigin = { Origin: 'http://localhost' };

test.beforeEach(({ onTestFinished }) => {
  // Retain the registered scheduler service, permission middleware and routes.
  // Empty isolated storage is read without syncing definitions or starting jobs.
  const start = vi
    .spyOn(worker.prototype, 'start')
    .mockResolvedValue(undefined);
  onTestFinished(() => start.mockRestore());
});

test('enforces separate native schedule, Mail and API key access on the signed-in person', async ({
  testApp,
  request,
}) => {
  for (const path of Object.values(paths))
    expect((await request(path)).status).toBe(401);

  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'office-connections@example.test',
    password: 'Local-fixture-connection-Access-31!',
  };
  const creation = await admin.fetch('/users', {
    method: 'POST',
    headers: {
      ...requestOrigin,
      'content-type': 'application/json',
      'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
    },
    body: JSON.stringify({
      ...credentials,
      name: 'Synthetic connection reviewer',
    }),
  });
  expect(creation.status).toBe(201);
  const { data: person } = (await creation.json()) as { data: { id: string } };
  const restricted = await signIn(testApp, credentials);
  for (const path of [
    paths.schedules,
    paths.mailSettings,
    paths.mailAccounts,
    paths.mailProviders,
    paths.systemKeys,
  ])
    expect((await restricted.fetch(path)).status).toBe(403);
  const initialKeys = await restricted.fetch(paths.personalKeys);
  expect(initialKeys.status).toBe(200);
  expect(await initialKeys.json()).toMatchObject({
    data: [],
    meta: { total: 0, mayCreate: false },
  });

  const authz = testApp.application.container.resolve(authorizationToken);
  const scheduleRead = {
    resource: { type: 'settings', id: 'scheduler.schedules' },
    actions: [{ action: 'read' }],
  };
  const mailWorkspace = {
    resource: { type: 'page', id: 'mail.workspace' },
    actions: [{ action: 'access' }],
  };
  const key = 'fixture-connection-reader';
  const permissionSet = {
    key,
    title: 'Synthetic connection reader',
    grants: [scheduleRead, mailWorkspace],
  };
  await authz.permissionSets.create(permissionSet);
  await authz.permissionSets.assign({
    permissionSet: key,
    subject: { type: 'user', id: person.id },
  });
  const reader = await signIn(testApp, credentials);
  const schedules = await reader.fetch(paths.schedules);
  expect(schedules.status).toBe(200);
  expect(await schedules.json()).toMatchObject({
    data: [],
    meta: { total: 0 },
  });
  expect(
    (
      await reader.fetch(paths.schedules + '/fixture/disable', {
        method: 'POST',
        headers: requestOrigin,
      })
    ).status,
  ).toBe(403);
  expect((await reader.fetch(paths.mailSettings)).status).toBe(403);
  expect((await reader.fetch(paths.systemKeys)).status).toBe(403);

  const accounts = await reader.fetch(paths.mailAccounts);
  expect(accounts.status).toBe(200);
  expect(await accounts.json()).toMatchObject({ data: [] });
  const providers = await reader.fetch(paths.mailProviders);
  expect(providers.status).toBe(200);
  const { data } = (await providers.json()) as { data: { name: string }[] };
  expect(data.map(({ name }) => name)).toContain('fixture-selectable');
  expect(data.map(({ name }) => name)).not.toContain('fixture-disabled');
  expect((await admin.fetch(paths.mailSettings)).status).toBe(200);
  expect((await admin.fetch(paths.systemKeys)).status).toBe(200);

  await authz.permissionSets.update(key, {
    ...permissionSet,
    grants: [mailWorkspace],
  });
  expect((await reader.fetch(paths.schedules)).status).toBe(403);
  expect((await reader.fetch(paths.mailAccounts)).status).toBe(200);

  await authz.permissionSets.update(key, { ...permissionSet, grants: [] });
  expect((await reader.fetch(paths.mailAccounts)).status).toBe(403);
  expect((await reader.fetch(paths.mailProviders)).status).toBe(403);
  const personalKeys = await reader.fetch(paths.personalKeys);
  expect(personalKeys.status).toBe(200);
  expect(await personalKeys.json()).toMatchObject({
    data: [],
    meta: { total: 0, mayCreate: false },
  });
});
