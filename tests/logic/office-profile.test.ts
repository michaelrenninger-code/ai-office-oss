// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  orderProof,
  profileTables,
  tablesInput,
  profileChange,
} from '../../server/providers/crm/office-profile.js';
function fixture() {
  const profileId = randomUUID();
  const fields = ['Wunsch', 'Bestätigung'].map((name, i) => ({
    name,
    id: randomUUID(),
    type: 'Datum',
    read: true,
    write: i === 0,
    protected: i === 1,
  }));
  const table = {
    name: 'Bestellpositionen',
    id: randomUUID(),
    kind: 'Erweitert',
    fields,
  };
  return {
    profileId,
    table,
    model: { tables: [table], receipts: [], sample: 'north' as const },
  };
}
it('resolves a sample target only for the selected order profile', () => {
  const { model, profileId, table } = fixture();
  expect(orderProof(profileId, model)).toMatchObject({
    kind: 'proposal',
    target: { tableId: table.id, fieldId: table.fields[0].id, rowId: 'L-02' },
    original: { profileId, messageId: 'M-82' },
  });
  expect(
    orderProof(profileId, { ...model, sample: 'private' }),
  ).toBeUndefined();
  expect(
    orderProof(profileId, { ...model, sample: undefined }),
  ).toBeUndefined();
});
it('excludes protected, archived and hidden fields from writable targets', () => {
  const { model, profileId, table } = fixture();
  table.fields[1].write = true;
  expect(profileTables(model)[0].update).toEqual(['Wunsch']);
  table.fields[0].read = false;
  expect(profileTables(model)[0].update).toEqual([]);
  expect(orderProof(profileId, model)).toBeUndefined();
  table.fields[0].read = true;
  Object.assign(table.fields[0], { archived: true });
  expect(profileTables(model)[0].read).toEqual(['Bestätigung']);
  expect(orderProof(profileId, model)).toBeUndefined();
});
it('rejects duplicate IDs, duplicate names, orphan links and invalid identifiers', () => {
  const { table } = fixture();
  expect(tablesInput.safeParse([table]).success).toBe(true);
  for (const other of [
    { ...table, name: 'Andere' },
    { ...fixture().table, name: 'BESTELLPOSITIONEN' },
    {
      ...fixture().table,
      name: 'Andere',
      parent: table.id,
      remote: randomUUID(),
    },
    { ...fixture().table, name: 'Andere.Tabelle' },
  ])
    expect(tablesInput.safeParse([table, other]).success).toBe(false);
});
it('rejects forged confirmation payloads and changes to other positions', () => {
  const { table, profileId } = fixture();
  const change = {
    action: 'confirm',
    message: 'M-82',
    row: 'L-02',
    value: '2027-01-12',
    field: table.fields[0].id,
  };
  const input = { profileId, revision: 1, change };
  expect(profileChange.safeParse(input).success).toBe(true);
  for (const patch of [
    { row: 'L-01' },
    { message: 'M-83' },
    { value: '2027-01-13' },
    { confirmed: true },
  ])
    expect(
      profileChange.safeParse({ ...input, change: { ...change, ...patch } })
        .success,
    ).toBe(false);
});

it('protects linked keys and rejects unreadable or ambiguous references', () => {
  const { table } = fixture();
  const linked = { ...fixture().table, name: 'Positionen' };
  const child = {
    ...linked,
    key: [linked.fields[0].id],
    join: linked.fields[0].id,
    parent: table.id,
    remote: table.fields[0].id,
    link: '1 : 1',
    conflict: 'Anhalten',
  };
  const accepts = (patch: Record<string, unknown>) =>
    tablesInput.safeParse([table, { ...child, ...patch }]).success;
  expect(accepts({})).toBe(true);
  for (const patch of [
    { key: [child.join, child.join] },
    { key: [child.remote] },
    { join: child.remote },
    { remote: child.join },
    { link: '1:0' },
    { conflict: 'Überschreiben' },
    { fields: child.fields.map((f) => ({ ...f, read: false, write: false })) },
    { fields: child.fields.map((f) => ({ ...f, type: 'Formel' })) },
  ])
    expect(accepts(patch)).toBe(false);
  Object.assign(table.fields[0], { read: false, write: false });
  expect(accepts({})).toBe(false);
});
it('T68 rejects a formerly valid synthetic suggestion after read access or field protection changes', async () => {
  const { previewCases } =
    await import('../../server/providers/crm/office-preview.js');
  const { flowDefinition } =
    await import('../../server/providers/crm/office-flows.js');
  const { model, profileId, table } = fixture();
  const draft = flowDefinition.parse({
    kind: 'workflow',
    profileId,
    profileName: 'Muster',
    start: 'manual',
    event: '',
    goals: ['O2', 'O5'],
    name: 'Prüfung',
    instructions: 'Wunsch prüfen',
    mapping: [
      {
        source: 'Musterbeleg A-9.Wunschposition 02',
        table: table.name,
        field: 'Wunsch',
        binding: { table: table.id, field: table.fields[0].id, type: 'Datum' },
      },
    ],
  });
  const check = () =>
    previewCases(
      draft,
      profileTables(model, profileId),
      undefined,
      orderProof(profileId, model),
    );
  expect(check().ok).toBe(true);
  expect(previewCases(draft, profileTables(model, profileId)).ok).toBe(false);
  table.fields[0].protected = true;
  expect(check().ok).toBe(false);
  table.fields[0].protected = false;
  table.fields[0].read = false;
  expect(check().ok).toBe(false);
  table.fields[0].read = true;
  expect(check().ok).toBe(true);
});
