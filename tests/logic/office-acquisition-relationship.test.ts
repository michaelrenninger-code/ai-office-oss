// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import type { TimelineEvent } from '../../server/providers/crm/acquisition-timeline.js';
import type { ReviewRow } from '../../server/providers/crm/acquisition.js';
import { eventReport } from '../../server/providers/crm/acquisition-reports.js';
import {
  metrics,
  personCounts,
  type Bundle,
  type CompanySummary,
} from '../../server/providers/crm/acquisition-model.js';
import { fixture } from './acquisition-fixture.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '0');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'synthetic-relationship-secret-32-characters',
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

type User = Awaited<ReturnType<typeof signIn>>;
const operationKey = () => Date.now() + '.' + randomUUID();
const importPath = '/workspace/acquisition/import';
const viewPath = '/workspace/acquisition?mandate=synthetic';
const send = (
  user: User,
  path: string,
  body: unknown,
  method = 'POST',
  key = operationKey(),
) =>
  user.fetch(path, {
    method,
    headers: {
      'content-type': 'application/json',
      Origin: 'http://localhost',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  });

async function data<T>(response: Response, status = 200): Promise<T> {
  const payload = await response.json();
  if (response.status !== status)
    throw new Error(
      `Expected HTTP ${status}, received ${response.status}: ${JSON.stringify(payload)}`,
    );
  return payload.data;
}

const preview = (user: User, bundle: Bundle) =>
  send(user, importPath, { action: 'preview', bundle, details: true }).then(
    (response) =>
      data<{
        token: string;
        conflicts: string[];
        rows: ReviewRow[];
        linkedContacts: number;
      }>(response),
  );
const commit = (bundle: Bundle, confirmation: string) => ({
  action: 'commit',
  bundle,
  confirmation,
});

test('coordinates reviewed employer corrections, retries and scoped readers in the running CRM', async ({
  connection,
  testApp,
}) => {
  const q = connection.query;
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const mid = 'a'.repeat(64),
    foreignMid = 'b'.repeat(64);
  const role = (id: string) => 'office-acq-import-' + id;
  const manager = 'crm-sales-manager';
  for (const [id, slug] of [
    [mid, 'synthetic'],
    [foreignMid, 'foreign'],
  ]) {
    await q
      .insertInto('officeAcqMandates')
      .values({
        id,
        slug,
        ownerId: admin.user.id,
        label: slug,
        programIndustries: JSON.stringify(['Verbindungstechnik']),
      })
      .execute();
  }
  async function operator(name: string, app: string[]) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-test-password',
    };
    await data(
      await send(admin, '/users', {
        ...credentials,
        name,
        roleScopes: { app },
      }),
      201,
    );
    return signIn(testApp, credentials);
  }
  const first = await operator('first', [manager, role(mid)]);
  const second = await operator('second', [manager, role(mid)]);
  const foreign = await operator('foreign', [manager, role(foreignMid)]);
  const reader = await operator('reader', [manager, 'office-acq-read-' + mid]);
  const noSeller = await operator('no-seller', [role(mid)]);

  const seed = fixture('shared');
  seed.events![0].labels = ['INTEREST'];
  const original = await preview(first, seed);
  expect(original.conflicts).toEqual([]);
  await data(await send(first, importPath, commit(seed, original.token)));
  const foreignBundle = fixture('shared');
  foreignBundle.mandate = 'foreign';
  for (const company of foreignBundle.companies) company.name += ' foreign';
  const foreignPlan = await preview(foreign, foreignBundle);
  expect(foreignPlan.conflicts).toEqual([]);
  await data(
    await send(foreign, importPath, commit(foreignBundle, foreignPlan.token)),
  );
  const foreignRows = (
    await data<{ rows: CompanySummary[] }>(
      await foreign.fetch('/workspace/acquisition?mandate=foreign'),
    )
  ).rows;
  const foreignFrom = foreignRows.find(
    (r) => r.name === foreignBundle.companies[0].name,
  )!;
  const foreignTo = foreignRows.find(
    (r) => r.name === foreignBundle.companies[1].name,
  )!;
  await data(
    await send(
      foreign,
      '/contacts/' + foreignFrom.contacts[0].id,
      {
        companyId: foreignTo.id,
      },
      'PATCH',
    ),
  );

  const rows = async (user = first) =>
    (await data<{ rows: CompanySummary[] }>(await user.fetch(viewPath))).rows;
  const originalRows = await rows();
  const from = originalRows.find((r) => r.name === seed.companies[0].name)!;
  const to = originalRows.find((r) => r.name === seed.companies[1].name)!;
  const contactId = from.contacts[0].id;
  // Equal names are valid native data. The review and all reads must join by ID.
  await data(
    await send(
      first,
      '/companies/' + to.id,
      { name: from.name, industry: 'metalworking' },
      'PATCH',
    ),
  );
  const correction = structuredClone(seed);
  correction.companies[1].contacts = correction.companies[0].contacts.splice(0);
  correction.companies[1].facts.push({
    ...seed.companies[0].facts[0],
    key: 'purchasing',
    contactExternalId: correction.companies[1].contacts[0].externalId,
    kind: 'purchasing',
    label: 'Purchasing',
    state: 'verified',
    grade: 'A',
  });
  const timeline = async (query = '') =>
    data<TimelineEvent[]>(await reader.fetch(viewPath + '&timeline=1' + query));
  const history = await timeline('&contactId=' + contactId);
  expect(history).toMatchObject([
    { companyId: from.id, people: [{ contactId, companyId: from.id }] },
  ]);

  const beforeMove = await preview(first, seed);
  await data(
    await send(second, '/contacts/' + contactId, { companyId: to.id }, 'PATCH'),
  );
  expect(
    (await send(first, importPath, commit(seed, beforeMove.token))).status,
  ).toBe(409);
  expect((await preview(first, seed)).conflicts).not.toEqual([]);

  const reviewedFirst = await preview(first, correction);
  const reviewedSecond = await preview(second, correction);
  expect(reviewedFirst.conflicts).toEqual([]);
  expect(reviewedSecond.conflicts).toEqual([]);
  const request = commit(correction, reviewedFirst.token);
  const key = operationKey(),
    secondKey = operationKey();
  const state = async () => {
    const snapshot = [];
    for (const table of [
      'officeAcqMembers',
      'officeAcqPeople',
      'officeAcqFacts',
      'officeAcqEvents',
      'officeAcqEventPeople',
      'crmContacts',
      'crmHistory',
      'mutationReceipts',
    ])
      snapshot.push(
        await q.selectFrom(table).selectAll().orderBy('id').execute(),
      );
    return snapshot;
  };
  const before = await state();
  const invalidEvidence = structuredClone(correction);
  invalidEvidence.companies[1].facts.push({
    ...invalidEvidence.companies[1].facts[0],
    key: 'missing-participant',
    contactExternalId: 'absent',
  });
  const blocked = await preview(first, invalidEvidence);
  expect(blocked.rows).toMatchObject([
    { companyId: from.id, code: 'linked' },
    { companyId: to.id, code: 'blocked', contacts: [{ code: 'blocked' }] },
  ]);
  expect(blocked.linkedContacts).toBe(0);
  expect(
    (await send(first, importPath, commit(invalidEvidence, blocked.token))).status,
  ).toBe(409);
  expect(await state()).toEqual(before);
  for (const denied of [foreign, reader, noSeller]) {
    expect((await send(denied, importPath, request, 'POST', key)).status).toBe(
      403,
    );
  }
  expect((await foreign.fetch(viewPath + '&timeline=1')).status).toBe(403);
  expect(await state()).toEqual(before);

  const submissions = await Promise.all([
    send(first, importPath, request, 'POST', key),
    send(
      second,
      importPath,
      commit(correction, reviewedSecond.token),
      'POST',
      secondKey,
    ),
  ]);
  expect(submissions.map((r) => r.status).sort()).toEqual([200, 409]);
  // Discard the winner's response body and recover with its original key.
  const firstWon = submissions[0].ok;
  const winner = firstWon ? first : second;
  const winnerRequest = firstWon
    ? request
    : commit(correction, reviewedSecond.token);
  const winnerKey = firstWon ? key : secondKey;
  const after = await state();
  expect(after[0]).toEqual(before[0]);
  expect(after[1]).toEqual(before[1]);
  expect(after[2]).toHaveLength(before[2].length + 1);
  expect(after.slice(3, 7)).toEqual(before.slice(3, 7));
  expect(after[7]).toHaveLength(before[7].length + 1);
  const replay = await send(
    winner,
    importPath,
    winnerRequest,
    'POST',
    winnerKey,
  );
  expect(replay.status).toBe(200);
  expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
  expect(await data(replay)).not.toHaveProperty('reviewedMandateId');
  expect(await state()).toEqual(after);

  const projected = await rows(reader);
  const old = projected.find((r) => r.id === from.id)!;
  const current = projected.find((r) => r.id === to.id)!;
  expect(old.contacts).toEqual([]);
  expect(old.employment).toMatchObject([
    { contactId, validTo: expect.any(String) },
  ]);
  expect(current.contacts).toMatchObject([
    { id: contactId, current: true, purchasing: true },
  ]);
  expect(current.employment).toMatchObject([{ contactId, validTo: null }]);
  expect(personCounts(projected)).toMatchObject({ people: 1, buyers: 1 });
  const missing = await data<{ id: string }[]>(
    await reader.fetch('/companies?memberMetric=noContacts&selection=1'),
  );
  const exported = await data<{ id: string }[]>(
    await reader.fetch('/companies/export?memberMetric=noContacts'),
  );
  expect(exported.map((r) => r.id).sort()).toEqual(
    missing.map((r) => r.id).sort(),
  );
  expect(projected.filter(metrics.noContacts).map((r) => r.id)).toEqual([
    from.id,
  ]);
  expect(missing.map((r) => r.id)).toContain(from.id);
  expect(missing.map((r) => r.id)).not.toContain(to.id);
  expect(await timeline('&companyId=' + from.id)).toEqual(history);
  expect(await timeline('&companyId=' + to.id)).toEqual([]);
  const allEvents = await timeline();
  const byIndustry = (industry: string) =>
    projected.filter((row) => row.industry === industry);
  const formerIndustry = byIndustry('Hydraulik');
  const currentIndustry = byIndustry('Metallverarbeitung');
  expect(formerIndustry.map((row) => row.id)).toEqual([from.id]);
  expect(currentIndustry.map((row) => row.id)).toEqual([to.id]);
  expect(personCounts(formerIndustry)).toMatchObject({ people: 0, buyers: 0 });
  expect(personCounts(currentIndustry)).toMatchObject({ people: 1, buyers: 1 });
  expect(
    eventReport(allEvents, new Set(formerIndustry.map((row) => row.id)), false)
      .interest.map((event) => event.id),
  ).toEqual(history.map((event) => event.id));
  expect(
    eventReport(allEvents, new Set(currentIndustry.map((row) => row.id)), false)
      .scope,
  ).toEqual([]);

  const duplicate = structuredClone(correction);
  duplicate.companies[1].contacts.push({
    ...duplicate.companies[1].contacts[0],
    externalId: 'duplicate',
    contactId,
  });
  expect((await preview(winner, duplicate)).conflicts).not.toEqual([]);

  // A later CRM move does not make the completed correction a new submission.
  await data(
    await send(
      second,
      '/contacts/' + contactId,
      { companyId: from.id },
      'PATCH',
    ),
  );
  const returned = await state();
  expect(
    (
      await send(winner, importPath, winnerRequest, 'POST', winnerKey)
    ).headers.get('Idempotency-Replayed'),
  ).toBe('true');
  expect(await state()).toEqual(returned);
  expect(await timeline('&contactId=' + contactId)).toEqual(history);

  // Give the two real moves an identical timestamp and a reverse UUID sort.
  const moves = await q
    .selectFrom('crmHistory')
    .selectAll()
    .where('recordId', '=', contactId)
    .where('action', '=', 'updated')
    .orderBy('createdAt', 'asc')
    .execute();
  expect(moves).toHaveLength(2);
  for (const [index, move] of moves.entries()) {
    await q
      .updateTable('crmHistory')
      .set({
        id: index === 0 ? 'z-synthetic-move' : 'a-synthetic-move',
        createdAt: moves[0].createdAt,
      })
      .where('id', '=', move.id)
      .execute();
  }
  const tied = await rows();
  const currentPeriods = tied.find((r) => r.id === from.id)!.employment!;
  const formerPeriods = tied.find((r) => r.id === to.id)!.employment!;
  expect(currentPeriods.map((p) => p.validTo)).toEqual([
    null,
    moves[0].createdAt,
  ]);
  expect(formerPeriods).toMatchObject([
    {
      contactId,
      validFrom: moves[0].createdAt,
      validTo: moves[0].createdAt,
    },
  ]);

  // The same slug and external IDs can become visible in another mandate.
  // Recovery must keep the original mandate identity.
  await q
    .updateTable('officeAcqMandates')
    .set({ slug: 'old' })
    .where('id', '=', mid)
    .execute();
  await q
    .updateTable('officeAcqMandates')
    .set({ slug: 'synthetic' })
    .where('id', '=', foreignMid)
    .execute();
  await data(
    await send(
      admin,
      '/users/' + winner.user.id,
      {
        roleScopes: { app: [manager, role(foreignMid)] },
      },
      'PATCH',
    ),
  );
  const changedMandate = await state();
  expect((await preview(winner, correction)).conflicts).toEqual([]);
  expect(
    (await send(winner, importPath, winnerRequest, 'POST', winnerKey)).status,
  ).toBe(403);
  expect(await state()).toEqual(changedMandate);
});
