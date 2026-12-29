// @vitest-environment node
import { scaleBundle } from './acquisition-scale-fixture.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { mutationDigest } from '@nocobase/app-server/router';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { fieldsFor } from '../../server/providers/crm/schema.js';
import { entityGrant } from '../../server/providers/crm/resources.js';
import type { ImportPreview } from '../../server/providers/crm/acquisition.js';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import type {
  Bundle,
  Fact,
} from '../../server/providers/crm/acquisition-model.js';
import type { TimelineEvent } from '../../server/providers/crm/acquisition-timeline.js';
// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'synthetic');
const test = createAppTest({
  createServer: createStandaloneServer,
  scope: 'test',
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
test('runs the complete import and employer correction with explicit ordinary-user mandate roles', async ({
  testApp,
  connection,
  request,
  onTestFinished,
}) => {
  // Operational import must work with the historical one-account gate closed.
  process.env.OFFICE_ACQUISITION_IMPORT = '0';
  onTestFinished(() => {
    process.env.OFFICE_ACQUISITION_IMPORT = '1';
  });
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const q = connection.query;
  const path = '/workspace/acquisition/import';
  const view = '/workspace/acquisition?mandate=synthetic';
  const mid = 'a'.repeat(64),
    foreignMid = 'b'.repeat(64);
  const bundle = scaleBundle();
  for (const [id, slug] of [
    [mid, bundle.mandate],
    [foreignMid, 'foreign'],
  ]) {
    await q
      .insertInto('officeAcqMandates')
      .values({
        id,
        slug,
        ownerId: admin.user.id,
        label: slug,
        programIndustries: JSON.stringify(bundle.programIndustries),
      })
      .execute();
  }
  const operationKey = () => Date.now() + '.' + randomUUID();
  const send = (
    user: typeof admin,
    route: string,
    body: unknown,
    key = operationKey(),
    method = 'POST',
  ) =>
    user.fetch(route, {
      method,
      headers: {
        'content-type': 'application/json',
        Origin: 'http://localhost',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  const readRole = 'office-acq-read-' + mid,
    importRole = 'office-acq-import-' + mid;
  const seller = 'crm-sales-manager';
  const credentialsFor = (name: string) => ({
    email: name + '@example.test',
    password: 'synthetic-member-123',
  });
  async function operator(name: string, role: string) {
    const credentials = credentialsFor(name);
    const response = await send(admin, '/users', {
      ...credentials,
      name,
      roleScopes: { app: [seller, role] },
    });
    expect(response.status).toBe(201);
    expect((await response.json()).data.roleScopes.app).toEqual([seller, role]);
    return signIn(testApp, credentials);
  }
  const importer = await operator('scale-importer', importRole);
  const reader = await operator('scale-reader', readRole);
  const foreign = await operator(
    'scale-foreign',
    'office-acq-import-' + foreignMid,
  );

  const timings: {
    phase: string;
    ms: number;
    rssStartMiB: number;
    rssObservedMiB: number;
  }[] = [];
  const mib = (bytes: number) => Math.round(bytes / (1024 * 1024));
  async function measure<T>(phase: string, request: () => Promise<T>) {
    const rssStart = process.memoryUsage.rss();
    let rssObserved = rssStart;
    const sample = () => {
      rssObserved = Math.max(rssObserved, process.memoryUsage.rss());
    };
    const timer = setInterval(sample, 10);
    const start = performance.now();
    try {
      return await request();
    } finally {
      clearInterval(timer);
      sample();
      timings.push({
        phase,
        ms: Math.round(performance.now() - start),
        rssStartMiB: mib(rssStart),
        rssObservedMiB: mib(rssObserved),
      });
    }
  }
  async function preview(user: typeof admin, source: Bundle, phase?: string) {
    const request = async () => {
      const response = await send(user, path, {
        action: 'preview',
        bundle: source,
        details: true,
      });
      expect(response.status).toBe(200);
      const { rows, ...summary } = (await response.json()).data;
      expect(rows).toHaveLength(source.companies.length);
      return summary;
    };
    return phase ? measure(phase, request) : request();
  }
  const commit = (source: Bundle, confirmation: string) => ({
    action: 'commit',
    bundle: source,
    confirmation,
  });
  async function read<T>(user: typeof admin, url: string): Promise<T> {
    const response = await user.fetch(url);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }
  type Identified = { id: string };
  const ids = (rows: Identified[]) => rows.map((row) => row.id).sort();
  const tables = [
    'crmCompanies',
    'crmContacts',
    'crmHistory',
    'officeAcqMembers',
    'officeAcqPeople',
    'officeAcqSources',
    'officeAcqTerms',
    'officeAcqFacts',
    'officeAcqEvents',
    'officeAcqEventPeople',
    'mutationReceipts',
  ] as const;
  async function counts() {
    const entries = await Promise.all(
      tables.map(async (table) => {
        const row = await q
          .selectFrom(table)
          .select((eb) => [eb.fn.countAll().as('total')])
          .executeTakeFirstOrThrow();
        return [table, Number(row.total)] as const;
      }),
    );
    return Object.fromEntries(entries);
  }
  const delta = (
    before: Awaited<ReturnType<typeof counts>>,
    after: typeof before,
  ) =>
    Object.fromEntries(
      tables.map((table) => [table, after[table] - before[table]]),
    );

  // The competing mandate uses the same source IDs in all four linked inventories.
  const competing = structuredClone(bundle);
  competing.mandate = 'foreign';
  competing.companies = competing.companies.slice(0, 2);
  for (const company of competing.companies) company.name += ' foreign';
  competing.events = competing.events!.slice(0, 1);
  competing.events[0].companyName += ' foreign';
  expect(
    (
      await send(
        foreign,
        path,
        commit(competing, (await preview(foreign, competing)).token),
      )
    ).status,
  ).toBe(200);

  const beforeImport = await counts();
  const activeUsers = await q
    .selectFrom('user')
    .select('id')
    .where('deletedAt', 'is', null)
    .where('disabledAt', 'is', null)
    .execute();
  expect(ids(activeUsers.map(({ id }) => ({ id: String(id) })))).toEqual(
    ids([admin.user, importer.user, reader.user, foreign.user]),
  );
  for (const user of [admin, importer]) {
    expect((await user.fetch('/workspace/next/directory')).status).toBe(403);
    for (const confirmation of [undefined, '0'.repeat(64)]) {
      const denied = await send(user, '/workspace/next/import', {
        domain: 'reference',
        raw: '{}',
        confirmation,
      });
      expect(denied.status).toBe(403);
    }
  }
  expect(await counts()).toEqual(beforeImport);
  expect((await request(view)).status).toBe(401);
  expect((await reader.fetch(view)).status).toBe(200);
  expect((await foreign.fetch(view)).status).toBe(403);
  expect(
    (await importer.fetch('/workspace/acquisition?mandate=foreign')).status,
  ).toBe(403);
  for (const forbidden of [reader, foreign, admin]) {
    expect(
      (await send(forbidden, path, { action: 'preview', bundle })).status,
    ).toBe(403);
  }
  const plan = await preview(importer, bundle, 'initial-preview');
  expect(plan).toMatchObject({
    companies: 815,
    contacts: 698,
    facts: 6584,
    events: 830,
    participants: 871,
    newCompanies: 815,
    newContacts: 698,
    conflicts: [],
  });
  expect((await send(importer, path, commit(bundle, 'invalid'))).status).toBe(
    409,
  );
  expect(await counts()).toEqual(beforeImport);
  const initial = commit(bundle, plan.token),
    initialKey = operationKey();
  await measure('initial-commit', async () => {
    const response = await send(importer, path, initial, initialKey);
    expect(response.status).toBe(200);
    // Drain the first response as a transport would, but recover its receipt
    // through the next authenticated session.
    await response.arrayBuffer();
  });
  const afterImport = await counts();
  const account = await read<{ roleScopes: { app: string[] } }>(
    admin,
    '/users/' + importer.user.id,
  );
  expect(account.roleScopes.app).toEqual([seller, importRole]);
  expect(delta(beforeImport, afterImport)).toEqual({
    crmCompanies: 815,
    crmContacts: 698,
    crmHistory: 1513,
    officeAcqMembers: 815,
    officeAcqPeople: 698,
    officeAcqSources: 12,
    officeAcqTerms: 4,
    officeAcqFacts: 6584,
    officeAcqEvents: 830,
    officeAcqEventPeople: 871,
    mutationReceipts: 1,
  });
  const returningImporter = await signIn(
    testApp,
    credentialsFor('scale-importer'),
  );
  expect(returningImporter.user.id).toBe(importer.user.id);
  await measure('receipt-after-sign-in', async () => {
    const retry = await send(returningImporter, path, initial, initialKey);
    expect(retry.status).toBe(200);
    expect(retry.headers.get('Idempotency-Replayed')).toBe('true');
    expect((await retry.json()).data).toEqual({ ...plan, committed: true });
  });
  const again = await preview(importer, bundle, 'repeat-preview');
  expect(again).toMatchObject({
    newCompanies: 0,
    newContacts: 0,
    linkedCompanies: 815,
    linkedContacts: 698,
    conflicts: [],
  });
  expect((await send(importer, path, commit(bundle, again.token))).status).toBe(
    200,
  );
  expect(await counts()).toEqual({
    ...afterImport,
    mutationReceipts: afterImport.mutationReceipts + 1,
  });

  type Summary = Identified & {
    name: string;
    program: string;
    contacts: Identified[];
  };
  const rows = async () => (await read<{ rows: Summary[] }>(reader, view)).rows;
  const initialRows = await rows();
  expect(initialRows).toHaveLength(815);
  expect(initialRows.flatMap((row) => row.contacts)).toHaveLength(698);
  expect(initialRows.filter((row) => row.program === 'company')).toHaveLength(
    408,
  );
  // Resume the ordered native result after logging in again. The entire
  // 815-company mandate must agree with the nine CRM pages, without repeats.
  const pageSize = 100;
  const paged: Identified[] = [];
  let browsing = reader;
  for (
    let page = 1;
    page <= Math.ceil(initialRows.length / pageSize);
    page += 1
  ) {
    if (page === 2)
      browsing = await signIn(testApp, credentialsFor('scale-reader'));
    const query = new URLSearchParams({
      ownerId: importer.user.id,
      orderBy: 'name',
      page: String(page),
      pageSize: String(pageSize),
    });
    const result = await browsing.fetch('/companies?' + query);
    expect(result.status).toBe(200);
    const slice = await result.json();
    expect(slice.meta).toMatchObject({
      page,
      pageSize,
      total: initialRows.length,
    });
    expect(slice.data).toHaveLength(
      Math.min(pageSize, initialRows.length - paged.length),
    );
    paged.push(...slice.data);
  }
  expect(ids(paged)).toEqual(ids(initialRows));
  const former = initialRows.find(
    (row) => row.name === bundle.companies[0].name,
  )!;
  const current = initialRows.find(
    (row) => row.name === bundle.companies[698].name,
  )!;
  const contactId = former.contacts[0].id;
  const foreignRows = await read<{ rows: Summary[] }>(
    foreign,
    '/workspace/acquisition?mandate=foreign',
  );
  expect(foreignRows.rows).toHaveLength(2);
  expect(foreignRows.rows.map((row) => row.id)).not.toContain(former.id);
  for (const suffix of [
    '',
    '&timeline=1',
    '&timeline=mail',
    '&companyId=' + former.id,
  ]) {
    expect((await foreign.fetch(view + suffix)).status).toBe(403);
  }
  expect(
    (await foreign.fetch(view + '&companyId=' + randomUUID())).status,
  ).toBe(403);
  for (const suffix of [
    '&companyId=' + former.id,
    '&timeline=1&contactId=' + contactId,
  ]) {
    expect(
      await read(foreign, '/workspace/acquisition?mandate=foreign' + suffix),
    ).toEqual([]);
  }

  type CompanyDetail = { facts: Fact[]; history: Fact[] };
  const detail = async (id: string) =>
    (await read<CompanyDetail[]>(reader, view + '&companyId=' + id))[0];
  const oldDetail = await detail(former.id);
  const timeline = (filter = '') =>
    read<TimelineEvent[]>(reader, view + '&timeline=1' + filter);
  const history = await timeline('&contactId=' + contactId);
  expect(history.length).toBeGreaterThan(0);
  const timelineRows = await timeline();
  expect(timelineRows).toHaveLength(830);
  for (const rows of [history, timelineRows]) {
    expect(JSON.stringify(rows)).not.toContain('Synthetic event');
    expect(JSON.stringify(rows)).not.toContain('Synthetic only');
  }
  expect(await timeline('&companyId=' + former.id)).toHaveLength(2);
  const mail = await read<{ gmailId: string }[]>(
    reader,
    view + '&timeline=mail',
  );
  expect(mail).toHaveLength(2);
  expect(
    mail.find((link) => link.gmailId === bundle.events![0].gmailId),
  ).toMatchObject({
    companyId: former.id,
    contacts: [{ id: contactId }],
    bounce: true,
    away: false,
  });
  expect(
    mail.find((link) => link.gmailId === bundle.events![1].gmailId),
  ).toMatchObject({
    bounce: false,
    away: true,
  });
  async function coverage() {
    const filter = '?memberMetric=noContacts';
    const response = await reader.fetch('/companies' + filter + '&selection=1');
    expect(response.status).toBe(200);
    const selection = await response.json();
    expect(selection.meta.total).toBe(selection.data.length);
    expect(selection.data[0]).not.toHaveProperty('name');
    expect(
      ids(await read<Identified[]>(reader, '/companies/export' + filter)),
    ).toEqual(ids(selection.data));
    return ids(selection.data);
  }
  const contactFilter = '?memberMetric=missingContact&orderBy=-name';
  expect(
    ids(await read<Identified[]>(reader, '/contacts/export' + contactFilter)),
  ).toEqual(
    ids(
      await read<Identified[]>(
        reader,
        '/contacts' + contactFilter + '&selection=1',
      ),
    ),
  );
  expect((await reader.fetch('/contacts?memberMetric=noContacts')).status).toBe(
    400,
  );
  const beforeCoverage = await coverage();
  expect(beforeCoverage).toHaveLength(117);
  expect(beforeCoverage).toContain(current.id);
  expect(beforeCoverage).not.toContain(former.id);

  // Change the CRM employer after preview, then review the corrected source.
  const stale = await preview(importer, bundle);
  expect(
    (
      await send(
        importer,
        '/contacts/' + contactId,
        { companyId: current.id },
        operationKey(),
        'PATCH',
      )
    ).status,
  ).toBe(200);
  const beforeCorrection = await counts();
  expect(beforeCorrection.crmHistory).toBe(afterImport.crmHistory + 1);
  const correctionKey = operationKey();
  expect(
    (await send(importer, path, commit(bundle, stale.token), correctionKey))
      .status,
  ).toBe(409);
  expect(await counts()).toEqual(beforeCorrection);
  const correction = structuredClone(bundle);
  const from = correction.companies[0],
    to = correction.companies[698];
  to.contacts.push(...from.contacts.splice(0));
  to.facts.push(...from.facts.filter((fact) => !!fact.contactExternalId));
  from.facts = from.facts.filter((fact) => !fact.contactExternalId);
  const profile = from.facts.find((fact) => fact.key === 'profile-3')!;
  profile.source = 'https://example.invalid/synthetic-corrected';
  const corrected = await preview(importer, correction, 'corrected-preview');
  expect(corrected).toMatchObject({
    conflicts: [],
    linkedCompanies: 815,
    linkedContacts: 698,
  });
  const correctedInput = commit(correction, corrected.token);
  for (const forbidden of [reader, foreign]) {
    expect(
      (await send(forbidden, path, correctedInput, correctionKey)).status,
    ).toBe(403);
  }
  expect(await counts()).toEqual(beforeCorrection);
  async function setMandateRole(role: string) {
    const changed = await send(
      admin,
      '/users/' + importer.user.id,
      { roleScopes: { app: [seller, role] } },
      operationKey(),
      'PATCH',
    );
    expect(changed.status).toBe(200);
    expect((await changed.json()).data.roleScopes.app).toEqual([seller, role]);
  }
  await setMandateRole(readRole);
  const withdrawn = await counts();
  expect(withdrawn).toEqual({
    ...beforeCorrection,
    mutationReceipts: beforeCorrection.mutationReceipts + 1,
  });
  expect((await returningImporter.fetch(view)).status).toBe(200);
  expect(
    (await send(returningImporter, path, correctedInput, correctionKey)).status,
  ).toBe(403);
  expect(
    (await send(returningImporter, path, initial, initialKey)).status,
  ).toBe(403);
  expect(await counts()).toEqual(withdrawn);

  await setMandateRole(importRole);
  const restored = await counts();
  expect(restored).toEqual({
    ...withdrawn,
    mutationReceipts: withdrawn.mutationReceipts + 1,
  });
  // Restoring the identical role must still invalidate an unconfirmed review.
  const completed = await send(returningImporter, path, initial, initialKey);
  expect(completed.status).toBe(200);
  expect(completed.headers.get('Idempotency-Replayed')).toBe('true');
  expect((await completed.json()).data).toEqual({ ...plan, committed: true });
  expect(
    (await send(returningImporter, path, correctedInput, correctionKey)).status,
  ).toBe(409);
  expect(await counts()).toEqual(restored);
  const rereviewed = await preview(
    returningImporter,
    correction,
    'preview-after-role-restored',
  );
  expect(rereviewed).toEqual({ ...corrected, token: expect.any(String) });
  expect(rereviewed.token).not.toBe(corrected.token);
  const confirmedCorrection = commit(correction, rereviewed.token);
  await measure('corrected-commit', async () => {
    const response = await send(
      returningImporter,
      path,
      confirmedCorrection,
      correctionKey,
    );
    expect(response.status).toBe(200);
    await response.arrayBuffer();
  });
  const afterCorrection = await counts();
  expect(delta(restored, afterCorrection)).toEqual({
    crmCompanies: 0,
    crmContacts: 0,
    crmHistory: 0,
    officeAcqMembers: 0,
    officeAcqPeople: 0,
    officeAcqSources: 1,
    officeAcqTerms: 0,
    officeAcqFacts: 3,
    officeAcqEvents: 0,
    officeAcqEventPeople: 0,
    mutationReceipts: 1,
  });
  const recovered = await send(
    returningImporter,
    path,
    confirmedCorrection,
    correctionKey,
  );
  expect(recovered.status).toBe(200);
  expect(recovered.headers.get('Idempotency-Replayed')).toBe('true');
  expect((await recovered.json()).data).toEqual({
    ...rereviewed,
    committed: true,
  });
  expect(await counts()).toEqual(afterCorrection);
  const oldProfile = oldDetail.facts.find(
    (fact) => fact.locator === profile.locator,
  )!;
  const updatedDetail = await detail(former.id);
  expect(updatedDetail.history).toContainEqual(oldProfile);
  expect(
    updatedDetail.facts.find((fact) => fact.key === oldProfile.key),
  ).toMatchObject({ revision: 2, source: profile.source });
  expect(
    (await detail(current.id)).facts.filter(
      (fact) => fact.contactId === contactId,
    ),
  ).toHaveLength(2);
  expect(await timeline('&contactId=' + contactId)).toEqual(history);
  expect(await coverage()).toEqual(
    [...beforeCoverage.filter((id) => id !== current.id), former.id].sort(),
  );

  await setMandateRole(readRole);
  expect((await importer.fetch(view)).status).toBe(200);
  expect(
    (await send(importer, path, confirmedCorrection, correctionKey)).status,
  ).toBe(403);
  expect(await counts()).toEqual({
    ...afterCorrection,
    mutationReceipts: afterCorrection.mutationReceipts + 1,
  });
  process.stdout.write(
    'Synthetic acquisition HTTP timings ' +
      JSON.stringify({
        initialCommitBytes: Buffer.byteLength(JSON.stringify(initial)),
        timings,
      }) +
      '\n',
  );
}, 240000);

test('binds duplicate resolution to explicitly chosen firms, contact affiliations and the reviewed CRM revision', async ({
  testApp,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(admin);
  const path = '/workspace/acquisition/import';
  const send = (
    route: string,
    body: unknown,
    method: 'POST' | 'PATCH' = 'POST',
    key = Date.now() + '.' + randomUUID(),
  ) =>
    admin.fetch(route, {
      method,
      headers: {
        'content-type': 'application/json',
        Origin: 'http://localhost',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  const preview = async (bundle: Bundle) => {
    const response = await send(path, {
      action: 'preview',
      bundle,
      details: true,
    });
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  const commit = (bundle: Bundle, confirmation: string) =>
    send(path, { action: 'commit', bundle, confirmation });
  const base: Bundle = {
    version: 1,
    mandate: 'synthetic',
    label: 'Synthetic conflicts',
    programIndustries: ['Verbindungstechnik'],
    companies: [
      {
        externalId: 'bootstrap',
        name: 'Synthetic initial firm',
        industry: 'Hydraulik',
        contacts: [],
        facts: [],
      },
    ],
  };
  const originalInput = {
    action: 'commit',
    bundle: base,
    confirmation: (await preview(base)).token,
  };
  const originalKey = Date.now() + '.' + randomUUID();
  expect((await send(path, originalInput, 'POST', originalKey)).status).toBe(
    200,
  );
  const receipt = await connection.query
    .selectFrom('mutationReceipts')
    .select(['id', 'result'])
    .where('id', '=', mutationDigest([admin.user.id, 'officeAcquisition.import', originalKey]))
    .executeTakeFirstOrThrow();
  const result = typeof receipt.result === 'string'
    ? JSON.parse(receipt.result)
    : receipt.result;
  expect(result.reviewedMandateId).toBeTypeOf('string');
  // Simulate the stored representation from before private imports recorded a mandate ID.
  delete result.reviewedMandateId;
  await connection.query
    .updateTable('mutationReceipts')
    .set({ result: JSON.stringify(result) })
    .where('id', '=', receipt.id)
    .execute();
  const create = async (route: string, values: object) => {
    const response = await send(route, values);
    expect(response.status).toBe(201);
    return (await response.json()).data.id as string;
  };
  const first = await create('/companies', {
    name: 'Synthetic equal firm',
    website: 'https://first.example.invalid', city:'Berlin',country:'DE',
  });
  const other = await create('/companies', {
    name: 'Synthetic equal firm',
    website: 'https://second.example.invalid',
  });
  expect(first).not.toBe(other);
  const contactId = await create('/contacts', {
    name: 'Synthetic moved person',
    companyId: other,
    jobTitle:'Procurement',
    gender: 'unknown',
  });
  const firm = {
    externalId: 'explicit-id',
    name: 'Synthetic equal firm',
    industry: 'Hydraulik',
    contacts: [] as Bundle['companies'][number]['contacts'],
    facts: [],
  };
  const bundle = { ...base, companies: [firm] } satisfies Bundle;
  const incompatible = { ...bundle, programIndustries: ['Other'] };
  const mismatch = await preview(incompatible);
  expect(mismatch.conflicts).toContain('PROGRAM_INDUSTRIES_MISMATCH');
  expect((await commit(incompatible, mismatch.token)).status).toBe(409);
  const byDomain = await preview({...bundle,companies:[{
    ...firm,name:'Different spelling',website:'https://www.first.example.invalid',
  }]});
  expect(byDomain.rows[0].candidates).toMatchObject([{id:first}]);
  const overlap = await preview({...bundle,companies:[{
    ...firm,website:'first.example.invalid',
  }]});
  expect(overlap.rows[0].candidates).toHaveLength(2);
  const ambiguous = await preview(bundle);
  expect(ambiguous).toMatchObject({newCompanies:0,linkedCompanies:0});
  const waiting = await preview({
    ...bundle,
    companies:[{ ...firm, contacts:[{externalId:'pending',name:'Pending'}] }],
  });
  expect(waiting.rows[0].contacts[0].code).toBe('blocked');
  expect(waiting).toMatchObject({newContacts:0,linkedContacts:0});
  expect(ambiguous.rows).toMatchObject([{externalId:firm.externalId,code:'ambiguous',source:base.label}]);
  expect(ambiguous.rows[0].candidates).toEqual(expect.arrayContaining([
    expect.objectContaining({id:first,name:firm.name,city:'Berlin',country:'DE',website:'https://first.example.invalid'}),
    expect.objectContaining({id:other,name:firm.name,website:'https://second.example.invalid'}),
  ]));
  expect(ambiguous.conflicts).toEqual([expect.stringContaining('Kollision')]);
  expect((await commit(bundle, ambiguous.token)).status).toBe(409);

  const linked = {
    ...bundle,
    companies: [{
      ...firm,
      companyId: first,
      contacts: [{ externalId: 'moved-id', name: 'Synthetic moved person', contactId }],
    }],
  } satisfies Bundle;
  const wrongEmployer = await preview(linked);
  expect(wrongEmployer).toMatchObject({
    newContacts:0,linkedContacts:0,newCompanies:0,linkedCompanies:0,
    rows:[{code:'blocked',contacts:[{code:'blocked'}]}],
  });
  expect(wrongEmployer.conflicts).toEqual([
    expect.stringContaining('gehört nicht zur zugeordneten Firma'),
  ]);
  expect(
    (await send('/contacts/' + contactId, { companyId: first }, 'PATCH')).status,
  ).toBe(200);
  const implicit: Bundle = structuredClone(linked);
  delete implicit.companies[0].contacts[0].contactId;
  expect((await preview(implicit)).rows[0].contacts[0]).toMatchObject({
    code:'ambiguous', candidates:[{id:contactId, jobTitle:'Procurement'}],
  });
  const reviewed = await preview(linked);
  expect(reviewed.rows).toMatchObject([{code:'linked',companyId:first,contacts:[{contactId,code:'linked'}]}]);
  expect(reviewed).toMatchObject({
    linkedCompanies: 1,
    linkedContacts: 1,
    newCompanies: 0,
    newContacts: 0,
    conflicts: [],
  });
  expect(
    (await send('/companies/' + first, { address: 'Synthetic address after preview' }, 'PATCH')).status,
  ).toBe(200);
  const {mandateId} = await connection.query.selectFrom('officeAcqMembers')
    .select('mandateId').where('externalId','=','bootstrap').executeTakeFirstOrThrow();
  const members = () => connection.query.selectFrom('officeAcqMembers').selectAll()
    .where('mandateId','=',mandateId).orderBy('id','asc').execute();
  const before = await members();
  expect((await commit(linked, reviewed.token)).status).toBe(409);
  expect(await members()).toEqual(before);
  expect((await commit(linked, (await preview(linked)).token)).status).toBe(200);
  expect(
    await connection.query.selectFrom('officeAcqMembers').selectAll()
      .where('mandateId','=',mandateId).where('externalId', '=', firm.externalId).execute(),
  ).toMatchObject([{ companyId: first }]);
  expect(await connection.query.selectFrom('officeAcqPeople').selectAll().where('mandateId','=',mandateId).where('companyId','=',first).where('contactId','=',contactId).execute()).toMatchObject([
    { companyId: first, contactId },
  ]);
  expect(
    await connection.query.selectFrom('crmCompanies').select('address')
      .where('id', '=', first).executeTakeFirstOrThrow(),
  ).toEqual({ address: 'Synthetic address after preview' });

  // Keep the response bounded, but allow a valid off-page CRM ID on recheck.
  const ids = new Set<string>();
  for (let i=0;i<21;i++) ids.add(await create('/companies',{name:'Same name',city:'City '+i}));
  const many={...base,companies:[{...firm,name:'Same name',externalId:'outside-page'}]};
  const capped=(await preview(many)).rows[0];
  expect(capped.moreCandidates).toBe(true);
  expect(capped.candidates).toHaveLength(20);
  for (const candidate of capped.candidates) ids.delete(candidate.id);
  expect(ids.size).toBe(1);
  const [outside]=ids;
  const manual={...many,companies:[{...many.companies[0],companyId:outside}]};
  const verified=await preview(manual);
  expect(verified.rows[0]).toMatchObject({code:'linked',companyId:outside});
  expect((await commit(manual,verified.token)).status).toBe(200);
  expect((await members()).find(r=>r.externalId==='outside-page')?.companyId).toBe(outside);

  const rolelessCredentials = {
    email: 'roleless@example.test',
    password: 'synthetic-roleless-123',
  };
  const created = await send('/users', {
    ...rolelessCredentials,
    name: 'Roleless',
    roleScopes: { app: [] },
  });
  expect(created.status).toBe(201);
  const roleless = await signIn(testApp, rolelessCredentials);
  expect(
    (await roleless.fetch('/workspace/acquisition?mandate=synthetic')).status,
  ).toBe(403);
  expect((await send(path, originalInput, 'POST', originalKey)).status).toBe(
    403,
  );
  const userPath = '/users/' + admin.user.id;
  const currentRoles = (await (await admin.fetch(userPath)).json()).data
    .roleScopes.app;
  expect(
    (
      await send(
        userPath,
        {
          roleScopes: {
            app: [...currentRoles, 'office-acq-import-' + mandateId],
          },
        },
        'PATCH',
      )
    ).status,
  ).toBe(200);
  const recovered = await send(path, originalInput, 'POST', originalKey);
  expect(recovered.status).toBe(200);
  expect(recovered.headers.get('Idempotency-Replayed')).toBe('true');
  expect((await recovered.json()).data).toEqual(result);
}, 60000);

test('rechecks company and contact edits from another session and an individual field revocation', async ({
  testApp,
  app,
  connection,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const mid = 'd'.repeat(64);
  const path = '/workspace/acquisition/import';
  const send = (
    user: typeof admin,
    route: string,
    body: unknown,
    method = 'POST',
  ) =>
    user.fetch(route, {
      method,
      headers: {
        'content-type': 'application/json',
        Origin: 'http://localhost',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(body),
    });
  await connection.query
    .insertInto('officeAcqMandates')
    .values({
      id: mid,
      slug: 'review-concurrency',
      ownerId: admin.user.id,
      label: 'Synthetic review',
      programIndustries: '[]',
    })
    .execute();

  const rep = 'crm-sales-representative';
  async function operator(name: string, roles: string[]) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-member-123',
    };
    expect(
      (
        await send(admin, '/users', {
          ...credentials,
          name,
          roleScopes: { app: roles },
        })
      ).status,
    ).toBe(201);
    return signIn(testApp, credentials);
  }
  const importer = await operator('review-importer', [
    rep,
    'office-acq-import-' + mid,
  ]);
  const editor = await operator('review-editor', ['crm-sales-manager']);
  async function create(route: string, input: object): Promise<string> {
    const response = await send(importer, route, input);
    expect(response.status).toBe(201);
    return (await response.json()).data.id;
  }
  const original = await create('/companies', {
    name: 'Initial company',
    country: 'DE',
  });
  const employer = await create('/companies', {
    name: 'New employer',
    country: 'AT',
  });
  const contact = await create('/contacts', {
    name: 'Synthetic contact',
    companyId: original,
  });
  const unaffected = await create('/companies', { name: 'Unchanged company' });
  const bundle: Bundle = {
    version: 1,
    mandate: 'review-concurrency',
    label: 'Synthetic review',
    programIndustries: [],
    companies: [
      {
        externalId: 'target',
        companyId: original,
        name: 'Initial company',
        industry: '',
        country: 'CH',
        contacts: [
          {
            externalId: 'person',
            contactId: contact,
            name: 'Synthetic contact',
          },
        ],
        facts: [],
      },
      {
        externalId: 'unchanged',
        companyId: unaffected,
        name: 'Unchanged company',
        industry: '',
        contacts: [],
        facts: [],
      },
    ],
  };
  async function preview(source: Bundle): Promise<ImportPreview> {
    const response = await send(importer, path, {
      action: 'preview',
      bundle: source,
      details: true,
    });
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }
  const commit = (source: Bundle, confirmation: string) =>
    send(importer, path, { action: 'commit', bundle: source, confirmation });
  const view = '/workspace/acquisition?mandate=' + bundle.mandate;
  const read = async (user: typeof admin, route: string) => {
    const response = await user.fetch(route);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  expect((await editor.fetch(view)).status).toBe(403);
  const reviewed = await preview(bundle);
  expect(reviewed.conflicts).toEqual([]);
  expect(reviewed.rows?.[0].differences).toContainEqual({
    field: 'country',
    current: 'DE',
    incoming: 'CH',
  });

  expect(
    (
      await send(
        editor,
        '/companies/' + original,
        { name: 'Other session name' },
        'PATCH',
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await send(
        editor,
        '/contacts/' + contact,
        { companyId: employer },
        'PATCH',
      )
    ).status,
  ).toBe(200);
  expect((await commit(bundle, reviewed.token)).status).toBe(409);
  expect((await read(importer, view)).rows).toEqual([]);
  const changed = await preview(bundle);
  expect(changed.rows?.[0]).toMatchObject({
    code: 'blocked',
    differences: expect.arrayContaining([
      {
        field: 'name',
        current: 'Other session name',
        incoming: 'Initial company',
      },
    ]),
    contacts: [{ externalId: 'person', code: 'blocked' }],
  });
  expect(changed.rows?.[1]).toEqual(reviewed.rows?.[1]);

  const corrected = structuredClone(bundle);
  corrected.companies[0].companyId = employer;
  corrected.companies[0].name = 'New employer';
  const correctedReview = await preview(corrected);
  expect(correctedReview.conflicts).toEqual([]);
  expect(correctedReview.rows?.[0].differences).toContainEqual({
    field: 'country',
    current: 'AT',
    incoming: 'CH',
  });

  const sets = app.container.resolve(authorizationToken).permissionSets;
  const role = await sets.get(rep);
  if (!role) throw Error('Expected the seeded representative role');
  await sets.update(rep, {
    key: rep,
    grants: [
      ...role.grants.filter((g) => g.resource.id !== 'crm.companies'),
      entityGrant('companies', {
        create: {},
        edit: { records: 'recordsIOwn' },
      }),
      {
        resource: { type: 'database.collection', id: 'crmCompanies' },
        actions: [
          {
            action: 'read',
            policy: {
              type: 'database',
              recordAccess: ['allRecords'],
              fields: fieldsFor('companies').filter(
                (field) => field !== 'country',
              ),
            },
          },
        ],
      },
    ],
  });
  const viewAfterRevocation = (await read(importer, '/companies/' + employer))
    .record;
  expect(viewAfterRevocation).toMatchObject({
    id: employer,
    name: 'New employer',
  });
  expect(viewAfterRevocation).not.toHaveProperty('country');
  expect((await commit(corrected, correctedReview.token)).status).toBe(409);
  expect((await read(importer, view)).rows).toEqual([]);
  const afterRevocation = await preview(corrected);
  expect(afterRevocation.conflicts).toEqual([]);
  expect(afterRevocation.rows?.[0].differences).toEqual([]);
  expect(afterRevocation.rows?.[1]).toEqual(reviewed.rows?.[1]);
  expect((await commit(corrected, afterRevocation.token)).status).toBe(200);
  const acquired = await read(importer, view);
  expect(acquired.rows).toHaveLength(2);
  expect(acquired.rows).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: employer,
        contacts: [expect.objectContaining({ id: contact })],
      }),
      expect.objectContaining({ id: unaffected }),
    ]),
  );
  expect(
    acquired.rows.find((row: { id: string }) => row.id === employer),
  ).not.toHaveProperty('country');
  expect((await read(editor, '/companies/' + original)).record).toMatchObject({
    name: 'Other session name',
    country: 'DE',
  });
  expect((await read(editor, '/companies/' + employer)).record).toMatchObject({
    country: 'AT',
  });
  expect((await read(editor, '/contacts/' + contact)).record).toMatchObject({
    companyId: employer,
  });
});

test('allows only the explicitly enabled synthetic sample round', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  await provisionSyntheticSeller(admin);
  function seed() {
    return admin.fetch('/workspace/acquisition/sample', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Origin: 'http://localhost',
      },
      body: '{}',
    });
  }
  expect((await seed()).status).toBe(403);
  vi.stubEnv('APP_SAMPLE_DATA', 'true');
  vi.stubEnv('OFFICE_SAMPLE_ROUND', '1');
  try {
    const response = await seed();
    expect(response.status).toBe(200);
    expect((await response.json()).data.committed).toBe(true);
    const sample = await admin.fetch(
      '/workspace/acquisition?mandate=demometal-beispiel',
    );
    expect(sample.status).toBe(200);
    const { data } = await sample.json();
    expect(data.rows).toHaveLength(20);
    expect(
      new Set(
        data.rows.flatMap((r: { contacts: { quality: string }[] }) =>
          r.contacts.map((c) => c.quality),
        ),
      ).size,
    ).toBe(7);
    expect(
      new Set(data.opportunities.map((o: { stage: string }) => o.stage)).size,
    ).toBe(9);
    expect(
      new Set(data.rows.map((r: { program: string }) => r.program)),
    ).toEqual(new Set(['company', 'group', 'open', 'na']));
  } finally {
    vi.stubEnv('APP_SAMPLE_DATA', 'false');
    vi.stubEnv('OFFICE_SAMPLE_ROUND', '0');
  }
});
