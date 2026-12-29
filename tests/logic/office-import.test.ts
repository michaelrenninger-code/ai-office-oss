// @vitest-environment node
import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { examples } from '../../client/pages/settings/office-examples.js';
import { importExamples } from '../../client/pages/settings/office-import.js';
import { saveFlow } from '../../server/providers/crm/office-flows.js';
it('validates synthetic examples as private drafts', () => {
  expect(new Set(examples.flows.map((v) => v.flowId)).size).toBe(36);
  expect(new Set(examples.flows.map((v) => v.definition.profileId))).toEqual(
    new Set(Object.values(examples.profiles)),
  );
  for (const f of examples.flows) expect(saveFlow.parse(f)).toEqual(f);
  expect(Object.keys(examples.preferences)).toHaveLength(100);
  for (const key of Object.keys(examples.preferences))
    expect(key).toMatch(/^office\.(r14|example)\.[a-z0-9.-]+$/u);
});
it('resumes interrupted imports without changing personal values, duplicating flows or activating anything', async () => {
  const original = Object.keys(examples.preferences)[0];
  const prefs: Record<string, unknown> = {
    [original]: { Name: 'Existing' },
    'office.r14.default': { profile: 'current' },
  };
  const drafts: unknown[] = [];
  let writes = 0,
    fail = true;
  const api = async (
    path: string,
    method?: string,
    input?: unknown,
    key?: string,
  ) => {
    if (!method)
      return {
        data: path.startsWith('users/me/preferences?') ? prefs : drafts,
      };
    if (fail && writes === 105) {
      fail = false;
      throw Error('interrupted');
    }
    if (path === 'officePreferences/write') {
      expect(method).toBe('POST');
      expect(key).toBeTruthy();
      const p = input as {
        key: string;
        expected: null;
        value: unknown;
        expectedUserId: string;
      };
      expect(p.expectedUserId).toBe('me');
      expect(p.expected).toBeNull();
      expect(Object.hasOwn(prefs, p.key)).toBe(false);
      prefs[p.key] = p.value;
    } else if (path === 'systemSettings/officeAgents') {
      expect(key).toMatch(/^\d{13}\.[a-f0-9-]{36}$/u);
      const agent = input as {
        profileId: string;
        slot: string;
        value: unknown;
      };
      expect(agent).toMatchObject({
        action: 'save',
        expected: null,
        expectedUserId: 'me',
      });
      prefs[`office.r14.${agent.profileId}.1.0.${agent.slot}`] = agent.value;
    } else {
      expect(path).toBe('systemSettings/officeFlows');
      expect(key).toMatch(/^\d{13}\.[a-f0-9-]{36}$/u);
      drafts.push(input);
    }
    writes++;
  };
  const attempt = () =>
    importExamples(
      api as Parameters<typeof importExamples>[0],
      'me',
      () => undefined,
    );
  await expect(attempt()).rejects.toThrow('interrupted');
  await attempt();
  await attempt();
  expect(writes).toBe(135);
  expect(drafts).toHaveLength(36);
  expect(prefs[original]).toEqual({ Name: 'Existing' });
  expect(prefs['office.r14.default']).toEqual({ profile: 'current' });
});

register();
const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: {
    env: {
      APP_SAMPLE_DATA: 'false',
      OFFICE_SAMPLE_ROUND: '0',
      OFFICE_ACQUISITION_IMPORT: '0',
      AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
      AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
    },
  },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'isolated-office-import-secret-at-least-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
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
const preferencePath = 'users/me/preferences';
const agentPath = 'systemSettings/officeAgents';
const flowPath = 'systemSettings/officeFlows';
const operationKey = () => Date.now() + '.' + randomUUID();
function send(
  user: TestSession,
  path: string,
  method = 'GET',
  input?: unknown,
  key?: string,
) {
  return user.fetch('/' + path, {
    method,
    headers: {
      Origin: origin,
      ...(input !== undefined && { 'Content-Type': 'application/json' }),
      ...(key && { 'Idempotency-Key': key }),
    },
    ...(input !== undefined && { body: JSON.stringify(input) }),
  });
}

