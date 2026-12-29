// @vitest-environment node

import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

// Application change: the harness installs the application through Node,
// and the CRM's seeds import its TypeScript server code with `.js`
// specifiers (database/main/seeds/202610040001_crm_sales_permission_sets.ts),
// which Node resolves only through a TypeScript loader, as `pnpm dev` runs.
register();

const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    // Application change: a developer's SMTP_PASSWORD (.env.local) makes the
    // system mailer's channel, which then needs its provider; a local one
    // that is never used here.
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          // Complete without SMTP_PASSWORD (CI has none): the server
          // refuses an email channel without its password.
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

test('keeps new profiles and copies separate from authorizations, receipts and version history', async ({
  testApp,
  request,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/systemSettings/officeDirectory';
  const post = (value: unknown) =>
    admin.fetch(path, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(value),
    });
  const schema = async (id: string) =>
    (
      await (
        await admin.fetch('/systemSettings/officeProfile?profileId=' + id)
      ).json()
    ).data.model;
  expect((await request(path)).status).toBe(401);
  const input = {
    action: 'new',
    name: 'Probe',
    private: false,
    kind: 0,
    blank: false,
  };
  const result = await post(input);
  expect(result.status).toBe(200);
  const { profileId, revision } = (await result.json()).data;
  expect((await post({ ...input, name: ' probe ' })).status).toBe(409);
  const edit = {
    action: 'edit',
    profileId,
    revision,
    name: 'Test',
    private: true,
  };
  expect((await post(edit)).status).toBe(200);
  expect((await post(edit)).status).toBe(409);
  const copy = await post({
    ...edit,
    revision: 2,
    action: 'copy',
    name: 'Kopie',
  });
  expect(copy.status).toBe(200);
  const target = (await copy.json()).data.profileId;
  const src = await schema(profileId),
    dest = await schema(target);
  expect(dest.receipts).toEqual([]);
  expect(dest.preview).toBeUndefined();
  expect(dest.tables).toHaveLength(2);
  expect(dest.tables[0].parent).toBe(dest.tables[1].id);
  expect(dest.tables[0].id).not.toBe(src.tables[0].id);
  expect(dest.tables[0].remote).toBe(dest.tables[1].fields[0].id);
  for (const t of dest.tables)
    for (const f of t.fields)
      expect([f.read, f.write, f.options]).toEqual([false, false, undefined]);
  const blank = await post({ ...input, name: 'Leer', blank: true });
  expect(blank.status).toBe(200);
  const profiles = (await (await admin.fetch(path)).json()).data;
  expect(profiles).toHaveLength(3);
  expect(profiles).toContainEqual({
    ...edit,
    action: undefined,
    kind: 0,
    revision: 2,
  });
  const flows = (
    await (await admin.fetch('/systemSettings/officeFlows')).json()
  ).data;
  expect(flows).toHaveLength(6);
  for (const v of flows) {
    expect([profileId, target]).toContain(v.definition.profileId);
    expect(v.active).toBe(false);
    if (v.definition.profileId === target) {
      expect(v.definition.mapping).toEqual([]);
      expect(v.definition.instructions).toBe('');
      const base = flows.find(
        (row: typeof v) =>
          row.definition.profileId === profileId &&
          row.definition.kind === v.definition.kind,
      );
      expect(v.definition.steps.map((t: { type: string }) => t.type)).toEqual(
        base.definition.steps.map((t: { type: string }) => t.type),
      );
      expect(v.definition.steps[0].id).not.toBe(base.definition.steps[0].id);
    } else if (v.definition.kind === 'workflow') {
      expect(v.definition.mapping[0].binding.field).toBe(
        src.tables[0].fields[2].id,
      );
      expect(v.definition.goals).toEqual(['O2', 'O4', 'O5', 'O6']);
    }
  }
}, 30000);
// The harness provisions its own database and file storage. No live mailbox,
// agent provider, or workflow is invoked.
test('checks settings dependencies as administrator and as an account without a business role', async ({
  testApp,
  request,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'office-probe@example.test',
    password: randomUUID(),
  };
  const send = (
    client: typeof admin,
    path: string,
    method: string,
    body: unknown,
  ) =>
    client.fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        Origin: 'http://localhost',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(body),
    });
  expect(
    (
      await send(admin, '/users', 'POST', {
        name: 'Probe',
        ...credentials,
        roleScopes: { app: [] },
      })
    ).status,
  ).toBe(201);
  const reader = await signIn(testApp, credentials);
  const id = randomUUID();
  const reads = [
    '/workspace',
    '/systemSettings',
    '/systemSettings/officeSecurity',
    '/approvalLifecycle',
    '/approverRule',
    '/geography/places?q=Germany',
    '/geography/subdivisions?country=DE',
    '/search?q=OfficeProbe',
    '/colleagues',
    '/dashboard',
    '/dashboard/today',
    '/notices?ids=' + id,
    '/decisions/count',
    '/decisions',
    '/duplicateCheck?entity=leads',
    '/aiAgents/running',
    '/aiAgents/leads',
    '/aiAgents/leads/setup',
    '/aiAgents/assistant/models',
    '/attachments?ids=' + id,
  ];
  for (const path of reads) {
    const session = await admin.fetch(path),
      other = await reader.fetch(path),
      anonymous = await request(path);
    console.log(
      'READ',
      path.split('?')[0],
      session.status,
      other.status,
      anonymous.status,
    );
    expect.soft(session.status, path).toBe(200);
    expect.soft(anonymous.status, path).toBe(401);
    if (session.status !== 200) continue;
    const payload = await session.json();
    expect.soft(payload, path).toHaveProperty('data');
    if (
      [
        '/systemSettings',
        '/systemSettings/officeSecurity',
        '/approvalLifecycle',
        '/approverRule',
        '/aiAgents/leads/setup',
        '/aiAgents/assistant/models',
      ].includes(path)
    )
      expect.soft(other.status, path).toBe(403);
    if (path === '/systemSettings/officeSecurity') {
      expect
        .soft(session.headers.get('Cache-Control'))
        .toBe('private, no-store');
      expect.soft(payload.data).toMatchObject({
        checkedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        storedSessions: true,
      });
    }
    if (path.startsWith('/geography/'))
      expect.soft(payload.data.length, path).toBeGreaterThan(0);
    if (path.startsWith('/attachments?') || path.startsWith('/notices?'))
      expect.soft(payload.data, path).toEqual([]);
    if (path === '/colleagues')
      expect
        .soft(payload.data.some((u: { current: boolean }) => u.current))
        .toBe(true);
  }
  const upload = (client: typeof admin) => {
    const form = new FormData();
    form.append(
      'file',
      new File(['OfficeProbe 14'], 'Muster.txt', { type: 'text/plain' }),
    );
    return client.fetch('/attachments/upload?entity=companies', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: form,
    });
  };
  expect((await upload(reader)).status).toBe(403);
  const files = await upload(admin);
  expect(files.status).toBe(201);
  const file = (await files.json()).data[0];
  const list = '/attachments?ids=' + file.id;
  expect((await (await admin.fetch(list)).json()).data).toMatchObject([
    { filename: 'Muster.txt' },
  ]);
  expect((await (await reader.fetch(list)).json()).data).toEqual([]);
  const content = '/attachments/' + file.id + '/content';
  expect(await (await admin.fetch(content)).text()).toBe('OfficeProbe 14');
  expect((await reader.fetch(content)).status).toBe(404);
  console.log('ATTACH upload, list and content private');
  const profileId = randomUUID(),
    profile = '/systemSettings/officeProfile';
  const schema = {
    profileId,
    revision: 0,
    change: { action: 'schema', sample: 'north', tables: [] },
  };
  expect(
    (
      await send(
        reader,
        '/users/me/preferences/office.r14.' + profileId + '.5.0',
        'PUT',
        {
          expectedUserId: reader.user.id,
          value: {
            'Rolle der Testperson': 'Eigentümer',
            'Aktionen je Profil':
              'Anhänge, Tabelle lesen, Mailtext, Tabelle ändern, Freigeben',
          },
        },
      )
    ).status,
  ).toBe(200);
  expect((await send(reader, profile, 'POST', schema)).status).toBe(403);
  expect((await send(admin, profile, 'POST', schema)).status).toBe(200);
  expect((await reader.fetch(profile + '?profileId=' + profileId)).status).toBe(
    403,
  );
  expect(
    (
      await send(reader, profile, 'POST', {
        profileId,
        revision: 1,
        change: {
          action: 'preview',
          preview: {
            revision: '1',
            account: 'Probe',
            answers: {},
            rules: {},
            questions: [],
            pending: [],
            results: [],
            work: {
              visit: 'Geplant',
              report: '',
              switched: false,
              merged: false,
              archived: false,
            },
          },
        },
      })
    ).status,
  ).toBe(403);
  expect(
    (await (await admin.fetch(profile + '?profileId=' + profileId)).json()).data
      .revision,
  ).toBe(1);
  console.log('PROFILE unprivileged read, schema and preview changes denied');
}, 30000);
test('binds O-88 to position 02, rechecks revoked rights and prevents repeated confirmation', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/systemSettings/officeProfile';
  const post = (profileId: string, revision: number, change: unknown) =>
    admin.fetch(path, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify({ profileId, revision, change }),
    });
  const read = async (id: string) =>
    (await (await admin.fetch(path + '?profileId=' + id)).json()).data;
  const create = async (sample: string) => {
    const profileId = randomUUID();
    const tables = [
      {
        name: 'Bestellpositionen',
        kind: 'Erweitert',
        id: randomUUID(),
        fields: [
          {
            id: randomUUID(),
            name: 'Wunsch',
            type: 'Datum',
            read: true,
            write: true,
          },
          {
            id: randomUUID(),
            name: 'Bestätigung',
            type: 'Datum',
            read: true,
            write: false,
            protected: true,
          },
        ],
      },
    ];
    expect(
      (await post(profileId, 0, { action: 'schema', sample, tables })).status,
    ).toBe(200);
    return { profileId, tables };
  };
  const { profileId, tables } = await create('north');
  const other = await create('south');
  const state = await read(profileId);
  expect(state.proof).toMatchObject({
    kind: 'proposal',
    companyId: 'U-17',
    orderId: 'O-88',
    confirmedDate: '2027-01-10',
    original: {
      messageId: 'M-82',
      lineNumber: '02',
      documentId: 'A-9',
      profileId,
    },
    target: {
      rowId: 'L-02',
      fieldId: tables[0].fields[0].id,
      value: '2027-01-12',
    },
  });
  const input = {
    action: 'confirm',
    message: 'M-82',
    row: 'L-02',
    field: state.proof.target.fieldId,
    value: state.proof.target.value,
  };
  expect((await post(other.profileId, 1, input)).status).toBe(409);
  expect((await read(other.profileId)).model.receipts).toHaveLength(0);
  expect((await post(profileId, 1, { ...input, row: 'L-03' })).ok).toBe(false);
  expect(
    (await post(profileId, 1, { ...input, field: tables[0].fields[1].id }))
      .status,
  ).toBe(409);
  tables[0].fields[0].write = false;
  expect((await post(profileId, 1, { action: 'schema', tables })).status).toBe(
    200,
  );
  expect((await read(profileId)).proof).toBeUndefined();
  expect((await post(profileId, 2, input)).status).toBe(409);
  tables[0].fields[0].write = true;
  expect((await post(profileId, 2, { action: 'schema', tables })).status).toBe(
    200,
  );
  expect((await post(profileId, 1, input)).status).toBe(409);
  const race = async () =>
    (await Promise.all([post(profileId, 3, input), post(profileId, 3, input)]))
      .map((response) => response.status)
      .sort();
  const setTestRights = async (mayConfirm: boolean) => {
    const response = await admin.fetch(
      '/users/me/preferences/office.r14.' + profileId + '.5.0',
      {
        method: 'PUT',
        headers: {
          Origin: 'http://localhost',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          expectedUserId: admin.user.id,
          value: {
            'Rolle der Testperson': 'Eigentümer',
            'Aktionen je Profil': [
              'Anhänge',
              'Tabelle lesen',
              'Mailtext',
              'Tabelle ändern',
              ...(mayConfirm ? ['Freigeben'] : []),
            ].join(', '),
          },
        }),
      },
    );
    expect(response.status).toBe(200);
  };
  const pending = await read(profileId);
  expect(pending).toMatchObject({
    revision: 3,
    model: { receipts: [] },
    canConfirmSample: false,
  });
  expect(await race()).toEqual([403, 403]);
  expect(await read(profileId)).toEqual(pending);
  await setTestRights(true);
  expect((await read(profileId)).canConfirmSample).toBe(true);
  await setTestRights(false);
  expect(await race()).toEqual([403, 403]);
  expect(await read(profileId)).toEqual(pending);
  await setTestRights(true);
  expect(await race()).toEqual([200, 409]);
  expect((await post(profileId, 4, input)).status).toBe(409);
  const end = await read(profileId);
  expect(end.canConfirmSample).toBe(false);
  expect(end.model.receipts).toHaveLength(1);
  expect(end.model.receipts[0]).toMatchObject({
    row: 'L-02',
    field: input.field,
    original: 'A-9',
    value: '2027-01-12',
    authorization: {
      actorId: admin.user.id,
      capability: 'crm/settings:manage',
      profileId,
      profileRevision: 3,
      testRole: 'Eigentümer',
    },
  });
  expect(end.proof).toEqual(state.proof);
}, 30000);

