import editorLedger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import { evidenceMigration } from '../../server/providers/crm/office-beleg-schema.js';
import { it, expect } from 'vitest';
import { projectCases } from '../../server/providers/crm/office-fall-profile.js';
import { caseReport } from '../../server/providers/crm/office-fall-view.js';
const day = '2025-01-02',
  tomorrow = '2025-01-03',
  now = Date.parse('2025-02-01');
const base = {
  subject: 'asset',
  account: 'a',
  source: 'drive',
  version: '1',
  section: 'Seite 4',
  day,
  type: 'A',
  purpose: 'prüfung',
  expires: '2030-01-01',
  revoked: '0',
  required: 'A|B|C',
  hint: 'fahrzeug',
  order: 'asset',
  line: '01',
  unit: 'h',
  ordered: '24',
  quantity: '6',
  document: 'd',
  currency: 'EUR',
  priceBasis: 'net',
  scenario: 'real',
  minor: '100',
  kind: 'invoice',
  assigned: '1',
  truck: 'lkw1',
  period: 'P1',
  from: day,
  until: day,
  reference: 'ref',
};
function table(id: string, patch: Partial<typeof base> = {}) {
  return {
    id,
    name: id,
    kind: 'Wartung',
    fields: Object.entries({ ...base, ...patch }).map(([name, value]) => ({
      name,
      id: id + name,
      type: 'Text',
      read: true,
      write: false,
      options: {
        fieldEN: 'case.' + name,
        recordValue: value,
        visible: ['Leitung' as const],
        choices: '',
        mandatory: false,
        initial: '',
        relation: '',
        legacy: false,
        currency: '',
      },
    })),
  };
}
const access = {
  role: 'Eigentümer' as const,
  prices: true,
  actions: 'Tabelle lesen, Anhänge, Preis',
};
function profile(...tables: ReturnType<typeof table>[]) {
  return {
    profileId: 'p',
    role: access.role,
    revision: 1,
    model: { tables, receipts: [] },
  };
}
const q = {
  profile: 'p',
  account: 'a',
  subject: 'asset',
  purpose: 'prüfung',
  from: day,
  cutoff: tomorrow,
  scenario: 'real',
  period: 'P1',
  order: 'asset',
  line: '01',
};
it('Stichtag, Suchhinweis, Zweck, Preis- und Feldentzug', () => {
  const t = table('a');
  const data = profile(
    t,
    table('b', {
      day: tomorrow,
      from: tomorrow,
      until: tomorrow,
      period: 'P2',
    }),
    table('c', { revoked: '1' }),
    table('d', { expires: day }),
  );
  const rows = projectCases(data, 'u', access, now);
  expect(rows).toHaveLength(2);
  expect(
    caseReport(
      rows,
      { ...q, cutoff: day, search: 'Fahrzeug' },
      now,
    ).history.map((r) => r.section),
  ).toEqual(['Seite 4']);
  for (const change of [
    { profile: 'x' },
    { purpose: 'x' },
    { account: 'x' },
    { source: 'x' },
  ])
    expect(caseReport(rows, { ...q, ...change }, now).history).toHaveLength(0);
  expect(projectCases(data, 'u', { ...access, prices: false }, now)).toEqual(
    [],
  );
  expect(projectCases(data, 'u', undefined, now)).toEqual([]);
  t.fields[0].read = false;
  expect(projectCases(profile(t), 'u', access, now)).toEqual([]);
  expect(
    projectCases(
      profile({
        ...t,
        fields: table('x').fields,
        parent: 'missing',
      } as typeof t),
      'u',
      access,
      now,
    ),
  ).toEqual([]);
});
it('T07 N06 · zwei Tage, zwei Preisperioden, zwei Lieferungen, Kredit und Teilpositionen', () => {
  const data = profile(
    table('a'),
    table('b', { line: '02' }),
    table('c', { truck: 'lkw2', document: 'e' }),
    table('d', { document: 'g', kind: 'credit', minor: '40', truck: 'lkw3' }),
    table('e', {
      document: 'n',
      day: tomorrow,
      period: 'P2',
      from: tomorrow,
      until: tomorrow,
    }),
  );
  const rows = projectCases(data, 'u', access, now);
  const r = caseReport(rows, q, now);
  expect(r.summary).toMatchObject({ total: 260, quantity: 18, deliveries: 2 });
  expect(r.totals?.open).toBe(12);
  expect(r.comparisons[0]).toMatchObject({
    difference: 160,
    right: { total: 100, deliveries: 1 },
  });
  expect(
    caseReport(rows, { ...q, period: 'P2' }, now).summary?.rows[0].day,
  ).toBe(tomorrow);
  expect(() =>
    caseReport(
      [...rows, { ...rows[0], finance: { ...rows[0].finance!, period: 'P2' } }],
      q,
      now,
    ),
  ).toThrow('Preisperiode');
});
it('T22 · Anforderung bleibt bei doppeltem Upload und verschwindet mit C', () => {
  for (const subject of ['privat', 'Firma', 'Werkstatt']) {
    const data = profile(
      table('a', { subject }),
      table('b', { subject, type: 'B', document: 'b' }),
      table('b2', { subject, type: 'B', document: 'b' }),
    );
    const inspect = () =>
      caseReport(projectCases(data, 'u', access, now), { ...q, subject }, now)
        .needs;
    expect(inspect()).toMatchObject({
      missing: ['C'],
      tasks: [{ subject, type: 'C' }],
    });
    data.model.tables.push(table('c', { subject, type: 'C', document: 'c' }));
    expect(inspect().count).toBe(0);
  }
});

