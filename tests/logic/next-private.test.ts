// @vitest-environment node
import { pack } from '../../server/providers/crm/column-sets.js';
import {
  historyGroups,
  groupHistory,
} from '../../server/providers/crm/next-archive.js';
import { editNext, workingRows } from '../../server/providers/crm/next-work.js';
import {
  editableNextField,
  nextFieldType,
} from '../../server/providers/crm/next-fields.js';
import { register } from 'tsx/esm/api';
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
import { compareSources } from './next-source-comparison.js';
import { readFileSync } from 'node:fs';
import { reconcile, versions } from '../../server/providers/crm/next.js';
import type { Row } from '@nocobase/db';
test('private snapshot on the isolated migrated application schema', async ({
  testApp,
  connection,
}) => {
  const folder = process.env.NEXT_PRIVATE_DIR;
  if (!folder) return;
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  expect(
    (await admin.fetch('/workspace/next?field=sheet&value=FIRMEN')).status,
  ).toBe(403);
  const q = connection.query;
  const actor = String(
    (await q.selectFrom('user').select('id').executeTakeFirstOrThrow()).id,
  );
  const read = (domain: string) =>
    readFileSync(folder + '/' + domain + '.json', 'utf8');
  const [firms, people] = JSON.parse(read('crm')) as {
    rows: [number, string, string[]][];
  }[];
  const stamp = new Date().toISOString();
  const base = {
    createdAt: stamp,
    updatedAt: stamp,
    createdById: actor,
    ownerId: actor,
  };
  async function add(table: string, rows: Row[]) {
    for (let i = 0; i < rows.length; i += 40)
      await q
        .insertInto(table)
        .values(rows.slice(i, i + 40))
        .execute();
  }
  await add(
    'crmCompanies',
    firms.rows.map(([, id, v]) => ({
      ...base,
      id,
      name: v[1],
      industry:
        v[3] === 'Automotive'
          ? 'automotive'
          : v[3] === 'Hydraulik'
            ? 'hydraulics'
            : null,
      status: 'prospect',
      source: 'other',
    })),
  );
  await add(
    'crmContacts',
    people.rows.map(([, id, v]) => ({
      ...base,
      id,
      companyId: v[1],
      name: v[3] || id,
      employed: true,
    })),
  );
  await add(
    'officeAcqMembers',
    firms.rows.map(([, id]) => ({
      id,
      companyId: id,
      externalId: id,
      mandateId: 'm',
      industry: '',
    })),
  );
  await add(
    'officeAcqPeople',
    people.rows.map(([, id, v]) => ({
      id,
      companyId: v[1],
      contactId: id,
      externalId: id,
      mandateId: 'm',
    })),
  );
  vi.stubEnv('DB_FILENAME', folder);
  for (const domain of Object.keys(versions)) {
    const raw = read(domain);
    const preview = await reconcile(q, 'm', actor, domain, raw);
    const result = await connection.transaction((t) =>
      reconcile(t.query, 'm', actor, domain, raw, preview.token),
    );
    expect(result.inserted).toBe(result.rows);
  }
  expect((await q.selectFrom('crmTasks').select('id').execute()).length).toBe(
    186,
  );
  expect(
    (await q.selectFrom('crmOpportunities').select('id').execute()).length,
  ).toBe(1);
  expect(
    (await q.selectFrom('officeNextEvidence').select('id').execute()).length,
  ).toBe(19518);
  const source = await q.selectFrom('officeNextEvidence').selectAll().execute();
  // The isolated fixture above uses the original company and contact
  // keys as its native IDs. This is not assumed for a live installation.
  const comparison = compareSources(
    Object.fromEntries(
      Object.keys(versions).map((domain) => [domain, JSON.parse(read(domain))]),
    ),
    'm',
    source,
    (await q.selectFrom('crmCompanies').select('id').execute()).map((row) => ({
      ...row,
      externalId: row.id,
    })),
    (
      await q
        .selectFrom('crmContacts')
        .select(['id', 'companyId', 'employed'])
        .execute()
    ).map((row) => ({ ...row, externalId: row.id })),
    await q.selectFrom('crmTasks').select('id').execute(),
  );
  expect(Object.values(comparison.issues).every((n) => n === 0)).toBe(true);
  expect(comparison.extra).toEqual({ FIRMEN: 0, KONTAKTE: 0, AUFGABEN: 0 });
  expect(comparison.counts).toMatchObject({
    FIRMEN: 815,
    KONTAKTE: 698,
    VORGÄNGE: 591,
    ENTWÜRFE: 559,
    AUFGABEN: 186,
    'VERSANDTRACKING 2027': 269,
  });
  const groups = await historyGroups(q, 'm');
  expect(groups.length).toBe(67);
  expect(await historyGroups(q, 'other')).toEqual([]);
  const matches = groups.flatMap((g) => g.rows);
  expect(new Set(matches.map((r) => r.id)).size).toBe(87);
  expect(matches.every((r) => !r.companyId)).toBe(true);
  const mailGroup = groups.find((g) =>
    g.rows.some((r) => r.sheet === 'KORRESPONDENZ'),
  )!;
  expect(mailGroup.rows).toHaveLength(6);
  expect(
    groupHistory(mailGroup.rows.filter((r) => r.sheet !== 'KORRESPONDENZ'))[0]
      .rows,
  ).toHaveLength(2);
  const examples = new Map(
    source
      .filter((r) => r.domain !== 'reference')
      .map((r) => [String(r.sheet), r]),
  );
  expect(examples.size).toBe(35);
  for (const [sheet, row] of examples) {
    const { headers, values } = JSON.parse(String(row.payload));
    const idx = headers.findIndex(
      (h: string, i: number) =>
        editableNextField(sheet, h, i) &&
        nextFieldType(h, values[i]) === 'text',
    );
    const input = {
      id: String(row.id),
      revision: 0,
      changes: idx < 0 ? {} : { [idx]: 'Bearbeitung' },
      note: 'Stand geprüft',
    };
    const submit = (data: typeof input) =>
      connection.transaction((t) => editNext(t.query, 'm', actor, data));
    const saved = await submit(input);
    expect(saved.revision).toBe(1);
    await expect(submit(input)).rejects.toMatchObject({ status: 409 });
    const [current] = await workingRows(q, 'm', [row]);
    expect(current.work.note).toBe(input.note);
    if (idx >= 0) expect(current.work.changes[idx]).toBe('Bearbeitung');
    await submit({ ...input, changes: {}, revision: 1, note: '' });
    const restored = await q
      .selectFrom('officeNextEvidence')
      .selectAll()
      .where('id', '=', String(row.id))
      .executeTakeFirstOrThrow();
    expect(restored.payload === row.payload).toBe(true);
  }
  const id = String(examples.get('KONTAKTE')!.id);
  await expect(
    editNext(q, 'm', actor, {
      id,
      revision: 2,
      changes: { '0': 'falsch' },
      note: '',
    }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    editNext(q, 'other', actor, { id, revision: 2, changes: {}, note: '' }),
  ).rejects.toMatchObject({ status: 404 });
  const offer = String(examples.get('ANGEBOTE')!.id);
  await expect(
    editNext(q, 'm', actor, {
      id: offer,
      revision: 2,
      changes: { '4': 'abc' },
      note: '',
    }),
  ).rejects.toMatchObject({ status: 400 });
  for (const domain of Object.keys(versions)) {
    const preview = await reconcile(q, 'm', actor, domain, read(domain));
    expect(preview.unresolved).toBe(0);
    expect(preview.inserted + preview.creates + preview.updates).toBe(0);
  }
  await add('officeAcqMandates', [
    {
      id: 'm',
      ownerId: actor,
      slug: 'demometal',
      label: 'DEMOMETAL',
      programIndustries: '[]',
    },
  ]);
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
    const response = await admin.fetch('/workspace/next/directory');
    expect(response.status).toBe(200);
    const data = (await response.json())
      .data as import('../../server/providers/crm/next-directory.js').Directory;
    const directoryPeople = Object.values(data.contacts);
    expect(directoryPeople).toHaveLength(698);
    expect(directoryPeople.filter((p) => p.duplicate)).toHaveLength(2);
    expect(
      directoryPeople.filter((p) => p.original || p.candidate),
    ).toHaveLength(614);
    expect(directoryPeople.filter((p) => p.phone)).toHaveLength(205);
    expect(directoryPeople.filter((p) => p.original)).toHaveLength(600);
    expect(directoryPeople.filter((p) => p.candidate)).toHaveLength(18);
    expect(directoryPeople.filter((p) => p.email)).toHaveLength(0);
    expect(directoryPeople.filter((p) => p.historical)).toHaveLength(127);
    expect(Object.values(data.companies)).toHaveLength(815);
    expect(
      Object.values(data.companies).filter((c) => c.location),
    ).toHaveLength(419);
    for (const [id, p] of Object.entries(data.contacts))
      expect(data.companies[p.companyId].contacts.includes(id)).toBe(
        !p.historical,
      );
    expect(
      Object.values(data.companies).flatMap((c) => c.contacts),
    ).toHaveLength(571);
    async function total(entity: string, sets: Record<string, string[]>) {
      const response = await admin.fetch(
        '/' +
          entity +
          '?columnSets=' +
          encodeURIComponent(JSON.stringify(sets)),
      );
      expect(response.status).toBe(200);
      return (await response.json()).meta.total;
    }
    expect(await total('contacts', { reach: ['mailPresent'] })).toBe(614);
    expect(
      await total('contacts', { reach: pack(['mailPresent'], true, false) }),
    ).toBe(84);
    expect(
      await total('contacts', {
        reach: pack(['mailPresent', 'mailMissing'], false, true),
      }),
    ).toBe(0);
    expect(await total('companies', { reach: ['mailDemometal'] })).toBe(81);
    expect(
      await total('companies', { reach: pack(['mailDemometal'], true, false) }),
    ).toBe(734);
    expect(await total('companies', { insight: ['focusHold'] })).toBe(81);
    expect(
      await total('companies', {
        industry: ['automotive', 'hydraulics'],
        insight: ['focusHold'],
      }),
    ).toBe(27);
    expect(await total('contacts', { insight: ['focusFormer'] })).toBe(127);
    expect(
      await total('companies', {
        insight: ['focusHold'],
        reach: pack(['mailDemometal'], true, false),
      }),
    ).toBe(0);
    const person = directoryPeople.find((p) => p.original)!;
    for (const param of ['q', 'email']) {
      const r = await admin.fetch(
        '/contacts?' + param + '=' + encodeURIComponent(person.original),
      );
      expect(r.status).toBe(200);
      const records = (await r.json()).data as Row[];
      expect(records.some((c) => c.id === person.sourceKey && !c.email)).toBe(
        true,
      );
    }
    const example = examples.get('KONTAKTE')!;
    await connection.transaction((t) =>
      editNext(t.query, 'm', actor, {
        id,
        revision: 2,
        changes: { '8': 'review@example.invalid' },
        note: '',
      }),
    );
    const after = (
      await (await admin.fetch('/workspace/next/directory')).json()
    ).data.contacts[String(example.contactId)];
    expect(
      after.original === 'review@example.invalid' &&
        !after.email &&
        !after.proof,
    ).toBe(true);
    const sorted = await admin.fetch('/contacts?orderBy=email');
    expect(sorted.status).toBe(200);
    const meta = await admin.fetch('/workspace');
    expect((await meta.json()).data.demometalDirectory).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
}, 180000);
