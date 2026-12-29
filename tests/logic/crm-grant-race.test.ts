// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fieldsFor } from '../../server/providers/crm/schema.js';
import { CrmService } from '../../server/providers/crm/service.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { afterAll, expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const dir = mkdtempSync(join(tmpdir(), 'crm-revoke-'));
const filename = join(dir, 'test.sqlite');
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    database: { connections: { main: { dialect: 'sqlite', filename } } },
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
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

for (const change of ['assignment', 'revision', 'field'] as const)
  test(`external ${change} change after authorization cancels company and receipt`, async ({
    testApp,
    connection,
  }) => {
    const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
    const send = (
      user: typeof admin,
      url: string,
      body: unknown,
      method = 'POST',
      key = Date.now() + '.' + randomUUID(),
    ) =>
      user.fetch(url, {
        method,
        headers: {
          'content-type': 'application/json',
          Origin: 'http://localhost',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
      });
    const create = async (name: string) => {
      const credentials = {
        email: name + '@example.test',
        password: 'synthetic-member-123',
      };
      const created = await send(admin, '/users', {
        name,
        ...credentials,
        roleScopes: { app: ['crm-sales-representative'] },
      });
      expect(created.status).toBe(201);
      return signIn(testApp, credentials);
    };
    // Match the native grant format. The external writer will remove only
    // city from the create action, leaving the same role and all other fields.
    let revokeCity = '';
    if (change === 'field') {
      const row = await connection.query
        .selectFrom('authorizationPermissionSets')
        .select('grants')
        .where('key', '=', 'crm-sales-representative')
        .executeTakeFirstOrThrow();
      const grants = (
        typeof row.grants === 'string' ? JSON.parse(row.grants) : row.grants
      ) as {
        resource: { id: string; type: string };
        actions: {
          action: string;
          policy?: { type: string; fields: string[] };
        }[];
      }[];
      const company = grants.find((g) => g.resource.id === 'crm.companies')!;
      expect(company.actions.some((a) => a.action === 'create')).toBe(true);
      company.actions = company.actions.filter((a) => a.action !== 'create');
      const fields = fieldsFor('companies');
      expect(fields).toContain('city');
      grants.push({
        resource: { type: 'database.collection', id: 'crmCompanies' },
        actions: [{ action: 'create', policy: { type: 'database', fields } }],
      });
      await connection.query
        .updateTable('authorizationPermissionSets')
        .set({ grants: JSON.stringify(grants), revision: randomUUID() })
        .where('key', '=', 'crm-sales-representative')
        .execute();
      const path =
        '$[' +
        (grants.length - 1) +
        '].actions[0].policy.fields[' +
        fields.indexOf('city') +
        ']';
      // The collection stores the native authorization JSON as a string.
      // Modify its nested array without changing the underlying encoding.
      revokeCity = `UPDATE authorization_permission_sets
        SET grants=json_quote(json_remove(json_extract(grants,'$'), '${path}') || ''),
            revision=lower(hex(randomblob(16)))
        WHERE key='crm-sales-representative'
          AND json_extract(json_extract(grants,'$'),'${path}')='city';
        SELECT changes();`;
    }
    const person = await create('ordinary-' + change);
    expect(
      (await send(person, '/companies', { name: 'Before', city: 'Vienna' }))
        .status,
    ).toBe(201);
    const revisionPath = '/workspace/accessRevision';
    const guest = await testApp.fetch(
      new Request(
        'http://localhost' + testApp.publicBasePath + '/api' + revisionPath,
      ),
    );
    expect(guest.status).toBe(401);
    const revision = async () => {
      const result = await person.fetch(revisionPath);
      expect(result.status).toBe(200);
      expect(result.headers.get('cache-control')).toContain('no-store');
      return (await result.json()).data;
    };
    const previous = await revision();
    expect(previous).toMatch(/^[a-f0-9]{64}$/);
    expect(await revision()).toBe(previous);
    const receipts = () =>
      connection.query.selectFrom('mutationReceipts').select('id').execute();
    const before = await receipts();
    let changed = '';
    const users = CrmService.prototype.users;
    const hook = vi
      .spyOn(CrmService.prototype, 'users')
      .mockImplementationOnce(async function (this: CrmService, actor) {
        const result = await users.call(this, actor);
        const can = actor.scope.can.bind(actor.scope);
        vi.spyOn(actor.scope, 'can').mockImplementation(async (request) => {
          const allowed = await can(request);
          if (request.action === 'manage' && !changed) {
            changed = execFileSync(
              'sqlite3',
              [
                filename,
                change === 'field'
                  ? revokeCity
                  : change === 'revision'
                    ? "UPDATE authorization_permission_sets SET revision=lower(hex(randomblob(16))) WHERE key='crm-sales-representative'; SELECT changes();"
                    : "DELETE FROM authorization_permission_set_assignments WHERE permission_set_key='crm-sales-representative'; SELECT changes();",
              ],
              { encoding: 'utf8' },
            ).trim();
          }
          return allowed;
        });
        return result;
      });
    try {
      const response = await send(person, '/companies', {
        name: 'Denied',
        city: 'Paris',
      });
      expect(changed).toBe('1');
      expect(await revision()).not.toBe(previous);
      expect([403, 409]).toContain(response.status);
      expect(
        await connection.query
          .selectFrom('crmCompanies')
          .select('id')
          .where('name', '=', 'Denied')
          .execute(),
      ).toEqual([]);
      expect(await receipts()).toEqual(before);
      if (change === 'field') {
        expect(
          (
            await send(person, '/companies', {
              name: 'Still denied',
              city: 'Paris',
            })
          ).status,
        ).toBe(403);
        expect(await receipts()).toEqual(before);
      }
      expect((await send(person, '/companies', { name: 'Retry' })).status).toBe(
        change === 'assignment' ? 403 : 201,
      );
    } finally {
      hook.mockRestore();
      vi.restoreAllMocks();
    }
  });

test('profile changes require a key, reject changed grants at commit and replay only an authorized receipt', async ({
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/systemSettings/officeProfile';
  const profileId = randomUUID();
  const change = { action: 'schema', tables: [] };
  const key = Date.now() + '.' + randomUUID();
  const write = (operation?: string, revision = 0) =>
    admin.fetch(path, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        ...(operation ? { 'Idempotency-Key': operation } : {}),
      },
      body: JSON.stringify({ profileId, revision, change }),
    });
  const state = async () => ({
    profiles: await connection.query
      .selectFrom('officeProfileData')
      .select('revision')
      .where('profileId', '=', profileId)
      .execute(),
    receipts: await connection.query
      .selectFrom('mutationReceipts')
      .select('id')
      .orderBy('id')
      .execute(),
  });
  const before = await state();
  expect((await write()).status).toBe(400);
  const users = CrmService.prototype.users;
  let changed = '';
  vi.spyOn(CrmService.prototype, 'users').mockImplementationOnce(
    async function (this: CrmService, actor) {
      const result = await users.call(this, actor);
      const can = actor.scope.can.bind(actor.scope);
      vi.spyOn(actor.scope, 'can').mockImplementation(async (request) => {
        const allowed = await can(request);
        if (request.action === 'manage' && !changed) {
          changed = execFileSync(
            'sqlite3',
            [
              filename,
              "UPDATE authorization_permission_sets SET revision=lower(hex(randomblob(16))) WHERE key='crm-sales-representative'; SELECT changes();",
            ],
            { encoding: 'utf8' },
          ).trim();
        }
        return allowed;
      });
      return result;
    },
  );
  try {
    expect((await write(key)).status).toBe(409);
    expect(changed).toBe('1');
    expect(await state()).toEqual(before);
  } finally {
    vi.restoreAllMocks();
  }
  const accepted = await write(key);
  expect(accepted.status).toBe(200);
  const saved = await state();
  expect(saved.profiles).toEqual([{ revision: 1 }]);
  expect(saved.receipts).toHaveLength(before.receipts.length + 1);
  const replay = await write(key);
  expect(replay.status).toBe(200);
  expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
  expect((await replay.json()).data).toEqual((await accepted.json()).data);
  expect((await write(key, 1)).status).toBe(409);
  expect(await state()).toEqual(saved);
});

