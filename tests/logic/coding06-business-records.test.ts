// @vitest-environment node
import { parseRelationOptions } from '../../client/pages/settings/office-business-relation-options.js';
import { randomUUID } from 'node:crypto';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { apiDocsToken } from '@nocobase/app-server/router';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type { officeProfileField } from '../../server/providers/crm/office-profile.js';
import { sourceDefaults } from '../../server/providers/crm/office-flow-defaults.js';
import { fieldsFor } from '../../server/providers/crm/schema.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import type { BusinessMigrationType } from '../../shared/office-business-types.js';
import {
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

register();

type App = Awaited<ReturnType<typeof startEditorTestApp>>;
type Session = Awaited<ReturnType<typeof editorSession>>;
type Field = z.infer<typeof officeProfileField>;
type Cell = string | boolean | string[] | null;
type Values = Record<string, Cell>;
type RecordReceipt = { id: string; revision: number };
const nativeEntities = [
  'companies',
  'contacts',
  'opportunities',
  'tasks',
  'approvals',
] as const;
type NativeEntity = (typeof nativeEntities)[number];
type NativeReference = { entity: NativeEntity; id: string };
type NativeRecord = NativeReference & { name: string };
type NativePage = {
  rows: { id: string; name: string }[];
  count: number;
  page: number;
};
type RecordRow = RecordReceipt & {
  name: string;
  values: Values;
  native?: NativeRecord;
};
type TablePage = {
  incoming?: {
    page: number;
    more: boolean;
    rows: {
      id: string;
      name: string;
      tableId: string;
      fields: { id: string; name: string }[];
    }[];
  };
  related?: { fieldId: string; tableId: string; id: string; name: string }[];
  profileId: string;
  schemaRevision: number;
  tables: { id: string; name: string }[];
  table?: { id: string; name: string; canWrite: boolean; fields: unknown[] };
  rows: RecordRow[];
  count: number;
  page: number;
};
type ReportPage = {
  rows: {
    recordId: string;
    recordName: string;
    recordRevision: number;
    fieldId: string;
    result: unknown;
    native?: NativeRecord;
  }[];
  count: number;
  canExport: boolean;
};

const profiles = '/systemSettings/officeProfile';
const records = profiles + '/businessRecords';
const formulaResults = profiles + '/formulaResults';
const nativeRecords = profiles + '/nativeRecords';
const settings = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: '',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Vertrieb', 'Leitung'],
  legacy: false,
} satisfies NonNullable<Field['options']>;

async function data<T>(response: Response | Promise<Response>, status = 200) {
  const answer = await response;
  const body = await answer.text();
  expect({ status: answer.status, body }).toMatchObject({ status });
  return JSON.parse(body).data as T;
}

function path(endpoint: string, query: Record<string, string>) {
  return endpoint + '?' + new URLSearchParams(query);
}

function field(
  name: string,
  type = 'Text',
  options: Partial<Field['options']> = {},
): Field {
  return {
    id: randomUUID(),
    name,
    type,
    read: true,
    write: type !== 'Formel',
    options: { ...settings, ...options },
  };
}

function table(name: string, fields: Field[]) {
  return { id: randomUUID(), kind: 'Eigene Tabelle', name, fields };
}

async function markForProfile(
  app: App,
  profileId: string,
  companies: string[],
  contacts: string[] = [],
  tasks: string[] = [],
  personalOnly = false,
) {
  const q = app.database.query();
  const { scope } = await q
    .selectFrom('officeProfileBindings')
    .select('scope')
    .where('id', '=', profileId)
    .executeTakeFirstOrThrow();
  await q
    .updateTable('officeProfileBindings')
    .set({
      config: JSON.stringify({
        id: profileId,
        scope,
        draft: false,
        name: 'Synthetisches Geschäftsprofil',
        companies,
        contacts,
        tasks,
        ...(personalOnly ? { personalOnly: true } : {}),
      }),
    })
    .where('id', '=', profileId)
    .execute();
}

async function bindProfile(
  app: App,
  owner: Session,
  scope = randomUUID().replaceAll('-', '').repeat(2),
) {
  const profileId = randomUUID();
  const query = app.database.query();
  await query
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'business-records-' + profileId,
      ownerId: owner.user.id,
      label: 'Synthetische Lagerprüfung',
      programIndustries: '[]',
    })
    .execute();
  await query
    .insertInto('officeProfileBindings')
    .values({
      id: profileId,
      ownerId: owner.user.id,
      scope,
      revision: 1,
      config: JSON.stringify({ id: profileId, scope, draft: false }),
    })
    .execute();
  return profileId;
}

function saveSchema(
  owner: Session,
  profileId: string,
  tables: ReturnType<typeof table>[],
  revision = 0,
) {
  return data<{ revision: number }>(
    mutate(owner, profiles, {
      profileId,
      revision,
      change: { action: 'schema', tables },
    }),
  );
}

async function withApp(run: (app: App, owner: Session) => Promise<void>) {
  const outside = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Offline test'));
  let app: App | undefined;
  try {
    app = await startEditorTestApp();
    await run(app, await editorSession(app));
    expect(outside).not.toHaveBeenCalled();
  } finally {
    try {
      await app?.close();
    } finally {
      outside.mockRestore();
    }
  }
}

function exactResult(numerator: string, denominator: string, rounded = false) {
  return {
    ok: true,
    value: '1.000',
    unit: 't',
    numerator,
    denominator,
    rounded,
  };
}

