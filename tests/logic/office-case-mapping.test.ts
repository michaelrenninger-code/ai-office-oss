import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  caseColumns,
  deadlineChoices,
  type CaseInput,
} from '../../client/pages/settings/office-case-mapping.js';
import type {
  Column,
  Table,
} from '../../client/pages/settings/use-office-profile.js';

const input: CaseInput = {
  subject: 'Synthetischer Reparaturbeleg',
  purpose: 'Frist prüfen',
  source: 'Testbeleg 04',
  section: 'Seite 2',
  version: 'v1',
  day: '2026-03-01',
  expires: '2099-01-01',
};

const date = (name: string, changes: Partial<Column> = {}): Column => ({
  id: randomUUID(),
  name,
  type: 'Datum',
  read: true,
  write: true,
  options: {
    fieldEN: '',
    recordValue: '2027-04-04',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    visible: ['Leitung'],
    legacy: false,
  },
  ...changes,
});
const table = (...fields: Column[]): Table => ({
  id: randomUUID(),
  name: 'Synthetische Fälle',
  kind: 'Eigene Tabelle',
  restricted: 'Eigentümer',
  fields,
});
const profileId = randomUUID();
const build = (current: Table, deadline: Column) =>
  caseColumns(
    profileId,
    current,
    deadline.id,
    input,
    randomUUID,
    (key) => 'Aktenbezug · ' + key,
  );
const append = (current: Table, fields: Column[]): Table => ({
  ...current,
  fields: [...current.fields, ...fields],
});

it('keeps the first evidence keys and scopes later evidence to distinct native date IDs', () => {
  const first = date('Antwort');
  const second = date('Erinnerung');
  const third = date('Nachfrage');
  const current = table(first, second, third);
  const firstFields = build(current, first);
  const withOne = append(current, firstFields);
  expect(deadlineChoices(withOne)).toEqual([second, third]);

  const secondFields = build(withOne, second);
  const withTwo = append(withOne, secondFields);
  const thirdFields = build(withTwo, third);
  const withThree = append(withTwo, thirdFields);

  expect(firstFields).toHaveLength(15);
  expect(
    firstFields.every((field) => /^case\.\w+$/.test(field.options!.fieldEN)),
  ).toBe(true);
  for (const [deadline, fields] of [
    [second, secondFields],
    [third, thirdFields],
  ] as const) {
    const prefix = 'case.' + deadline.id + '.';
    expect(fields.map((field) => field.options!.fieldEN)).toEqual(
      firstFields.map((field) => prefix + field.options!.fieldEN.slice(5)),
    );
    expect(fields).toContainEqual(
      expect.objectContaining({
        read: true,
        write: false,
        options: expect.objectContaining({
          fieldEN: prefix + 'deadlineField',
          recordValue: deadline.id,
          visible: ['Leitung'],
        }),
      }),
    );
  }
  expect(current.fields).toEqual([first, second, third]);
  expect(withThree.fields.slice(0, 3)).toEqual(current.fields);
  expect(deadlineChoices(withThree)).toEqual([]);
  expect(
    [first, second, third].map((field) => build(withThree, field)),
  ).toEqual([[], [], []]);

  const names = withThree.fields.map((field) => field.name.toLowerCase());
  expect(new Set(names).size).toBe(withThree.fields.length);
  expect(names.every((name) => name.length <= 64)).toBe(true);
  expect(
    withThree.fields.every((field) => field.options!.fieldEN.length <= 64),
  ).toBe(true);
});

it('only offers readable, unprotected native date fields in a private table', () => {
  const first = date('Antwort');
  const eligible = date('Erinnerung');
  const current = table(
    first,
    eligible,
    date('Geschützt', { protected: true }),
    date('Archiviert', { archived: true }),
    date('Gesperrt', { read: false }),
    date('Ohne Wert', { options: { ...first.options!, recordValue: '' } }),
    date('Vertrieb', { options: { ...first.options!, visible: ['Vertrieb'] } }),
    date('Textfeld', { type: 'Text' }),
    date('Provisorisch', { id: 'temporary-id' }),
  );
  expect(deadlineChoices(append(current, build(current, first)))).toEqual([
    eligible,
  ]);
  expect(deadlineChoices({ ...current, restricted: 'Team' })).toEqual([]);
  expect(deadlineChoices({ ...current, kind: 'Andere Tabelle' })).toEqual([]);
  expect(build(current, date('Fremde Tabelle'))).toEqual([]);
});

it('rejects ambiguous bindings and duplicate native column IDs', () => {
  const first = date('Antwort');
  const second = date('Erinnerung');
  const other = date('Nachfrage');
  const current = table(first, second, other);
  const withOne = append(current, build(current, first));
  const secondFields = build(withOne, second);
  const binding = secondFields.find((field) =>
    field.options?.fieldEN.endsWith('.deadlineField'),
  )!;

  const badOptions = { ...binding.options!, recordValue: other.id };
  expect(
    deadlineChoices(append(withOne, [{ ...binding, options: badOptions }])),
  ).toEqual([]);
  expect(
    deadlineChoices(
      append(withOne, [binding, { ...binding, id: randomUUID() }]),
    ),
  ).toEqual([]);
  expect(deadlineChoices(table(first, { ...first, name: 'Doppelt' }))).toEqual(
    [],
  );
});

