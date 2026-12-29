// @vitest-environment node
import { register } from 'tsx/esm/api';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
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
vi.stubEnv('OFFICE_ACQUISITION_IMPORT', '1');
vi.stubEnv('OFFICE_ACQUISITION_MANDATE', 'demometal');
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

// Synthetic records on the isolated application connection only. Environment
// inputs exercise the operator gate after the test database has opened.
test('a private edit and its receipt commit once and stop on lost exclusivity', async ({
  testApp,
  connection,
}) => {
  const q = connection.query;
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const mid = 'm'.repeat(64),
    id = '1'.repeat(64);
  const mandate = {
    id: mid,
    ownerId: admin.user.id,
    slug: 'demometal',
    label: 'Synthetic',
    programIndustries: '[]',
  };
  await q.insertInto('officeAcqMandates').values(mandate).execute();
  await q
    .insertInto('officeNextEvidence')
    .values({
      id,
      mandateId: mid,
      companyId: '',
      contactId: '',
      domain: 'draft',
      sheet: 'FIRMEN',
      sourceKey: 'F-1',
      otherCompanyId: '',
      otherContactId: '',
      nativeId: '',
      mailKey: '',
      taskKey: '',
      caseKey: '',
      trackingKey: '',
      eventKey: '',
      payload: JSON.stringify({
        headers: ['', '', '', 'Segment'],
        values: ['', '', '', 'Original'],
      }),
    })
    .execute();
  const input = {
    id,
    revision: 0,
    changes: { 3: 'New segment' },
    note: 'Sensitive note',
  };
  const key = Date.now() + '.' + randomUUID();
  const send = (data: unknown, key?: string) =>
    admin.fetch('/workspace/next/edit', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(data),
    });
  const revisions = () =>
    q.selectFrom('officeNextRevisions').selectAll().execute();
  const receipts = () => q.selectFrom('mutationReceipts').selectAll().execute();
  const before = await receipts();
  expect((await send(input, key)).status).toBe(403);
  for (const [k, v] of Object.entries({
    APP_SAMPLE_DATA: 'false',
    OFFICE_SAMPLE_ROUND: '0',
    AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
    OFFICE_ACQUISITION_MANDATE: 'demometal',
    OFFICE_ACQUISITION_IMPORT: '1',
    RAILWAY_SERVICE_ID: '2a2730e1-1cb7-4b2e-a45f-757b657200d1',
    RAILWAY_ENVIRONMENT_ID: 'e775e1c1-5627-45b8-bb22-7f3a9422ce77',
    DB_FILENAME: '/data/storage/crm.sqlite',
    AI_OFFICE_DATA_MODE: 'demometal',
  }))
    vi.stubEnv(k, v);

  try {
    const revision = async () =>
      (await (await admin.fetch('/workspace/accessRevision')).json()).data;
    const original = await revision();
    expect((await send(input)).status).toBe(400);
    const reopen = () =>
      admin.fetch('/workspace/next?field=sheet&value=FIRMEN&offset=0');
    const first = await send(input, key);
    expect(first.status).toBe(200);
    const retry = await send(input, key);
    expect(retry.status).toBe(200);
    expect(retry.headers.get('idempotency-replayed')).toBe('true');
    const originalResult = await first.json();
    expect(originalResult.data).toMatchObject({
      revision: 1,
      changes: input.changes,
      note: input.note,
    });
    expect(await retry.json()).toEqual(originalResult);
    expect((await send({ ...input, note: 'Changed' }, key)).status).toBe(409);
    // A second editor still holding revision zero must not replace the first edit.
    const stale = await send(
      { ...input, changes: { 3: 'Stale segment' } },
      Date.now() + '.' + randomUUID(),
    );
    expect(stale.status).toBe(409);
    const reopened = await reopen();
    expect(reopened.status).toBe(200);
    expect((await reopened.json()).data.rows).toMatchObject([
      {
        id,
        values: ['', '', '', 'Original'],
        work: { revision: 1, changes: input.changes, note: input.note },
      },
    ]);
    expect(await revisions()).toHaveLength(1);
    const saved = await receipts();
    expect(saved).toHaveLength(before.length + 1);
    expect(JSON.stringify(saved)).not.toMatch(/Sensitive note|New segment/u);
    await q
      .insertInto('officeAcqMandates')
      .values({ ...mandate, id: 'n'.repeat(64), slug: 'other' })
      .execute();
    expect(await revision()).not.toBe(original);
    const denied = await reopen();
    expect(denied.status).toBe(409);
    expect(await denied.text()).not.toMatch(
      /Sensitive note|New segment|Original/u,
    );
    expect((await send(input, key)).status).toBe(409);
    expect(
      (await send({ ...input, revision: 1 }, Date.now() + '.' + randomUUID()))
        .status,
    ).toBe(409);
    expect(await revisions()).toHaveLength(1);
    expect(await receipts()).toEqual(saved);
  } finally {
    vi.unstubAllEnvs();
  }
});