test('a concurrent role revision prevents a flow draft or archive and its receipt', async ({
  testApp,
  connection,
}) => {
  const auth = await import('../../server/providers/crm/authorization.js');
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/systemSettings/officeFlows';
  const profileId = randomUUID(),
    flowId = randomUUID();
  const draft = {
    flowId,
    expectedRevision: 0,
    definition: {
      name: 'Manual test',
      profileId,
      profileName: 'Synthetic',
      kind: 'workflow',
      start: 'manual',
      event: '',
      instructions: 'Review',
      goals: ['O1'],
      mapping: [],
    },
  };
  const archive = {
    flowId,
    profileId,
    revision: 1,
    sequence: 0,
    state: 'archived',
    confirm: true,
  };
  const snapshot = async () => ({
    drafts: await connection.query
      .selectFrom('officeFlowVersions')
      .select('revision')
      .where('flowId', '=', flowId)
      .execute(),
    states: await connection.query
      .selectFrom('officeFlowStates')
      .select('sequence')
      .where('flowId', '=', flowId)
      .execute(),
    receipts: await connection.query
      .selectFrom('mutationReceipts')
      .select('id')
      .orderBy('id')
      .execute(),
  });
  for (const [url, body] of [
    [path, draft],
    [path + '/state', archive],
  ] as const) {
    const key = Date.now() + '.' + randomUUID();
    const send = (withKey: boolean) =>
      admin.fetch(url, {
        method: 'POST',
        headers: {
          Origin: 'http://localhost',
          'content-type': 'application/json',
          ...(withKey ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify(body),
      });
    const before = await snapshot();
    for (const keyed of [true, false]) {
      const authorize = auth.requireCapability;
      let changed = '';
      const hook = vi
        .spyOn(auth, 'requireCapability')
        .mockImplementationOnce(async (...args) => {
          await authorize(...args);
          changed = execFileSync(
            'sqlite3',
            [
              filename,
              "UPDATE authorization_permission_sets SET revision=lower(hex(randomblob(16))) WHERE key='crm-sales-representative'; SELECT changes();",
            ],
            { encoding: 'utf8' },
          ).trim();
        });
      try {
        const result = await send(keyed);
        expect(changed).toBe('1');
        expect(result.status).toBe(409);
        expect(await snapshot()).toEqual(before);
      } finally {
        hook.mockRestore();
      }
    }
    expect((await send(true)).status).toBe(200);
    const saved = await snapshot();
    expect(saved.receipts).toHaveLength(before.receipts.length + 1);
    expect((await send(true)).status).toBe(200);
    expect(await snapshot()).toEqual(saved);
  }
  expect(await snapshot()).toMatchObject({
    drafts: [{ revision: 1 }],
    states: [{ sequence: 1 }],
  });
});

test('replays only the current personal audit proof and rejects superseded or withdrawn decisions', async ({
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const profileId = randomUUID(),
    flowId = randomUUID();
  const now = new Date().toISOString();
  const key = 'office.r14.' + profileId + '.5.0';
  await connection.query
    .insertInto('userPreferences')
    .values({
      id: randomUUID(),
      userId: admin.user.id,
      key,
      value: JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Freigeben, Aufgabe',
      }),
      createdAt: now,
      updatedAt: now,
    })
    .execute();
  const send = (suffix: string, body: unknown, operation: string) =>
    admin.fetch('/systemSettings/officeFlows' + suffix, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': operation,
      },
      body: JSON.stringify(body),
    });
  const op = () => Date.now() + '.' + randomUUID();
  const draft = await send(
    '',
    {
      flowId,
      expectedRevision: 0,
      definition: {
        profileId,
        profileName: 'Profile',
        name: 'Review',
        instructions: 'Check input',
        goals: ['O5'],
        event: '',
        kind: 'automation',
        mapping: [],
        start: 'manual',
      },
    },
    op(),
  );
  expect(draft.status).toBe(200);
  const audit = (operation: string) =>
    send(
      '/checkRevision',
      { profileId, flowId, revision: 1, sequence: 0 },
      operation,
    );
  const original = op(),
    replacement = op();
  const first = await audit(original);
  expect(first.status).toBe(200);
  const proof = (await first.json()).data;
  expect(proof.proofId).toBeTruthy();
  const repeated = await audit(original);
  expect(repeated.status).toBe(200);
  expect((await repeated.json()).data).toEqual(proof);
  const second = await audit(replacement);
  expect(second.status).toBe(200);
  expect((await second.json()).data.proofId).not.toEqual(proof.proofId);
  expect((await audit(original)).status).toBe(409);
  await connection.query
    .deleteFrom('userPreferences')
    .where('userId', '=', admin.user.id)
    .where('key', '=', key)
    .execute();
  expect([403, 409]).toContain((await audit(replacement)).status);
  expect(
    await connection.query
      .selectFrom('officeFlowStates')
      .select('flowId')
      .where('flowId', '=', flowId)
      .execute(),
  ).toEqual([]);
});
