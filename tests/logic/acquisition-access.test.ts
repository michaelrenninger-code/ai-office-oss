// @vitest-environment node
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import {
  type CompanySummary,
  metrics,
  personCounts,
  pastAssignments,
} from '../../server/providers/crm/acquisition-model.js';
import { fieldsFor } from '../../server/providers/crm/schema.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { fixture } from './acquisition-fixture.js';
// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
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

test('explicit mandate roles isolate external IDs and revoke both new and replayed imports', async ({
  testApp,
  app,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/workspace/acquisition/import';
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
  const roles = async () =>
    (await (await admin.fetch('/users/' + admin.user.id)).json()).data
      .roleScopes.app;
  const initial = await roles();
  const proposal = fixture('shared');
  expect(
    (await send(admin, path, { action: 'preview', bundle: proposal })).status,
  ).toBe(400);
  expect(await roles()).toEqual(initial);
  await provisionSyntheticSeller(admin);
  // The configuration flag is not an entitlement. The synthetic app is
  // outside the private environment and must not advertise its directory.
  vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'demometal');
  try {
    const meta = await admin.fetch('/workspace');
    expect(meta.status).toBe(200);
    expect((await meta.json()).data).toMatchObject({
      settingsAccess: true,
      demometalDirectory: false,
    });
    expect((await admin.fetch('/workspace/next/directory')).status).toBe(403);
  } finally {
    vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
  }
  const keys: Record<string, string> = {};
  for (const slug of ['synthetic', 'second']) {
    vi.stubEnv('OFFICE_ACQUISITION_MANDATE', slug);
    const bundle = fixture('shared');
    bundle.mandate = slug;
    bundle.companies[0].name = 'First ' + slug;
    bundle.companies[1].name = 'Second ' + slug;
    const preview = await send(admin, path, { action: 'preview', bundle });
    expect(preview.status).toBe(200);
    expect(
      (
        await send(admin, path, {
          action: 'commit',
          bundle,
          confirmation: (await preview.json()).data.token,
        })
      ).status,
    ).toBe(200);
    const saved = await connection.query
      .selectFrom('officeAcqMandates')
      .select('id')
      .where('slug', '=', slug)
      .executeTakeFirstOrThrow();
    keys[slug] = String(saved.id);
  }
  vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
  const options = (
    await (await admin.fetch('/users/options')).json()
  ).data.roleScopes.find((r: { key: string }) => r.key === 'app').options;
  const role = (kind: string, slug = 'synthetic') =>
    options.find(
      (o: { value: string }) =>
        o.value.startsWith('office-acq-' + kind + '-') &&
        o.value.endsWith(keys[slug]),
    ).value as string;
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
  const person = await create('operator'),
    other = await create('cover');
  const assign = async (user: typeof person, extra: string[]) => {
    const r = await send(
      admin,
      '/users/' + user.user.id,
      { roleScopes: { app: ['crm-sales-representative', ...extra] } },
      'PATCH',
    );
    expect(r.status).toBe(200);
    expect((await r.json()).data.roleScopes.app).toEqual([
      'crm-sales-representative',
      ...extra,
    ]);
  };
  const view = '/workspace/acquisition?mandate=synthetic';
  const workspace = async (user: typeof person) =>
    (await (await user.fetch('/workspace')).json()).data;
  expect((await workspace(person)).acquisitionAccess).toBe(false);
  expect((await person.fetch(view)).status).toBe(403);
  await assign(person, [role('read')]);
  await assign(other, [role('read', 'second')]);
  expect(await workspace(person)).toMatchObject({
    acquisitionAccess: true,
    settingsAccess: false,
  });
  expect((await person.fetch('/workspace/acquisition?mandate=')).status).toBe(
    403,
  );
  expect(
    (await send(admin, path, { action: 'preview', bundle: proposal })).status,
  ).toBe(403);
  expect((await (await admin.fetch(view)).json()).data.importEnabled).toBe(
    false,
  );
  const first = await person.fetch(view);
  expect(first.status).toBe(200);
  expect((await first.json()).data).toMatchObject({
    importEnabled: false,
    nativeInventory: false,
    mandates: [{ slug: 'synthetic' }],
  });
  expect((await other.fetch(view)).status).toBe(403);
  expect(
    (await other.fetch('/workspace/acquisition?mandate=second')).status,
  ).toBe(200);
  expect(
    (await send(person, path, { action: 'preview', bundle: proposal })).status,
  ).toBe(403);
  await assign(person, [role('import')]);
  const preview = await send(person, path, {
    action: 'preview',
    bundle: proposal,
  });
  expect(preview.status).toBe(200);
  const plan = (await preview.json()).data;
  expect(plan).toMatchObject({
    linkedCompanies: 2,
    linkedContacts: 1,
    conflicts: [],
  });
  const request = {
      action: 'commit',
      bundle: proposal,
      confirmation: plan.token,
    },
    key = Date.now() + '.' + randomUUID();
  const importState = async () => ({
    receipts: (
      await connection.query
        .selectFrom('mutationReceipts')
        .select('id')
        .orderBy('id')
        .execute()
    ).map((row) => row.id),
    firms: await connection.query
      .selectFrom('officeAcqMembers')
      .selectAll()
      .execute(),
    contacts: await connection.query
      .selectFrom('officeAcqPeople')
      .selectAll()
      .execute(),
  });
  const prior = await importState();
  expect((await send(person, path, request, 'POST', key)).status).toBe(200);
  expect(
    (await send(person, path, request, 'POST', key)).headers.get(
      'Idempotency-Replayed',
    ),
  ).toBe('true');
  const committed = await importState();
  expect(committed.receipts).toHaveLength(prior.receipts.length + 1);
  expect(committed.firms).toHaveLength(prior.firms.length);
  expect(committed.contacts).toHaveLength(prior.contacts.length);
  const mismatch = await send(
    person,
    path,
    { ...request, bundle: { ...proposal, label: 'Another package' } },
    'POST',
    key,
  );
  expect(mismatch.status).toBe(409);
  expect((await mismatch.json()).error.reason).toBe('OPERATION_CONFLICT');
  expect(await importState()).toEqual(committed);
  const fresh = fixture('new-ordinary');
  fresh.companies[0].country = 'DE';
  fresh.companies[1].country = 'CH';
  fresh.companies[0].contacts[0].country = 'AT';
  fresh.events![0].gmailId = '1234567890abcdef';
  const draft = async (user: typeof person, bundle: typeof fresh) => {
    const r = await send(user, path, {
      action: 'preview',
      bundle,
      details: true,
    });
    expect(r.status).toBe(200);
    return (await r.json()).data;
  };
  // The first occurrence of a duplicate must be visible in the conflict
  // filter too. A reviewer can keep either row after checking its source.
  const duplicates = structuredClone(fresh);
  duplicates.companies[1].externalId = duplicates.companies[0].externalId;
  const repeatedFirm = await draft(person, duplicates);
  expect(repeatedFirm).toMatchObject({
    newCompanies: 0,
    newContacts: 0,
    rows: [
      { code: 'blocked', contacts: [{ code: 'blocked' }] },
      { code: 'blocked' },
    ],
  });
  const sharedPerson = structuredClone(fresh);
  sharedPerson.companies[1].contacts = structuredClone(
    fresh.companies[0].contacts,
  );
  const repeatedContact = await draft(person, sharedPerson);
  expect(repeatedContact).toMatchObject({
    newCompanies: 0,
    newContacts: 0,
    rows: [
      { code: 'blocked', contacts: [{ code: 'blocked' }] },
      { code: 'blocked', contacts: [{ code: 'blocked' }] },
    ],
  });
  const reviewed = await draft(person, fresh);
  expect(reviewed).toMatchObject({
    newCompanies: 2,
    newContacts: 1,
    conflicts: [],
  });
  const commit = {
    action: 'commit',
    bundle: fresh,
    confirmation: reviewed.token,
  };
  expect((await send(person, path, commit)).status).toBe(200);
  const linked = await draft(person, fresh);
  expect(linked).toMatchObject({
    newCompanies: 0,
    newContacts: 0,
    linkedCompanies: 2,
    linkedContacts: 1,
  });
  expect(linked.rows[0].differences).toEqual([]);
  const firmId = linked.rows[0].companyId,
    secondId = linked.rows[1].companyId,
    contactId = linked.rows[0].contacts[0].contactId;
  const alias = structuredClone(fresh);
  alias.companies.push({
    ...alias.companies[0],
    externalId: 'another-firm-id',
    companyId: firmId,
    contacts: [
      {
        ...alias.companies[0].contacts[0],
        externalId: 'another-person-id',
        contactId,
      },
    ],
    facts: [],
  });
  const collision = await draft(person, alias);
  expect(collision).toMatchObject({
    linkedCompanies: 1,
    linkedContacts: 0,
    newCompanies: 0,
    newContacts: 0,
    rows: [
      { code: 'blocked', contacts: [{ code: 'blocked' }] },
      { code: 'linked' },
      { code: 'blocked', contacts: [{ code: 'blocked' }] },
    ],
  });
  const beforeCollision = await importState();
  expect(
    (
      await send(person, path, {
        action: 'commit',
        bundle: alias,
        confirmation: collision.token,
      })
    ).status,
  ).toBe(409);
  expect(await importState()).toEqual(beforeCollision);
  // The immutable membership remembers the source, while the active
  // grouping and eligibility must follow the current native industry.
  const projectedCompany = async () => {
    const response = await person.fetch(view);
    expect(response.status).toBe(200);
    return (await response.json()).data.rows.find(
      (row: { id: string }) => row.id === firmId,
    );
  };
  expect(await projectedCompany()).toMatchObject({
    industry: 'Hydraulik',
    country: 'DE',
    contacts: [{ country: 'AT' }],
    eligible: false,
  });
  expect(
    (
      await send(
        person,
        '/companies/' + firmId,
        { industry: 'fastenerTechnology' },
        'PATCH',
      )
    ).status,
  ).toBe(200);
  expect(await projectedCompany()).toMatchObject({
    industry: 'Verbindungstechnik',
    eligible: true,
  });
  const incoming = structuredClone(fresh);
  incoming.companies[0].contacts[0].jobTitle = 'Purchasing';
  const review = (await draft(person, incoming)).rows[0];
  expect(review.differences).toEqual([
    { field: 'industry', current: 'fastenerTechnology', incoming: 'Hydraulik' },
  ]);
  expect(review.contacts[0].differences).toEqual([
    { field: 'jobTitle', current: '', incoming: 'Purchasing' },
  ]);
  expect(review.contacts[0].contactId).toBe(contactId);
  expect(
    (await send(person, path, { ...commit, confirmation: linked.token }))
      .status,
  ).toBe(409);
  expect(await projectedCompany()).toMatchObject({
    industry: 'Verbindungstechnik',
    eligible: true,
  });
  expect(
    await connection.query
      .selectFrom('officeAcqMembers')
      .select('industry')
      .where('companyId', '=', firmId)
      .executeTakeFirst(),
  ).toEqual({ industry: 'Hydraulik' });
  expect(
    (
      await send(
        person,
        '/companies/' + secondId,
        { name: fresh.companies[0].name },
        'PATCH',
      )
    ).status,
  ).toBe(200);
  const ambiguous = fixture('ambiguous');
  ambiguous.companies[0].name = fresh.companies[0].name;
  expect((await draft(person, ambiguous)).rows[0]).toMatchObject({
    code: 'ambiguous',
    candidates: expect.arrayContaining([
      expect.objectContaining({ id: firmId }),
      expect.objectContaining({ id: secondId }),
    ]),
  });
  expect(
    (
      await send(
        person,
        '/contacts/' + contactId,
        { companyId: secondId },
        'PATCH',
      )
    ).status,
  ).toBe(200);
  expect(
    (await send(person, path, { ...commit, confirmation: linked.token }))
      .status,
  ).toBe(409);
  fresh.companies[1].contacts = fresh.companies[0].contacts.splice(0);
  const changed = await draft(person, fresh);
  expect(changed.conflicts).toEqual([]);
  const moveInput = {
    action: 'commit',
    bundle: fresh,
    confirmation: changed.token,
  };
  const moveKey = Date.now() + '.' + randomUUID();
  const afterMove = async () => ({
    ...(await importState()),
    events: await connection.query
      .selectFrom('officeAcqEvents')
      .selectAll()
      .orderBy('id')
      .execute(),
    participants: await connection.query
      .selectFrom('officeAcqEventPeople')
      .selectAll()
      .orderBy('id')
      .execute(),
    facts: await connection.query
      .selectFrom('officeAcqFacts')
      .selectAll()
      .orderBy('id')
      .execute(),
    nativeContacts: await connection.query
      .selectFrom('crmContacts')
      .selectAll()
      .orderBy('id')
      .execute(),
    nativeCompanies: await connection.query
      .selectFrom('crmCompanies')
      .selectAll()
      .orderBy('id')
      .execute(),
  });
  const previous = await afterMove();
  expect((await send(person, path, moveInput, 'POST', moveKey)).status).toBe(
    200,
  );
  const moved = await afterMove();
  expect(moved.receipts).toHaveLength(previous.receipts.length + 1);
  expect(moved.nativeContacts).toEqual(previous.nativeContacts);
  expect(moved.nativeCompanies).toEqual(previous.nativeCompanies);
  const replay = await send(person, path, moveInput, 'POST', moveKey);
  expect(replay.status).toBe(200);
  expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
  expect(await afterMove()).toEqual(moved);
  expect(await draft(person, fresh)).toMatchObject({
    newCompanies: 0,
    newContacts: 0,
    linkedCompanies: 2,
    linkedContacts: 1,
    conflicts: [],
  });
  const history = (
    await (
      await person.fetch(
        '/workspace/acquisition?timeline=1&contactId=' + contactId,
      )
    ).json()
  ).data;
  expect(history).toMatchObject([
    { companyId: firmId, people: [{ contactId, companyId: firmId }] },
  ]);
  const projection = (await (await person.fetch(view)).json()).data.rows;
  expect(projection.find((r: { id: string }) => r.id === firmId)).toMatchObject(
    { contacts: [], employment: [{ contactId, validTo: expect.any(String) }] },
  );
  expect(
    projection.find((r: { id: string }) => r.id === secondId),
  ).toMatchObject({ contacts: [{ id: contactId, current: true }] });
  expect(
    await connection.query
      .selectFrom('officeAcqMembers')
      .select('id')
      .where('mandateId', '=', keys.synthetic)
      .execute(),
  ).toHaveLength(4);
  const missing = await person.fetch(
    '/companies?memberMetric=noContacts&selection=1',
  );
  expect(missing.status).toBe(200);
  const missingIds = (await missing.json()).data.map(
    (r: { id: string }) => r.id,
  );
  expect(missingIds).toContain(firmId);
  expect(missingIds).not.toContain(secondId);
  const report = await person.fetch('/dashboard?scope=team');
  expect(report.status).toBe(200);
  expect((await report.json()).data.attention.noContacts).toBe(
    missingIds.length,
  );
  // Narrow individual fields on this isolated role without changing record scope.
  // The account still owns its mandate and may read the company name.
  const sets = app.container.resolve(authorizationToken).permissionSets;
  const rep = 'crm-sales-representative';
  const original = await sets.get(rep);
  if (!original) throw Error('Expected the seeded representative role');
  const restrictFields = (
    entity: 'companies' | 'contacts',
    hidden: string[],
  ) => {
    const remaining = original.grants.filter(
      (g) => g.resource.id !== 'crm.' + entity,
    );
    expect(remaining.length).toBe(original.grants.length - 1);
    return sets.update(rep, {
      key: rep,
      grants: [
        ...remaining,
        {
          resource: {
            type: 'database.collection',
            id: entity === 'companies' ? 'crmCompanies' : 'crmContacts',
          },
          actions: [
            {
              action: 'read',
              policy: {
                type: 'database',
                recordAccess: ['allRecords'],
                fields: fieldsFor(entity).filter(
                  (field) => !hidden.includes(field),
                ),
              },
            },
          ],
        },
      ],
    });
  };
  try {
    await restrictFields('contacts', ['employed', 'email', 'phone']);
    const stats = await person.fetch('/contacts/statistics');
    expect(stats.status).toBe(200);
    const limitedStats = (await stats.json()).data;
    expect(limitedStats.metrics.total).toBeGreaterThan(0);
    expect(limitedStats.members.inactiveContacts).toEqual([]);
    expect(limitedStats.members.missingContact).toEqual([]);
    expect(limitedStats.metrics).toMatchObject({
      inactiveContacts: null,
      missingContact: null,
    });
    const coverage = await person.fetch('/companies/statistics');
    expect(coverage.status).toBe(200);
    expect((await coverage.json()).data).toMatchObject({
      metrics: { noContacts: null },
      members: { noContacts: [] },
    });
    const restrictedDashboard = await person.fetch('/dashboard?scope=team');
    expect(restrictedDashboard.status).toBe(200);
    const attention = (await restrictedDashboard.json()).data.attention;
    expect(attention).not.toHaveProperty('noContacts');
    expect(attention).not.toHaveProperty('missingContact');
    for (const [entity, metric] of [
      ['contacts', 'missingContact'],
      ['companies', 'noContacts'],
    ]) {
      for (const suffix of ['', '/export']) {
        const response = await person.fetch(
          '/' + entity + suffix + '?memberMetric=' + metric,
        );
        // The representative has no export capability.
        if (suffix === '/export') expect(response.status).toBe(403);
        else {
          expect(response.status).toBe(200);
          expect((await response.json()).data).toEqual([]);
        }
      }
    }
    await restrictFields('companies', ['country']);
    expect((await projectedCompany()).country).toBeUndefined();
    const hiddenCountries = (await draft(person, ambiguous)).rows[0].candidates;
    expect(hiddenCountries).toHaveLength(2);
    for (const option of hiddenCountries)
      expect(option).not.toHaveProperty('country');
    const limited = await person.fetch(view + '&companyId=' + secondId);
    expect(limited.status).toBe(200);
    const limitedSummary = (await limited.json()).data[0].summary;
    expect(limitedSummary.country).toBeUndefined();
    expect(limitedSummary.contacts[0].country).toBe('AT');
    await restrictFields('companies', ['industry']);
    const native = await person.fetch('/companies/' + firmId);
    expect(native.status).toBe(200);
    const record = (await native.json()).data.record;
    expect(record.name).toBe(fresh.companies[0].name);
    expect(record.industry).toBeUndefined();
    expect((await person.fetch(view)).status).toBe(403);
    expect(
      (await person.fetch('/workspace/acquisition?companyId=' + firmId)).status,
    ).toBe(403);
    expect((await send(person, path, request, 'POST', key)).status).toBe(403);
  } finally {
    await sets.update(rep, { key: rep, grants: original.grants });
  }
  expect(await projectedCompany()).toMatchObject({
    industry: 'Verbindungstechnik',
  });
  // Company details and the mail index must honor the same scope as the list.
  const companyQuery = '&companyId=' + firmId;
  const secondView = '/workspace/acquisition?mandate=second';
  const mailQuery = '&timeline=mail';
  expect((await person.fetch(secondView + companyQuery)).status).toBe(403);
  expect((await person.fetch(secondView + mailQuery)).status).toBe(403);
  await assign(person, [role('import'), role('read', 'second')]);
  const readRows = async (url: string) => {
    const response = await person.fetch(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    return (await response.json()).data;
  };
  const former = await readRows(view + companyQuery);
  const current = await readRows(view + '&companyId=' + secondId);
  expect(former).toHaveLength(1);
  expect(current).toHaveLength(1);
  const pair: CompanySummary[] = [former[0].summary, current[0].summary];
  expect(pair).toEqual(
    [firmId, secondId].map((id) =>
      projection.find((row: CompanySummary) => row.id === id),
    ),
  );
  expect(pair[0].country).toBe('DE');
  expect(pair[1].country).toBe('CH');
  expect(pair[1].contacts[0].country).toBe('AT');
  expect(pastAssignments(pair[0])).toMatchObject([{ contactId }]);
  expect(pair.filter(metrics.historical).map((row) => row.id)).toEqual([
    firmId,
  ]);
  expect(pair.filter(metrics.noContacts).map((row) => row.id)).toEqual([
    firmId,
  ]);
  expect(personCounts(pair).people).toBe(1);
  for (const [industry, people] of [
    ['Hydraulik', 1],
    ['Verbindungstechnik', 0],
  ] as const) {
    const group = pair.filter((row) => row.industry === industry);
    expect(group).toHaveLength(1);
    expect(personCounts(group).people).toBe(people);
  }
  expect(await readRows(secondView + companyQuery)).toEqual([]);
  expect(await readRows(view + mailQuery)).toMatchObject([
    { companyId: firmId },
  ]);
  expect(await readRows(secondView + mailQuery)).toEqual([]);
  expect(await readRows(view + mailQuery + '&companyId=' + secondId)).toEqual(
    [],
  );
  const changedSource = structuredClone(fresh);
  const company = changedSource.companies[1];
  company.industry = 'Verbindungstechnik';
  const sourceMismatch = await draft(person, changedSource);
  const issue = 'SOURCE_INDUSTRY_MISMATCH:' + company.externalId;
  expect(sourceMismatch.conflicts).toContain(issue);
  expect(sourceMismatch.rows[1]).toMatchObject({
    code: 'blocked',
    issues: [issue],
  });
  expect(
    (
      await send(person, path, {
        action: 'commit',
        bundle: changedSource,
        confirmation: sourceMismatch.token,
      })
    ).status,
  ).toBe(409);
  company.industry = 'hydraulics';
  expect((await draft(person, changedSource)).conflicts).toEqual([]);
  const emptyCountries = structuredClone(fresh);
  emptyCountries.companies[1].industry = '';
  emptyCountries.companies[1].country = '';
  emptyCountries.companies[1].contacts[0].country = '';
  const emptyPreview = await draft(person, emptyCountries);
  expect(emptyPreview.conflicts).toEqual([]);
  expect(
    (
      await send(person, path, {
        action: 'commit',
        bundle: emptyCountries,
        confirmation: emptyPreview.token,
      })
    ).status,
  ).toBe(200);
  expect(
    (await readRows(view + '&companyId=' + secondId))[0].summary,
  ).toMatchObject({
    industry: 'Hydraulik',
    country: 'CH',
    contacts: [{ id: contactId, country: 'AT' }],
  });
  // Departure and re-entry are separate intervals for the same native contact.
  const employmentView = async (): Promise<CompanySummary> =>
    (await readRows(view + '&companyId=' + secondId))[0].summary;
  const changeEmployment = async (employed: boolean) => {
    const response = await send(
      person,
      '/contacts/' + contactId,
      { employed },
      'PATCH',
    );
    expect(response.status).toBe(200);
    return employmentView();
  };
  const membershipBefore = await importState();
  const departed = await changeEmployment(false);
  expect(departed.contacts).toMatchObject([
    { id: contactId, current: false, quality: 'historical' },
  ]);
  expect(personCounts([departed]).people).toBe(0);
  expect(metrics.noContacts(departed)).toBe(true);
  expect(pastAssignments(departed)).toMatchObject([
    { contactId, validFrom: expect.any(String), validTo: expect.any(String) },
  ]);
  const nativeData = async (url: string) => {
    const response = await person.fetch(url);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  const gaps = async () =>
    (await nativeData('/companies?memberMetric=noContacts&selection=1')).map(
      (row: { id: string }) => row.id,
    );
  expect(await gaps()).toContain(secondId);
  expect(
    (await nativeData('/contacts/statistics')).members.inactiveContacts,
  ).toContain(contactId);
  const resumed = await changeEmployment(true);
  expect(personCounts([resumed]).people).toBe(1);
  expect(metrics.noContacts(resumed)).toBe(false);
  expect(pastAssignments(resumed)).toEqual(pastAssignments(departed));
  expect(
    resumed.employment?.filter((period) => period.validTo === null),
  ).toMatchObject([{ contactId, validFrom: expect.any(String) }]);
  expect(await gaps()).not.toContain(secondId);
  expect(
    (await nativeData('/contacts/statistics')).members.inactiveContacts,
  ).not.toContain(contactId);
  expect((await importState()).contacts).toEqual(membershipBefore.contacts);
  expect(await readRows(view + '&timeline=1&contactId=' + contactId)).toEqual(
    history,
  );
  // Two owners can choose the same slug. No implicit union or arbitrary choice.
  await connection.query
    .updateTable('officeAcqMandates')
    .set({ slug: 'synthetic', ownerId: other.user.id })
    .where('id', '=', keys.second)
    .execute();
  for (const url of [
    view,
    view + companyQuery,
    view + mailQuery,
    view + '&timeline=1',
    '/workspace/acquisition',
  ])
    expect((await person.fetch(url)).status).toBe(409);
  expect(
    (await send(person, path, { action: 'preview', bundle: fresh })).status,
  ).toBe(409);
  await connection.query
    .updateTable('officeAcqMandates')
    .set({ slug: 'second', ownerId: admin.user.id })
    .where('id', '=', keys.second)
    .execute();
  await assign(person, []);
  const afterRevocation = await importState();
  expect((await send(person, path, request, 'POST', key)).status).toBe(403);
  expect(await importState()).toEqual(afterRevocation);
  expect((await person.fetch(view)).status).toBe(403);
  await assign(other, [role('cover')]);
  expect(
    (await send(other, path, { action: 'preview', bundle: proposal })).status,
  ).toBe(200);
  const temporary = await draft(other, proposal);
  const before = await connection.query
    .selectFrom('mutationReceipts')
    .select('id')
    .execute();
  vi.setSystemTime(new Date(Date.now() + 86400000));
  try {
    expect(
      (
        await send(other, path, {
          action: 'commit',
          bundle: proposal,
          confirmation: temporary.token,
        })
      ).status,
    ).toBe(403);
    expect((await other.fetch(view)).status).toBe(403);
    expect((await workspace(other)).acquisitionAccess).toBe(false);
    expect(
      await connection.query
        .selectFrom('mutationReceipts')
        .select('id')
        .execute(),
    ).toEqual(before);
  } finally {
    vi.useRealTimers();
  }
  await assign(other, []);
  expect(
    (await send(other, path, { action: 'preview', bundle: proposal })).status,
  ).toBe(403);
});
