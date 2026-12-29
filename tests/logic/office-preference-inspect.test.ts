// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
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
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const origin = 'http://localhost';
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
        'isolated-office-preference-inspect-secret-at-least-32-characters',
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

function path(expectedUserId: string, key: string) {
  return (
    '/officePreferences/inspect?' + new URLSearchParams({ expectedUserId, key })
  );
}

test('reads only stored Office preference times for the current authorized person', async ({
  testApp,
  request,
}) => {
  const { container } = testApp.application;
  const users = container.resolve(userManagementServiceToken);
  const preferences = container.resolve(userPreferencesServiceToken);
  const permissions = container.resolve(authorizationToken).permissionSets;
  async function person(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'Local-fixture-Office-Inspect-31!',
    };
    await users.create({
      name,
      ...credentials,
      roleScopes: { app: ['member'] },
    });
    return signIn(testApp, credentials);
  }
  const owner = await person('preference-inspector');
  const other = await person('preference-inspector-neighbor');
  const profile = 'office.r14.' + randomUUID();
  const personal = 'office.r14.personal';
  const sender = profile + '.3.0';
  const agent = profile + '.1.0.012345abcdef';
  const managed = profile + '.4.0';
  const q = testApp.database.query();
  const stamp = new Date('2026-10-25T02:25:00.123+02:00');
  const privateValue = { Secret: 'synthetic-only-private-payload' };
  const seed = async (session: TestSession, key: string, at: Date) => {
    await preferences.set(session.user.id, key, privateValue);
    await q
      .updateTable('userPreferences')
      .set({ updatedAt: at })
      .where('userId', '=', session.user.id)
      .where('key', '=', key)
      .execute();
  };
  for (const key of [personal, sender, agent, managed, 'unrelated.synthetic']) {
    await seed(owner, key, stamp);
  }
  await seed(other, personal, new Date('2026-10-25T02:25:00.123+01:00'));
  const inspect = (session: TestSession, key: string) =>
    session.fetch(path(session.user.id, key));
  async function result(
    response: Response,
    key: string,
    updatedAt: string | null,
  ) {
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 200,
      body: { data: { key, updatedAt, usedAt: null } },
    });
  }

  const anonymous = await request(path(owner.user.id, personal));
  expect(anonymous.status).toBe(401);
  expect(anonymous.headers.get('Cache-Control')).toBe('private, no-store');
  const foreign = await other.fetch(path(owner.user.id, personal));
  expect(foreign.status).toBe(409);
  expect(foreign.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await foreign.json()).toMatchObject({
    error: { reason: 'USER_PREFERENCE_IDENTITY_CHANGED' },
  });
  await result(
    await inspect(owner, personal),
    personal,
    '2026-10-25T00:25:00.123Z',
  );
  await result(
    await inspect(other, personal),
    personal,
    '2026-10-25T01:25:00.123Z',
  );
  await result(await inspect(owner, sender), sender, stamp.toISOString());
  await result(await inspect(other, sender), sender, null);
  await result(
    await inspect(owner, 'office.r14.personal.3.0'),
    'office.r14.personal.3.0',
    null,
  );
  for (const key of [agent, managed, 'unrelated.synthetic', personal + '\n']) {
    const denied = await inspect(owner, key);
    expect(denied.status).toBe(403);
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store');
  }

  const setKey = 'office-preference-inspector';
  const settings = {
    resource: { type: 'settings', id: 'crm' },
    actions: [{ action: 'manage' }],
  };
  const crm = {
    resource: { type: 'crm', id: 'settings' },
    actions: [{ action: 'manage' }],
  };
  await permissions.create({
    key: setKey,
    title: 'Synthetic settings inspector',
    grants: [crm],
  });
  await permissions.assign({
    permissionSet: setKey,
    subject: { type: 'user', id: owner.user.id },
  });
  expect((await inspect(owner, agent)).status).toBe(403);
  expect((await inspect(owner, managed)).status).toBe(403);
  await permissions.update(setKey, { key: setKey, grants: [crm, settings] });
  await result(await inspect(owner, agent), agent, stamp.toISOString());
  await result(await inspect(owner, managed), managed, stamp.toISOString());
  await result(
    await inspect(owner, 'office.r14.default'),
    'office.r14.default',
    null,
  );
  expect((await inspect(owner, profile + '.archive.1.0')).status).toBe(403);
  expect((await inspect(owner, 'unrelated.synthetic')).status).toBe(403);
  await permissions.update(setKey, { key: setKey, grants: [settings] });
  expect((await inspect(owner, agent)).status).toBe(403);
  await result(await inspect(owner, personal), personal, stamp.toISOString());

  const auth = container.resolve(authenticationToken);
  const session = await auth.getSession(new Headers({ cookie: owner.cookie }), {
    disableCookieCache: true,
    disableRefresh: true,
  });
  if (!session) throw new Error('Expected the original personal session');
  // Authentication uses its native session store. Advance the clock past the
  // actual expiry instead of changing only the database copy of the session.
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(session.session.expiresAt).getTime() + 1);
    const expired = await inspect(owner, personal);
    expect(expired.status).toBe(401);
    expect(expired.headers.get('Cache-Control')).toBe('private, no-store');
  } finally {
    vi.useRealTimers();
  }
  expect(await preferences.get(owner.user.id, personal)).toEqual(privateValue);
}, 25_000);