it('T26 · neue Fassung, persönlicher Katalog und Speicher über echtes Profil', async () => {
  const { randomUUID } = await import('node:crypto');
  const { createDatabaseManager, InMemoryCollectionMetadataStore } =
    await import('@nocobase/db');
  const { sqlite } = await import('@nocobase/db-sqlite');
  const { default: migration } =
    await import('../../database/main/migrations/202612180003_office_profile_data.js');
  const { default: flowVersions } =
    await import('../../database/main/migrations/202612180001_office_flow_versions.js');
  const { default: flowStates } =
    await import('../../database/main/migrations/202612180006_office_flow_states.js');
  const { readProfile, updateProfile, profileChange } =
    await import('../../server/providers/crm/office-profile.js');
  const { readCases } =
    await import('../../server/providers/crm/office-fall-profile.js');
  const { caseProps, caseConfig } =
    await import('../../client/pages/settings/office-fall-props.js');
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  try {
    await db.connect();
    const builder = db.builder();
    await evidenceMigration.up({ builder } as never);
    await bindingSchema.up({ builder } as never);
    await migration.up({ builder } as never);
    await flowVersions.up({ builder } as never);
    await flowStates.up({ builder } as never);
    await editorLedger.up({ builder } as never);
    await builder.createCollection('userPreferences', (c) => {
      c.string('userId');
      c.string('key');
      c.json('value');
    });
    const profileId = randomUUID(),
      actor = {
        id: 'u',
        capabilities: { 'settings.manage': true },
      } as unknown as Parameters<typeof readProfile>[1];
    await db
      .query()
      .insertInto('userPreferences')
      .values({
        userId: 'u',
        key: 'office.r14.' + profileId + '.5.0',
        value: JSON.stringify({
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil': 'Tabelle lesen, Anhänge, Preis',
        }),
      })
      .execute();
    const t = { ...table('Wartung'), kind: 'Eigene Tabelle' };
    t.id = randomUUID();
    for (const f of t.fields) f.id = randomUUID();
    const add = (name: string, value: string) =>
      t.fields.push({
        ...t.fields[0],
        name,
        id: randomUUID(),
        options: {
          ...t.fields[0].options,
          fieldEN: 'case.' + name,
          recordValue: value,
        },
      });
    add('views', '1|9|11|13|18');
    add('destination', 'Wartungsarchiv');
    add('catalog', 'K1');
    const save = (revision: number) =>
      updateProfile(
        db,
        actor,
        profileChange.parse({
          profileId,
          revision,
          change: { action: 'schema', tables: [t] },
        }),
      );
    await save(0);
    const original = await readProfile(db, actor, profileId);
    const originalCases = await readCases(db, actor, original);
    expect(originalCases).toMatchObject([{ binding: { catalog: 'K1' } }]);
    const catalog = t.fields.find(
      (field) => field.options.fieldEN === 'case.catalog',
    )!;
    catalog.options.recordValue = 'K2';
    await expect(save(1)).rejects.toMatchObject({ status: 409 });

    const reviseCatalog = (revision: number) =>
      updateProfile(
        db,
        actor,
        profileChange.parse({
          profileId,
          revision,
          change: {
            action: 'reviseColumn',
            table: t.id,
            field: catalog.id,
            name: catalog.name,
            options: catalog.options,
          },
        }),
      );
    await reviseCatalog(1);
    await expect(reviseCatalog(1)).rejects.toMatchObject({ status: 409 });
    const p = await readProfile(db, actor, profileId);
    expect(p.revision).toBe(2);
    expect(p.model.tables[0].fields.at(-1)?.id).toBe(catalog.id);
    expect(await readCases(db, actor, original)).toEqual(originalCases);
    const cases = await readCases(db, actor, p);
    expect(cases).toMatchObject([
      { binding: { catalog: 'K2', destination: 'Wartungsarchiv' } },
    ]);
    expect(
      caseConfig(
        caseProps({ ...p, cases }, () => {}),
        'Wartung',
      ),
    ).toMatchObject({ account: 'a', profile: profileId, write: '0' });
    expect(
      (await readProfile(db, { ...actor, id: 'other' }, profileId)).model
        .tables,
    ).toEqual([]);
    await expect(save(1)).rejects.toThrow();
  } finally {
    await db.destroy();
  }
});
it('S02 S03 · ungeklärte Mengen und überlappende Zahlungen verändern keinen Saldo', () => {
  const rows = projectCases(
    profile(
      table('i'),
      table('u', { document: 'u', assigned: '0' }),
      table('a', { document: 'a', kind: 'payment', ...{ overlap: 'x' } }),
      table('b', { document: 'b', kind: 'payment', ...{ overlap: 'x' } }),
    ),
    'u',
    access,
    now,
  );
  expect(caseReport(rows, q, now)).toMatchObject({
    totals: { billed: 6, open: 18 },
    summary: {
      total: 100,
      incomplete: true,
      rows: [
        { signed: 100 },
        { issue: 'unassigned' },
        { issue: 'overlap' },
        { issue: 'overlap' },
      ],
    },
  });
});

