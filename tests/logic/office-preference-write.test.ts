// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import {
  userManagementServiceToken,
  userPreferencesServiceToken,
} from '@nocobase/app-plugin-users/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { Hono } from 'hono';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerOfficePreferenceWriteRoutes } from '../../server/routes/office-preference-write.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const origin = 'http://localhost';
const nextOperation = () => Date.now() + '.' + randomUUID();
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: {
    env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' },
  },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret:
        'isolated-office-preference-secret-at-least-thirty-two-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    ai: { llmServices: {} },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: '127.0.0.1',
          port: 1,
          secure: true,
          auth: { user: 'unused@example.test', pass: 'unused' },
          from: 'unused@example.test',
        },
      },
    },
  },
});

test('writes Office preferences once against a matching base with live cookie and settings rights', async ({
  testApp,
}) => {
  const app = testApp.application;
  const router = new Hono<CrmEnv>().onError(crmErrorHandler);
  registerOfficePreferenceWriteRoutes(app, router);
  const users = app.container.resolve(userManagementServiceToken);
  const preferences = app.container.resolve(userPreferencesServiceToken);
  const permissions = app.container.resolve(authorizationToken).permissionSets;
  async function person(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'Local-fixture-Office-Preference-31!',
    };
    await users.create({
      name,
      ...credentials,
      roleScopes: { app: ['member'] },
    });
    return { credentials, session: await signIn(testApp, credentials) };
  }
  const first = await person('preference-owner');
  const owner = first.session;
  const second = await signIn(testApp, first.credentials);
  const other = (await person('preference-neighbor')).session;
  expect(owner.cookie).not.toBe(second.cookie);
  const profile = randomUUID();
  const personal = 'office.r14.personal';
  const sender = 'office.r14.' + profile + '.3.0';
  const managed = 'office.r14.' + profile + '.4.1.012345abcdef';
  const write = (
    session: TestSession | null,
    body: unknown,
    key: string | null = nextOperation(),
  ) =>
    router.request(origin + '/officePreferences/write', {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(session && { Cookie: session.cookie }),
        ...(key && { 'Idempotency-Key': key }),
      },
      body: JSON.stringify(body),
    });
  const put = (
    session: TestSession,
    key: string,
    expected: Record<string, string> | null,
    value: Record<string, string>,
    operation?: string | null,
  ) =>
    write(
      session,
      { expectedUserId: session.user.id, key, expected, value },
      operation,
    );
  async function reason(response: Response, status: number, code: string) {
    const body: unknown = await response.json();
    expect({ status: response.status, body }).toMatchObject({
      status,
      body: { error: { reason: code } },
    });
  }
  async function saved(response: Response, key: string, replayed = false) {
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 200,
      body: { data: { key, saved: true } },
    });
    expect(response.headers.get('Idempotency-Replayed')).toBe(String(replayed));
  }
  const anonymous = await write(null, {});
  expect(anonymous.status).toBe(401);
  expect(anonymous.headers.get('Cache-Control')).toBe('private, no-store');
  await reason(
    await put(owner, personal, null, {}, null),
    400,
    'OPERATION_KEY_REQUIRED',
  );
  await reason(
    await write(other, {
      expectedUserId: owner.user.id,
      key: personal,
      expected: null,
      value: {},
    }),
    409,
    'USER_PREFERENCE_IDENTITY_CHANGED',
  );
  expect(await preferences.get(other.user.id, personal)).toBeUndefined();
  expect(
    (await put(owner, sender + '\n', null, { Sprache: 'Deutsch' })).status,
  ).toBe(403);
  await reason(
    await put(owner, sender, null, { Signatur: 'é'.repeat(2200) }),
    400,
    'INVALID_PREFERENCE_VALUE',
  );
  await saved(await put(owner, sender, null, { Sprache: 'Deutsch' }), sender);
  await saved(
    await put(owner, 'office.r14.personal.3.0', null, { Sprache: 'Englisch' }),
    'office.r14.personal.3.0',
  );
  expect((await put(owner, managed, null, {})).status).toBe(403);

  const base = { Sprache: 'Deutsch', Farbschema: 'Hell' };
  const creation = ['Nacht', 'Tag'].map((Farbschema) => ({
    ...base,
    Farbschema,
  }));
  const creations = await Promise.all(
    creation.map((value, index) =>
      put(index ? second : owner, personal, null, value),
    ),
  );
  expect(creations.map(({ status }) => status).sort()).toEqual([200, 409]);
  const created =
    creation[creations.findIndex(({ status }) => status === 200)]!;
  expect(await preferences.get(owner.user.id, personal)).toEqual(created);

  const changes = ['Englisch', 'Französisch'].map((Sprache) => ({
    ...created,
    Sprache,
  }));
  const operations = changes.map(() => nextOperation());
  const attempts = await Promise.all(
    changes.map((value, index) =>
      put(
        index ? second : owner,
        personal,
        { Farbschema: created.Farbschema, Sprache: created.Sprache },
        value,
        operations[index],
      ),
    ),
  );
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
  const winner = attempts.findIndex(({ status }) => status === 200);
  const loser = 1 - winner;
  await saved(attempts[winner]!, personal);
  await reason(attempts[loser]!, 409, 'OFFICE_PREFERENCE_CONFLICT');
  expect(await preferences.get(owner.user.id, personal)).toEqual(
    changes[winner],
  );
  await saved(await put(second, personal, changes[winner]!, base), personal);
  await saved(
    await put(second, personal, created, changes[winner]!, operations[winner]),
    personal,
    true,
  );
  await reason(
    await put(
      second,
      personal,
      created,
      { Sprache: 'Deutsch' },
      operations[winner],
    ),
    409,
    'OPERATION_CONFLICT',
  );
  expect(await preferences.get(owner.user.id, personal)).toEqual(base);

  const settings = {
    resource: { type: 'settings', id: 'crm' },
    actions: [{ action: 'manage' }],
  };
  const crm = {
    resource: { type: 'crm', id: 'settings' },
    actions: [{ action: 'manage' }],
  };
  await permissions.create({
    key: 'office-preference-manager',
    title: 'Synthetic manager',
    grants: [crm],
  });
  await permissions.assign({
    permissionSet: 'office-preference-manager',
    subject: { type: 'user', id: owner.user.id },
  });
  expect((await put(owner, managed, null, {})).status).toBe(403);
  await permissions.update('office-preference-manager', {
    key: 'office-preference-manager',
    grants: [crm, settings],
  });
  const managedOperation = nextOperation();
  await saved(
    await put(owner, managed, null, { Kanäle: 'In der App' }, managedOperation),
    managed,
  );
  for (const suffix of ['archive.4.1', 'knowledge', 'preview']) {
    const key = 'office.r14.' + profile + '.' + suffix;
    await saved(await put(owner, key, null, {}), key);
  }
  for (const suffix of [
    '1.0',
    '1.0.012345abcdef',
    'archive.1.0',
    '3.2',
    'archive.3.0.012345abcdef',
  ]) {
    const key = 'office.r14.' + profile + '.' + suffix;
    await preferences.set(owner.user.id, key, {
      Name: 'Synthetic existing value',
    });
    expect(
      (await put(owner, key, { Name: 'Synthetic existing value' }, {})).status,
    ).toBe(403);
    expect(await preferences.get(owner.user.id, key)).toEqual({
      Name: 'Synthetic existing value',
    });
  }
  await permissions.update('office-preference-manager', {
    key: 'office-preference-manager',
    grants: [settings],
  });
  expect(
    (
      await put(
        owner,
        managed,
        null,
        { Kanäle: 'In der App' },
        managedOperation,
      )
    ).status,
  ).toBe(403);

  await testApp.database
    .query()
    .updateTable('session')
    .set({ expiresAt: new Date(0) })
    .where('userId', '=', owner.user.id)
    .execute();
  const expired = await put(owner, personal, base, { Sprache: 'Französisch' });
  expect(expired.status).toBe(401);
  expect(expired.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await preferences.get(owner.user.id, personal)).toEqual(base);
}, 25_000);