test('withholds price values from profile reads and preserves them in a redacted schema update', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const profileId = randomUUID();
  const path = '/systemSettings/officeProfile';
  const firstKey = Date.now() + '.' + randomUUID();
  const write = (
    target: string,
    method: 'PUT' | 'POST',
    body: unknown,
    key = Date.now() + '.' + randomUUID(),
  ) =>
    admin.fetch(target, {
      method,
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  const rights = async (prices: boolean) => {
    const response = await write(
      '/users/me/preferences/office.r14.' + profileId + '.5.0',
      'PUT',
      {
        expectedUserId: admin.user.id,
        value: {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil':
            'Tabelle lesen, Anhänge' + (prices ? ', Preis' : ''),
        },
      },
    );
    expect(response.status).toBe(200);
  };
  const secretPrice = '91735';
  const model = [
    {
      id: randomUUID(),
      kind: 'Eigene Tabelle',
      name: 'Preisprobe',
      fields: [
        {
          id: randomUUID(),
          name: 'Betrag in Cent',
          type: 'Ganzzahl',
          read: true,
          write: true,
          options: {
            fieldEN: 'case.minor',
            choices: '',
            currency: '',
            relation: '',
            mandatory: true,
            initial: secretPrice,
            recordValue: secretPrice,
            visible: ['Vertrieb'],
            legacy: false,
          },
        },
      ],
    },
  ];
  const save = (revision: number, tables = model) =>
    write(
      path,
      'POST',
      {
        profileId,
        revision,
        change: { action: 'schema', tables },
      },
      revision === 0 ? firstKey : undefined,
    );
  const read = async () => {
    const response = await admin.fetch(path + '?profileId=' + profileId);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };

  await rights(true);
  expect((await save(0)).status).toBe(200);
  expect((await read()).model.tables[0].fields[0].options.recordValue).toBe(
    secretPrice,
  );

  await rights(false);
  const replay = await save(0);
  expect(replay.status).toBe(200);
  expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
  expect(await replay.text()).not.toContain(secretPrice);
  const blocked = await read();
  expect(blocked.model.tables[0].fields[0].options).toMatchObject({
    initial: '',
    recordValue: '',
  });
  const attemptedWrite = structuredClone(model);
  attemptedWrite[0].fields[0].options.recordValue = '12345';
  expect((await save(1, attemptedWrite)).status).toBe(403);
  const saved = await save(1, blocked.model.tables);
  expect(saved.status).toBe(200);
  const payload = (await saved.json()).data;
  expect(payload.revision).toBe(2);
  expect((await save(0)).status).toBe(409);
  expect(payload.model.tables[0].fields[0].options.recordValue).toBe('');

  await rights(true);
  expect((await read()).model.tables[0].fields[0].options).toMatchObject({
    initial: secretPrice,
    recordValue: secretPrice,
  });
}, 30000);

test('O-88 requires a current native grant for a non-root operator even on a receipt replay', async ({
  testApp,
  app,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'order-operator@example.test',
    password: randomUUID(),
  };
  const operation = () => Date.now() + '.' + randomUUID();
  const post = (
    user: typeof admin,
    path: string,
    body: unknown,
    key = operation(),
    method = 'POST',
  ) =>
    user.fetch(path, {
      method,
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  const created = await post(admin, '/users', {
    name: 'Operator',
    ...credentials,
    roleScopes: { app: [] },
  });
  expect(created.status).toBe(201);
  const operator = await signIn(testApp, credentials);
  const sets = app.container.resolve(authorizationToken).permissionSets;
  const permissionSet = 'test-profile-operator';
  await sets.create({
    key: permissionSet,
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  const subject = { type: 'user' as const, id: operator.user.id };
  const assign = () => sets.assign({ permissionSet, subject });
  const profileId = randomUUID();
  const path = '/systemSettings/officeProfile';
  const read = () => operator.fetch(path + '?profileId=' + profileId);
  const field = randomUUID();
  const setup = {
    profileId,
    revision: 0,
    change: {
      action: 'schema',
      sample: 'north',
      tables: [
        {
          id: randomUUID(),
          name: 'Bestellpositionen',
          kind: 'Erweitert',
          fields: [
            {
              id: field,
              name: 'Wunsch',
              type: 'Datum',
              read: true,
              write: true,
            },
            {
              id: randomUUID(),
              name: 'Bestätigung',
              type: 'Datum',
              read: true,
              write: false,
              protected: true,
            },
          ],
        },
      ],
    },
  };
  const preference = await post(
    operator,
    '/users/me/preferences/office.r14.' + profileId + '.5.0',
    {
      expectedUserId: operator.user.id,
      value: {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil':
          'Anhänge, Tabelle lesen, Mailtext, Tabelle ändern, Freigeben',
      },
    },
    operation(),
    'PUT',
  );
  expect(preference.status).toBe(200);
  expect((await post(operator, path, setup)).status).toBe(403);
  const first = await assign();
  expect((await operator.fetch('/leads')).status).toBe(403);
  expect((await post(operator, path, setup)).status).toBe(200);
  const preview = (await (await read()).json()).data;
  expect(preview).toMatchObject({
    canConfirmSample: true,
    proof: { orderId: 'O-88', target: { rowId: 'L-02', fieldId: field } },
  });
  const request = {
    profileId,
    revision: 1,
    change: {
      action: 'confirm',
      field,
      row: 'L-02',
      message: 'M-82',
      value: preview.proof.target.value,
    },
  };
  const key = operation();
  const persisted = async () =>
    connection.query
      .selectFrom('officeProfileData')
      .select(['revision', 'model'])
      .where('profileId', '=', profileId)
      .where('ownerId', '=', operator.user.id)
      .executeTakeFirstOrThrow();
  const before = await persisted();
  await sets.revoke(first.id);
  expect((await read()).status).toBe(403);
  expect((await post(operator, path, request, key)).status).toBe(403);
  expect(await persisted()).toEqual(before);
  const second = await assign();
  const accepted = await post(operator, path, request, key);
  expect(accepted.status).toBe(200);
  const approved = (await accepted.json()).data;
  expect(approved.model.receipts).toHaveLength(1);
  expect(approved.model.receipts[0]).toMatchObject({
    row: 'L-02',
    field,
    authorization: { actorId: operator.user.id, profileId, profileRevision: 1 },
  });
  expect(
    (await post(operator, path, request, key)).headers.get(
      'Idempotency-Replayed',
    ),
  ).toBe('true');
  await sets.revoke(second.id);
  const after = await persisted();
  expect(after.revision).toBe(2);
  const refused = await post(operator, path, request, key);
  expect(refused.status).toBe(403);
  expect(await refused.text()).not.toContain('L-02');
  expect(await persisted()).toEqual(after);
}, 30000);

test('W1.R replays a lost directory receipt once and rejects changed or obsolete confirmations', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/systemSettings/officeDirectory';
  const baseline = (await (await admin.fetch(path)).json()).data;
  const key = Date.now() + '.' + randomUUID();
  const input = {
    action: 'new',
    expectedUserId: admin.user.id,
    name: 'Synthetic replay',
    kind: 0,
    private: true,
    blank: false,
  };
  const post = (body: unknown, operation: string) =>
    admin.fetch(path, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        'Idempotency-Key': operation,
      },
      body: JSON.stringify(body),
    });
  expect((await post(input, '')).status).toBe(400);
  expect(
    (await post({ ...input, expectedUserId: randomUUID() }, key)).status,
  ).toBe(409);
  const saved = await post(input, key);
  expect(saved.headers.get('cache-control')).toContain('no-store');
  expect(saved.status).toBe(200);
  const { data } = await saved.json();
  const replay = await post(input, key);
  expect(replay.status).toBe(200);
  expect((await replay.json()).data).toEqual(data);
  expect((await post({ ...input, name: 'Different' }, key)).status).toBe(409);
  const profiles = (await (await admin.fetch(path)).json()).data;
  expect(profiles).toHaveLength(baseline.length + 1);
  expect(
    profiles.filter(
      (item: { profileId: string }) => item.profileId === data.profileId,
    ),
  ).toEqual([data]);
  const flows = (
    await (await admin.fetch('/systemSettings/officeFlows')).json()
  ).data;
  expect(
    flows.filter(
      (item: { definition: { profileId: string } }) =>
        item.definition.profileId === data.profileId,
    ),
  ).toHaveLength(3);
  const edit = {
    action: 'edit',
    profileId: data.profileId,
    revision: data.revision,
    name: 'Renamed',
    private: true,
  };
  const edits = await Promise.all(
    [edit, { ...edit, name: 'Other' }].map((value) =>
      post(value, Date.now() + '.' + randomUUID()),
    ),
  );
  expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await post(input, key)).status).toBe(409);
});