it('P03 ties a reminder and partial payment to one receivable and suspends uncertain totals', () => {
  const make = (
    id: string,
    kind: string,
    minor: string,
    extra: Record<string, string> = {},
  ) =>
    table(id, {
      document: id,
      kind,
      minor,
      ...{ receivableId: 'R-1', dueDay: tomorrow, ...extra },
    });
  const bill = make('invoice', 'invoice', '10000');
  const reminder = make('reminder', 'reminder', '10000');
  const payment = make('receipt', 'payment', '2500');
  function review(...all: ReturnType<typeof table>[]) {
    return caseReport(projectCases(profile(...all), 'u', access, now), q, now)
      .summary;
  }
  expect(review(bill, reminder, payment)).toMatchObject({
    total: 7500,
    incomplete: false,
    items: [{ id: 'R-1', status: 'open', remaining: 7500, dueDay: tomorrow }],
  });
  expect(
    review(
      bill,
      reminder,
      make('receipt', 'payment', '2500', { disputed: '1' }),
    ),
  ).toMatchObject({
    total: 0,
    incomplete: true,
    items: [{ status: 'disputed' }],
  });
  expect(
    review(bill, reminder, make('receipt', 'payment', '10000'))?.items[0]
      ?.status,
  ).toBe('paid');
  for (const amount of ['7500', '11000']) {
    const changed = make('reminder', 'reminder', amount);
    for (const ordered of [
      [bill, changed, payment],
      [payment, changed, bill],
    ]) {
      const summary = review(...ordered);
      expect(summary).toMatchObject({
        incomplete: true,
        total: 0,
        items: [{ remaining: null, dueDay: undefined, status: 'unresolved' }],
      });
      expect(summary?.items[0].evidence.map((e) => e.id).sort()).toEqual([
        'invoice',
        'receipt',
        'reminder',
      ]);
    }
  }
  expect(
    review(bill, make('receipt', 'payment', '10000'))?.items[0].dueDay,
  ).toBeUndefined();
  expect(
    review(bill, make('receipt', 'payment', '2500', { disputed: '1' }))
      ?.items[0].dueDay,
  ).toBeUndefined();
  expect(review(reminder, payment)).toMatchObject({
    incomplete: true,
    items: [{ remaining: null, status: 'unresolved' }],
  });
  expect(
    review(bill, make('reminder', 'reminder', '10000', { dueDay: day })),
  ).toMatchObject({
    incomplete: true,
    items: [{ dueDay: undefined, status: 'unresolved' }],
  });
});

it('P04 keeps unreadable sources in history without satisfying the checklist or adding amounts', () => {
  for (const evidenceIssue of ['encrypted', 'ocr', 'missing']) {
    const source = table('scan', {
      ...{
        evidenceIssue,
        statement: 'assertion',
        receivableId: 'R-2',
        dueDay: tomorrow,
      },
      required: 'A',
    });
    const rows = projectCases(profile(source), 'u', access, now);
    expect(caseReport(rows, q, now)).toMatchObject({
      history: [{ id: 'scan', evidenceIssue, statement: 'assertion' }],
      needs: { missing: ['A'] },
      positions: [],
      summary: {
        incomplete: true,
        total: 0,
        items: [{ status: 'unresolved', remaining: null }],
      },
    });
  }
});