test('imports private profiles, versioned agents and flow drafts after lost committed responses', async ({
  testApp,
  app,
  connection,
}) => {
  const root = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  async function person(name: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-import-password',
    };
    expect(
      (
        await send(
          root,
          'users',
          'POST',
          {
            ...credentials,
            name,
            roleScopes: { app: [] },
          },
          operationKey(),
        )
      ).status,
    ).toBe(201);
    return signIn(testApp, credentials);
  }
  const editor = await person('sample-import-editor');
  const restricted = await person('sample-import-restricted');
  const sets = app.container.resolve(authorizationToken).permissionSets;
  const permissionSet = 'synthetic-sample-import-editor';
  await sets.create({
    key: permissionSet,
    title: 'Synthetic settings manager',
    grants: [
      {
        resource: { type: 'settings', id: 'crm' },
        actions: [{ action: 'manage' }],
      },
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  await sets.assign({
    permissionSet,
    subject: { type: 'user', id: editor.user.id },
  });
  async function read<T>(user: TestSession, path: string): Promise<T> {
    const response = await send(user, path);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }
  const profileId = examples.profiles['Firma Nord'];
  const agentSlots = ['000000000001', '000000000002'] as const;
  const agentKey = `office.r14.${profileId}.1.0.${agentSlots[0]}` as const;
  const preferences = new Map(Object.entries(examples.preferences));
  const official = preferences.get(agentKey);
  if (!official) throw Error('Missing official agent');
  const customized = { ...official, Name: 'Existing custom agent' };
  const command = {
    action: 'save',
    expected: null,
    profileId,
    slot: agentSlots[0],
    expectedUserId: editor.user.id,
    value: customized,
  };
  const existing = (
    await (
      await send(editor, agentPath, 'POST', command, operationKey())
    ).json()
  ).data;
  expect(existing).toMatchObject({ revision: 1, slot: agentSlots[0] });
  expect(
    (
      await send(editor, preferencePath + '/' + agentKey, 'PUT', {
        expectedUserId: editor.user.id,
        value: official,
      })
    ).status,
  ).toBe(409);

  const archiveProfile = examples.profiles['Firma Süd'];
  const archiveSlot = agentSlots[1];
  const archiveCandidate = await send(
    editor,
    agentPath,
    'POST',
    {
      ...command,
      profileId: archiveProfile,
      slot: archiveSlot,
      value:
        preferences.get(`office.r14.${archiveProfile}.1.0.${archiveSlot}`),
    },
    operationKey(),
  );
  expect(archiveCandidate.status).toBe(200);
  const archiveBase = (await archiveCandidate.json()).data;
  expect(
    (
      await send(
        editor,
        agentPath,
        'POST',
        {
          action: 'archive',
          expected: archiveBase.stamp,
          profileId: archiveProfile,
          slot: archiveSlot,
          expectedUserId: editor.user.id,
        },
        operationKey(),
      )
    ).status,
  ).toBe(200);

  const preservedFlow = examples.flows[0];
  const originalFlow = {
    ...preservedFlow,
    definition: { ...preservedFlow.definition, name: 'Existing custom draft' },
  };
  expect(
    (await send(editor, flowPath, 'POST', originalFlow, operationKey())).status,
  ).toBe(200);
  const preference = `office.r14.${profileId}.2.0`;
  expect(
    (
      await send(editor, preferencePath + '/' + preference, 'PUT', {
        value: { Konto: 'Existing custom configuration' },
        expectedUserId: editor.user.id,
      })
    ).status,
  ).toBe(200);
  const attempts = new Map<string, number>();
  let loseAnswer: (path: string, method: string) => boolean = () => false;
  function apiFor(user: TestSession) {
    return async <T>(
      path: string,
      method = 'GET',
      input?: unknown,
      key?: string,
    ): Promise<T> => {
      if (method !== 'GET') attempts.set(path, (attempts.get(path) ?? 0) + 1);
      const response = await send(user, path, method, input, key);
      if (!response.ok)
        throw Error(
          `HTTP ${response.status} ${path}: ${await response.text()}`,
        );
      if (loseAnswer(path, method)) throw Error('Committed response lost');
      return response.json();
    };
  }
  const run = (user: TestSession) =>
    importExamples(apiFor(user), user.user.id, () => undefined);
  await expect(run(restricted)).rejects.toThrow('HTTP 403');
  expect(attempts.size).toBe(0);
  expect(await read(restricted, preferencePath)).toEqual({});
  expect(
    (
      await send(
        restricted,
        agentPath,
        'POST',
        {
          ...command,
          expectedUserId: restricted.user.id,
        },
        operationKey(),
      )
    ).status,
  ).toBe(403);
  expect(
    (await send(restricted, flowPath, 'POST', originalFlow, operationKey()))
      .status,
  ).toBe(403);

  for (const phase of ['officePreferences/write', agentPath, flowPath]) {
    loseAnswer = (path, method) => method !== 'GET' && path.startsWith(phase);
    await expect(run(editor)).rejects.toThrow('Committed response lost');
  }
  loseAnswer = () => false;
  await expect(run(editor)).resolves.toBe(profileId);
  const count = [...attempts.values()].reduce((sum, n) => sum + n, 0);
  await expect(run(editor)).resolves.toBe(profileId);
  expect([...attempts.values()].reduce((sum, n) => sum + n, 0)).toBe(count);
  expect(attempts.get(agentPath)).toBe(6);
  expect(attempts.get(flowPath)).toBe(35);

  const prefs = await read<Record<string, unknown>>(editor, preferencePath);
  expect(prefs[preference]).toEqual({ Konto: 'Existing custom configuration' });
  expect(prefs['office.r14.default']).toEqual({ profile: profileId });
  expect(
    Object.keys(prefs).filter((key) =>
      Object.hasOwn(examples.preferences, key),
    ),
  ).toHaveLength(100);
  for (const profile of Object.values(examples.profiles)) {
    const agents = await read<
      {
        slot: string;
        revision: number;
        archived: boolean;
        value: Record<string, string>;
      }[]
    >(editor, agentPath + '?profileId=' + profile);
    expect(agents).toMatchObject(
      agentSlots.map((slot) => {
        const archived = profile === archiveProfile && slot === archiveSlot;
        return { slot, revision: archived ? 2 : 1, archived };
      }),
    );
    if (profile === profileId) expect(agents[0].value).toEqual(customized);
  }
  const flows = await read<
    {
      flowId: string;
      revision: number;
      active?: boolean;
      definition: { name: string; profileId: string };
    }[]
  >(editor, flowPath);
  expect(flows).toHaveLength(36);
  expect(flows.every((flow) => flow.revision === 1 && !flow.active)).toBe(true);
  expect(new Set(flows.map((flow) => flow.definition.profileId))).toEqual(
    new Set(Object.values(examples.profiles)),
  );
  expect(
    flows.find((flow) => flow.flowId === preservedFlow.flowId)?.definition.name,
  ).toBe(originalFlow.definition.name);
  const states = await connection.query
    .selectFrom('officeFlowStates')
    .select('flowId')
    .where('ownerId', '=', editor.user.id)
    .execute();
  expect(states).toEqual([]);
  expect(await read(restricted, preferencePath)).toEqual({});
});

test('keeps the first Office selection when another session imports or assigns mail concurrently', async ({
  testApp,
}) => {
  const first = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const second = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const ids = [randomUUID(), randomUUID()];
  for (const key of ['office.r14.mail7', 'office.r14.default']) {
    const select = (
      user: TestSession,
      profile: string,
      expected: Record<string, string> | null = null,
    ) =>
      send(
        user,
        'officePreferences/write',
        'POST',
        { expectedUserId: user.user.id, key, expected, value: { profile } },
        operationKey(),
      );
    expect((await select(first, 'invalid')).status).toBe(403);
    const results = await Promise.all([
      select(first, ids[0]),
      select(second, ids[1]),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = { profile: ids[results.findIndex((r) => r.status === 200)] };
    expect((await select(second, randomUUID(), winner)).status).toBe(403);
    const read = await send(first, preferencePath);
    expect((await read.json()).data[key]).toEqual(winner);
  }
});