it('does not rebind a date when its metadata was archived or only partly retained', () => {
  const first = date('Antwort');
  const second = date('Erinnerung');
  const other = date('Nachfrage');
  const current = table(first, second, other);
  const withOne = append(current, build(current, first));
  const [partial] = build(withOne, second);
  const withPartial = append(withOne, [{ ...partial, archived: true }]);
  expect(deadlineChoices(withPartial)).toEqual([other]);
  expect(build(withPartial, second)).toEqual([]);
});

it('enforces schema capacity and returns no partial field package on collisions', () => {
  const first = date('Antwort');
  const current = table(first);
  const boundary = append(
    current,
    Array.from({ length: 104 }, (_, i) => date('Hilfsfeld ' + i)),
  );
  expect(build(boundary, first)).toHaveLength(15);
  expect(build(append(boundary, [date('Zusatzfeld')]), first)).toEqual([]);
  expect(build(append(current, [date('AKTENBEZUG · SUBJECT')]), first)).toEqual(
    [],
  );
  expect(
    caseColumns(
      profileId,
      current,
      first.id,
      input,
      randomUUID,
      () => 'Doppelt',
    ),
  ).toEqual([]);
  expect(
    caseColumns(
      profileId,
      current,
      first.id,
      input,
      () => first.id,
      (key) => key,
    ),
  ).toEqual([]);
});

it('projects only intact bindings and never borrows another date or pricing fields', async () => {
  const { projectCases } =
    await import('../../server/providers/crm/office-fall-profile.js');
  const { profileModel } =
    await import('../../server/providers/crm/office-profile.js');
  const first = date('Antwort'),
    second = date('Mahnung');
  const t = table(first, second);
  const once = append(t, build(t, first));
  const both = append(once, build(once, second));
  const read = (candidate: Table) =>
    projectCases(
      {
        profileId,
        role: 'Eigentümer',
        canReadTables: true,
        revision: 1,
        model: profileModel.parse({ tables: [candidate], receipts: [] }),
      },
      'user',
      { role: 'Eigentümer', prices: false, actions: 'Tabelle lesen, Anhänge' },
      Date.parse('2026-04-04'),
    )
      .map((r) => r.id)
      .sort();
  expect(read({ ...both, fields: [...both.fields].reverse() })).toEqual(
    [t.id, second.id].sort(),
  );
  const prefix = 'case.' + second.id + '.';
  const change = (key: string, recordValue: string) => ({
    ...both,
    fields: both.fields.map((f) =>
      f.options?.fieldEN === prefix + key
        ? { ...f, options: { ...f.options, recordValue } }
        : f,
    ),
  });
  expect(read(change('deadlineField', first.id))).toEqual([t.id]);
  expect(read(change('account', 'profile:' + randomUUID()))).toEqual([t.id]);
  expect(read(change('revoked', '1'))).toEqual([t.id]);
  for (const f of both.fields.filter(
    (f) => f.id === second.id || f.options?.fieldEN === prefix + 'source',
  )) {
    expect(
      read({
        ...both,
        fields: both.fields.map((x) => (x === f ? { ...x, read: false } : x)),
      }),
    ).toEqual([t.id]);
  }
  const extra = date('Unzulässig', { type: 'Text' });
  extra.options!.fieldEN = prefix + 'minor';
  expect(read(append(both, [extra]))).toEqual([t.id]);
});

it('P03 preserves explicit contacts and required document types on the exact secondary date only', async () => {
  const { projectCases } =
    await import('../../server/providers/crm/office-fall-profile.js');
  const { profileModel } =
    await import('../../server/providers/crm/office-profile.js');
  const a = date('Erste'),
    b = date('Zweite');
  const current = table(a, b);
  const first = append(current, build(current, a));
  const bind = (
    correspondent: string,
    required: string,
    participantRole = 'Vertretung',
  ) =>
    caseColumns(
      profileId,
      first,
      b.id,
      { ...input, correspondent, participantRole, required },
      randomUUID,
      (key) => key,
    );
  expect(bind('', 'Brief')).toEqual([]);
  expect(bind('post@example.test', 'Brief', 'A'.repeat(121))).toEqual([]);
  expect(bind('not-an-address', 'Brief')).toEqual([]);
  expect(bind('post@example.test', 'A||B')).toEqual([]);
  const mapped = append(first, bind('post@example.test', 'Brief | Antwort'));
  const rows = projectCases(
    {
      profileId,
      role: 'Eigentümer',
      canReadTables: true,
      revision: 1,
      model: profileModel.parse({ tables: [mapped], receipts: [] }),
    },
    'owner',
    { role: 'Eigentümer', prices: false, actions: 'Tabelle lesen, Anhänge' },
    Date.parse('2026-04-04'),
  );
  expect(
    rows.find((row) => row.id === current.id)?.correspondent,
  ).toBeUndefined();
  expect(rows.find((row) => row.id === b.id)).toMatchObject({
    correspondent: 'post@example.test',
    participantRole: 'Vertretung',
    required: ['Brief', 'Antwort'],
  });
});