it('stores independent business rows and reports the exact per-record calculation using field IDs', async () => {
  await withApp(async (app, owner) => {
    const profileId = await bindProfile(app, owner);
    const warehouse = table('Lagerorte', [field('Gang')]);
    const otherTable = table('Andere Ziele', [field('Gang')]);
    const weight = field('Packgewicht', 'Dezimalzahl', {
      recordValue: '400',
      measure: { version: 1, original: 'kg', display: 't', precision: 3 },
      visible: ['Leitung'],
    });
    const extra = field('Zusatzgewicht', 'Dezimalzahl', {
      recordValue: '0,6',
      measure: { version: 1, original: 't', display: 't', precision: 3 },
    });
    const total = field('Gesamtgewicht', 'Formel', {
      formula: {
        version: 1,
        operator: 'add',
        left: weight.id,
        right: extra.id,
        result: 'decimal',
        unit: 't',
        precision: 3,
        rounding: 'halfAwayFromZero',
      },
    });
    const choiceId = randomUUID();
    const region = field('Zone', 'Auswahlliste', {
      choices: 'Nord',
      selection: {
        version: 1,
        items: [{ id: choiceId, label: 'Nord' }],
        initialIds: [],
        recordIds: [],
      },
    });
    const destination = field('Lagerort', 'Beziehung', {
      relation: warehouse.name,
      relationTableId: warehouse.id,
    });
    const verified = field('Geprüft', 'Ja/Nein');
    const partA = { ...weight, id: randomUUID() };
    const partB = { ...extra, id: randomUUID() };
    const copied = field('Gesamtgewicht', 'Formel', {
      formula: { ...total.options!.formula!, left: partA.id, right: partB.id },
    });
    const secondary = table('Ausgänge', [partA, partB, copied]);
    const tableA = table('Wareneingänge', [
      weight,
      extra,
      total,
      region,
      destination,
      verified,
    ]);
    const { revision: schemaRevision } = await saveSchema(owner, profileId, [
      tableA,
      secondary,
      warehouse,
      otherTable,
    ]);
    const readPath = path(records, {
      profileId,
      tableId: tableA.id,
      page: '1',
    });
    const reportPath = (query: Record<string, string> = {}) =>
      path(formulaResults, {
        profileId,
        tableId: tableA.id,
        view: 'records',
        ...query,
      });
    const read = () => data<TablePage>(owner.fetch(readPath));
    const report = (query: Record<string, string> = {}) =>
      data<ReportPage>(owner.fetch(reportPath(query)));
    const change = (
      name: string,
      values: Values,
      options: {
        tableId?: string;
        recordId?: string;
        revision?: number;
        schemaRevision?: number;
        profileId?: string;
      } = {},
    ) => ({
      profileId,
      tableId: tableA.id,
      schemaRevision,
      revision: 0,
      name,
      values,
      ...options,
    });
    const save = (...args: Parameters<typeof change>) =>
      mutate(owner, records, change(...args));

    expect((await app.request(readPath)).status).toBe(401);
    expect((await app.request(reportPath())).status).toBe(401);
    const document = await app.application.container
      .resolve(apiDocsToken)
      .getDocument();
    expect(document.paths?.['/api' + records]).toMatchObject({
      get: {
        responses: { '200': expect.any(Object), '403': expect.any(Object) },
      },
      post: {
        responses: { '200': expect.any(Object), '409': expect.any(Object) },
      },
    });
    const request = {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${Date.now()}.${randomUUID()}`,
      },
      body: JSON.stringify(change('Nicht angemeldet', {})),
    };
    expect((await app.request(records, request)).status).toBe(401);
    const initialResponse = await owner.fetch(readPath);
    const initial = await data<TablePage>(initialResponse);
    expect(initialResponse.headers.get('Cache-Control')).toBe(
      'private, no-store',
    );
    expect(initial).toMatchObject({
      profileId,
      schemaRevision,
      tables: expect.arrayContaining([
        expect.objectContaining({ id: warehouse.id, name: warehouse.name }),
      ]),
      table: {
        id: tableA.id,
        canWrite: true,
        fields: expect.arrayContaining([
          expect.objectContaining({ id: total.id, writable: false }),
          expect.objectContaining({ id: weight.id, writable: true }),
          expect.objectContaining({
            id: region.id,
            choices: [{ id: choiceId, label: 'Nord' }],
          }),
          expect.objectContaining({
            id: destination.id,
            targetTableId: warehouse.id,
          }),
        ]),
      },
      count: 0,
      page: 1,
      rows: [],
    });
    expect(await report()).toMatchObject({ count: 0, rows: [] });

    const goodTarget = await data<RecordReceipt>(
      save('Lager Nord', {}, { tableId: warehouse.id }),
    );
    const wrongTarget = await data<RecordReceipt>(
      save('Anderes Ziel', {}, { tableId: otherTable.id }),
    );
    const valuesFirst = {
      [weight.id]: '400',
      [extra.id]: '0,6',
      [region.id]: choiceId,
      [destination.id]: goodTarget.id,
      [verified.id]: false,
    };
    const valuesSecond = { [weight.id]: '399,9', [extra.id]: '0,6' };
    const firstRequest = {
      ...request,
      body: JSON.stringify(change('Paket eins', valuesFirst)),
    };
    const first = await data<RecordReceipt>(owner.fetch(records, firstRequest));
    expect(
      await data<RecordReceipt>(owner.fetch(records, firstRequest)),
    ).toEqual(first);
    const second = await data<RecordReceipt>(save('Paket zwei', valuesSecond));
    const missing = await data<RecordReceipt>(
      save('Unvollständig', { [weight.id]: '400' }),
    );
    expect(new Set([first.id, second.id, missing.id]).size).toBe(3);
    expect([first.revision, second.revision, missing.revision]).toEqual([
      1, 1, 1,
    ]);
    expect(await read()).toMatchObject({
      count: 3,
      rows: expect.arrayContaining([
        expect.objectContaining({
          ...first,
          name: 'Paket eins',
          values: valuesFirst,
        }),
        expect.objectContaining({
          ...second,
          name: 'Paket zwei',
          values: valuesSecond,
        }),
        expect.objectContaining({
          ...missing,
          name: 'Unvollständig',
          values: { [weight.id]: '400' },
        }),
      ]),
    });

    const expectedFirst = {
      recordId: first.id,
      recordName: 'Paket eins',
      recordRevision: first.revision,
      fieldId: total.id,
      result: exactResult('1', '1'),
    };
    const expectedSecond = {
      recordId: second.id,
      recordName: 'Paket zwei',
      recordRevision: second.revision,
      fieldId: total.id,
      result: exactResult('9999', '10000', true),
    };
    const recordReport = await report();
    expect(recordReport).toMatchObject({
      count: 3,
      canExport: true,
      rows: expect.arrayContaining([
        expect.objectContaining(expectedFirst),
        expect.objectContaining(expectedSecond),
        expect.objectContaining({
          recordId: missing.id,
          fieldId: total.id,
          result: { ok: false, error: 'missing' },
        }),
      ]),
    });
    const combined = (view: string, query: Record<string, string> = {}) =>
      owner.fetch(path(formulaResults, { profileId, view, ...query }));
    expect(await data(combined('allRecords'))).toEqual(recordReport);
    expect(
      await data(combined('allRecordSearch', { search: '≤999,9kg' })),
    ).toMatchObject({ count: 1, canExport: false, rows: [expectedSecond] });
    const invalidFilters: Record<string, string>[] = [
      { tableId: tableA.id },
      { recordId: first.id },
      { fieldId: total.id },
    ];
    for (const query of invalidFilters)
      await data(combined('allRecords', query), 400);
    await data(
      combined('allRecordSearch', { search: 'kg', purpose: 'export' }),
      400,
    );
    const third = await data<RecordReceipt>(
      save(
        'Paket eins',
        { [partA.id]: '400', [partB.id]: '0,6' },
        { tableId: secondary.id },
      ),
    );
    expect(
      await data(combined('allRecordSearch', { search: '1 t' })),
    ).toMatchObject({
      count: 2,
      rows: expect.arrayContaining([
        expect.objectContaining({
          tableId: tableA.id,
          recordId: first.id,
          fieldId: total.id,
        }),
        expect.objectContaining({
          tableId: secondary.id,
          recordId: third.id,
          fieldId: copied.id,
        }),
      ]),
    });
    const palette = { view: 'recordSearch', search: '1 t' };
    for (const search of ['< 1 t', '≤999,9kg', '<= 999900 g']) {
      expect(await report({ ...palette, search })).toMatchObject({
        count: 1,
        rows: [expectedSecond],
      });
    }
    expect(await report({ ...palette, search: '>999.9 kg' })).toMatchObject({
      count: 1,
      rows: [expectedFirst],
    });
    expect(await report({ ...palette, search: '>=1 l' })).toMatchObject({
      count: 0,
      rows: [],
    });
    expect(await report(palette)).toMatchObject({
      count: 1,
      rows: [expectedFirst],
      canExport: false,
    });
    for (const invalid of [
      { view: 'recordSearch' },
      { ...palette, purpose: 'export' },
      { ...palette, recordId: first.id },
    ])
      await data(owner.fetch(reportPath(invalid)), 400);
    expect(await report({ search: '999,9 kg' })).toMatchObject({
      count: 1,
      rows: [expectedSecond],
    });
    expect(await report({ search: '1 t', purpose: 'export' })).toMatchObject({
      count: 1,
      rows: [expectedFirst],
    });
    expect(await report({ recordId: second.id })).toMatchObject({
      count: 1,
      rows: [expectedSecond],
    });
    expect(
      await data<TablePage>(owner.fetch(readPath + '&search=Paket+zwei')),
    ).toMatchObject({
      count: 1,
      rows: [{ id: second.id }],
    });

    const updated = await data<RecordReceipt>(
      save(
        'Paket zwei geprüft',
        { ...valuesSecond, [verified.id]: true },
        { recordId: second.id, revision: second.revision },
      ),
    );
    expect(updated).toMatchObject({ id: second.id, revision: 2 });
    await data(
      save('Veraltete Fassung', valuesSecond, {
        recordId: second.id,
        revision: second.revision,
      }),
      409,
    );
    await data(
      save('Veraltetes Schema', valuesSecond, {
        schemaRevision: schemaRevision - 1,
      }),
      409,
    );
    expect(await report({ recordId: second.id })).toMatchObject({
      count: 1,
      rows: [
        {
          ...expectedSecond,
          recordName: 'Paket zwei geprüft',
          recordRevision: 2,
        },
      ],
    });
    expect(await report({ recordId: first.id })).toMatchObject({
      count: 1,
      rows: [expectedFirst],
    });

    await data(
      save('Falsches Ziel', { [destination.id]: wrongTarget.id }),
      403,
    );
    await data(save('Formelwert überschreiben', { [total.id]: '3' }), 403);
    await data(save('Falsche Auswahl', { [region.id]: randomUUID() }), 400);
    const otherProfile = await bindProfile(app, owner);
    const otherProfileRevision = await saveSchema(owner, otherProfile, [
      warehouse,
    ]);
    const foreign = await data<RecordReceipt>(
      save(
        'Fremdes Profil',
        {},
        {
          tableId: warehouse.id,
          profileId: otherProfile,
          schemaRevision: otherProfileRevision.revision,
        },
      ),
    );
    await data(
      save('Profilübergreifendes Ziel', { [destination.id]: foreign.id }),
      403,
    );
    await data(owner.fetch(reportPath({ recordId: foreign.id })), 403);
    expect((await read()).count).toBe(3);

    const credentials = {
      email: 'business-record-viewer@example.test',
      password: randomUUID(),
    };
    const viewer = await data<{ id: string }>(
      mutate(owner, '/users', { ...credentials, name: 'Synthetische Leserin' }),
      201,
    );
    const stranger = await editorSession(app, credentials);
    await data(stranger.fetch(readPath), 403);
    const grant = 'business-record-test-settings';
    await data(
      mutate(owner, '/authorization/permissionSets', {
        key: grant,
        title: 'Synthetische Einstellungsrechte',
        grants: [
          {
            resource: { type: 'crm', id: 'settings' },
            actions: [{ action: 'manage' }],
          },
        ],
      }),
      201,
    );
    await data(
      mutate(owner, `/authorization/permissionSets/${grant}/assignments`, {
        subject: { type: 'user', id: viewer.id },
      }),
      201,
    );
    await data(stranger.fetch(readPath), 403);
    await data(stranger.fetch(reportPath()), 403);
    await data(
      stranger.fetch(path(formulaResults, { profileId, view: 'allRecords' })),
      403,
    );
    await data(stranger.fetch(reportPath(palette)), 403);
    await data(mutate(stranger, records, change('Fremder Zugriff', {})), 403);

    const preferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    await preferences.set(owner.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Tabelle lesen, Anhänge, Preis',
    });
    expect(await data(combined('allRecords'))).toMatchObject({
      count: 0,
      rows: [],
      groups: [],
    });
    const limited = await read();
    expect(limited.table?.canWrite).toBe(false);
    expect(limited.table?.fields).not.toContainEqual(
      expect.objectContaining({ id: weight.id }),
    );
    for (const row of limited.rows)
      expect(row.values).not.toHaveProperty(weight.id);
    expect(await report()).toMatchObject({ count: 0, rows: [] });
    await data(
      save(
        'Unzulässige Änderung',
        {},
        { recordId: first.id, revision: first.revision },
      ),
      403,
    );
  });
}, 60_000);

it('resolves original CRM records in the profile mandate and filters revoked originals everywhere', async ({
  onTestFinished,
}) => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  vi.stubEnv('OFFICE_LOCAL_PROBES', '1');
  vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');
  vi.stubEnv('APP_SERVER_PORT', '13914');
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_DIRECTORY', undefined);
  vi.stubEnv('OFFICE_LOCAL_ARCHIVE_ROOT_ID', undefined);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  await withApp(async (app, admin) => {
    const seller = 'crm-sales-representative';
    const mandateId = randomUUID().replaceAll('-', '').repeat(2);
    const foreignId = randomUUID().replaceAll('-', '').repeat(2);
    const credentials = {
      email: 'coding06-native-profile@example.test',
      password: randomUUID(),
    };
    const created = await data<{ id: string }>(
      mutate(admin, '/users', {
        ...credentials,
        name: 'Synthetische Sachbearbeiterin',
        roleScopes: { app: [seller] },
      }),
      201,
    );
    const owner = await editorSession(app, credentials);
    await bindProfile(app, admin, foreignId);
    const profileId = await bindProfile(app, owner, mandateId);
    await data(
      mutate(
        admin,
        '/users/' + created.id,
        { roleScopes: { app: [seller, 'office-acq-read-' + mandateId] } },
        'PATCH',
      ),
    );
    await data(
      owner.fetch(
        path(profiles + '/nativeLinks', {
          entity: 'companies',
          id: randomUUID(),
        }),
      ),
      403,
    );
    const permissionSet = 'coding06-native-profile-settings';
    const sets = '/authorization/permissionSets';
    await data(
      mutate(admin, sets, {
        key: permissionSet,
        title: 'Synthetische Profilrechte',
        grants: [
          {
            resource: { type: 'crm', id: 'settings' },
            actions: [{ action: 'manage' }],
          },
          {
            resource: { type: 'crm', id: 'sales' },
            actions: [{ action: 'export' }],
          },
        ],
      }),
      201,
    );
    await data(
      mutate(admin, `${sets}/${permissionSet}/assignments`, {
        subject: { type: 'user', id: created.id },
      }),
      201,
    );
    const preferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const baseActions = 'Tabelle lesen, Tabelle ändern, Anhänge';
    const profileActions = (
      actions: string,
      role: 'Eigentümer' | 'Team' = 'Eigentümer',
    ) =>
      preferences.set(owner.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': role,
        'Aktionen je Profil': actions,
      });
    const profilePrices = (prices: boolean) =>
      profileActions(prices ? baseActions + ', Preis' : baseActions);
    await profilePrices(true);

    const q = app.database.query();
    const names = {
      companies: 'Norden Handelskontor',
      contacts: 'Norden Maya',
      opportunities: 'Norden Ausschreibung',
      tasks: 'Norden Rückruf',
      approvals: 'Norden Rabattprüfung',
    };
    async function createNativeSources(scope: string) {
      async function create(
        entity: NativeEntity,
        fields: Record<string, string | number>,
      ) {
        const { id, name } = await data<{ id: string; name: string }>(
          mutate(owner, '/' + entity + '?followUp=false', {
            ...fields,
            name: names[entity],
          }),
          201,
        );
        return { id, name };
      }
      const companies = await create('companies', {
        annualRevenue: scope === mandateId ? 1000.25 : 999999.75,
        currency: 'EUR',
      });
      const contacts = await create('contacts', { companyId: companies.id });
      const opportunities = await create('opportunities', {
        companyId: companies.id,
        amount: scope === mandateId ? 30.15 : 555555.55,
        currency: 'EUR',
      });
      const tasks = await create('tasks', { companyId: companies.id });
      const approvals = await create('approvals', {
        opportunityId: opportunities.id,
        topic: 'discount',
      });
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId: scope,
          companyId: companies.id,
          externalId: companies.id,
          industry: 'Synthetischer Handel',
        })
        .execute();
      await q
        .insertInto('officeAcqPeople')
        .values({
          id: randomUUID(),
          mandateId: scope,
          companyId: companies.id,
          contactId: contacts.id,
          externalId: contacts.id,
        })
        .execute();
      return { companies, contacts, opportunities, tasks, approvals };
    }

    const original = await createNativeSources(mandateId);
    const foreign = await createNativeSources(foreignId);
    const markOriginal = () =>
      markForProfile(
        app,
        profileId,
        [original.companies.id],
        [original.contacts.id],
        [original.tasks.id],
      );
    await markOriginal();
    const item = { position: '01', sku: 'BOX-01', quantity: 3 };
    const document = {
      category: 'Rechnung',
      number: 'SYN-01',
      at: '2026-01-03T08:30:00.000Z',
      digest: 'c'.repeat(64),
      items: [{ ...item, cents: 1095 }],
    };
    const storedDocument = {
      ...document,
      ownerId: owner.user.id,
      profileId,
      companyId: original.companies.id,
      flowId: randomUUID(),
      revision: 1,
      items: JSON.stringify(document.items),
      pdf: Buffer.from('%PDF-1.7\nSynthetic archive row').toString('base64'),
    };
    await q
      .insertInto('officeDocuments')
      .values([
        storedDocument,
        { ...storedDocument, ownerId: admin.user.id, number: 'FOREIGN-OWNER' },
        {
          ...storedDocument,
          profileId: randomUUID(),
          number: 'FOREIGN-PROFILE',
        },
        {
          ...storedDocument,
          companyId: foreign.companies.id,
          number: 'FOREIGN-COMPANY',
        },
      ])
      .execute();
    const documentPath = (
      companyId = original.companies.id,
      query: Record<string, string> = {},
    ) =>
      path('/systemSettings/officeFlows/document', {
        profileId,
        companyId,
        ...query,
      });
    const linkedArchivePath = (
      entity: NativeEntity,
      id = original[entity].id,
      companyId = original.companies.id,
    ) => documentPath(companyId, { entity, id });
    const archive = () => data(owner.fetch(documentPath()));
    await data(app.request(documentPath()), 401);
    expect(await archive()).toEqual([document]);
    for (const [page, search, expected, count] of [
      ['1', 'SYN', [document], 1],
      ['2', 'SYN', [], 1],
      ['1', 'FOREIGN', [], 0],
      ['1', '%', [], 0],
    ] as const) {
      expect(
        await data(owner.fetch(documentPath(undefined, { page, search }))),
      ).toEqual({ rows: expected, count });
    }
    await data(owner.fetch(linkedArchivePath('tasks') + '&page=1'), 403);
    await data(owner.fetch(linkedArchivePath('tasks')), 403);
    await data(owner.fetch(documentPath(undefined, { entity: 'tasks' })), 400);
    await data(
      owner.fetch(documentPath(undefined, { id: original.tasks.id })),
      400,
    );
    expect(
      await data(owner.fetch('/companies/' + original.companies.id)),
    ).toMatchObject({ record: { id: original.companies.id } });
    // The standalone CRM detail now observes the same profile assignment.
    await data(owner.fetch('/companies/' + foreign.companies.id), 404);
    await data(owner.fetch(documentPath(foreign.companies.id)), 403);
    await profilePrices(false);
    expect(await archive()).toEqual([{ ...document, items: [item] }]);
    await profileActions('Tabelle lesen, Tabelle ändern, Preis');
    await data(owner.fetch(documentPath()), 403);
    await profileActions('Tabelle ändern, Anhänge, Preis');
    await data(owner.fetch(documentPath()), 403);
    await profilePrices(true);
    expect(await archive()).toEqual([document]);

    const boxes = field('Packstücke', 'Ganzzahl');
    const pallets = field('Paletten', 'Ganzzahl');
    const total = field('Gesamtanzahl', 'Formel', {
      formula: {
        version: 1,
        operator: 'add',
        left: boxes.id,
        right: pallets.id,
        result: 'decimal',
        unit: 'scalar',
        precision: 0,
        rounding: 'halfAwayFromZero',
      },
    });
    const revenue = field('Dreifacher Firmenumsatz', 'Formel', {
      formula: {
        version: 1,
        operator: 'multiply',
        left: 'crm:companies.annualRevenue',
        right: boxes.id,
        result: 'decimal',
        unit: 'EUR',
        precision: 2,
        rounding: 'halfAwayFromZero',
      },
    });
    const dealAmount = field('Dreifacher Chancenbetrag', 'Formel', {
      formula: {
        version: 1,
        operator: 'multiply',
        left: boxes.id,
        right: 'crm:opportunities.amount',
        result: 'decimal',
        unit: 'EUR',
        precision: 2,
        rounding: 'halfAwayFromZero',
      },
    });
    const warehouse = {
      ...table('Wareneingänge', [boxes, pallets, total, revenue, dealAmount]),
      restricted: 'Eigentümer',
    };
    const propose = (fields: Field[]) =>
      mutate(owner, profiles, {
        profileId,
        revision: 0,
        change: { action: 'schema', tables: [{ ...warehouse, fields }] },
      });
    const mixed = field('Unvereinbare Quellen', 'Formel', {
      formula: {
        ...revenue.options!.formula!,
        left: revenue.id,
        right: dealAmount.id,
        operator: 'add',
      },
    });
    await data(propose([...warehouse.fields, mixed]), 409);
    await profilePrices(false);
    await data(propose(warehouse.fields), 403);
    await profilePrices(true);
    const { revision: schemaRevision } = await saveSchema(owner, profileId, [
      warehouse,
    ]);
    const profile = () =>
      data<{ formulaNativeOperands?: string[] }>(
        owner.fetch(path(profiles, { profileId })),
      );
    expect((await profile()).formulaNativeOperands).toEqual([
      'crm:companies.annualRevenue',
      'crm:opportunities.amount',
    ]);
    const readPath = (query: Record<string, string> = {}) =>
      path(records, { profileId, tableId: warehouse.id, ...query });
    const reportPath = (query: Record<string, string> = {}) =>
      path(formulaResults, {
        profileId,
        tableId: warehouse.id,
        view: 'records',
        fieldId: total.id,
        ...query,
      });
    const nativePath = (
      entity: NativeEntity,
      query: Record<string, string> = {},
    ) =>
      path(nativeRecords, {
        profileId,
        entity,
        search: 'NORDEN',
        page: '1',
        ...query,
      });
    const candidates = (entity: NativeEntity, query?: Record<string, string>) =>
      data<NativePage>(owner.fetch(nativePath(entity, query)));
    const read = () => data<TablePage>(owner.fetch(readPath()));
    const report = (query?: Record<string, string>) =>
      data<ReportPage>(owner.fetch(reportPath(query)));
    const save = (
      name: string,
      native?: NativeReference,
      existing?: RecordReceipt,
    ) =>
      mutate(owner, records, {
        profileId,
        tableId: warehouse.id,
        schemaRevision,
        recordId: existing?.id,
        revision: existing?.revision ?? 0,
        name,
        values: { [boxes.id]: '3', [pallets.id]: '1' },
        ...(native && { native }),
      });

    await data(app.request(nativePath('companies')), 401);
    await data(admin.fetch(nativePath('companies')), 403);
    expect(await candidates('companies', { search: 'unbekannt' })).toEqual({
      rows: [],
      count: 0,
      page: 1,
    });
    expect(await candidates('companies', { page: '2' })).toEqual({
      rows: [],
      count: 1,
      page: 2,
    });
    await markForProfile(app, profileId, [original.companies.id]);
    expect((await candidates('contacts')).count).toBe(0);
    await data(
      save('no grant', { entity: 'contacts', id: original.contacts.id }),
      403,
    );
    await markForProfile(app, profileId, [], [original.contacts.id]);
    expect((await candidates('companies')).count).toBe(0);
    expect((await candidates('contacts')).count).toBe(0);
    await data(owner.fetch(documentPath()), 403);
    await markForProfile(
      app,
      profileId,
      [original.companies.id],
      [original.contacts.id],
      [],
      true,
    );
    await data(owner.fetch(nativePath('companies')), 403);
    await markOriginal();
    const linked = new Map<NativeEntity, RecordReceipt>();
    for (const entity of nativeEntities) {
      expect(await candidates(entity)).toEqual({
        rows: [original[entity]],
        count: 1,
        page: 1,
      });
      await data(
        save('Gleichnamiges Original im fremden Mandat', {
          entity,
          id: foreign[entity].id,
        }),
        403,
      );
      linked.set(
        entity,
        await data<RecordReceipt>(
          save('Wareneingang ' + entity, { entity, id: original[entity].id }),
        ),
      );
    }
    const profileName = 'DEMOMETAL · Testprofil';
    const storedProfile = await q
      .selectFrom('officeProfileData')
      .select('model')
      .where('ownerId', '=', owner.user.id)
      .where('profileId', '=', profileId)
      .executeTakeFirstOrThrow();
    const storedModel =
      typeof storedProfile.model === 'string'
        ? JSON.parse(storedProfile.model)
        : storedProfile.model;
    await q
      .updateTable('officeProfileData')
      .set({
        model: JSON.stringify({
          ...storedModel,
          info: { name: profileName, kind: 0, private: false },
        }),
      })
      .where('ownerId', '=', owner.user.id)
      .where('profileId', '=', profileId)
      .execute();
    const linksPath = (entity: NativeEntity, id = original[entity].id) =>
      path(profiles + '/nativeLinks', { entity, id });
    const archiveLink = {
      companyId: original.companies.id,
      profiles: [{ profileId, profileName }],
    };
    const links = (entity: NativeEntity, id?: string) =>
      data<{ rows: unknown[]; archive?: typeof archiveLink }>(
        owner.fetch(linksPath(entity, id)),
      );
    await data(app.request(linksPath('companies')), 401);
    await data(
      owner.fetch(linksPath('companies') + '&profileId=malformed'),
      400,
    );
    expect(await data(admin.fetch(linksPath('companies')))).toEqual({
      rows: [],
    });
    for (const entity of nativeEntities) {
      expect(await links(entity, foreign[entity].id)).toEqual({ rows: [] });
      expect(await links(entity)).toEqual({
        rows: [
          {
            profileId,
            profileName,
            tableId: warehouse.id,
            tableName: warehouse.name,
            recordId: linked.get(entity)!.id,
            recordName: 'Wareneingang ' + entity,
          },
        ],
        archive: archiveLink,
      });
      expect(await data(owner.fetch(linkedArchivePath(entity)))).toEqual([
        document,
      ]);
      await data(
        owner.fetch(linkedArchivePath(entity, foreign[entity].id)),
        403,
      );
      await data(
        owner.fetch(linkedArchivePath(entity, undefined, foreign.companies.id)),
        403,
      );
    }

    const scopedLinks = async (id: string) =>
      data<{ rows: unknown[] }>(
        owner.fetch(linksPath('companies') + '&profileId=' + id),
      );
    expect((await scopedLinks(profileId)).rows).toEqual(
      (await links('companies')).rows,
    );
    expect((await scopedLinks(randomUUID())).rows).toEqual([]);
    const taskLinks = (await links('tasks')).rows;
    vi.stubEnv('APP_SERVER_HOST', '127.0.0.2');
    expect(await links('tasks')).toEqual({ rows: taskLinks });
    await data(owner.fetch(linkedArchivePath('tasks')), 403);
    vi.stubEnv('APP_SERVER_HOST', '127.0.0.1');

    await q
      .deleteFrom('officeDocuments')
      .where('ownerId', '=', owner.user.id)
      .where('profileId', '=', profileId)
      .where('companyId', '=', original.companies.id)
      .where('number', '=', document.number)
      .execute();
    expect(await links('tasks')).toEqual({ rows: taskLinks });
    await q.insertInto('officeDocuments').values(storedDocument).execute();

    await profileActions('Tabelle lesen, Tabelle ändern, Preis');
    expect(await links('tasks')).toEqual({ rows: taskLinks });
    await data(owner.fetch(linkedArchivePath('tasks')), 403);
    await profileActions('Tabelle ändern, Anhänge, Preis');
    expect(await links('companies')).toEqual({ rows: [] });
    await data(owner.fetch(linkedArchivePath('companies')), 403);

    await profileActions(baseActions + ', Preis', 'Team');
    expect(await archive()).toEqual([document]);
    expect(await links('tasks')).toEqual({ rows: [] });
    await data(owner.fetch(linkedArchivePath('tasks')), 403);
    await profilePrices(true);
    const independent = await data<RecordReceipt>(save('Freie Erfassung'));
    const nativeLink = (entity: NativeEntity) => ({
      entity,
      ...original[entity],
    });
    expect(await read()).toMatchObject({
      count: nativeEntities.length + 1,
      rows: expect.arrayContaining(
        nativeEntities.map((entity) =>
          expect.objectContaining({
            ...linked.get(entity),
            native: nativeLink(entity),
          }),
        ),
      ),
    });
    expect(await report()).toMatchObject({
      count: nativeEntities.length + 1,
      canExport: true,
      rows: expect.arrayContaining(
        nativeEntities.map((entity) =>
          expect.objectContaining({
            recordId: linked.get(entity)?.id,
            fieldId: total.id,
            result: expect.objectContaining({ ok: true, value: '4' }),
            native: nativeLink(entity),
          }),
        ),
      ),
    });

    const companyReceipt = linked.get('companies')!;
    const opportunityReceipt = linked.get('opportunities')!;
    const monetaryResult = (
      value: string,
      numerator: string,
      denominator: string,
    ) => ({
      ok: true,
      value,
      unit: 'EUR',
      numerator,
      denominator,
      rounded: false,
    });
    expect(
      await report({
        fieldId: revenue.id,
        search: '3000,75 eur',
        order: 'asc',
      }),
    ).toMatchObject({ count: 1, groups: [{ unit: 'EUR', count: 1 }] });
    expect(
      await report({
        fieldId: revenue.id,
        unit: 'USD',
        threshold: '1',
        comparison: 'gt',
      }),
    ).toMatchObject({ count: 0 });
    const priceSearch = {
      fieldId: revenue.id,
      view: 'recordSearch',
      search: '≥ 3000,75 €',
    };
    expect(await report(priceSearch)).toMatchObject({
      count: 1,
      canExport: false,
      rows: [{ recordId: companyReceipt.id, fieldId: revenue.id }],
    });
    expect(await report({ ...priceSearch, search: '≥ 1 USD' })).toMatchObject({
      count: 0,
      rows: [],
    });
    expect(await report({ ...priceSearch, search: '3000,75 $' })).toMatchObject(
      { count: 0, rows: [] },
    );
    const moneyReport = (column: Field, query?: Record<string, string>) =>
      report({ fieldId: column.id, ...query });
    expect(await moneyReport(revenue)).toMatchObject({
      count: 1,
      rows: [
        {
          recordId: companyReceipt.id,
          fieldId: revenue.id,
          result: monetaryResult('3000.75', '12003', '4'),
          native: nativeLink('companies'),
        },
      ],
    });
    expect(await moneyReport(dealAmount, { purpose: 'export' })).toMatchObject({
      count: 1,
      rows: [
        {
          recordId: opportunityReceipt.id,
          fieldId: dealAmount.id,
          result: monetaryResult('90.45', '1809', '20'),
          native: nativeLink('opportunities'),
        },
      ],
    });
    expect(
      await moneyReport(revenue, { recordId: opportunityReceipt.id }),
    ).toMatchObject({ count: 0, rows: [] });
    expect(
      await moneyReport(dealAmount, { recordId: independent.id }),
    ).toMatchObject({ count: 0, rows: [] });

    const sibling = await createNativeSources(mandateId);
    // A regular work profile, without creating an acquisition project.
    const nova = randomUUID();
    await q
      .insertInto('officeProfileBindings')
      .values({
        id: nova,
        ownerId: owner.user.id,
        scope: mandateId,
        revision: 1,
        config: JSON.stringify({
          id: nova,
          name: 'DEMOPOLY · Testprofil',
          scope: mandateId,
          draft: false,
          companies: [sibling.companies.id],
          contacts: [sibling.contacts.id],
          tasks: [sibling.tasks.id],
        }),
      })
      .execute();
    await preferences.set(owner.user.id, profileRightsKey(nova), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': baseActions,
    });
    for (const entity of ['companies', 'contacts'] as const) {
      expect((await candidates(entity)).rows).toEqual([original[entity]]);
      expect((await candidates(entity, { profileId: nova })).rows).toEqual([
        sibling[entity],
      ]);
    }
    expect((await links('companies')).rows).toEqual([]);
    expect((await scopedLinks(nova)).rows).toEqual([]);
    expect((await scopedLinks(profileId)).rows.length).toBeGreaterThan(0);
    await markForProfile(app, nova, []);
    expect((await candidates('contacts', { profileId: nova })).count).toBe(0);
    await q
      .deleteFrom('officeProfileBindings')
      .where('id', '=', nova)
      .execute();
    // Shared IDs across mandates grant only the marked master data.
    const extraScope = randomUUID().replaceAll('-', '').repeat(2);
    const secondProfile = await bindProfile(app, owner, extraScope);
    const sharedCompany = original.companies.id;
    const sharedContact = original.contacts.id;
    const membership = randomUUID();
    const person = randomUUID();
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: membership,
        mandateId: extraScope,
        companyId: sharedCompany,
        externalId: sharedCompany,
        industry: 'Test',
      })
      .execute();
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: person,
        mandateId: extraScope,
        companyId: sharedCompany,
        contactId: sharedContact,
        externalId: sharedContact,
      })
      .execute();
    const second = { profileId: secondProfile };
    const extraRole = (on: boolean) =>
      data(
        mutate(
          admin,
          '/users/' + created.id,
          {
            roleScopes: {
              app: [
                seller,
                'office-acq-read-' + mandateId,
                ...(on ? ['office-acq-read-' + extraScope] : []),
              ],
            },
          },
          'PATCH',
        ),
      );
    await preferences.set(owner.user.id, profileRightsKey(secondProfile), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': baseActions,
    });
    await markForProfile(app, secondProfile, [sharedCompany]);
    await data(owner.fetch(nativePath('companies', second)), 403);
    await extraRole(true);
    expect((await candidates('companies', second)).rows).toEqual([
      original.companies,
    ]);
    expect((await candidates('contacts', second)).rows).toEqual([]);
    await markForProfile(app, secondProfile, [sharedCompany], [sharedContact]);
    for (const entity of ['companies', 'contacts'] as const) {
      expect((await candidates(entity)).rows).toEqual([original[entity]]);
      expect((await candidates(entity, second)).rows).toEqual([
        original[entity],
      ]);
    }
    for (const entity of ['opportunities', 'approvals', 'tasks'] as const) {
      expect((await candidates(entity, second)).rows).toEqual([]);
    }
    expect((await candidates('tasks')).rows).toEqual([original.tasks]);
    expect((await scopedLinks(secondProfile)).rows).toEqual([]);
    const provenance = randomUUID();
    await q
      .insertInto('officeAcqFollow')
      .values({
        id: provenance,
        projectId: randomUUID(),
        profileId,
        ownerId: owner.user.id,
        mandateId,
        companyId: sharedCompany,
        entityId: original.opportunities.id,
        target: 'opportunityProposal',
        runId: randomUUID(),
        requestHash: randomUUID(),
      })
      .execute();
    expect((await candidates('opportunities')).rows).toEqual([
      original.opportunities,
    ]);
    expect((await candidates('opportunities', second)).rows).toEqual([]);
    await q
      .deleteFrom('officeAcqFollow')
      .where('id', '=', provenance)
      .execute();
    await extraRole(false);
    await data(owner.fetch(nativePath('contacts', second)), 403);
    await extraRole(true);
    await markForProfile(app, secondProfile, []);
    expect((await candidates('companies', second)).rows).toEqual([]);
    expect((await candidates('contacts', second)).rows).toEqual([]);
    expect((await candidates('contacts')).rows).toEqual([original.contacts]);
    await q.deleteFrom('officeAcqPeople').where('id', '=', person).execute();
    await q
      .deleteFrom('officeAcqMembers')
      .where('id', '=', membership)
      .execute();
    await q
      .deleteFrom('officeProfileBindings')
      .where('id', '=', secondProfile)
      .execute();
    await extraRole(false);
    const renamed = 'Norden Handelskontor Neu';
    await data(
      mutate(
        owner,
        '/companies/' + original.companies.id,
        { name: renamed, annualRevenue: 1000.27 },
        'PATCH',
      ),
    );
    const renamedLink = { ...nativeLink('companies'), name: renamed };
    expect(await candidates('companies', { search: renamed })).toEqual({
      rows: [{ id: original.companies.id, name: renamed }],
      count: 1,
      page: 1,
    });
    expect(await read()).toMatchObject({
      rows: expect.arrayContaining([
        expect.objectContaining({ ...companyReceipt, native: renamedLink }),
      ]),
    });
    expect(await report({ recordId: companyReceipt.id })).toMatchObject({
      count: 1,
      rows: [{ recordId: companyReceipt.id, native: renamedLink }],
    });
    expect(
      await moneyReport(revenue, { recordId: companyReceipt.id }),
    ).toMatchObject({
      count: 1,
      rows: [
        {
          recordRevision: companyReceipt.revision,
          result: monetaryResult('3000.81', '300081', '100'),
          native: renamedLink,
        },
      ],
    });
    const companyEdit = await data<RecordReceipt>(
      save('Wareneingang Firma geprüft', undefined, companyReceipt),
    );

    const changeDealCurrency = (currency: 'EUR' | 'USD') =>
      data(
        mutate(
          owner,
          '/opportunities/' + original.opportunities.id,
          { currency },
          'PATCH',
        ),
      );
    await changeDealCurrency('USD');
    expect(await moneyReport(dealAmount)).toMatchObject({
      count: 1,
      rows: [
        {
          recordId: opportunityReceipt.id,
          result: { ok: false, error: 'unit' },
        },
      ],
    });
    await changeDealCurrency('EUR');

    const access = () =>
      data<string>(
        owner.fetch(
          path('/workspace/accessRevision', { formulaProfileId: profileId }),
        ),
      );
    const beforePriceRemoval = await access();
    await profilePrices(false);
    expect(await access()).not.toBe(beforePriceRemoval);
    expect(await report(priceSearch)).toMatchObject({
      count: 0,
      rows: [],
      groups: [],
    });
    expect((await profile()).formulaNativeOperands).toBeUndefined();
    expect((await links('tasks')).archive).toEqual(archiveLink);
    expect(await data(owner.fetch(linkedArchivePath('tasks')))).toEqual([
      { ...document, items: [item] },
    ]);
    for (const column of [revenue, dealAmount]) {
      expect(await moneyReport(column)).toMatchObject({ count: 0, rows: [] });
      expect(await moneyReport(column, { purpose: 'export' })).toMatchObject({
        count: 0,
        rows: [],
        canExport: true,
      });
    }
    expect((await report({ purpose: 'export' })).count).toBe(
      nativeEntities.length + 1,
    );
    await profilePrices(true);
    expect((await moneyReport(dealAmount)).count).toBe(1);

    const beforeRemoval = await access();
    const contactReceipt = linked.get('contacts')!;
    await q
      .deleteFrom('officeAcqPeople')
      .where('mandateId', '=', mandateId)
      .where('contactId', '=', original.contacts.id)
      .execute();
    expect(await links('contacts')).toEqual({ rows: [] });
    await data(owner.fetch(linkedArchivePath('contacts')), 403);
    expect(await links('companies')).toMatchObject({
      rows: [{ recordName: 'Wareneingang Firma geprüft' }],
    });
    expect(await access()).not.toBe(beforeRemoval);
    expect(await candidates('contacts')).toEqual({
      rows: [],
      count: 0,
      page: 1,
    });
    await data(
      save('Unzulässige Kontaktänderung', undefined, contactReceipt),
      403,
    );
    await data(owner.fetch(readPath({ recordId: contactReceipt.id })), 403);
    await data(owner.fetch(readPath({ recordId: randomUUID() })), 403);
    await data(owner.fetch(reportPath({ recordId: contactReceipt.id })), 403);
    expect(await report()).toMatchObject({ count: nativeEntities.length });
    expect(await read()).toMatchObject({ count: nativeEntities.length });

    const approvalReceipt = linked.get('approvals')!;
    const taskReceipt = linked.get('tasks')!;
    const dealTask = await data<{ id: string }>(
      mutate(owner, '/tasks?followUp=false', {
        name: 'Norden Prüfung Chance',
        opportunityId: original.opportunities.id,
      }),
      201,
    );
    await markForProfile(
      app,
      profileId,
      [original.companies.id],
      [original.contacts.id],
      [original.tasks.id, dealTask.id],
    );
    const taskLink = await data<RecordReceipt>(
      save('Aufgabe zur Chance', { entity: 'tasks', id: dealTask.id }),
    );
    expect((await report({ recordId: taskLink.id })).count).toBe(1);
    await data(owner.fetch(documentPath(sibling.companies.id)), 403);
    await markForProfile(
      app,
      profileId,
      [original.companies.id, sibling.companies.id],
      [original.contacts.id],
      [original.tasks.id, dealTask.id],
    );
    await q
      .insertInto('officeDocuments')
      .values({ ...storedDocument, companyId: sibling.companies.id })
      .execute();
    expect(await data(owner.fetch(documentPath(sibling.companies.id)))).toEqual(
      [document],
    );
    expect((await links('tasks', dealTask.id)).archive).toEqual(archiveLink);
    expect(
      await data(owner.fetch(linkedArchivePath('tasks', dealTask.id))),
    ).toEqual([document]);
    await data(
      owner.fetch(
        linkedArchivePath('tasks', dealTask.id, sibling.companies.id),
      ),
      403,
    );
    const move = (companyId: string) =>
      q
        .updateTable('crmOpportunities')
        .set({ companyId })
        .where('id', '=', original.opportunities.id)
        .execute();
    await move(sibling.companies.id);
    expect(await links('opportunities')).toEqual({ rows: [] });
    for (const [entity, id] of [
      ['opportunities', original.opportunities.id],
      ['approvals', original.approvals.id],
      ['tasks', dealTask.id],
    ] as const) {
      expect(await links(entity, id)).toEqual({ rows: [] });
      await data(owner.fetch(linkedArchivePath(entity, id)), 403);
      await data(
        owner.fetch(linkedArchivePath(entity, id, sibling.companies.id)),
        403,
      );
    }
    // Both companies are authorized. The old link still cannot follow a transfer.
    expect((await candidates('opportunities')).count).toBe(2);
    await data(
      owner.fetch(reportPath({ recordId: opportunityReceipt.id })),
      403,
    );
    expect(await moneyReport(dealAmount, { purpose: 'export' })).toMatchObject({
      count: 0,
      rows: [],
    });
    await data(owner.fetch(reportPath({ recordId: approvalReceipt.id })), 403);
    await data(owner.fetch(reportPath({ recordId: taskLink.id })), 403);
    await move(original.companies.id);
    expect((await report({ recordId: taskLink.id })).count).toBe(1);
    expect((await report({ recordId: opportunityReceipt.id })).count).toBe(1);
    expect((await report({ recordId: approvalReceipt.id })).count).toBe(1);
    expect(
      await data(owner.fetch(linkedArchivePath('tasks', dealTask.id))),
    ).toEqual([document]);
    const authorization = app.application.container.resolve(authorizationToken);
    const role = (await authorization.permissionSets.get(seller))!;
    const unrelatedGrants = role.grants.filter(
      ({ resource }) => resource.id !== 'crm.opportunities',
    );
    for (const hidden of ['amount', 'currency']) {
      await authorization.permissionSets.update(seller, {
        ...role,
        grants: [
          ...unrelatedGrants,
          {
            resource: { type: 'database.collection', id: 'crmOpportunities' },
            actions: [
              {
                action: 'read',
                policy: {
                  type: 'database',
                  fields: fieldsFor('opportunities').filter(
                    (key) => key !== hidden,
                  ),
                  recordAccess: ['allRecords'],
                },
              },
            ],
          },
        ],
      });
      expect((await profile()).formulaNativeOperands).toEqual([
        'crm:companies.annualRevenue',
      ]);
      expect((await report({ recordId: opportunityReceipt.id })).count).toBe(1);
      expect(
        await moneyReport(dealAmount, {
          recordId: opportunityReceipt.id,
          purpose: 'export',
        }),
      ).toMatchObject({ count: 0, rows: [] });
    }
    await authorization.permissionSets.update(seller, {
      ...role,
      grants: unrelatedGrants,
    });
    await data(owner.fetch(reportPath({ recordId: taskLink.id })), 403);
    expect(await links('tasks', dealTask.id)).toEqual({ rows: [] });
    await data(owner.fetch(linkedArchivePath('tasks', dealTask.id)), 403);
    expect((await candidates('tasks')).rows.map((row) => row.id)).not.toContain(
      dealTask.id,
    );
    for (const [entity, receipt] of [
      ['opportunities', opportunityReceipt],
      ['approvals', approvalReceipt],
    ] as const) {
      expect(await links(entity)).toEqual({ rows: [] });
      await data(owner.fetch(linkedArchivePath(entity)), 403);
      await data(owner.fetch(nativePath(entity)), 403);
      await data(save('Unzulässige Änderung', undefined, receipt), 403);
      await data(
        owner.fetch(reportPath({ recordId: receipt.id, purpose: 'export' })),
        403,
      );
    }
    await data(
      owner.fetch(
        reportPath({
          fieldId: dealAmount.id,
          recordId: opportunityReceipt.id,
          purpose: 'export',
        }),
      ),
      403,
    );
    expect(await moneyReport(dealAmount)).toMatchObject({ count: 0, rows: [] });
    expect(await moneyReport(dealAmount, { purpose: 'export' })).toMatchObject({
      count: 0,
      rows: [],
    });
    expect(await moneyReport(revenue, { purpose: 'export' })).toMatchObject({
      count: 1,
      rows: [{ recordId: companyEdit.id }],
    });
    expect(await read()).toMatchObject({
      count: 3,
      rows: expect.arrayContaining([
        expect.objectContaining({ id: independent.id }),
        expect.objectContaining({ id: companyEdit.id, native: renamedLink }),
        expect.objectContaining({
          id: taskReceipt.id,
          native: nativeLink('tasks'),
        }),
      ]),
    });
    const authorized = await data<ReportPage>(
      owner.fetch(
        path(formulaResults, {
          profileId,
          view: 'allRecords',
          purpose: 'export',
        }),
      ),
    );
    expect(authorized.rows.some((r) => r.recordId === companyEdit.id)).toBe(
      true,
    );
    for (const removed of [taskLink, opportunityReceipt, approvalReceipt])
      expect(authorized.rows.some((r) => r.recordId === removed.id)).toBe(
        false,
      );
    const exported = await report({ purpose: 'export' });
    expect(exported.count).toBe(3);
    expect(exported.rows.map(({ recordId }) => recordId)).toEqual(
      expect.arrayContaining([independent.id, companyEdit.id, taskReceipt.id]),
    );
    expect(exported).toEqual(await report());
  });
}, 60_000);

it('previews populated schema changes, rejects stale apply and reverses committed changes', async () => {
  await withApp(async (app, owner) => {
    const profileId = await bindProfile(app, owner);
    const oldTarget = table('Altes Lager', [field('Gang')]);
    const newTarget = table('Neues Lager', [field('Gang')]);
    const quantity = field('Packstücke', 'Dezimalzahl');
    const pallets = field('Paletten', 'Ganzzahl');
    const destination = field('Lagerort', 'Beziehung', {
      relation: oldTarget.name,
      relationTableId: oldTarget.id,
    });
    const deliveries = table('Lieferungen', [quantity, destination, pallets]);
    const station = table('Versandstation', [
      field('Lieferung', 'Beziehung', {
        relation: deliveries.name,
        relationTableId: deliveries.id,
      }),
    ]);
    const route = table('Versandweg', [
      field('Station', 'Beziehung', {
        relation: station.name,
        relationTableId: station.id,
      }),
    ]);
    const schema = await saveSchema(owner, profileId, [
      deliveries,
      oldTarget,
      newTarget,
      station,
      route,
    ]);
    const read = () =>
      data<TablePage>(
        owner.fetch(path(records, { profileId, tableId: deliveries.id })),
      );
    const save = (
      tableId: string,
      name: string,
      values: Values,
      existing?: RecordReceipt,
      schemaRevision = schema.revision,
    ) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId,
          tableId,
          schemaRevision,
          recordId: existing?.id,
          revision: existing?.revision ?? 0,
          name,
          values,
        }),
      );
    const old = await save(oldTarget.id, 'Reservelager', {});
    const unused = await save(oldTarget.id, 'Seitentor', {});
    const replacement = await save(newTarget.id, 'Rampenlager', {});
    const spare = await save(newTarget.id, 'Zusatzrampe', {});
    const expired = await save(newTarget.id, 'Verwaistes CRM-Ziel', {});
    const first = await save(deliveries.id, 'Lieferung Nord', {
      [quantity.id]: '12',
      [destination.id]: old.id,
    });
    const second = await save(deliveries.id, 'Lieferung Süd', {
      [quantity.id]: '12,5',
      [destination.id]: old.id,
    });

    const transitions = profiles + '/businessRecordSchema';
    const action = (
      fieldId: string,
      schemaRevision: number,
      command: {
        action: 'preview' | 'apply' | 'undoPreview' | 'undo';
        proof?: string;
        change?:
          | { kind: 'type'; type: 'Ganzzahl' | 'Dezimalzahl' }
          | {
              kind: 'relation';
              targetTableId: string;
              mapping: { from: string; to: string }[];
            };
      },
    ) =>
      mutate(owner, transitions, {
        profileId,
        tableId: deliveries.id,
        fieldId,
        schemaRevision,
        ...command,
      });
    type Transition = {
      schemaRevision: number;
      affected: number;
      conflicts: number;
      proof?: string;
    };
    const toWhole = { kind: 'type', type: 'Ganzzahl' } as const;
    type RelationOptions = {
      sources: { id: string; name: string; count: number }[];
      targets: { id: string; name: string }[];
    };
    const relationOptionsPath = (
      schemaRevision: number,
      targetTableId: string,
      fieldId = destination.id,
    ) =>
      path(profiles + '/businessRelationOptions', {
        profileId,
        tableId: deliveries.id,
        fieldId,
        schemaRevision: String(schemaRevision),
        targetTableId,
      });
    const relationOptions = (schemaRevision: number, targetTableId: string) =>
      data<RelationOptions>(
        owner.fetch(relationOptionsPath(schemaRevision, targetTableId)),
      );
    const expiredOriginal = randomUUID();
    const assignOriginal = (recordId: string, companyId: string | null) =>
      app.database
        .query()
        .updateTable('officeBusinessRecords')
        .set({
          nativeEntity: companyId ? 'companies' : null,
          nativeId: companyId,
          nativeCompanyId: companyId,
        })
        .where('id', '=', recordId)
        .where('ownerId', '=', owner.user.id)
        .execute();
    await assignOriginal(expired.id, expiredOriginal);
    const foreignProfile = await bindProfile(app, owner);
    const foreignTarget = table('Anderes Profil', [field('Gang')]);
    const foreignSchema = await saveSchema(owner, foreignProfile, [
      deliveries,
      oldTarget,
      newTarget,
      foreignTarget,
    ]);
    const saveForeign = (tableId: string, name: string, values: Values = {}) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId: foreignProfile,
          tableId,
          schemaRevision: foreignSchema.revision,
          revision: 0,
          name,
          values,
        }),
      );
    const foreignOld = await saveForeign(
      oldTarget.id,
      'Gleiches Altziel im fremden Profil',
    );
    await saveForeign(newTarget.id, 'Gleiches Neuziel im fremden Profil');
    await saveForeign(deliveries.id, 'Lieferung im fremden Profil', {
      [destination.id]: foreignOld.id,
    });

    const before = await read();
    await data(
      app.request(relationOptionsPath(schema.revision, newTarget.id)),
      401,
    );
    // More than the old catalog ceiling, including repeated names and
    // an inaccessible original. Roll back the synthetic rows before the
    // unchanged transition checks below.
    const query = app.database.query();
    const seed = await query
      .selectFrom('officeBusinessRecords')
      .selectAll()
      .where('id', '=', spare.id)
      .executeTakeFirstOrThrow();
    const extra = Array.from({ length: 10000 }, () => ({
      ...seed,
      id: randomUUID(),
      name: 'Nebenrampe',
    }));
    for (let i = 0; i < extra.length; i += 40)
      await query
        .insertInto('officeBusinessRecords')
        .values(extra.slice(i, i + 40))
        .execute();
    const large = parseRelationOptions(
      await relationOptions(schema.revision, newTarget.id),
    );
    expect(large?.targets.length).toBe(10002);
    expect(large?.targets.some((row) => row.id === extra.at(-1)?.id)).toBe(
      true,
    );
    expect(large?.targets.some((row) => row.id === expired.id)).toBe(false);
    await query
      .deleteFrom('officeBusinessRecords')
      .where('profileId', '=', profileId)
      .where('tableId', '=', newTarget.id)
      .where('name', '=', 'Nebenrampe')
      .execute();
    const mappings = await relationOptions(schema.revision, newTarget.id);
    expect(mappings.sources).toEqual([
      { id: old.id, name: 'Reservelager', count: 2 },
    ]);
    expect(mappings.targets).toHaveLength(2);
    expect(mappings.targets).toEqual(
      expect.arrayContaining([
        { id: replacement.id, name: 'Rampenlager' },
        { id: spare.id, name: 'Zusatzrampe' },
      ]),
    );
    for (const invalid of [
      relationOptionsPath(schema.revision, oldTarget.id),
      relationOptionsPath(schema.revision, newTarget.id, quantity.id),
      relationOptionsPath(schema.revision - 1, newTarget.id),
    ])
      await data(owner.fetch(invalid), 409);
    for (const invalid of [randomUUID(), foreignTarget.id])
      await data(
        owner.fetch(relationOptionsPath(schema.revision, invalid)),
        403,
      );
    const detail = () =>
      data<TablePage>(
        owner.fetch(
          path(records, {
            profileId,
            tableId: deliveries.id,
            recordId: first.id,
          }),
        ),
      );
    expect((await detail()).related).toEqual([
      {
        fieldId: destination.id,
        tableId: oldTarget.id,
        id: old.id,
        name: 'Reservelager',
      },
    ]);
    const incoming = async (target = old, source = oldTarget, page = 1) =>
      (
        await data<TablePage>(
          owner.fetch(
            path(records, {
              profileId,
              tableId: source.id,
              recordId: target.id,
              incomingPage: String(page),
            }),
          ),
        )
      ).incoming;
    const references = await incoming();
    expect(references).toEqual({
      page: 1,
      more: false,
      rows: [
        { id: first.id, name: 'Lieferung Nord' },
        { id: second.id, name: 'Lieferung Süd' },
      ]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((value) => ({
          ...value,
          tableId: deliveries.id,
          fields: [{ id: destination.id, name: destination.name }],
        })),
    });
    expect(await incoming(old, oldTarget, 2)).toEqual({
      page: 2,
      more: false,
      rows: [],
    });
    expect((await incoming(unused))?.rows).toEqual([]);
    expect((await detail()).incoming).toBeUndefined();
    await assignOriginal(first.id, expiredOriginal);
    expect((await incoming())?.rows.map((item) => item.id)).toEqual([
      second.id,
    ]);
    await assignOriginal(first.id, null);
    await data(
      owner.fetch(
        path(records, {
          profileId,
          tableId: oldTarget.id,
          recordId: foreignTarget.id,
          incomingPage: '1',
        }),
      ),
      403,
    );
    await assignOriginal(old.id, expiredOriginal);
    await data(
      owner.fetch(relationOptionsPath(schema.revision, newTarget.id)),
      403,
    );
    const hidden = await detail();
    expect(hidden.related).toBeUndefined();
    expect(hidden.rows[0].values[destination.id]).toBeUndefined();
    await assignOriginal(old.id, null);
    expect((await detail()).related?.[0].id).toBe(old.id);
    expect(await read()).toEqual(before);

    const blocked = await data<Transition>(
      action(quantity.id, schema.revision, {
        action: 'preview',
        change: toWhole,
      }),
    );
    expect(blocked).toMatchObject({
      schemaRevision: schema.revision,
      conflicts: 1,
      blockedRows: [{ id: second.id, name: 'Lieferung Süd' }],
    });
    expect(blocked.proof).toBeUndefined();
    expect(await read()).toEqual(before);

    await save(deliveries.id, 'Lieferung Süd', { [quantity.id]: '13' }, second);
    const reviewed = await data<Transition>(
      action(quantity.id, schema.revision, {
        action: 'preview',
        change: toWhole,
      }),
    );
    expect(reviewed).toMatchObject({
      schemaRevision: schema.revision,
      conflicts: 0,
      proof: expect.any(String),
    });
    await data(
      mutate(owner, profiles, {
        profileId,
        revision: schema.revision,
        change: {
          action: 'reviseColumn',
          table: deliveries.id,
          field: quantity.id,
          name: quantity.name,
          newType: toWhole.type,
          options: quantity.options,
        },
      }),
      409,
    );
    await save(
      deliveries.id,
      'Lieferung Nord korrigiert',
      { [quantity.id]: '15' },
      first,
    );
    const afterEdit = await read();
    await data(
      action(quantity.id, schema.revision, {
        action: 'apply',
        change: toWhole,
        proof: reviewed.proof,
      }),
      409,
    );
    expect(await read()).toEqual(afterEdit);

    const fresh = await data<Transition>(
      action(quantity.id, schema.revision, {
        action: 'preview',
        change: toWhole,
      }),
    );
    const applied = await data<Transition>(
      action(quantity.id, schema.revision, {
        action: 'apply',
        change: toWhole,
        proof: fresh.proof,
      }),
    );
    expect(applied).toMatchObject({
      schemaRevision: schema.revision + 1,
      conflicts: 0,
    });
    const changed = await read();
    expect(changed).toMatchObject({ schemaRevision: applied.schemaRevision });
    expect(changed.table?.fields).toContainEqual(
      expect.objectContaining({ id: quantity.id, type: 'Ganzzahl' }),
    );
    expect(changed.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          name: 'Lieferung Nord korrigiert',
          values: { [quantity.id]: '15', [destination.id]: old.id },
        }),
        expect.objectContaining({
          id: second.id,
          name: 'Lieferung Süd',
          values: { [quantity.id]: '13', [destination.id]: old.id },
        }),
      ]),
    );

    const undoPreview = await data<Transition>(
      action(quantity.id, applied.schemaRevision, { action: 'undoPreview' }),
    );
    expect(undoPreview).toMatchObject({
      conflicts: 0,
      proof: expect.any(String),
    });
    const undone = await data<Transition>(
      action(quantity.id, applied.schemaRevision, {
        action: 'undo',
        proof: undoPreview.proof,
      }),
    );
    expect(undone).toMatchObject({
      schemaRevision: applied.schemaRevision + 1,
      conflicts: 0,
    });
    const restored = await read();
    expect(restored.table?.fields).toContainEqual(
      expect.objectContaining({ id: quantity.id, type: 'Dezimalzahl' }),
    );
    expect(restored.rows.map(({ id, values }) => ({ id, values }))).toEqual(
      changed.rows.map(({ id, values }) => ({ id, values })),
    );

    const newDestination = {
      kind: 'relation',
      targetTableId: newTarget.id,
    } as const;
    const incomplete = await data<Transition>(
      action(destination.id, undone.schemaRevision, {
        action: 'preview',
        change: { ...newDestination, mapping: [] },
      }),
    );
    expect(incomplete.conflicts).toBeGreaterThan(0);
    expect(incomplete.proof).toBeUndefined();
    expect(await read()).toEqual(restored);
    const redirect = {
      ...newDestination,
      mapping: [{ from: old.id, to: replacement.id }],
    };
    const previewRelation = (change = redirect) =>
      data<Transition>(
        action(destination.id, undone.schemaRevision, {
          action: 'preview',
          change,
        }),
      );
    const unusedMapping = await previewRelation({
      ...redirect,
      mapping: [...redirect.mapping, { from: unused.id, to: spare.id }],
    });
    expect(unusedMapping).toMatchObject({ conflicts: 1, affected: 2 });
    expect(unusedMapping.proof).toBeUndefined();

    const updateStoredRelation = async (value: Cell) => {
      const row = restored.rows.find(({ id }) => id === first.id)!;
      await query
        .updateTable('officeBusinessRecords')
        .set({
          values: JSON.stringify({ ...row.values, [destination.id]: value }),
        })
        .where('id', '=', row.id)
        .execute();
    };
    await updateStoredRelation([old.id]);
    await data(
      owner.fetch(relationOptionsPath(undone.schemaRevision, newTarget.id)),
      409,
    );
    const malformed = await previewRelation();
    expect(malformed).toMatchObject({ conflicts: 1, affected: 2 });
    expect(malformed.proof).toBeUndefined();
    expect((await detail()).related).toBeUndefined();
    expect(
      (await read()).rows.find(({ id }) => id === first.id)?.values,
    ).not.toHaveProperty(destination.id);
    await updateStoredRelation(old.id);
    expect(await read()).toEqual(restored);

    const earlierPreview = await previewRelation();
    expect(earlierPreview.proof).toEqual(expect.any(String));
    // A legacy repair can touch the original without a profile fence.
    await query
      .updateTable('officeBusinessRecords')
      .set({ name: 'Umbenannte Rampe' })
      .where('id', '=', replacement.id)
      .execute();
    await data(
      action(destination.id, undone.schemaRevision, {
        action: 'apply',
        change: redirect,
        proof: earlierPreview.proof,
      }),
      409,
    );
    expect(await read()).toEqual(restored);
    await query
      .updateTable('officeBusinessRecords')
      .set({ name: 'Rampenlager' })
      .where('id', '=', replacement.id)
      .execute();
    const relationPreview = await previewRelation();
    expect(relationPreview).toMatchObject({
      conflicts: 0,
      proof: expect.any(String),
    });
    const redirected = await data<Transition>(
      action(destination.id, undone.schemaRevision, {
        action: 'apply',
        change: redirect,
        proof: relationPreview.proof,
      }),
    );
    const relations = await read();
    expect((await incoming())?.rows).toEqual([]);
    const updatedReferences = {
      ...references,
      rows: references?.rows.map((row) =>
        row.id === first.id
          ? { ...row, name: 'Lieferung Nord korrigiert' }
          : row,
      ),
    };
    expect(await incoming(replacement, newTarget)).toEqual(updatedReferences);
    expect(relations.table?.fields).toContainEqual(
      expect.objectContaining({
        id: destination.id,
        targetTableId: newTarget.id,
      }),
    );
    expect(relations.rows.map(({ values }) => values[destination.id])).toEqual([
      replacement.id,
      replacement.id,
    ]);
    const backward = await relationOptions(
      redirected.schemaRevision,
      oldTarget.id,
    );
    expect(backward.sources).toEqual([
      { id: replacement.id, name: 'Rampenlager', count: 2 },
    ]);
    expect(backward.targets).toHaveLength(2);
    expect(backward.targets).toEqual(
      expect.arrayContaining([
        { id: old.id, name: 'Reservelager' },
        { id: unused.id, name: 'Seitentor' },
      ]),
    );
    expect(await read()).toEqual(relations);

    const undoRelation = () =>
      data<Transition>(
        action(destination.id, redirected.schemaRevision, {
          action: 'undoPreview',
        }),
      );
    const flowId = randomUUID();
    const now = new Date().toISOString();
    await query
      .insertInto('officeFlowVersions')
      .values({
        id: randomUUID(),
        ownerId: owner.user.id,
        flowId,
        revision: 1,
        savedAt: now,
        definition: JSON.stringify({
          profileId,
          profileName: 'Synthetische Lagerprüfung',
          name: 'Versandweg prüfen',
          kind: 'automation',
          start: 'manual',
          event: '',
          instructions: 'Prüfe den Versandweg anhand der Tabellen.',
          goals: ['O1'],
          mapping: [],
          sourceSettings: {
            ...sourceDefaults,
            readTables: ['profile:' + route.id],
          },
        }),
      })
      .execute();
    const setState = (state: 'active' | 'paused', sequence: number) =>
      query
        .insertInto('officeFlowStates')
        .values({
          ownerId: owner.user.id,
          flowId,
          revision: 1,
          sequence,
          state,
          changedAt: now,
        })
        .execute();
    const beforeDependency = await undoRelation();
    expect(beforeDependency.proof).toEqual(expect.any(String));
    await setState('active', 1);
    const dependency = await undoRelation();
    expect(dependency).toMatchObject({ conflicts: 1, affected: 2 });
    expect(dependency.proof).toBeUndefined();
    await data(
      action(destination.id, redirected.schemaRevision, {
        action: 'undo',
        proof: beforeDependency.proof,
      }),
      409,
    );
    expect(await read()).toEqual(relations);
    await setState('paused', 2);
    const reverse = await undoRelation();
    expect(reverse).toMatchObject({ conflicts: 0, proof: expect.any(String) });
    await data<Transition>(
      action(destination.id, redirected.schemaRevision, {
        action: 'undo',
        proof: reverse.proof,
      }),
    );
    const restoredRelations = await read();
    expect(await incoming()).toEqual(updatedReferences);
    expect((await incoming(replacement, newTarget))?.rows).toEqual([]);
    expect(
      await relationOptions(restoredRelations.schemaRevision, newTarget.id),
    ).toEqual(mappings);
    expect(restoredRelations.table?.fields).toContainEqual(
      expect.objectContaining({
        id: destination.id,
        targetTableId: oldTarget.id,
      }),
    );
    expect(
      restoredRelations.rows.map(({ id, values }) => ({ id, values })),
    ).toEqual(restored.rows.map(({ id, values }) => ({ id, values })));

    const acceptFractions = { kind: 'type', type: 'Dezimalzahl' } as const;
    const fractionalPreview = await data<Transition>(
      action(pallets.id, restoredRelations.schemaRevision, {
        action: 'preview',
        change: acceptFractions,
      }),
    );
    const fractionalSchema = await data<Transition>(
      action(pallets.id, restoredRelations.schemaRevision, {
        action: 'apply',
        change: acceptFractions,
        proof: fractionalPreview.proof,
      }),
    );
    const fractional = await save(
      deliveries.id,
      'Anbruchpalette',
      { [pallets.id]: '0,5' },
      undefined,
      fractionalSchema.schemaRevision,
    );
    const beforeBlockedUndo = await read();
    const blockedUndo = await data<Transition>(
      action(pallets.id, fractionalSchema.schemaRevision, {
        action: 'undoPreview',
      }),
    );
    expect(blockedUndo).toMatchObject({ conflicts: 1, affected: 1 });
    expect(blockedUndo.proof).toBeUndefined();
    expect(beforeBlockedUndo.rows).toContainEqual(
      expect.objectContaining({
        id: fractional.id,
        values: { [pallets.id]: '0,5' },
      }),
    );
    expect(await read()).toEqual(beforeBlockedUndo);

    const beforeRevocation = await data<Transition>(
      action(quantity.id, fractionalSchema.schemaRevision, {
        action: 'preview',
        change: toWhole,
      }),
    );
    expect(beforeRevocation.proof).toEqual(expect.any(String));
    const preferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    await preferences.set(owner.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Tabelle lesen, Anhänge, Preis',
    });
    await data(
      owner.fetch(
        relationOptionsPath(fractionalSchema.schemaRevision, newTarget.id),
      ),
      403,
    );
    await data(
      action(quantity.id, fractionalSchema.schemaRevision, {
        action: 'apply',
        change: toWhole,
        proof: beforeRevocation.proof,
      }),
      403,
    );
    expect(await read()).toMatchObject({
      schemaRevision: fractionalSchema.schemaRevision,
      rows: beforeBlockedUndo.rows,
    });
    const template = await query
      .selectFrom('officeBusinessRecords')
      .selectAll()
      .where('id', '=', first.id)
      .executeTakeFirstOrThrow();
    await query
      .insertInto('officeBusinessRecords')
      .values(
        Array.from({ length: 25 }, () => ({ ...template, id: randomUUID() })),
      )
      .execute();
    const pageOne = await incoming();
    expect(pageOne?.rows).toHaveLength(25);
    expect(pageOne?.more).toBe(true);
    const pageTwo = await incoming(old, oldTarget, 2);
    expect(pageTwo?.rows).toHaveLength(2);
    expect(pageTwo?.more).toBe(false);
    expect(
      new Set(
        [...(pageOne?.rows ?? []), ...(pageTwo?.rows ?? [])].map(
          (item) => item.id,
        ),
      ).size,
    ).toBe(27);
    await preferences.set(owner.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Anhänge',
    });
    await data(
      owner.fetch(
        path(records, {
          profileId,
          tableId: oldTarget.id,
          recordId: old.id,
          incomingPage: '1',
        }),
      ),
      403,
    );
  });
}, 60_000);

it('requires a new confirmation after same-name original changes and never restores a rebound relation', async () => {
  await withApp(async (app, owner) => {
    const scope = randomUUID().replaceAll('-', '').repeat(2);
    const profileId = await bindProfile(app, owner, scope);
    const previous = table('Bisherige Adressen', [field('Tor')]);
    const next = table('Neue Adressen', [field('Tor')]);
    const address = field('Adresse', 'Beziehung', {
      relation: previous.name,
      relationTableId: previous.id,
    });
    const deliveries = table('Sendungen', [address]);
    const { revision } = await saveSchema(owner, profileId, [
      previous,
      next,
      deliveries,
    ]);
    const q = app.database.query();
    async function addCompany() {
      const companyId = randomUUID();
      await q
        .insertInto('crmCompanies')
        .values({
          id: companyId,
          name: 'Synthetische Lageradresse',
          ownerId: owner.user.id,
          createdById: owner.user.id,
          createdAt: new Date('2029-01-01T03:04:05.000Z'),
          updatedAt: new Date('2029-01-01T03:04:05.000Z'),
          status: 'active',
          source: 'other',
        })
        .execute();
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId: scope,
          companyId,
          externalId: companyId,
          industry: 'Synthetischer Handel',
        })
        .execute();
      return companyId;
    }
    const original = await addCompany();
    const substitute = await addCompany();
    await markForProfile(app, profileId, [original, substitute]);
    const save = (
      tableId: string,
      schemaRevision: number,
      values: Values,
      companyId?: string,
      established?: RecordReceipt,
    ) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId,
          tableId,
          schemaRevision,
          recordId: established?.id,
          revision: established?.revision ?? 0,
          name: 'Gleicher Anzeigename',
          values,
          ...(companyId && { native: { entity: 'companies', id: companyId } }),
        }),
      );
    let former = await save(previous.id, revision, {}, original);
    const replacement = await save(next.id, revision, {});
    const delivery = await save(deliveries.id, revision, {
      [address.id]: former.id,
    });
    const candidateCompany = await addCompany();
    await markForProfile(app, profileId, [
      original,
      substitute,
      candidateCompany,
    ]);
    const candidate = await save(next.id, revision, {}, candidateCompany);
    const options = () =>
      owner.fetch(
        path(profiles + '/businessRelationOptions', {
          profileId,
          tableId: deliveries.id,
          fieldId: address.id,
          schemaRevision: String(revision),
          targetTableId: next.id,
        }),
      );
    const withdraw = async (companyId: string) => {
      const membership = await q
        .selectFrom('officeAcqMembers')
        .selectAll()
        .where('mandateId', '=', scope)
        .where('companyId', '=', companyId)
        .executeTakeFirstOrThrow();
      await q
        .deleteFrom('officeAcqMembers')
        .where('id', '=', membership.id)
        .execute();
      return () =>
        q.insertInto('officeAcqMembers').values(membership).execute();
    };
    const change = {
      kind: 'relation' as const,
      targetTableId: next.id,
      mapping: [{ from: former.id, to: replacement.id }],
    };
    const schema = (
      schemaRevision: number,
      command: {
        action: 'preview' | 'apply' | 'undoPreview' | 'undo';
        proof?: string;
        change?: typeof change;
      },
    ) =>
      mutate(owner, profiles + '/businessRecordSchema', {
        profileId,
        tableId: deliveries.id,
        fieldId: address.id,
        schemaRevision,
        ...command,
      });
    const review = () =>
      data<TypeReview>(schema(revision, { action: 'preview', change }));
    const apply = (proof?: string) =>
      schema(revision, { action: 'apply', change, proof });
    const retry = (
      schemaRevision: number,
      command: {
        action: 'apply' | 'undo';
        change?: typeof change;
        proof?: string;
      },
    ) => {
      const key = Date.now() + '.' + randomUUID();
      const body = JSON.stringify({
        profileId,
        tableId: deliveries.id,
        fieldId: address.id,
        schemaRevision,
        ...command,
      });
      return () =>
        owner.fetch(profiles + '/businessRecordSchema', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
            Origin: origin,
          },
          body,
        });
    };
    const read = () =>
      data<TablePage>(
        owner.fetch(
          path(records, {
            profileId,
            tableId: deliveries.id,
            recordId: delivery.id,
          }),
        ),
      );
    const value = async () => (await read()).rows[0].values[address.id];

    const firstOptions = await data<{ targets: { id: string }[] }>(options());
    expect(firstOptions.targets.map(({ id }) => id)).toContain(candidate.id);
    await withdraw(candidateCompany);
    const withoutCandidate = await data<{ targets: { id: string }[] }>(
      options(),
    );
    expect(withoutCandidate.targets.map(({ id }) => id)).not.toContain(
      candidate.id,
    );
    const beforeWithdrawal = await review();
    const restoreOriginal = await withdraw(original);
    await data(options(), 403);
    await data(apply(beforeWithdrawal.proof), 409);
    await restoreOriginal();
    expect(await value()).toBe(former.id);

    const beforeBusinessEdit = await review();
    await save(
      next.id,
      revision,
      { [next.fields[0].id]: 'Tor A' },
      undefined,
      replacement,
    );
    await data(apply(beforeBusinessEdit.proof), 409);
    expect(await value()).toBe(former.id);

    const beforeOriginalEdit = await review();
    await q
      .updateTable('crmCompanies')
      .set({ updatedAt: new Date('2029-01-02T03:04:05.000Z') })
      .where('id', '=', original)
      .execute();
    await data(apply(beforeOriginalEdit.proof), 409);
    expect(await value()).toBe(former.id);

    const confirmed = await review();
    expect(confirmed).toMatchObject({
      conflicts: 0,
      proof: expect.any(String),
    });
    const retryChange = retry(revision, {
      action: 'apply',
      change,
      proof: confirmed.proof,
    });
    const applied = await data<TypeReview>(retryChange());
    const replay = await retryChange();
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
    expect(await data<TypeReview>(replay)).toEqual(applied);
    const restoreAfterReplay = await withdraw(original);
    await data(retryChange(), 403);
    await restoreAfterReplay();
    expect(await value()).toBe(replacement.id);

    const undoPreview = () =>
      data<TypeReview>(
        schema(applied.schemaRevision, { action: 'undoPreview' }),
      );
    const undo = (proof?: string) =>
      schema(applied.schemaRevision, { action: 'undo', proof });
    const beforeRebind = await undoPreview();
    expect(beforeRebind.proof).toEqual(expect.any(String));
    former = await save(
      previous.id,
      applied.schemaRevision,
      {},
      substitute,
      former,
    );
    await data(undo(beforeRebind.proof), 409);
    const blocked = await undoPreview();
    expect(blocked.conflicts).toBeGreaterThan(0);
    expect(blocked.proof).toBeUndefined();
    expect(await value()).toBe(replacement.id);

    await save(previous.id, applied.schemaRevision, {}, original, former);
    const restored = await undoPreview();
    expect(restored).toMatchObject({ conflicts: 0, proof: expect.any(String) });
    const retryUndo = retry(applied.schemaRevision, {
      action: 'undo',
      proof: restored.proof,
    });
    const reversed = await data<TypeReview>(retryUndo());
    expect(await data<TypeReview>(retryUndo())).toEqual(reversed);
    const restoreAfterUndo = await withdraw(original);
    await data(retryUndo(), 403);
    await restoreAfterUndo();
    expect(await value()).toBe(former.id);
  });
}, 60_000);

it('blocks undemonstrable legacy relation reversals, while preserving explicit repair and unused schemas', async () => {
  await withApp(async (app, owner) => {
    const profileId = await bindProfile(app, owner);
    const previous = table('Bisherige Lager', [field('Tor')]);
    const next = table('Neue Lager', [field('Tor')]);
    const address = field('Lager', 'Beziehung', {
      relation: previous.name,
      relationTableId: previous.id,
    });
    const deliveries = table('Sendungen', [address]);
    const q = app.database.query();
    let { revision } = await saveSchema(owner, profileId, [
      previous,
      next,
      deliveries,
    ]);
    const save = (
      tableId: string,
      values: Values,
      established?: RecordReceipt,
    ) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId,
          tableId,
          schemaRevision: revision,
          recordId: established?.id,
          revision: established?.revision ?? 0,
          name: 'Synthetischer Altbestand',
          values,
        }),
      );
    const former = await save(previous.id, {});
    const replacement = await save(next.id, {});
    const delivery = await save(deliveries.id, { [address.id]: former.id });
    type Change = {
      kind: 'relation';
      targetTableId: string;
      mapping: { from: string; to: string }[];
    };
    const forward: Change = {
      kind: 'relation',
      targetTableId: next.id,
      mapping: [{ from: former.id, to: replacement.id }],
    };
    const schema = (command: {
      action: 'preview' | 'apply' | 'undoPreview' | 'undo';
      proof?: string;
      change?: Change;
    }) =>
      mutate(owner, profiles + '/businessRecordSchema', {
        profileId,
        tableId: deliveries.id,
        fieldId: address.id,
        schemaRevision: revision,
        ...command,
      });
    const apply = async (change: Change) => {
      const review = await data<TypeReview>(
        schema({ action: 'preview', change }),
      );
      expect(review).toMatchObject({ conflicts: 0, proof: expect.any(String) });
      const applied = await data<TypeReview>(
        schema({ action: 'apply', change, proof: review.proof }),
      );
      revision = applied.schemaRevision;
    };
    const stripOriginalHistory = async () => {
      const current = await q
        .selectFrom('officeEditorLedger')
        .select(['stream', 'entry'])
        .where('revision', '=', revision)
        .where('kind', '=', 'businessSchemaApply')
        .executeTakeFirstOrThrow();
      const entry = jsonValue(current.entry) as Record<string, unknown>;
      expect(entry.relationOrigins).toBeDefined();
      delete entry.relationOrigins;
      await q
        .updateTable('officeEditorLedger')
        .set({ entry: JSON.stringify(entry) })
        .where('stream', '=', String(current.stream))
        .where('revision', '=', revision)
        .execute();
    };
    const read = () =>
      data<TablePage>(
        owner.fetch(
          path(records, {
            profileId,
            tableId: deliveries.id,
            recordId: delivery.id,
          }),
        ),
      );
    const undoPreview = () =>
      data<TypeReview>(schema({ action: 'undoPreview' }));

    await apply(forward);
    const previouslyValid = await undoPreview();
    expect(previouslyValid.proof).toEqual(expect.any(String));
    await stripOriginalHistory();
    expect(await undoPreview()).toEqual({
      schemaRevision: revision,
      affected: 1,
      conflicts: 1,
      legacyRelation: true,
    });
    const before = await read();
    await data(schema({ action: 'undo', proof: previouslyValid.proof }), 409);
    expect(await read()).toEqual(before);
    expect(before.rows[0].values[address.id]).toBe(replacement.id);

    await apply({
      kind: 'relation',
      targetTableId: previous.id,
      mapping: [{ from: replacement.id, to: former.id }],
    });
    const corrected = (await read()).rows[0];
    expect(corrected.values[address.id]).toBe(former.id);

    await save(deliveries.id, { [address.id]: null }, corrected);
    await apply({ ...forward, mapping: [] });
    await stripOriginalHistory();
    const empty = await undoPreview();
    expect(empty).toMatchObject({
      affected: 0,
      conflicts: 0,
      proof: expect.any(String),
    });
    await data(schema({ action: 'undo', proof: empty.proof }));
    expect((await read()).rows[0].values).toEqual({});
    expect((await read()).table?.fields).toContainEqual(
      expect.objectContaining({ id: address.id, targetTableId: previous.id }),
    );
  });
}, 60_000);

it('maps only exact legacy relationship IDs and returns the original spelling without guessing names', async () => {
  await withApp(async (app, owner) => {
    const source = table('Altlager', [field('Tor')]);
    const target = table('Neulager', [field('Tor')]);
    const link = field('Lager', 'Beziehung', {
      relation: source.name,
      relationTableId: source.id,
    });
    const f = await typeChangeFixture(app, owner, [link], () => [
      source,
      target,
    ]);
    let revision = f.revision;
    const location = (tableId: string, name: string) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId: f.profileId,
          tableId,
          name,
          revision: 0,
          schemaRevision: revision,
          values: {},
        }),
      );
    const first = await location(source.id, 'Gleiches Lager');
    await location(source.id, 'Gleiches Lager');
    const next = await location(target.id, 'Verifiziertes Lager');
    const manual = await location(target.id, 'Manuell bestätigtes Lager');
    const lexical = await f.save(revision, 'Alte Lieferung', {});
    const ambiguous = await f.save(revision, 'Mehrdeutige Lieferung', {});
    const q = app.database.query();
    const raw = '  ' + first.id + ' ';
    const inject = (recordId: string, value: string) =>
      q
        .updateTable('officeBusinessRecords')
        .set({ values: JSON.stringify({ [link.id]: value }) })
        .where('id', '=', recordId)
        .execute();
    await inject(lexical.id, raw);
    await inject(ambiguous.id, 'Gleiches Lager');
    const query = () =>
      data<TablePage>(
        owner.fetch(
          path(records, { profileId: f.profileId, tableId: f.source.id }),
        ),
      );
    const rows = async (id: string) =>
      (await query()).rows.find((row) => row.id === id)!;
    expect((await rows(lexical.id)).values[link.id]).toBe(first.id);
    expect((await rows(ambiguous.id)).values[link.id]).toBeUndefined();
    const options = await data(
      owner.fetch(
        path(profiles + '/businessRelationOptions', {
          profileId: f.profileId,
          tableId: f.source.id,
          fieldId: link.id,
          schemaRevision: String(revision),
          targetTableId: target.id,
        }),
      ),
    );
    expect(options).toEqual({
      sources: [{ id: first.id, name: 'Gleiches Lager', count: 1 }],
      targets: [
        { id: manual.id, name: 'Manuell bestätigtes Lager' },
        { id: next.id, name: 'Verifiziertes Lager' },
      ],
      unresolvedRecords: 1,
      normalizedRecords: 1,
    });
    const change = {
      kind: 'relation',
      targetTableId: target.id,
      mapping: [{ from: first.id, to: next.id }],
    } as const;
    const request = (command: object) =>
      data<TypeReview>(
        mutate(owner, profiles + '/businessRecordSchema', {
          profileId: f.profileId,
          tableId: f.source.id,
          fieldId: link.id,
          schemaRevision: revision,
          ...command,
        }),
      );
    const preview = await request({ action: 'preview', change });
    expect(preview).toMatchObject({
      affected: 2,
      conflicts: 1,
      relationRecords: { unresolved: 1, normalized: 1, changed: 0, added: 0 },
      blockedRows: [{ id: ambiguous.id, name: 'Mehrdeutige Lieferung' }],
    });
    expect(preview.proof).toBeUndefined();
    const blocked = preview.blockedRows?.[0];
    const correction = {
      id: ambiguous.id,
      ...blocked?.relation,
      to: manual.id,
    };
    expect(correction).toMatchObject({
      revision: ambiguous.revision,
      reference: expect.stringMatching(/^[0-9a-f]{64}$/u),
    });
    expect(JSON.stringify(blocked)).not.toContain('Gleiches Lager');
    const fixed = { ...change, fixes: [correction] };
    const approved = await request({ action: 'preview', change: fixed });
    expect(approved).toMatchObject({
      conflicts: 0,
      proof: expect.any(String),
      relationRecords: { unresolved: 0, corrected: 1 },
    });
    const post = (command: object) =>
      mutate(owner, profiles + '/businessRecordSchema', {
        profileId: f.profileId,
        tableId: f.source.id,
        fieldId: link.id,
        schemaRevision: revision,
        ...command,
      });
    await data(
      post({
        action: 'preview',
        change: {
          ...fixed,
          fixes: [{ ...correction, revision: ambiguous.revision + 1 }],
        },
      }),
      409,
    );
    await data(
      post({
        action: 'preview',
        change: {
          ...fixed,
          fixes: [{ ...correction, to: randomUUID() }],
        },
      }),
      403,
    );
    await inject(ambiguous.id, 'Gleiches Lager ');
    await data(
      post({ action: 'apply', change: fixed, proof: approved.proof }),
      409,
    );
    await inject(ambiguous.id, 'Gleiches Lager');
    revision = (
      await request({ action: 'apply', change: fixed, proof: approved.proof })
    ).schemaRevision;
    expect((await rows(ambiguous.id)).values[link.id]).toBe(manual.id);
    expect((await rows(lexical.id)).values[link.id]).toBe(next.id);
    const late = await f.save(revision, 'Neue Lieferung', {
      [link.id]: next.id,
    });
    const lateWithoutMapping = await f.save(
      revision,
      'Neue unzuordenbare Lieferung',
      {
        [link.id]: manual.id,
      },
    );
    const noInverse = await request({ action: 'undoPreview' });
    expect(noInverse).toMatchObject({
      conflicts: 1,
      blockedRows: [{ id: lateWithoutMapping.id }],
      relationRecords: { corrected: 1, added: 1 },
    });
    expect(noInverse.proof).toBeUndefined();
    await f.save(
      revision,
      'Neue unzuordenbare Lieferung',
      {
        [link.id]: null,
      },
      lateWithoutMapping,
    );
    const cleared = await f.save(
      revision,
      'Mehrdeutige Lieferung',
      { [link.id]: null },
      await rows(ambiguous.id),
    );
    const blockedUndo = await request({ action: 'undoPreview' });
    expect(blockedUndo).toMatchObject({
      affected: 3,
      conflicts: 1,
      relationRecords: { unresolved: 0, normalized: 1, changed: 1, added: 1 },
    });
    expect(blockedUndo.proof).toBeUndefined();
    await f.save(
      revision,
      'Mehrdeutige Lieferung',
      { [link.id]: manual.id },
      cleared,
    );
    const undo = await request({ action: 'undoPreview' });
    expect(undo).toMatchObject({
      affected: 3,
      conflicts: 0,
      relationRecords: {
        unresolved: 0,
        normalized: 1,
        changed: 0,
        added: 1,
        corrected: 1,
      },
      proof: expect.any(String),
    });
    await request({ action: 'undo', proof: undo.proof });
    const stored = await q
      .selectFrom('officeBusinessRecords')
      .select('values')
      .where('id', '=', lexical.id)
      .executeTakeFirstOrThrow();
    expect(jsonValue(stored.values)).toEqual({ [link.id]: raw });
    const recovered = await q
      .selectFrom('officeBusinessRecords')
      .select('values')
      .where('id', '=', ambiguous.id)
      .executeTakeFirstOrThrow();
    expect(jsonValue(recovered.values)).toEqual({
      [link.id]: 'Gleiches Lager',
    });
    expect((await rows(lexical.id)).values[link.id]).toBe(first.id);
    expect((await rows(late.id)).values[link.id]).toBe(first.id);
    expect((await rows(ambiguous.id)).values[link.id]).toBeUndefined();
    const incoming = await data<{ incoming: { rows: { id: string }[] } }>(
      owner.fetch(
        path(records, {
          profileId: f.profileId,
          tableId: source.id,
          recordId: first.id,
          incomingPage: '1',
        }),
      ),
    );
    expect(incoming.incoming.rows.map(({ id }) => id)).toEqual(
      expect.arrayContaining([lexical.id, late.id]),
    );
  });
}, 60_000);

it('includes UUID-bound relationship defaults in the mapping and restores their original form', async () => {
  await withApp(async (app, owner) => {
    const profileId = await bindProfile(app, owner);
    const original = table('Altlager', [field('Tor')]);
    const replacement = table('Neulager', [field('Tor')]);
    let revision = (await saveSchema(owner, profileId, [original, replacement]))
      .revision;
    const create = (tableId: string, name: string, nativeId?: string) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId,
          tableId,
          name,
          revision: 0,
          schemaRevision: revision,
          values: {},
          ...(nativeId && { native: { entity: 'companies', id: nativeId } }),
        }),
      );
    const a = await create(original.id, 'Alt-A');
    const b = await create(original.id, 'Alt-B');
    const q = app.database.query();
    const { scope } = await q
      .selectFrom('officeProfileBindings')
      .select('scope')
      .where('id', '=', profileId)
      .executeTakeFirstOrThrow();
    const companyId = randomUUID();
    const membership = {
      id: randomUUID(),
      mandateId: scope,
      companyId,
      externalId: companyId,
      industry: 'Synthetisch',
    };
    await q
      .insertInto('crmCompanies')
      .values({
        id: companyId,
        name: 'Synthetischer Originalbestand',
        ownerId: owner.user.id,
        createdById: owner.user.id,
        createdAt: new Date('2029-01-01T04:05:06Z'),
        updatedAt: new Date('2029-01-01T04:05:06Z'),
        status: 'active',
        source: 'other',
      })
      .execute();
    await q.insertInto('officeAcqMembers').values(membership).execute();
    await markForProfile(app, profileId, [companyId]);
    const c = await create(replacement.id, 'Neu-A', companyId);
    const d = await create(replacement.id, 'Neu-B');
    const place = field('Lager', 'Beziehung', {
      relation: original.name,
      relationTableId: original.id,
      initial: ' ' + a.id + ' ',
      recordValue: b.id,
    });
    const byName = field('Altzuordnung', 'Beziehung', {
      relation: original.name,
      relationTableId: original.id,
      initial: 'Alt-A',
    });
    const source = table('Sendungen', [place, byName]);
    revision = (
      await saveSchema(
        owner,
        profileId,
        [original, replacement, source],
        revision,
      )
    ).revision;
    const relations = '/businessRelationOptions';
    const options = async (fieldId = place.id) =>
      data<{ sources: unknown[] }>(
        owner.fetch(
          path(profiles + relations, {
            profileId,
            tableId: source.id,
            fieldId,
            schemaRevision: String(revision),
            targetTableId: replacement.id,
          }),
        ),
      );
    expect((await options()).sources).toEqual([
      { id: a.id, name: 'Alt-A', count: 0, defaults: 1 },
      { id: b.id, name: 'Alt-B', count: 0, defaults: 1 },
    ]);
    expect(await options(byName.id)).toEqual({
      sources: [],
      targets: [],
      legacyDefaults: true,
    });
    const request = (command: object, fieldId = place.id) =>
      mutate(owner, profiles + '/businessRecordSchema', {
        profileId,
        tableId: source.id,
        fieldId,
        schemaRevision: revision,
        ...command,
      });
    const change = {
      kind: 'relation',
      targetTableId: replacement.id,
      mapping: [
        { from: a.id, to: c.id },
        { from: b.id, to: d.id },
      ],
    };
    await data(request({ action: 'preview', change }, byName.id), 409);
    const missing = await data<TypeReview>(
      request({
        action: 'preview',
        change: { ...change, mapping: change.mapping.slice(0, 1) },
      }),
    );
    expect(missing.conflicts).toBeGreaterThan(0);
    expect(missing.proof).toBeUndefined();
    const column = async () =>
      (
        await data<{ model: { tables: { id: string; fields: Field[] }[] } }>(
          owner.fetch(path(profiles, { profileId })),
        )
      ).model.tables.find(({ id }) => id === source.id)!.fields[0];
    const firstPreview = await data<TypeReview>(
      request({ action: 'preview', change }),
    );
    expect(firstPreview).toMatchObject({
      affected: 0,
      conflicts: 0,
      relationDefaults: { count: 2, restoring: false },
    });
    const late = await create(source.id, 'Nach der Vorschau angelegt');
    await data(
      request({ action: 'apply', change, proof: firstPreview.proof }),
      409,
    );
    const approved = await data<TypeReview>(
      request({ action: 'preview', change }),
    );
    expect(approved).toMatchObject({ affected: 1, conflicts: 0 });
    revision = (
      await data<TypeReview>(
        request({ action: 'apply', change, proof: approved.proof }),
      )
    ).schemaRevision;
    expect((await column()).options).toMatchObject({
      initial: c.id,
      recordValue: d.id,
      relationTableId: replacement.id,
    });
    const newFormFields = async () =>
      (
        await data<{
          table: {
            fields: { id: string; relationDefault?: unknown }[];
          };
        }>(owner.fetch(path(records, { profileId, tableId: source.id })))
      ).table.fields;
    expect(
      (await newFormFields()).find(({ id }) => id === place.id),
    ).toMatchObject({
      relationDefault: {
        required: false,
        record: { id: c.id, name: 'Neu-A' },
      },
    });
    await q
      .deleteFrom('officeAcqMembers')
      .where('id', '=', membership.id)
      .execute();
    expect(
      (await newFormFields()).find(({ id }) => id === place.id)
        ?.relationDefault,
    ).toEqual({ required: false });
    const skippedAfterRevocation = await data<RecordReceipt>(
      mutate(owner, records, {
        profileId,
        tableId: source.id,
        name: 'Trotz gesperrter Vorgabe bewusst leer',
        revision: 0,
        schemaRevision: revision,
        values: { [place.id]: null },
      }),
    );
    await data(
      mutate(owner, records, {
        profileId,
        tableId: source.id,
        name: 'Gesperrte Vorgabe',
        revision: 0,
        schemaRevision: revision,
        values: {},
      }),
      403,
    );
    await q.insertInto('officeAcqMembers').values(membership).execute();
    const generated = await create(source.id, 'Mit freigegebener Vorgabe');
    const explicitlyEmpty = await data<RecordReceipt>(
      mutate(owner, records, {
        profileId,
        tableId: source.id,
        name: 'Bewusst leer',
        revision: 0,
        schemaRevision: revision,
        values: { [place.id]: null },
      }),
    );
    const stored = async (id: string) =>
      (
        await data<TablePage>(
          owner.fetch(
            path(records, { profileId, tableId: source.id, recordId: id }),
          ),
        )
      ).rows[0].values[place.id];
    expect(await stored(generated.id)).toBe(c.id);
    expect(await stored(explicitlyEmpty.id)).toBeUndefined();
    expect(await stored(skippedAfterRevocation.id)).toBeUndefined();
    const undo = await data<TypeReview>(request({ action: 'undoPreview' }));
    expect(undo).toMatchObject({
      affected: 2,
      conflicts: 0,
      relationDefaults: { count: 2, restoring: true },
    });
    await data(request({ action: 'undo', proof: undo.proof }));
    expect((await column()).options).toEqual(place.options);
    expect(await stored(late.id)).toBe(a.id);
    expect(await stored(generated.id)).toBe(a.id);
    expect(await stored(explicitlyEmpty.id)).toBeUndefined();
  });
}, 60_000);

it('uses a confirmed exchange rate to migrate owned values and restores their exact original spelling', async () => {
  await withApp(async (app, owner) => {
    const money = field('Rechnungsbetrag', 'Währung', {
      currency: 'USD',
      initial: '0003.50',
      recordValue: '003,50',
    });
    const extra = field('Vermerk');
    const f = await typeChangeFixture(app, owner, [money, extra]);
    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const setPrices = (allowed: boolean) =>
      prefs.set(owner.user.id, profileRightsKey(f.profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil':
          'Tabelle lesen, Tabelle ändern, Anhänge' + (allowed ? ', Preis' : ''),
      });
    await setPrices(true);
    const q = app.database.query();
    const { scope } = await q
      .selectFrom('officeProfileBindings')
      .select('scope')
      .where('id', '=', f.profileId)
      .executeTakeFirstOrThrow();
    async function addOriginal() {
      const id = randomUUID();
      await q
        .insertInto('crmCompanies')
        .values({
          id,
          name: 'Synthetischer Originalkunde',
          annualRevenue: 1200.25,
          currency: 'USD',
          ownerId: owner.user.id,
          createdById: owner.user.id,
          createdAt: new Date('2029-01-01T03:04:05.000Z'),
          updatedAt: new Date('2029-01-01T03:04:05.000Z'),
          status: 'active',
          source: 'other',
        })
        .execute();
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId: scope,
          companyId: id,
          externalId: id,
          industry: 'Synthetischer Handel',
        })
        .execute();
      return id;
    }
    const originalCompany = await addOriginal();
    const otherCompany = await addOriginal();
    await markForProfile(app, f.profileId, [originalCompany, otherCompany]);
    const nativeAmount = () =>
      q
        .selectFrom('crmCompanies')
        .select(['annualRevenue', 'currency'])
        .where('id', '=', originalCompany)
        .executeTakeFirstOrThrow();
    const originalNativeAmount = await nativeAmount();
    let revision = f.revision;
    const former = await data<RecordReceipt>(
      mutate(owner, records, {
        profileId: f.profileId,
        tableId: f.source.id,
        name: 'Prüfbeleg A',
        schemaRevision: revision,
        revision: 0,
        values: { [money.id]: '02,01', [extra.id]: 'Erster Vermerk' },
        native: { entity: 'companies', id: originalCompany },
      }),
    );
    const second = await f.save(revision, 'Prüfbeleg B', {
      [money.id]: '-00,01',
    });
    const rate = {
      from: 'USD',
      to: 'EUR',
      asOf: '2026-03-01',
      rate: '0,913',
      source: 'Synthetischer Kursbeleg',
      confirmed: true,
    };
    const convert = { kind: 'currency', rate };
    const schema = (command: object) =>
      mutate(owner, profiles + '/businessRecordSchema', {
        profileId: f.profileId,
        tableId: f.source.id,
        fieldId: money.id,
        schemaRevision: revision,
        ...command,
      });
    const preview = (change = convert) =>
      data<TypeReview>(schema({ action: 'preview', change }));
    const apply = (proof?: string) =>
      schema({ action: 'apply', change: convert, proof });
    const row = async (id: string) =>
      (await f.read()).rows.find((item) => item.id === id)!;

    await data(
      schema({
        action: 'preview',
        change: { ...convert, rate: { ...rate, confirmed: false } },
      }),
      400,
    );
    await data(
      schema({
        action: 'preview',
        change: { ...convert, rate: { ...rate, from: 'JPY' } },
      }),
      409,
    );
    const before = await preview();
    expect(before).toMatchObject({
      affected: 2,
      conflicts: 0,
      currency: { rate, rounded: 2, restoring: false, defaults: 2 },
      proof: expect.any(String),
    });
    expect((await row(former.id)).values[money.id]).toBe('02,01');

    await setPrices(false);
    await data(apply(before.proof), 403);
    await setPrices(true);
    await f.save(
      revision,
      former.id,
      { [extra.id]: 'Korrigierter Vermerk' },
      former,
    );
    await data(apply(before.proof), 409);
    const ready = await preview();
    const operationKey = Date.now() + '.' + randomUUID();
    const confirmed = {
      profileId: f.profileId,
      tableId: f.source.id,
      fieldId: money.id,
      schemaRevision: revision,
      action: 'apply',
      change: convert,
      proof: ready.proof,
    };
    const retry = (body = confirmed) =>
      owner.fetch(profiles + '/businessRecordSchema', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': operationKey,
          Origin: origin,
        },
        body: JSON.stringify(body),
      });
    const applied = await data<TypeReview>(retry());
    const replay = await retry();
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
    expect(await data<TypeReview>(replay)).toEqual(applied);
    await data(
      retry({
        ...confirmed,
        change: { ...convert, rate: { ...rate, source: 'Ungeprüfter Ersatz' } },
      }),
      409,
    );
    await setPrices(false);
    await data(retry(), 403);
    await setPrices(true);
    const membership = await q
      .selectFrom('officeAcqMembers')
      .selectAll()
      .where('mandateId', '=', scope)
      .where('companyId', '=', originalCompany)
      .executeTakeFirstOrThrow();
    const receipt = () =>
      q
        .selectFrom('officeEditorLedger')
        .select(['entry', 'kind', 'revision'])
        .where('kind', '=', 'businessSchemaApply')
        .executeTakeFirstOrThrow();
    const originalReceipt = await receipt();
    await q
      .deleteFrom('officeAcqMembers')
      .where('id', '=', membership.id)
      .execute();
    await data(retry(), 403);
    expect(await receipt()).toEqual(originalReceipt);
    await q.insertInto('officeAcqMembers').values(membership).execute();
    expect(await data<TypeReview>(retry())).toEqual(applied);
    revision = applied.schemaRevision;
    const a = await row(former.id);
    expect(a.values).toMatchObject({
      [money.id]: '1.84',
      [extra.id]: 'Korrigierter Vermerk',
    });
    expect((await row(second.id)).values[money.id]).toBe('-0.01');
    expect((await f.definition())?.fields[0].options).toMatchObject({
      currency: 'EUR',
      initial: '3.20',
      recordValue: '3.20',
    });

    const undoPreview = () =>
      data<TypeReview>(schema({ action: 'undoPreview' }));
    const locked = await undoPreview();
    expect(locked).toMatchObject({
      conflicts: 0,
      currency: { rate, restoring: true },
      proof: expect.any(String),
    });
    expect(await nativeAmount()).toEqual(originalNativeAmount);
    const rebind = (record: RecordReceipt, id: string) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId: f.profileId,
          tableId: f.source.id,
          recordId: record.id,
          schemaRevision: revision,
          revision: record.revision,
          name: 'Prüfbeleg A',
          values: {},
          native: { entity: 'companies', id },
        }),
      );
    const rebound = await rebind(a, otherCompany);
    expect(await undoPreview()).toMatchObject({
      conflicts: 1,
      blockedRows: [{ id: former.id, name: 'Prüfbeleg A' }],
    });
    const restoredBinding = await rebind(rebound, originalCompany);
    const newer = await f.save(
      revision,
      'Prüfbeleg A',
      { [money.id]: '1.90' },
      restoredBinding,
    );
    await data(schema({ action: 'undo', proof: locked.proof }), 409);
    expect(await undoPreview()).toMatchObject({
      conflicts: 1,
      blockedRows: [{ id: former.id, name: 'Prüfbeleg A' }],
    });
    expect((await row(former.id)).values[money.id]).toBe('1.90');
    await f.save(
      revision,
      'Prüfbeleg A',
      { [money.id]: '1.84', [extra.id]: 'Neuer eigener Vermerk' },
      newer,
    );
    const again = await undoPreview();
    expect(again.proof).toEqual(expect.any(String));
    const undoKey = Date.now() + '.' + randomUUID();
    const reversal = JSON.stringify({
      profileId: f.profileId,
      tableId: f.source.id,
      fieldId: money.id,
      schemaRevision: revision,
      action: 'undo',
      proof: again.proof,
    });
    const retryUndo = () =>
      owner.fetch(profiles + '/businessRecordSchema', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': undoKey,
          Origin: origin,
        },
        body: reversal,
      });
    const reverted = await data<TypeReview>(retryUndo());
    await q
      .deleteFrom('officeAcqMembers')
      .where('id', '=', membership.id)
      .execute();
    await data(retryUndo(), 403);
    await q.insertInto('officeAcqMembers').values(membership).execute();
    expect(await data<TypeReview>(retryUndo())).toEqual(reverted);
    revision = reverted.schemaRevision;
    expect((await row(former.id)).values).toMatchObject({
      [money.id]: '02,01',
      [extra.id]: 'Neuer eigener Vermerk',
    });
    expect((await row(second.id)).values[money.id]).toBe('-00,01');
    expect((await f.definition())?.fields[0].options).toMatchObject(
      money.options!,
    );
    expect(await nativeAmount()).toEqual(originalNativeAmount);
  });
}, 60_000);

type TypeChange =
  | {
      kind: 'type';
      type: BusinessMigrationType;
      fixes?: {
        id: string;
        revision: number;
        reference: string;
        value: boolean | string;
      }[];
    }
  | {
      kind: 'textSelection';
      type: 'Text' | 'Auswahlliste' | 'Mehrfachauswahl';
      labels?: string[];
      fixes?: {
        id: string;
        revision: number;
        before: string;
        choices: string[];
      }[];
    }
  | { kind: 'selectionText'; type: 'Text' | 'Auswahlliste' | 'Mehrfachauswahl' }
  | {
      kind: 'selection';
      fixes?: {
        id: string;
        revision: number;
        before: string;
        choices: string[];
      }[];
    }
  | { kind: 'calendar'; type: 'Datum' | 'Datum und Uhrzeit'; time: string };
type TypeCommand =
  | {
      action: 'preview';
      change: TypeChange;
      page?: { index: number; token: string };
    }
  | { action: 'apply'; change: TypeChange; proof: string }
  | { action: 'undoPreview' }
  | { action: 'undo'; proof: string };
type TypeReview = {
  schemaRevision: number;
  affected: number;
  conflicts: number;
  proof?: string;
  blockedRows?: {
    id: string;
    relation?: { revision: number; reference: string };
    boolean?: { revision: number; reference: string; before: string };
    scalar?: { revision: number; reference: string; before: string };
  }[];
  selection?: { options?: { id: string; label: string }[] };
  textSelection?: { options?: { id: string; label: string }[] };
};

async function typeChangeFixture(
  app: App,
  owner: Session,
  columns: Field[],
  additionalTables?: (
    source: ReturnType<typeof table>,
  ) => ReturnType<typeof table>[],
  authorizeProfile?: (profileId: string) => Promise<unknown>,
) {
  const profileId = await bindProfile(app, owner);
  await authorizeProfile?.(profileId);
  const source = table('Lieferdaten', columns);
  const { revision } = await saveSchema(owner, profileId, [
    source,
    ...(additionalTables?.(source) ?? []),
  ]);
  const read = () =>
    data<TablePage>(
      owner.fetch(path(records, { profileId, tableId: source.id })),
    );
  const definition = () =>
    data<{ model: { tables: { id: string; fields: Field[] }[] } }>(
      owner.fetch(path(profiles, { profileId })),
    ).then(({ model }) => model.tables.find(({ id }) => id === source.id));
  const save = (
    schemaRevision: number,
    name: string,
    values: Values,
    existing?: RecordReceipt,
  ) =>
    data<RecordReceipt>(
      mutate(owner, records, {
        profileId,
        tableId: source.id,
        schemaRevision,
        recordId: existing?.id,
        revision: existing?.revision ?? 0,
        name,
        values,
      }),
    );
  const request = (
    schemaRevision: number,
    fieldId: string,
    command: TypeCommand,
  ) =>
    mutate(owner, profiles + '/businessRecordSchema', {
      profileId,
      tableId: source.id,
      fieldId,
      schemaRevision,
      ...command,
    });
  const review = (
    schemaRevision: number,
    fieldId: string,
    type?: BusinessMigrationType,
  ) =>
    data<TypeReview>(
      request(
        schemaRevision,
        fieldId,
        type
          ? { action: 'preview', change: { kind: 'type', type } }
          : { action: 'undoPreview' },
      ),
    );
  const complete = async (
    schemaRevision: number,
    fieldId: string,
    type?: BusinessMigrationType,
  ) => {
    const preview = await review(schemaRevision, fieldId, type);
    expect(preview).toMatchObject({
      schemaRevision,
      affected: 2,
      conflicts: 0,
      proof: expect.any(String),
    });
    const result = await data<TypeReview>(
      request(
        schemaRevision,
        fieldId,
        type
          ? {
              action: 'apply',
              change: { kind: 'type', type },
              proof: preview.proof!,
            }
          : { action: 'undo', proof: preview.proof! },
      ),
    );
    expect(result).toMatchObject({
      schemaRevision: schemaRevision + 1,
      affected: 2,
      conflicts: 0,
    });
    return result.schemaRevision;
  };
  return {
    profileId,
    source,
    revision,
    read,
    definition,
    save,
    request,
    review,
    complete,
  };
}

it('binds exact legacy choice values and restores their saved spelling on reversal', async () => {
  await withApp(async (app, owner) => {
    const zones = field('Lagerbereiche', 'Mehrfachauswahl', {
      choices: 'Nord, Süd, West',
      initial: 'Süd, Nord',
      recordValue: ' West ',
    });
    const zone = field('Mobiltelefon', 'Auswahlliste', {
      choices: 'Nord, Süd',
      initial: 'Süd',
    });
    const note = field('Vermerk');
    const f = await typeChangeFixture(app, owner, [zones, zone, note]);
    const a = await f.save(f.revision, 'Sendung A', {
      [note.id]: 'Original A',
    });
    const b = await f.save(f.revision, 'Sendung B', {
      [note.id]: 'Original B',
    });
    const q = app.database.query();
    const old = ' Süd ,Nord ';
    // Historical records stored the selection before stable IDs were added.
    const writeLegacy = (recordId: string, values: Values) =>
      q
        .updateTable('officeBusinessRecords')
        .set({ values: JSON.stringify(values) })
        .where('id', '=', recordId)
        .execute();
    await writeLegacy(a.id, {
      [note.id]: 'Original A',
      [zones.id]: old,
      [zone.id]: ' Süd ',
    });
    await writeLegacy(b.id, {
      [note.id]: 'Original B',
      [zones.id]: 'Nord, Nord',
    });
    let revision = f.revision;
    let change: Extract<TypeChange, { kind: 'selection' }> = {
      kind: 'selection',
    };
    const review = (fieldId: string) =>
      data<TypeReview>(
        f.request(revision, fieldId, { action: 'preview', change }),
      );
    const row = async (id: string) =>
      (await f.read()).rows.find((item) => item.id === id)!;
    const currentField = async (id: string) =>
      (await f.definition())?.fields.find((item) => item.id === id);
    const commit = async (fieldId: string) => {
      const { proof } = await review(fieldId);
      expect(proof).toEqual(expect.any(String));
      const result = await data<TypeReview>(
        f.request(revision, fieldId, {
          action: 'apply',
          change,
          proof: proof!,
        }),
      );
      revision = result.schemaRevision;
    };
    const undo = async (fieldId: string) => {
      const preview = await f.review(revision, fieldId);
      expect(preview).toMatchObject({
        conflicts: 0,
        selection: { restoring: true },
        proof: expect.any(String),
      });
      revision = (
        await data<TypeReview>(
          f.request(revision, fieldId, {
            action: 'undo',
            proof: preview.proof!,
          }),
        )
      ).schemaRevision;
    };
    const blocked = await review(zones.id);
    expect(blocked).toMatchObject({
      conflicts: 1,
      selection: { choices: 3, defaults: 2, restoring: false },
      blockedRows: [{ id: b.id, name: 'Sendung B' }],
    });
    expect(blocked.proof).toBeUndefined();
    const westChoice = blocked.selection?.options?.find(
      ({ label }) => label === 'West',
    );
    expect(westChoice?.id).toBeDefined();
    const correction = {
      id: b.id,
      revision: b.revision,
      before: 'Nord, Nord',
      choices: [westChoice!.id],
    };
    for (const fix of [
      { ...correction, before: 'Nord' },
      { ...correction, revision: b.revision + 1 },
      { ...correction, choices: [randomUUID()] },
    ]) {
      await data(
        f.request(revision, zones.id, {
          action: 'preview',
          change: { kind: 'selection', fixes: [fix] },
        }),
        409,
      );
    }
    change = { kind: 'selection', fixes: [correction] };
    expect(await review(zones.id)).toMatchObject({
      selection: { corrected: 1 },
      conflicts: 0,
    });
    await commit(zones.id);
    change = { kind: 'selection' };
    const selection = (await currentField(zones.id))?.options?.selection;
    expect(selection?.items.map(({ label }) => label)).toEqual([
      'Nord',
      'Süd',
      'West',
    ]);
    const [north, south, west] = selection!.items.map(({ id }) => id);
    expect(selection).toMatchObject({
      initialIds: [south, north],
      recordIds: [west],
    });
    expect((await row(a.id)).values[zones.id]).toEqual([south, north]);
    expect((await row(b.id)).values[zones.id]).toEqual([west]);
    await commit(zone.id);
    const stable = (await currentField(zone.id))?.options?.selection
      ?.initialIds[0];
    expect((await row(a.id)).values[zone.id]).toBe(stable);
    revision = (
      await data<{ revision: number }>(
        mutate(owner, profiles, {
          profileId: f.profileId,
          revision,
          change: {
            action: 'fieldAlias',
            table: f.source.id,
            field: zone.id,
            label: 'Handy',
          },
        }),
      )
    ).revision;
    await undo(zone.id);
    expect((await f.read()).table?.fields).toContainEqual(
      expect.objectContaining({
        id: zone.id,
        name: 'Handy',
      }),
    );
    await undo(zones.id);
    expect((await row(a.id)).values).toMatchObject({
      [zones.id]: old,
      [zone.id]: ' Süd ',
      [note.id]: 'Original A',
    });
    expect((await row(b.id)).values[zones.id]).toBe('Nord, Nord');
    expect((await currentField(zones.id))?.options).toMatchObject(
      zones.options!,
    );
    expect((await currentField(zones.id))?.options?.selection).toBeUndefined();
  });
}, 60_000);

it('converts stable choices to text and reverses the exact identities for a named sales role', async ({
  onTestFinished,
}) => {
  vi.stubEnv('APP_SAMPLE_DATA', 'false');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  await withApp(async (app, admin) => {
    const credentials = {
      email: 'selection-text@example.test',
      password: randomUUID(),
    };
    const { id } = await data<{ id: string }>(
      mutate(admin, '/users', {
        ...credentials,
        name: 'Synthetische Sachbearbeitung',
        roleScopes: { app: ['crm-sales-representative'] },
      }),
      201,
    );
    const operator = await editorSession(app, credentials);
    await data(
      mutate(admin, '/authorization/permissionSets', {
        key: 'synthetic-selection-text',
        title: 'Auswahlmigration',
        grants: [
          {
            resource: { type: 'crm', id: 'settings' },
            actions: [{ action: 'manage' }],
          },
        ],
      }),
      201,
    );
    await data(
      mutate(
        admin,
        '/authorization/permissionSets/synthetic-selection-text/assignments',
        {
          subject: { type: 'user', id },
        },
      ),
      201,
    );
    const north = randomUUID();
    const south = randomUUID();
    const east = randomUUID();
    const west = randomUUID();
    const items = [
      { id: north, label: 'Nord' },
      { id: south, label: 'Süd' },
      { id: east, label: 'O'.repeat(250) },
      { id: west, label: 'W'.repeat(250) },
    ];
    const zone = field('Lagerbereiche', 'Mehrfachauswahl', {
      choices: items.map(({ label }) => label).join(', '),
      initial: 'Nord, Süd',
      recordValue: 'Süd',
      selection: {
        version: 1,
        items,
        initialIds: [north, south],
        recordIds: [south],
      },
    });
    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const rights = (profileId: string, write: boolean) =>
      prefs.set(operator.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil':
          'Tabelle lesen' + (write ? ', Tabelle ändern' : ''),
      });
    const f = await typeChangeFixture(
      app,
      operator,
      [zone],
      undefined,
      async (profileId) => {
        const { scope } = await app.database
          .query()
          .selectFrom('officeProfileBindings')
          .select('scope')
          .where('id', '=', profileId)
          .executeTakeFirstOrThrow();
        await data(
          mutate(
            admin,
            '/users/' + id,
            {
              roleScopes: {
                app: ['crm-sales-representative', 'office-acq-read-' + scope],
              },
            },
            'PATCH',
          ),
        );
        await rights(profileId, true);
      },
    );
    let revision = f.revision;
    const value = (current: Cell) => ({ [zone.id]: current });
    const ordered = await f.save(
      revision,
      'Reihenfolge',
      value([south, north]),
    );
    const omitted = await f.save(revision, 'Leere Auswahl', value([]));
    const tooLong = await f.save(revision, 'Zu lang', value([east, west]));
    const row = async (id: string) =>
      (await f.read()).rows.find((item) => item.id === id)!;
    const change = { kind: 'selectionText', type: 'Text' } as const;
    const preview = () =>
      data<TypeReview>(
        f.request(revision, zone.id, { action: 'preview', change }),
      );
    const blocked = await preview();
    expect(blocked).toMatchObject({
      affected: 3,
      conflicts: 1,
      blockedRows: [{ id: tooLong.id, name: 'Zu lang' }],
    });
    expect(blocked.proof).toBeUndefined();
    await f.save(revision, 'Zu lang', value([east]), tooLong);
    const accepted = await preview();
    expect(accepted).toMatchObject({
      targetType: 'Text',
      selectionText: { restoring: false },
      conflicts: 0,
    });
    const apply = () =>
      f.request(revision, zone.id, {
        action: 'apply',
        change,
        proof: accepted.proof!,
      });
    await rights(f.profileId, false);
    await data(apply(), 403);
    await rights(f.profileId, true);
    revision = (await data<TypeReview>(apply())).schemaRevision;
    const rendered = await row(ordered.id);
    expect(rendered.values[zone.id]).toBe('Süd, Nord');
    expect((await row(omitted.id)).values[zone.id]).toBe('');
    expect((await f.definition())?.fields[0].options).toMatchObject({
      initial: 'Nord, Süd',
      recordValue: 'Süd',
    });
    const newer = await f.save(
      revision,
      rendered.name,
      value('Aktueller Text'),
      rendered,
    );
    expect(await f.review(revision, zone.id)).toMatchObject({
      conflicts: 1,
      blockedRows: [{ id: ordered.id, name: rendered.name }],
    });
    await f.save(revision, rendered.name, value('Süd, Nord'), newer);
    const added = await f.save(
      revision,
      'Neue exakte Textzeile',
      value('Nord, Süd'),
    );
    const ambiguous = await f.save(
      revision,
      'Neue abweichende Textzeile',
      value('Nord,Süd'),
    );
    expect(await f.review(revision, zone.id)).toMatchObject({
      conflicts: 1,
      selectionText: { restoring: true, newRecords: 1 },
      blockedRows: [{ id: ambiguous.id, name: 'Neue abweichende Textzeile' }],
    });
    await f.save(revision, 'Neue geprüfte Textzeile', value('Süd'), ambiguous);
    const undo = await f.review(revision, zone.id);
    expect(undo).toMatchObject({
      targetType: 'Mehrfachauswahl',
      conflicts: 0,
      selectionText: { restoring: true, newRecords: 2 },
    });
    await data(
      f.request(revision, zone.id, { action: 'undo', proof: undo.proof! }),
    );
    expect((await row(ordered.id)).values[zone.id]).toEqual([south, north]);
    expect((await row(omitted.id)).values[zone.id]).toEqual([]);
    expect((await row(added.id)).values[zone.id]).toEqual([north, south]);
    expect((await row(ambiguous.id)).values[zone.id]).toEqual([south]);
    expect((await f.definition())?.fields[0].options).toEqual(zone.options);
  });
}, 60_000);

it('binds only approved text labels and keeps later valid rows on exact reversal', async () => {
  await withApp(async (app, owner) => {
    const column = field('Lagerzeile', 'Text', {
      choices: 'Historischer Katalog',
      initial: 'Süd , Nord',
      recordValue: ' Nord ',
    });
    const f = await typeChangeFixture(app, owner, [column]);
    const values = (value: Cell) => ({ [column.id]: value });
    const raw = ' Nord,Süd ';
    const former = await f.save(f.revision, 'Alt-Zeile', values(raw));
    const empty = await f.save(f.revision, 'Leer', values(''));
    const unknown = await f.save(
      f.revision,
      'Noch nicht zugeordnet',
      values('West'),
    );
    const change = {
      kind: 'textSelection',
      type: 'Mehrfachauswahl',
      labels: ['Nord', 'Süd'],
    } as const;
    let revision = f.revision;
    const current = async (id: string) =>
      (await f.read()).rows.find((item) => item.id === id)!;
    const preview = (
      labels = [...change.labels],
      fixes?: Extract<TypeChange, { kind: 'textSelection' }>['fixes'],
    ) =>
      data<TypeReview>(
        f.request(revision, column.id, {
          action: 'preview',
          change: { ...change, labels, fixes },
        }),
      );
    await data(
      f.request(revision, column.id, {
        action: 'preview',
        change: { ...change, labels: ['Nord', 'nord'] },
      }),
      400,
    );
    const blocked = await preview();
    expect(blocked).toMatchObject({
      targetType: 'Mehrfachauswahl',
      conflicts: 1,
      blockedRows: [{ id: unknown.id, name: 'Noch nicht zugeordnet' }],
    });
    expect(blocked.proof).toBeUndefined();
    const selected = blocked.textSelection?.options?.find(
      ({ label }) => label === 'Süd',
    );
    expect(selected?.id).toBeDefined();
    const late = await f.save(revision, 'Inzwischen umbenannt', {}, unknown);
    const fix = {
      id: unknown.id,
      revision: late.revision,
      before: 'West',
      choices: [selected!.id],
    };
    await data(
      f.request(revision, column.id, {
        action: 'preview',
        change: {
          ...change,
          labels: [...change.labels],
          fixes: [{ ...fix, revision: unknown.revision }],
        },
      }),
      409,
    );
    const checked = await preview([...change.labels], [fix]);
    expect(checked).toMatchObject({
      conflicts: 0,
      textSelection: {
        choices: 2,
        restoring: false,
        newRecords: 0,
        corrected: 1,
      },
      proof: expect.any(String),
    });
    revision = (
      await data<TypeReview>(
        f.request(revision, column.id, {
          action: 'apply',
          change: { ...change, labels: [...change.labels], fixes: [fix] },
          proof: checked.proof!,
        }),
      )
    ).schemaRevision;
    const selection = (await f.definition())?.fields[0].options?.selection;
    const [north, south] = selection!.items.map(({ id }) => id);
    expect((await current(former.id)).values[column.id]).toEqual([
      north,
      south,
    ]);
    expect((await current(empty.id)).values[column.id]).toEqual([]);
    expect((await current(unknown.id)).values[column.id]).toEqual([south]);
    expect(selection).toMatchObject({
      initialIds: [south, north],
      recordIds: [north],
    });
    const added = await f.save(
      revision,
      'Neuer Datensatz',
      values([south, north]),
    );
    const undo = await f.review(revision, column.id);
    expect(undo).toMatchObject({
      affected: 4,
      conflicts: 0,
      targetType: 'Text',
      textSelection: { choices: 2, restoring: true, newRecords: 1 },
    });
    await data(
      f.request(revision, column.id, { action: 'undo', proof: undo.proof! }),
    );
    expect((await current(former.id)).values[column.id]).toBe(raw);
    expect((await current(unknown.id)).values[column.id]).toBe('West');
    expect((await current(empty.id)).values[column.id]).toBe('');
    expect((await current(added.id)).values[column.id]).toBe('Süd, Nord');
    expect((await f.definition())?.fields[0].options).toEqual(column.options);
  });
}, 60_000);

it('retains the selection mapping and current options when a newer edit blocks its undo', async () => {
  await withApp(async (app, owner) => {
    const zone = field('Lager', 'Auswahlliste', {
      choices: 'Nord, Süd',
      initial: 'Nord',
    });
    const key = field('Schlüssel', 'Auswahlliste', {
      choices: 'A, B',
      initial: 'A',
    });
    const profileId = await bindProfile(app, owner);
    const source = { ...table('Lagerhalter', [zone, key]), key: [key.id] };
    let revision = (await saveSchema(owner, profileId, [source])).revision;
    const request = (fieldId: string, command: TypeCommand) =>
      mutate(owner, profiles + '/businessRecordSchema', {
        profileId,
        tableId: source.id,
        fieldId,
        schemaRevision: revision,
        ...command,
      });
    const change = { kind: 'selection' } as const;
    const protectedKey = await data<TypeReview>(
      request(key.id, { action: 'preview', change }),
    );
    expect(protectedKey.conflicts).toBeGreaterThan(0);
    expect(protectedKey.proof).toBeUndefined();
    const ready = await data<TypeReview>(
      request(zone.id, { action: 'preview', change }),
    );
    revision = (
      await data<TypeReview>(
        request(zone.id, { action: 'apply', change, proof: ready.proof! }),
      )
    ).schemaRevision;
    const fields = async () =>
      (
        await data<{ model: { tables: { id: string; fields: Field[] }[] } }>(
          owner.fetch(path(profiles, { profileId })),
        )
      ).model.tables.find(({ id }) => id === source.id)!.fields;
    const { options } = (await fields()).find(({ id }) => id === zone.id)!;
    const prior = await data<TypeReview>(
      request(zone.id, { action: 'undoPreview' }),
    );
    const renamed = {
      ...options!,
      choices: 'Nord-Zentrale, Süd',
      initial: 'Nord-Zentrale',
      selection: {
        ...options!.selection!,
        items: options!.selection!.items.map((item, index) =>
          index === 0 ? { ...item, label: 'Nord-Zentrale' } : item,
        ),
      },
    };
    revision = (
      await data<{ revision: number }>(
        mutate(owner, profiles, {
          profileId,
          revision,
          change: {
            action: 'reviseColumn',
            table: source.id,
            field: zone.id,
            name: zone.name,
            options: renamed,
          },
        }),
      )
    ).revision;
    await data(request(zone.id, { action: 'undo', proof: prior.proof! }), 409);
    const stale = await data<TypeReview>(
      request(zone.id, { action: 'undoPreview' }),
    );
    expect(stale.conflicts).toBeGreaterThan(0);
    expect(stale.proof).toBeUndefined();
    expect((await fields()).find(({ id }) => id === zone.id)?.options).toEqual(
      renamed,
    );
    expect((await fields()).find(({ id }) => id === key.id)?.options).toEqual(
      key.options,
    );
  });
}, 60_000);

it('preserves local dates and refuses to discard offsets during calendar changes', async () => {
  await withApp(async (app, owner) => {
    const delivery = field('Lieferdatum', 'Datum', {
      initial: '2027-03-28',
      recordValue: '2027-10-31',
    });
    const f = await typeChangeFixture(app, owner, [delivery]);
    const value = (date: string | null) => ({ [delivery.id]: date });
    const original = await f.save(f.revision, 'Datum A', value('2028-02-29'));
    const unnamed = await f.save(f.revision, 'Datum fehlt', value(null));
    const change = {
      kind: 'calendar',
      type: 'Datum und Uhrzeit',
      time: '02:30',
    } as const;
    const preview = await data<TypeReview>(
      f.request(f.revision, delivery.id, { action: 'preview', change }),
    );
    expect(preview).toMatchObject({
      affected: 1,
      conflicts: 0,
      calendar: { time: '02:30' },
      proof: expect.any(String),
    });
    await data(
      f.request(f.revision, delivery.id, {
        action: 'apply',
        change: { ...change, time: '01:30' },
        proof: preview.proof!,
      }),
      409,
    );
    const migrated = await data<TypeReview>(
      f.request(f.revision, delivery.id, {
        action: 'apply',
        change,
        proof: preview.proof!,
      }),
    );
    const revision = migrated.schemaRevision;
    const values = () => f.read().then((page) => page.rows);
    const rows = await values();
    const current = rows.find(({ id }) => id === original.id)!;
    expect(current.values).toEqual(value('2028-02-29T02:30'));
    expect(rows.find(({ id }) => id === unnamed.id)?.values).toEqual({});
    expect((await f.definition())?.fields[0].options).toMatchObject({
      initial: '2027-03-28T02:30',
      recordValue: '2027-10-31T02:30',
    });
    const offset = await f.save(
      revision,
      'Datum A',
      value('2028-03-01T02:30:00+01:00'),
      current,
    );
    const blocked = await f.review(revision, delivery.id);
    expect(blocked).toMatchObject({
      conflicts: 1,
      blockedRows: [{ id: original.id, name: 'Datum A' }],
    });
    expect(blocked.proof).toBeUndefined();
    const edited = await f.save(
      revision,
      'Datum A',
      value('2028-03-01T02:30'),
      offset,
    );
    expect(await f.review(revision, delivery.id)).toMatchObject({
      conflicts: 1,
      exactUndo: { changedRecords: 1, newRecords: 0 },
    });
    await f.save(revision, 'Datum A', value('2028-02-29T02:30'), edited);
    const undo = await f.review(revision, delivery.id);
    const reversed = await data<TypeReview>(
      f.request(revision, delivery.id, {
        action: 'undo',
        proof: undo.proof!,
      }),
    );
    expect(reversed).toMatchObject({
      schemaRevision: revision + 1,
      conflicts: 0,
    });
    expect(
      (await values()).find(({ id }) => id === original.id)?.values,
    ).toEqual(value('2028-02-29'));
    expect((await f.definition())?.fields[0]).toMatchObject({
      type: 'Datum',
      options: delivery.options!,
    });
  });
}, 60_000);

it('round-trips single and multiple selections with stable IDs and rejects empty or ambiguous lists', async () => {
  await withApp(async (app, owner) => {
    const north = randomUUID();
    const south = randomUUID();
    const choices = [
      { id: north, label: 'Nord' },
      { id: south, label: 'Süd' },
    ];
    const zone = field('Zone', 'Auswahlliste', {
      choices: 'Nord, Süd',
      initial: 'Nord',
      recordValue: 'Süd',
      selection: {
        version: 1,
        items: choices,
        initialIds: [north],
        recordIds: [south],
      },
    });
    const defaultItems = [
      { id: randomUUID(), label: 'Verwogen' },
      { id: randomUUID(), label: 'Gekennzeichnet' },
    ];
    const checks = field('Qualitätsprüfung', 'Mehrfachauswahl', {
      choices: 'Verwogen, Gekennzeichnet',
      initial: 'Verwogen, Gekennzeichnet',
      selection: {
        version: 1,
        items: defaultItems,
        initialIds: defaultItems.map(({ id }) => id),
        recordIds: [],
      },
    });
    const fixture = await typeChangeFixture(app, owner, [zone, checks]);
    let revision = fixture.revision;
    const first = await fixture.save(revision, 'Lieferung A', {
      [zone.id]: north,
      [checks.id]: null,
    });
    const second = await fixture.save(revision, 'Lieferung B', {
      [zone.id]: south,
      [checks.id]: null,
    });
    const empty = await fixture.save(revision, 'Ohne Auswahl', {
      [zone.id]: null,
      [checks.id]: null,
    });
    const beforeDefaultReview = await fixture.read();
    const blockedDefault = await fixture.review(
      revision,
      checks.id,
      'Auswahlliste',
    );
    expect(blockedDefault).toMatchObject({
      schemaRevision: revision,
      affected: 0,
      conflicts: 1,
    });
    expect(blockedDefault.proof).toBeUndefined();
    expect(await fixture.read()).toEqual(beforeDefaultReview);

    const selection = async (type: BusinessMigrationType, a: Cell, b: Cell) => {
      const page = await fixture.read();
      expect(page.table?.fields).toContainEqual(
        expect.objectContaining({ id: zone.id, type, choices }),
      );
      expect(
        (await fixture.definition())?.fields.find(({ id }) => id === zone.id),
      ).toMatchObject({
        type,
        options: {
          initial: 'Nord',
          recordValue: 'Süd',
          selection: zone.options?.selection,
        },
      });
      expect(page.rows.find(({ id }) => id === first.id)?.values).toEqual({
        [zone.id]: a,
      });
      expect(page.rows.find(({ id }) => id === second.id)?.values).toEqual({
        [zone.id]: b,
      });
      expect(page.rows.find(({ id }) => id === empty.id)).toMatchObject({
        ...empty,
        values: {},
      });
      return page.rows;
    };

    revision = await fixture.complete(revision, zone.id, 'Mehrfachauswahl');
    await selection('Mehrfachauswahl', [north], [south]);
    revision = await fixture.complete(revision, zone.id);
    await selection('Auswahlliste', north, south);
    revision = await fixture.complete(revision, zone.id, 'Mehrfachauswahl');
    const multiselect = await selection('Mehrfachauswahl', [north], [south]);
    const firstEmpty = await fixture.save(
      revision,
      'Lieferung A',
      { [zone.id]: [] },
      multiselect.find(({ id }) => id === first.id)!,
    );
    const secondAmbiguous = await fixture.save(
      revision,
      'Lieferung B',
      { [zone.id]: [south, north] },
      multiselect.find(({ id }) => id === second.id)!,
    );
    const before = await fixture.read();
    for (const type of ['Auswahlliste', undefined] as const) {
      const blocked = await fixture.review(revision, zone.id, type);
      expect(blocked).toMatchObject({
        schemaRevision: revision,
        affected: 2,
        conflicts: 2,
      });
      expect(blocked.proof).toBeUndefined();
    }
    expect(await fixture.read()).toEqual(before);
    await fixture.save(
      revision,
      'Lieferung A',
      { [zone.id]: [south] },
      firstEmpty,
    );
    await fixture.save(
      revision,
      'Lieferung B',
      { [zone.id]: [north] },
      secondAmbiguous,
    );
    revision = await fixture.complete(revision, zone.id, 'Auswahlliste');
    await selection('Auswahlliste', south, north);
    await fixture.complete(revision, zone.id);
    await selection('Mehrfachauswahl', [south], [north]);
  });
}, 60_000);

it('validates text, number and date transitions and preserves the exact strings on return', async () => {
  await withApp(async (app, owner) => {
    const formats = [
      {
        column: field('Betragscode', 'Text', {
          initial: '0001,20',
          recordValue: '-0002.50',
        }),
        type: 'Zahl',
        valid: '0007,50',
        corrected: '-0000.2500',
        invalid: '7 500',
      },
      {
        column: field('Lieferdatum', 'Text', {
          initial: '2000-02-29',
          recordValue: '2028-02-29',
        }),
        type: 'Datum',
        valid: '2028-02-29',
        corrected: '2000-02-29',
        invalid: '2026-02-29',
      },
      {
        column: field('Ankunft', 'Text', {
          initial: '2000-02-29T04:20',
          recordValue: '2028-02-29T18:35',
        }),
        type: 'Datum und Uhrzeit',
        valid: '2028-02-29T14:05:06.078+05:30',
        corrected: '2000-02-29T00:00',
        invalid: '2028-02-29T24:15',
      },
    ] as const;
    const unsafeNumber = field('Uneindeutige Altvorgabe', 'Text', {
      initial: ' 12,5 ',
    });
    const unsafeDateTime = field('Offsetbetrieb', 'Text', {
      recordValue: '2028-02-29T14:05:06.078+05:30',
    });
    const fixture = await typeChangeFixture(app, owner, [
      ...formats.map(({ column }) => column),
      unsafeNumber,
      unsafeDateTime,
    ]);
    let revision = fixture.revision;
    const goodValues: Record<string, string> = Object.fromEntries(
      formats.map(({ column, valid }) => [column.id, valid]),
    );
    const withoutUnsafeDefault = { [unsafeNumber.id]: null };
    const good = await fixture.save(revision, 'Lieferung A', {
      ...withoutUnsafeDefault,
      ...goodValues,
    });
    const invalid = await fixture.save(revision, 'Lieferung B', {
      ...withoutUnsafeDefault,
      ...Object.fromEntries(
        formats.map(({ column, invalid }) => [column.id, invalid]),
      ),
    });
    const empty = await fixture.save(revision, 'Ohne Werte', {
      ...withoutUnsafeDefault,
      ...Object.fromEntries(formats.map(({ column }) => [column.id, null])),
    });
    const before = await fixture.read();
    const definition = await fixture.definition();
    for (const [column, type] of [
      [unsafeNumber, 'Zahl'],
      [unsafeDateTime, 'Datum und Uhrzeit'],
    ] as const) {
      expect(await fixture.review(revision, column.id, type)).toMatchObject({
        schemaRevision: revision,
        targetType: type,
        affected: 0,
        conflicts: 1,
      });
    }
    expect(await fixture.definition()).toEqual(definition);
    for (const { column, type } of formats) {
      const blocked = await fixture.review(revision, column.id, type);
      expect(blocked).toMatchObject({
        schemaRevision: revision,
        affected: 2,
        conflicts: 1,
      });
      expect(blocked.proof).toBeUndefined();
    }
    expect(await fixture.read()).toEqual(before);
    const correctedValues = Object.fromEntries(
      formats.map(({ column, corrected }) => [column.id, corrected]),
    );
    await fixture.save(revision, 'Lieferung B', correctedValues, invalid);

    const preserved = async (column: Field, type: BusinessMigrationType) => {
      const page = await fixture.read();
      expect(
        (await fixture.definition())?.fields.find(({ id }) => id === column.id),
      ).toMatchObject({
        type,
        options: column.options,
      });
      expect(page.table?.fields).toContainEqual(
        expect.objectContaining({ id: column.id, type }),
      );
      expect(page.rows.find(({ id }) => id === good.id)?.values).toEqual(
        goodValues,
      );
      expect(page.rows.find(({ id }) => id === invalid.id)?.values).toEqual(
        correctedValues,
      );
      expect(page.rows.find(({ id }) => id === empty.id)).toMatchObject({
        ...empty,
        values: {},
      });
      return page.rows;
    };

    for (const { column, type } of formats) {
      revision = await fixture.complete(revision, column.id, type);
      await preserved(column, type);
      revision = await fixture.complete(revision, column.id, 'Text');
      const afterReturn = await preserved(column, 'Text');
      if (type === 'Datum') {
        const undo = await fixture.review(revision, column.id);
        expect(undo).toMatchObject({ conflicts: 0, proof: expect.any(String) });
        const edited = await fixture.save(
          revision,
          'Lieferung A',
          { [column.id]: 'offen' },
          afterReturn.find(({ id }) => id === good.id)!,
        );
        const afterEdit = await fixture.read();
        await data(
          fixture.request(revision, column.id, {
            action: 'undo',
            proof: undo.proof!,
          }),
          409,
        );
        expect(await fixture.read()).toEqual(afterEdit);
        const blocked = await fixture.review(revision, column.id);
        expect(blocked).toMatchObject({ conflicts: 1, affected: 2 });
        expect(blocked.proof).toBeUndefined();
        const editedDate = await fixture.save(
          revision,
          'Lieferung A',
          { [column.id]: '1996-02-29' },
          edited,
        );
        expect(await fixture.review(revision, column.id)).toMatchObject({
          conflicts: 1,
          exactUndo: { changedRecords: 1, newRecords: 0 },
        });
        await fixture.save(
          revision,
          'Lieferung A',
          { [column.id]: goodValues[column.id] },
          editedDate,
        );
      }
      revision = await fixture.complete(revision, column.id);
      await preserved(column, type);
    }
  });
}, 60_000);

it('uses explicitly entered exact numeric and calendar values without inferring legacy dates or amounts', async () => {
  await withApp(async (app, owner) => {
    const quantity = field('Packstücke', 'Text', { initial: '0003' });
    const date = field('Lieferzeit', 'Text');
    const unresolvedDefault = field('Andere Datumsquelle', 'Text', {
      initial: '1.2.29',
    });
    const f = await typeChangeFixture(app, owner, [
      quantity,
      date,
      unresolvedDefault,
    ]);
    const rawQuantity = '1 000,00 ';
    const rawDate = '  29.02.2028 morgens ';
    const first = await f.save(f.revision, 'Eigene Lieferung', {
      [quantity.id]: rawQuantity,
      [date.id]: rawDate,
      [unresolvedDefault.id]: null,
    });
    const noDefault = await f.review(f.revision, unresolvedDefault.id, 'Datum');
    expect(noDefault).toMatchObject({ conflicts: 1 });
    expect(noDefault.proof).toBeUndefined();
    let revision = f.revision;
    const cases = [
      {
        column: quantity,
        raw: rawQuantity,
        type: 'Zahl',
        final: '1000,00',
        invalid: '1 000 EUR',
      },
      {
        column: date,
        raw: rawDate,
        type: 'Datum und Uhrzeit',
        final: '2028-02-29T02:30:01.005+01:00',
        invalid: '2027-02-29T02:30',
      },
    ] as const;
    for (const { column, raw, type, final, invalid } of cases) {
      const legacy = await f.review(revision, column.id, type);
      expect(legacy).toMatchObject({ conflicts: 1, affected: 1 });
      expect(legacy.proof).toBeUndefined();
      const scalar = legacy.blockedRows?.[0].scalar;
      expect(scalar?.before).toBe(raw);
      const change = {
        kind: 'type',
        type,
        fixes: [
          {
            id: first.id,
            revision: scalar!.revision,
            reference: scalar!.reference,
            value: final,
          },
        ],
      } satisfies TypeChange;
      await data(
        f.request(revision, column.id, {
          action: 'preview',
          change: {
            ...change,
            fixes: [{ ...change.fixes[0], value: invalid }],
          },
        }),
        409,
      );
      const accepted = await data<TypeReview>(
        f.request(revision, column.id, { action: 'preview', change }),
      );
      expect(accepted).toMatchObject({
        conflicts: 0,
        scalarRepairs: 1,
        proof: expect.any(String),
      });
      revision = (
        await data<TypeReview>(
          f.request(revision, column.id, {
            action: 'apply',
            change,
            proof: accepted.proof!,
          }),
        )
      ).schemaRevision;
      expect((await f.read()).rows[0].values[column.id]).toBe(final);
      const restore = await f.review(revision, column.id);
      expect(restore).toMatchObject({ conflicts: 0, scalarRepairs: 1 });
      revision = (
        await data<TypeReview>(
          f.request(revision, column.id, {
            action: 'undo',
            proof: restore.proof!,
          }),
        )
      ).schemaRevision;
      expect((await f.read()).rows[0].values[column.id]).toBe(raw);
    }
    expect((await f.definition())?.fields[2].options?.initial).toBe('1.2.29');
  });
}, 60_000);

it('converts only canonical yes/no text, restores the exact legacy type, and keeps amounts and units bound', async () => {
  await withApp(async (app, owner) => {
    const legacy = field('Freigabe', 'Ja / Nein', {
      initial: 'Ja',
      recordValue: 'Nein',
    });
    const text = field('Retour bestätigt', 'Text', {
      initial: 'Nein',
    });
    const amount = field('Rechnungsbetrag', 'Währung', { currency: 'EUR' });
    const weight = field('Gewicht', 'Zahl', {
      measure: {
        version: 1,
        original: 'kg',
        display: 'kg',
        precision: 2,
      },
    });
    const fixture = await typeChangeFixture(app, owner, [
      legacy,
      text,
      amount,
      weight,
    ]);
    let revision = fixture.revision;
    const first = await fixture.save(revision, 'Lieferung A', {
      [legacy.id]: true,
      [text.id]: 'Ja',
      [amount.id]: '0002,75',
      [weight.id]: '02,75',
    });
    const second = await fixture.save(revision, 'Lieferung B', {
      [legacy.id]: false,
      [text.id]: 'nein',
    });
    const empty = await fixture.save(revision, 'Ohne Werte', {
      [legacy.id]: null,
      [text.id]: null,
    });
    const initial = await fixture.read();
    for (const [column, type] of [
      [amount, 'Zahl'],
      [weight, 'Text'],
      [text, 'Ja / Nein'],
    ] as const) {
      await data(
        fixture.request(revision, column.id, {
          action: 'preview',
          change: { kind: 'type', type },
        }),
        409,
      );
    }
    const blockedText = await fixture.review(revision, text.id, 'Ja/Nein');
    expect(blockedText).toMatchObject({
      schemaRevision: revision,
      targetType: 'Ja/Nein',
      affected: 2,
      conflicts: 1,
      blockedRows: [{ id: second.id, name: 'Lieferung B' }],
    });
    expect(await fixture.read()).toEqual(initial);

    const row = async (id: string) =>
      (await fixture.read()).rows.find((item) => item.id === id)!;
    const storedType = async (column: Field, type: BusinessMigrationType) =>
      expect(
        (await fixture.definition())?.fields.find(({ id }) => id === column.id),
      ).toMatchObject({ type, options: column.options });

    revision = await fixture.complete(revision, legacy.id, 'Ja/Nein');
    await storedType(legacy, 'Ja/Nein');
    expect((await row(first.id)).values[legacy.id]).toBe(true);
    expect((await row(second.id)).values[legacy.id]).toBe(false);
    await data(
      fixture.request(revision, legacy.id, {
        action: 'preview',
        change: { kind: 'type', type: 'Ja / Nein' },
      }),
      409,
    );
    revision = await fixture.complete(revision, legacy.id);
    await storedType(legacy, 'Ja / Nein');
    expect((await row(empty.id)).values).toEqual({});
    revision = await fixture.complete(revision, legacy.id, 'Text');
    await storedType(legacy, 'Text');
    expect((await row(first.id)).values).toMatchObject({
      [legacy.id]: 'Ja',
      [amount.id]: '0002,75',
      [weight.id]: '02,75',
    });
    expect((await row(second.id)).values[legacy.id]).toBe('Nein');
    const invalid = await fixture.save(
      revision,
      'Lieferung B',
      { [legacy.id]: ' Nein ' },
      await row(second.id),
    );
    expect(await fixture.review(revision, legacy.id)).toEqual({
      schemaRevision: revision,
      targetType: 'Ja / Nein',
      affected: 2,
      conflicts: 1,
      exactUndo: { changedRecords: 1, newRecords: 0 },
      blockedRows: [{ id: second.id, name: 'Lieferung B' }],
    });

    await fixture.save(
      revision,
      'Lieferung B',
      { [legacy.id]: 'Nein', [text.id]: 'Nein' },
      invalid,
    );
    revision = await fixture.complete(revision, legacy.id);
    await storedType(legacy, 'Ja / Nein');
    expect((await row(first.id)).values[legacy.id]).toBe(true);
    expect((await row(second.id)).values[legacy.id]).toBe(false);

    revision = await fixture.complete(revision, text.id, 'Ja/Nein');
    await storedType(text, 'Ja/Nein');
    expect((await row(first.id)).values[text.id]).toBe(true);
    expect((await row(second.id)).values[text.id]).toBe(false);
    await fixture.complete(revision, text.id);
    await storedType(text, 'Text');
    expect((await row(first.id)).values[text.id]).toBe('Ja');
    expect((await row(second.id)).values[text.id]).toBe('Nein');
    expect(await row(empty.id)).toMatchObject({ ...empty, values: {} });
  });
}, 60_000);

it('explicitly assigns noncanonical yes and no records without losing their original text', async () => {
  await withApp(async (app, owner) => {
    const column = field('Freigabe', 'Text', {
      initial: 'Nein',
      recordValue: 'Ja',
    });
    const f = await typeChangeFixture(app, owner, [column]);
    const yesText = '  freigegeb.  ';
    const noText = 'ABGELEHNT';
    const yes = await f.save(f.revision, 'Erste Lieferung', {
      [column.id]: yesText,
    });
    const no = await f.save(f.revision, 'Zweite Lieferung', {
      [column.id]: noText,
    });
    const canonical = await f.save(f.revision, 'Dritte Lieferung', {
      [column.id]: 'Ja',
    });
    const blocked = await f.review(f.revision, column.id, 'Ja/Nein');
    expect(blocked).toMatchObject({ affected: 3, conflicts: 2 });
    expect(blocked.proof).toBeUndefined();
    const fixes = [yes, no].map((row, index) => {
      const evidence = blocked.blockedRows?.find(
        ({ id }) => id === row.id,
      )?.boolean;
      expect(evidence?.before).toBe(index === 0 ? yesText : noText);
      const { revision, reference } = evidence!;
      return { id: row.id, revision, reference, value: index === 0 };
    });
    const change = { kind: 'type', type: 'Ja/Nein', fixes } as const;
    const review = () =>
      data<TypeReview>(
        f.request(f.revision, column.id, { action: 'preview', change }),
      );
    const preview = await review();
    expect(preview).toMatchObject({
      conflicts: 0,
      booleanRepairs: 2,
      proof: expect.any(String),
    });
    await data(
      f.request(f.revision, column.id, {
        action: 'preview',
        change: { ...change, type: 'Datum' },
      }),
      409,
    );
    const changed = await f.save(
      f.revision,
      'Zweite Lieferung',
      { [column.id]: ' Nein ' },
      no,
    );
    await data(
      f.request(f.revision, column.id, {
        action: 'apply',
        change,
        proof: preview.proof!,
      }),
      409,
    );
    await f.save(
      f.revision,
      'Zweite Lieferung',
      { [column.id]: noText },
      changed,
    );
    const fresh = await f.review(f.revision, column.id, 'Ja/Nein');
    const renewed = {
      ...change,
      fixes: fixes.map((fix) => {
        const { reference, revision } = fresh.blockedRows!.find(
          ({ id }) => id === fix.id,
        )!.boolean!;
        return { ...fix, reference, revision };
      }),
    };
    const consent = await data<TypeReview>(
      f.request(f.revision, column.id, {
        action: 'preview',
        change: renewed,
      }),
    );
    const { schemaRevision } = await data<TypeReview>(
      f.request(f.revision, column.id, {
        action: 'apply',
        change: renewed,
        proof: consent.proof!,
      }),
    );
    const row = async (id: string) =>
      (await f.read()).rows.find((item) => item.id === id)!;
    expect((await row(yes.id)).values[column.id]).toBe(true);
    expect((await row(no.id)).values[column.id]).toBe(false);
    expect((await row(canonical.id)).values[column.id]).toBe(true);
    expect((await f.definition())?.fields[0].options).toMatchObject({
      initial: 'Nein',
      recordValue: 'Ja',
    });
    const late = await f.save(schemaRevision, 'Neue Lieferung', {
      [column.id]: false,
    });
    const undo = await f.review(schemaRevision, column.id);
    expect(undo).toMatchObject({
      conflicts: 0,
      booleanRepairs: 2,
      exactUndo: { changedRecords: 0, newRecords: 1 },
    });
    await data(
      f.request(schemaRevision, column.id, {
        action: 'undo',
        proof: undo.proof!,
      }),
    );
    expect((await row(yes.id)).values[column.id]).toBe(yesText);
    expect((await row(no.id)).values[column.id]).toBe(noText);
    expect((await row(late.id)).values[column.id]).toBe('Nein');
  });
}, 60_000);

it('binds a reversible type change to original values, blocks cleared edits and checks newer rows', async () => {
  await withApp(async (app, owner) => {
    const quantity = field('Packstücke', 'Zahl', { initial: '0003' });
    const fixture = await typeChangeFixture(app, owner, [quantity]);
    const q = app.database.query();
    const { scope } = await q
      .selectFrom('officeProfileBindings')
      .select('scope')
      .where('id', '=', fixture.profileId)
      .executeTakeFirstOrThrow();
    const companies = [randomUUID(), randomUUID()];
    for (const id of companies) {
      await q
        .insertInto('crmCompanies')
        .values({
          id,
          name: 'Synthetisches Original mit gleichem Namen',
          ownerId: owner.user.id,
          createdById: owner.user.id,
          createdAt: new Date('2029-01-01T04:05:06Z'),
          updatedAt: new Date('2029-01-01T04:05:06Z'),
          status: 'active',
          source: 'other',
        })
        .execute();
      await q
        .insertInto('officeAcqMembers')
        .values({
          id: randomUUID(),
          mandateId: scope,
          companyId: id,
          externalId: id,
          industry: 'Synthetisch',
        })
        .execute();
    }
    await markForProfile(app, fixture.profileId, companies);
    const saveOriginal = (
      schemaRevision: number,
      companyId: string,
      values: Values,
      existing?: RecordReceipt,
    ) =>
      data<RecordReceipt>(
        mutate(owner, records, {
          profileId: fixture.profileId,
          tableId: fixture.source.id,
          schemaRevision,
          recordId: existing?.id,
          revision: existing?.revision ?? 0,
          name: 'Alte Lieferung',
          values,
          native: { entity: 'companies', id: companyId },
        }),
      );
    const one = await saveOriginal(fixture.revision, companies[0], {
      [quantity.id]: '0002,75',
    });
    const two = await fixture.save(fixture.revision, 'Weitere Lieferung', {
      [quantity.id]: '-0004',
    });
    const revision = await fixture.complete(
      fixture.revision,
      quantity.id,
      'Text',
    );
    const currentRows = new Map(
      (await fixture.read()).rows.map((row) => [row.id, row]),
    );
    const before = await fixture.review(revision, quantity.id);
    expect(before.proof).toBeDefined();
    const rebound = await saveOriginal(
      revision,
      companies[1],
      {},
      currentRows.get(one.id)!,
    );
    const substituted = await fixture.review(revision, quantity.id);
    expect(substituted).toMatchObject({
      conflicts: 1,
      exactUndo: { changedRecords: 1, newRecords: 0 },
    });
    expect(substituted.proof).toBeUndefined();
    const restored = await saveOriginal(revision, companies[0], {}, rebound);
    const late = await fixture.save(revision, 'Neue Lieferung', {
      [quantity.id]: '0007.50',
    });
    const cleared = await fixture.save(
      revision,
      'Alte Lieferung',
      {
        [quantity.id]: null,
      },
      restored,
    );
    const changed = await fixture.save(
      revision,
      'Weitere Lieferung',
      {
        [quantity.id]: '-4',
      },
      currentRows.get(two.id)!,
    );
    const blocked = await fixture.review(revision, quantity.id);
    expect(blocked).toMatchObject({
      affected: 3,
      conflicts: 2,
      exactUndo: { changedRecords: 2, newRecords: 1 },
    });
    expect(blocked.proof).toBeUndefined();
    await data(
      fixture.request(revision, quantity.id, {
        action: 'undo',
        proof: before.proof!,
      }),
      409,
    );
    expect(
      (await fixture.read()).rows.find(({ id }) => id === one.id)?.values,
    ).not.toHaveProperty(quantity.id);
    await fixture.save(
      revision,
      'Alte Lieferung',
      {
        [quantity.id]: '0002,75',
      },
      cleared,
    );
    await fixture.save(
      revision,
      'Weitere Lieferung',
      {
        [quantity.id]: '-0004',
      },
      changed,
    );
    const ready = await fixture.review(revision, quantity.id);
    expect(ready).toMatchObject({
      affected: 3,
      conflicts: 0,
      exactUndo: { changedRecords: 0, newRecords: 1 },
    });
    await data(
      fixture.request(revision, quantity.id, {
        action: 'undo',
        proof: ready.proof!,
      }),
    );
    const rows = new Map(
      (await fixture.read()).rows.map((row) => [row.id, row]),
    );
    expect(rows.get(one.id)?.values[quantity.id]).toBe('0002,75');
    expect(rows.get(two.id)?.values[quantity.id]).toBe('-0004');
    expect(rows.get(late.id)?.values[quantity.id]).toBe('0007.50');
  });
}, 60_000);

it('preserves reports through exact migrations and safeguards hidden formula and table dependencies', async () => {
  await withApp(async (app, owner) => {
    const quantity = field('Packstücke', 'Zahl', {
      initial: '0003',
      recordValue: '0007',
    });
    const extra = field('Zugabe', 'Ganzzahl');
    const hiddenInput = field('Nur verdeckt berechnete Menge', 'Zahl');
    const linked = field('Schlüssel zum verdeckten Lager', 'Zahl');
    const formula = (
      name: string,
      input: Field,
      visible: NonNullable<Field['options']>['visible'],
    ) =>
      field(name, 'Formel', {
        visible,
        formula: {
          version: 1,
          operator: 'add',
          left: input.id,
          right: extra.id,
          unit: 'scalar',
          precision: 0,
          rounding: 'halfAwayFromZero',
          result: 'decimal',
        },
      });
    const total = formula('Summe', quantity, ['Leitung', 'Vertrieb']);
    const hidden = formula('Verdeckte Summe', hiddenInput, ['Vertrieb']);
    const join = field('Verdeckter Gegenwert', 'Zahl');
    const warehouse = table('Verdecktes Lager', [join]);
    const fixture = await typeChangeFixture(
      app,
      owner,
      [quantity, extra, hiddenInput, linked, total, hidden],
      (source) => [
        {
          ...warehouse,
          parent: source.id,
          remote: linked.id,
          join: join.id,
          link: '1 : n',
          restricted: 'Team',
        },
      ],
    );
    let revision = fixture.revision;
    const values = {
      [quantity.id]: '0003',
      [extra.id]: '2',
      [hiddenInput.id]: '03',
      [linked.id]: '0010',
    };
    const first = await fixture.save(revision, 'Lieferung A', values);
    await fixture.save(revision, 'Lieferung B', values);
    const before = await fixture.read();
    const definition = await fixture.definition();
    expect(before.tables.some(({ id }) => id === warehouse.id)).toBe(false);
    expect(before.table?.fields).not.toContainEqual(
      expect.objectContaining({ id: hidden.id }),
    );
    await data(
      owner.fetch(
        path(records, { profileId: fixture.profileId, tableId: warehouse.id }),
      ),
      403,
    );
    const report = async () =>
      data<ReportPage>(
        owner.fetch(
          path(formulaResults, {
            profileId: fixture.profileId,
            tableId: fixture.source.id,
            view: 'records',
          }),
        ),
      );
    const original = await report();
    expect(original.rows).toHaveLength(2);
    expect(
      original.rows.every(
        ({ fieldId, result }) =>
          fieldId === total.id &&
          typeof result === 'object' &&
          result !== null &&
          'numerator' in result &&
          result.numerator === '5',
      ),
    ).toBe(true);

    for (const [column, target] of [
      [hiddenInput, 'Text'],
      [linked, 'Ganzzahl'],
    ] as const) {
      expect(await fixture.review(revision, column.id, target)).toEqual({
        schemaRevision: revision,
        targetType: target,
        affected: 2,
        conflicts: 1,
      });
    }
    expect(await fixture.read()).toEqual(before);
    expect(await fixture.definition()).toEqual(definition);
    expect(await report()).toEqual(original);

    const dataAndReports = async () => {
      const current = await fixture.read();
      expect(current.rows.find(({ id }) => id === first.id)?.values).toEqual(
        values,
      );
      expect(
        (await report()).rows.map(({ recordId, fieldId, result }) => ({
          recordId,
          fieldId,
          result,
        })),
      ).toEqual(
        original.rows.map(({ recordId, fieldId, result }) => ({
          recordId,
          fieldId,
          result,
        })),
      );
      expect(
        (await fixture.definition())?.fields.find(
          ({ id }) => id === quantity.id,
        )?.options,
      ).toEqual(quantity.options);
    };
    revision = await fixture.complete(revision, quantity.id, 'Ganzzahl');
    await dataAndReports();
    await fixture.complete(revision, quantity.id);
    await dataAndReports();
  });
}, 60_000);

it('pages every blocked record and rejects changed or out-of-range continuations', async () => {
  await withApp(async (app, owner) => {
    const column = field('Stückzahl');
    const f = await typeChangeFixture(app, owner, [column]);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const row = await f.save(f.revision, 'Lieferung ' + i, {
        [column.id]: 'unbekannt',
      });
      ids.push(row.id);
    }
    const action = {
      action: 'preview',
      change: { kind: 'type', type: 'Ganzzahl' },
    } as const;
    const request = (index?: number, token = '') =>
      f.request(f.revision, column.id, {
        ...action,
        ...(index === undefined ? {} : { page: { index, token } }),
      });
    type Review = TypeReview & {
      page: { token: string; index: number; count: number };
      blockedRows: { id: string }[];
    };
    const first = await data<Review>(request());
    expect(first).toMatchObject({
      conflicts: 12,
      page: { index: 0, count: 12 },
    });
    expect(first.proof).toBeUndefined();
    const token = first.page.token;
    const last = await data<Review>(request(1, token));
    expect(last.blockedRows).toHaveLength(2);
    expect(
      [...first.blockedRows, ...last.blockedRows].map((row) => row.id),
    ).toEqual(ids.sort());
    expect(await data(request(0, token))).toEqual(first);
    await data(request(2, token), 409);
    await data(
      f.request(f.revision, column.id, {
        ...action,
        change: { kind: 'type', type: 'Datum' },
        page: { index: 1, token },
      }),
      409,
    );
    await f.save(f.revision, 'Lieferung neu', { [column.id]: '1' });
    await data(request(1, token), 409);
  });
}, 60000);
