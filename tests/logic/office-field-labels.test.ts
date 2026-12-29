// @vitest-environment node

import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import {
  applyView,
  readViews,
  savedQuery,
  viewKey,
} from '../../client/components/crm/view-state.js';
import { listSort } from '../../client/components/crm/list-navigation.js';

// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');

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

test('personal native labels are versioned, isolated and never change field keys', async ({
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

  const route = '/workspace/fieldLabels';
  const guest = await testApp.fetch(
    new Request('http://localhost' + testApp.publicBasePath + '/api' + route),
  );
  expect(guest.status).toBe(401);
  const create = async (name: string, roles: string[]) => {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-member-123',
    };
    expect(
      (
        await send(admin, '/users', {
          name,
          ...credentials,
          roleScopes: { app: roles },
        })
      ).status,
    ).toBe(201);
    return signIn(testApp, credentials);
  };
  const a = await create('seller', ['crm-sales-representative']),
    b = await create('member', []);
  const input = {
    entity: 'companies',
    field: 'city',
    label: 'Standort',
    revision: 0,
  };
  const read = async (user: typeof a) =>
    (await (await user.fetch(route)).json()).data;
  const manager = await create('manager', ['crm-sales-manager']);
  const names = ['Scope First', 'Other', 'Scope Second'];
  for (const name of names) {
    const response = await send(manager, '/companies', {
      name,
      city: 'Berlin',
    });
    expect(response.status).toBe(201);
  }
  const selection = async (user: typeof manager) => {
    const load = async (suffix: string) => {
      const result = await user.fetch(
        '/companies' + suffix + '?q=Scope&orderBy=name',
      );
      expect(result.status).toBe(200);
      return (await result.json()).data as {
        id: string;
        name: string;
        city: string;
      }[];
    };
    return { list: await load(''), records: await load('/export') };
  };
  const companies = await selection(manager);
  const related = await send(manager, '/contacts', {
    name: 'Linked',
    companyId: companies.list[0].id,
  });
  expect(related.status).toBe(201);
  const metric = '?memberMetric=noContacts&memberMine=1&orderBy=name';
  const coveredList = await manager.fetch('/companies' + metric);
  const coveredExport = await manager.fetch('/companies/export' + metric);
  expect(coveredList.status).toBe(200);
  expect(coveredExport.status).toBe(200);
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
  const selectedIds = ids((await coveredList.json()).data);
  expect(selectedIds).toHaveLength(2);
  expect(ids((await coveredExport.json()).data)).toEqual(selectedIds);
  expect(
    (await manager.fetch('/companies/export?memberMetric=missingContact'))
      .status,
  ).toBe(400);
  const summary = await manager.fetch('/companies/summary' + metric);
  expect((await summary.json()).data.total).toBe(2);
  const stats = await manager.fetch('/companies/statistics' + metric);
  expect((await stats.json()).data.metrics.total).toBe(2);
  const empty = await manager.fetch('/companies/export' + metric + '&q=First');
  expect((await empty.json()).data).toEqual([]);
  expect(
    (
      await manager.fetch(
        '/companies/export' + metric + '&ids=' + companies.list[0].id,
      )
    ).status,
  ).toBe(400);
  const initial = await selection(manager);
  for (const rows of [initial.list, initial.records]) {
    expect(rows.map((r) => r.name)).toEqual(['Scope First', 'Scope Second']);
    expect(rows.map((r) => r.city)).toEqual(['Berlin', 'Berlin']);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  }
  expect((await send(manager, route, { ...input, label: 'Ort' })).status).toBe(
    200,
  );
  expect(
    (await send(manager, route, { ...input, field: 'name', label: 'Ort' }))
      .status,
  ).toBe(200);
  const reopened = await signIn(testApp, {
    email: 'manager@example.test',
    password: 'synthetic-member-123',
  });
  expect(await read(reopened)).toMatchObject({
    'companies.city': { label: 'Ort' },
    'companies.name': { label: 'Ort' },
  });
  expect(await read(a)).toEqual({});
  expect(await selection(reopened)).toEqual(initial);
  const remove = await send(
    admin,
    '/users/' + manager.user.id,
    { roleScopes: { app: [] } },
    'PATCH',
  );
  expect(remove.status).toBe(200);
  expect(await read(reopened)).toEqual({});
  expect((await send(reopened, route, { ...input, revision: 1 })).status).toBe(
    403,
  );
  expect((await reopened.fetch('/companies/export')).status).toBe(403);
  expect((await send(b, route, input)).status).toBe(403);
  expect(
    (await send(a, route, { ...input, field: 'constructor' })).status,
  ).toBe(400);
  const key = Date.now() + '.' + randomUUID();
  expect((await send(a, route, input, 'POST', key)).status).toBe(200);
  expect((await send(a, route, input, 'POST', key)).status).toBe(200);
  expect((await send(a, route, { ...input, label: 'Ort' })).status).toBe(409);
  expect(await read(a)).toMatchObject({
    'companies.city': { label: 'Standort', revision: 1 },
  });
  expect(await read(admin)).toEqual({});
  expect(
    (await send(a, route, { ...input, revision: 1, label: '' })).status,
  ).toBe(200);
  expect(await read(a)).toMatchObject({
    'companies.city': { label: '', revision: 2 },
  });
  expect(
    await connection.query
      .selectFrom('officeFieldLabels')
      .selectAll()
      .where('ownerId', '=', a.user.id)
      .execute(),
  ).toHaveLength(2);
});
test('keeps paged CRM selections and history stable across field edits in independent mandates', async ({
  app,
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const key = () => Date.now() + '.' + randomUUID();
  const send = (
    user: typeof admin,
    path: string,
    value: unknown,
    method = 'POST',
    operation = key(),
  ) =>
    user.fetch(path, {
      method,
      headers: {
        Origin: 'http://localhost',
        'content-type': 'application/json',
        'Idempotency-Key': operation,
      },
      body: JSON.stringify(value),
    });
  async function data<T>(response: Response, status = 200): Promise<T> {
    expect(response.status).toBe(status);
    return (await response.json()).data;
  }
  const sets = app.container.resolve(authorizationToken).permissionSets;
  const permissionSet = 'test-field-profile-operator';
  await sets.create({
    key: permissionSet,
    grants: [
      {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      },
    ],
  });
  const q = connection.query;
  const slug = 'same-display';
  async function provision(name: string, mandateId: string) {
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        ownerId: admin.user.id,
        slug,
        label: 'Gleiche Anzeige',
        programIndustries: '[]',
      })
      .execute();
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-fields-123',
    };
    await data(
      await send(admin, '/users', {
        ...credentials,
        name,
        roleScopes: {
          app: ['crm-sales-manager', 'office-acq-read-' + mandateId],
        },
      }),
      201,
    );
    const user = await signIn(testApp, credentials);
    const grant = await sets.assign({
      permissionSet,
      subject: { type: 'user', id: user.user.id },
    });
    return { user, grant };
  }
  const oneId = 'c'.repeat(64),
    twoId = 'd'.repeat(64);
  const one = await provision('field-mandate-one', oneId);
  const two = await provision('field-mandate-two', twoId);
  type Company = { id: string; name: string; city: string; industry: string };
  async function seed(user: typeof admin, mandateId: string) {
    const ids: string[] = [];
    for (const [index, city] of [
      'Bremen',
      'Aachen',
      'Zwickau',
      'Berlin',
    ].entries()) {
      const industry = index < 3 ? 'hydraulics' : 'fastenerTechnology';
      const company = await data<Company>(
        await send(user, '/companies', {
          name: 'Synthetische Firma',
          city,
          industry,
        }),
        201,
      );
      ids.push(company.id);
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId,
          companyId: company.id,
          externalId: String(index),
          industry,
        })
        .execute();
    }
    await data(
      await send(user, '/companies/' + ids[0], { city: 'Hamburg' }, 'PATCH'),
    );
    return ids;
  }
  const oneNative = await seed(one.user, oneId);
  const twoNative = await seed(two.user, twoId);
  const view = '/workspace/acquisition?mandate=' + slug;
  for (const { user, ids, foreignIds } of [
    { user: one.user, ids: oneNative, foreignIds: twoNative },
    { user: two.user, ids: twoNative, foreignIds: oneNative },
  ]) {
    const opened = await data<{
      mandates: { label: string }[];
      rows: Company[];
    }>(await user.fetch(view));
    expect(opened.mandates).toMatchObject([{ label: 'Gleiche Anzeige' }]);
    expect(opened.rows.map((row) => row.id).sort()).toEqual([...ids].sort());
    expect(
      await data(await user.fetch(view + '&companyId=' + foreignIds[0])),
    ).toEqual([]);
  }

  const storedViews = new Map<string, string>();
  const location = testApp.publicBasePath + '/companies';
  const viewId = (user: typeof admin) =>
    viewKey(location, user.user.id, 'companies');
  for (const [user, sort] of [
    [one.user, 'city'],
    [two.user, '-city'],
  ] as const) {
    const current = new URLSearchParams({
      sort,
      columnSets: JSON.stringify({ industry: ['hydraulics'] }),
    });
    storedViews.set(
      viewId(user),
      JSON.stringify([['Gleiche Anzeige', savedQuery(current).toString()]]),
    );
  }
  async function consumers(user: typeof admin, ids: string[]) {
    const [[, preset]] = readViews(storedViews.get(viewId(user)) ?? null);
    const restored = new URLSearchParams('page=8&sort=Gemeinsame+Anzeige');
    applyView(restored, preset);
    expect(restored.has('page')).toBe(false);
    const sort = listSort(restored.get('sort') ?? '', [
      'id',
      'city',
      'industry',
    ]);
    expect(sort?.key).toBe('city');
    const descending = sort?.direction === 'desc';
    const filter = new URLSearchParams({
      ids: ids.join(','),
      columnSets: restored.get('columnSets')!,
      orderBy: descending ? '-city' : 'city',
    }).toString();
    const orderedIds = [ids[1], ids[0], ids[2]];
    const orderedCities = ['Aachen', 'Hamburg', 'Zwickau'];
    if (descending) {
      orderedIds.reverse();
      orderedCities.reverse();
    }
    const first = await user.fetch(
      '/companies?' + filter + '&page=1&pageSize=1',
    );
    const second = await user.fetch(
      '/companies?' + filter + '&page=2&pageSize=1',
    );
    const third = await user.fetch(
      '/companies?' + filter + '&page=3&pageSize=1',
    );
    const exported = await data<Company[]>(
      await user.fetch('/companies/export?' + filter),
    );
    const historyPath = '/companies/' + ids[0] + '/history';
    const history = await data<unknown[]>(await user.fetch(historyPath));
    const pages = await Promise.all(
      [first, second, third].map(async (response) => {
        expect(response.status).toBe(200);
        const result = await response.json();
        expect(result.meta.total).toBe(3);
        return result.data;
      }),
    );
    expect(pages.map((page) => page.length)).toEqual([1, 1, 1]);
    expect(pages.flat().map((row: Company) => row.id)).toEqual(orderedIds);
    expect(exported.map((row) => row.id)).toEqual(orderedIds);
    expect(exported.map((row) => row.city)).toEqual(orderedCities);
    expect(exported.every((row) => row.industry === 'hydraulics')).toBe(true);
    expect(history).not.toHaveLength(0);
    return { pages, exported, history };
  }
  const baseline = await consumers(one.user, oneNative);
  const baselineTwo = await consumers(two.user, twoNative);
  const labelPath = '/workspace/fieldLabels';
  const label = {
    entity: 'companies',
    field: 'city',
    label: 'Gemeinsame Anzeige',
    revision: 0,
  };
  await data(await send(one.user, labelPath, label));
  await data(await send(two.user, labelPath, { ...label, field: 'industry' }));
  expect(await data(await one.user.fetch(labelPath))).toMatchObject({
    'companies.city': { label: label.label },
  });
  expect(await data(await two.user.fetch(labelPath))).toMatchObject({
    'companies.industry': { label: label.label },
  });

  // Independent owners can reuse the same UUIDs and captions in private profiles.
  const profileId = randomUUID(),
    tableId = randomUUID(),
    fieldId = randomUUID();
  const path = '/systemSettings/officeProfile';
  const profilePath = path + '?profileId=' + profileId;
  const options = (recordValue: string) => ({
    fieldEN: '',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    recordValue,
    visible: ['Leitung'],
    legacy: false,
  });
  const schema = (recordValue: string) => ({
    profileId,
    revision: 0,
    change: {
      action: 'schema',
      tables: [
        {
          id: tableId,
          name: 'Messwerte',
          kind: 'Eigene Tabelle',
          fields: [
            {
              id: fieldId,
              name: 'Gemeinsame Anzeige',
              type: 'Zahl',
              read: true,
              write: true,
              options: options(recordValue),
            },
          ],
        },
      ],
    },
  });
  const oneValue = '0009007199254740993,01';
  const twoValue = '00034';
  await data(await send(one.user, path, schema(oneValue)));
  await data(await send(two.user, path, schema(twoValue)));
  const edit = (
    name: string,
    value = oneValue,
    newType = 'Dezimalzahl',
    revision = 1,
  ) => ({
    profileId,
    revision,
    change: {
      action: 'reviseColumn',
      table: tableId,
      field: fieldId,
      name,
      newType,
      options: options(value),
    },
  });
  const oneEdit = edit('Messung');
  const operation = key(),
    competitor = key();
  const stale = edit('Konkurrierende Änderung');
  const [change, conflict] = await Promise.all([
    send(one.user, path, oneEdit, 'POST', operation),
    send(one.user, path, stale, 'POST', competitor),
  ]);
  expect([change.status, conflict.status].sort()).toEqual([200, 409]);
  // Use the winner's immutable request to verify its idempotent retry.
  const winner = change.ok ? oneEdit : stale;
  const selectedProfile = await data(await (change.ok ? change : conflict));
  const winningKey = change.ok ? operation : competitor;
  const replay = await send(one.user, path, winner, 'POST', winningKey);
  expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
  expect(await data(replay)).toEqual(selectedProfile);
  const baselineOneProfile = await data(await one.user.fetch(profilePath));
  expect(baselineOneProfile).toMatchObject({
    revision: 2,
    model: {
      fieldRevisions: { [fieldId]: { display: 2, type: 2, value: 1 } },
      tables: [
        {
          id: tableId,
          fields: [
            {
              id: fieldId,
              name: winner.change.name,
              type: 'Dezimalzahl',
              options: options(oneValue),
            },
          ],
        },
      ],
    },
  });
  expect(await data(await two.user.fetch(profilePath))).toMatchObject({
    revision: 1,
    model: {
      tables: [
        {
          id: tableId,
          fields: [
            {
              id: fieldId,
              name: 'Gemeinsame Anzeige',
              type: 'Zahl',
              options: options(twoValue),
            },
          ],
        },
      ],
    },
  });
  expect(
    (await send(one.user, path, edit('Ungültig', oneValue, 'Ganzzahl', 2)))
      .status,
  ).toBe(409);
  // Capacity is measured on each GET, independently of profile writes.
  const reread = await data<{ capacity: { measuredAt: string } }>(
    await one.user.fetch(profilePath),
  );
  expect(Date.parse(reread.capacity.measuredAt)).toBeGreaterThan(0);
  expect(reread).toEqual({
    ...(baselineOneProfile as object),
    capacity: {
      ...(baselineOneProfile as typeof reread).capacity,
      measuredAt: reread.capacity.measuredAt,
    },
  });
  expect(await consumers(one.user, oneNative)).toEqual(baseline);
  expect(await consumers(two.user, twoNative)).toEqual(baselineTwo);

  await sets.revoke(one.grant.id);
  expect((await one.user.fetch(profilePath)).status).toBe(403);
  expect((await send(one.user, path, winner, 'POST', winningKey)).status).toBe(
    403,
  );
  expect(await consumers(one.user, oneNative)).toEqual(baseline);
  expect((await two.user.fetch(profilePath)).status).toBe(200);
}, 60000);

import { it } from 'vitest';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import migration from '../../database/main/migrations/202612250003_office_field_labels.js';
it('can reverse the isolated schema and recreate the same fields', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  try {
    await db.connect();
    const context = { builder: db.builder() } as never;
    await migration.up(context);
    await migration.down!(context);
    await migration.up(context);
    expect(
      await db.query().selectFrom('officeFieldLabels').selectAll().execute(),
    ).toEqual([]);
  } finally {
    await db.destroy();
  }
});