test('W1.R rechecks a stale case review inside the HTTP receipt and keeps the original setting', async ({
  testApp,
}) => {
  const user = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const preferences = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const key = 'office.r14.' + randomUUID() + '.5.0';
  const original = { 'Rolle der Testperson': 'Leser' };
  const changed = { 'Rolle der Testperson': 'Team' };
  await preferences.set(user.user.id, key, original);
  const inspect = await user.fetch(path(user.user.id, key));
  expect(inspect.status).toBe(200);
  const { data } = await inspect.json();
  expect(data.impact).toEqual({
    coverage: 'unknown',
    items: [],
    stamp: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
  const write = (reviewedImpact: string) =>
    user.fetch('/officePreferences/write', {
      method: 'POST',
      headers: {
        origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify({
        expectedUserId: user.user.id,
        key,
        expected: original,
        value: changed,
        reviewedImpact,
      }),
    });
  const refused = await write('0'.repeat(64));
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({
    error: { reason: 'OFFICE_PREFERENCE_IMPACT_CHANGED' },
  });
  expect(await preferences.get(user.user.id, key)).toEqual(original);
  expect((await write(data.impact.stamp)).status).toBe(200);
  expect(await preferences.get(user.user.id, key)).toEqual(changed);
});

test('W1.R explains only the selected reminder rule and never counts inspection as delivery', async ({
  testApp,
}) => {
  const user = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const profile = randomUUID(),
    key = 'office.r14.' + profile + '.4.1';
  const rule = {
    Ereignis: 'Aufgabe fällig',
    Kanäle: 'In der App',
    Zeitzone: 'UTC',
    'Ruhezeit ab': '22:00',
    'Ruhezeit bis': '06:00',
  };
  async function state() {
    const response = await user.fetch(path(user.user.id, key));
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.usedAt).toBeNull();
    expect(Object.keys(data).sort()).toEqual([
      'key',
      'reminder',
      'updatedAt',
      'usedAt',
    ]);
    return data.reminder;
  }
  await prefs.set(user.user.id, key, rule);
  expect(await state()).toBe('notSelected');
  await prefs.set(user.user.id, 'office.r14.default', { profile });
  expect(['allowed', 'quiet']).toContain(await state());
  await prefs.set(user.user.id, key + '.0123456789ab', {
    ...rule,
    Kanäle: 'E-Mail',
  });
  expect(await state()).toBe('channelConflict');
  await prefs.set(user.user.id, 'office.r14.' + profile + '.archive.4.1', {
    '0123456789ab': '1',
  });
  expect(['allowed', 'quiet']).toContain(await state());
});

test('W1.R refuses to archive a slot edited after confirmation, and preserves earlier archive entries', async ({
  testApp,
}) => {
  const user = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const base = 'office.r14.' + randomUUID() + '.';
  const key = base + 'archive.4.1';
  const slot = '123456789abc';
  const source = base + '4.1.' + slot;
  const current = { Name: 'second' };
  const previous = { abcdabcdabcd: '1' };
  await prefs.set(user.user.id, source, current);
  await prefs.set(user.user.id, key, previous);
  const save = (
    expectedEntry: typeof current | undefined,
    value: Record<string, string>,
  ) =>
    user.fetch('/officePreferences/write', {
      method: 'POST',
      headers: {
        origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify({
        expectedUserId: user.user.id,
        key,
        expected: previous,
        value,
        expectedEntry,
      }),
    });
  const next = { ...previous, [slot]: '1' };
  expect((await save({ Name: 'first' }, next)).status).toBe(409);
  expect((await save(undefined, next)).status).toBe(409);
  expect((await save(current, { [slot]: '1' })).status).toBe(409);
  expect((await save(current, { ...next, aaaaaaaaaaaa: '1' })).status).toBe(
    409,
  );
  expect(await prefs.get(user.user.id, key)).toEqual(previous);
  expect((await save(current, next)).status).toBe(200);
  expect(await prefs.get(user.user.id, key)).toEqual(next);
  expect(await prefs.get(user.user.id, source)).toEqual(current);
});
