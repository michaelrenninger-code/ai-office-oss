// @vitest-environment node
import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  updateProfile,
  profileChange,
} from '../../server/providers/crm/office-profile.js';

it('confirmation: current grants, protected date, one revision-bound receipt', async () => {
  const profileId = randomUUID(),
    field = randomUUID(),
    tableId = randomUUID();
  const input = profileChange.parse({
    profileId,
    revision: 1,
    change: {
      action: 'confirm',
      message: 'M-82',
      row: 'L-02',
      field,
      value: '2027-01-12',
    },
  });
  const model = {
    sample: 'north',
    tables: [
      {
        id: tableId,
        name: 'Bestellpositionen',
        kind: 'Erweitert',
        fields: [
          { id: field, name: 'Wunsch', type: 'Datum', read: true, write: true },
          {
            id: randomUUID(),
            name: 'Bestätigung',
            type: 'Datum',
            read: true,
            write: false,
            protected: true,
          },
        ],
      },
    ],
    receipts: [],
  };
  let state = { revision: 1, model: JSON.stringify(model) };
  const rights = {
    'Rolle der Testperson': 'Eigentümer',
    'Aktionen je Profil': 'Tabelle lesen, Anhänge, Mailtext, Tabelle ändern',
  };
  let revokeBeforeUpdate = false;
  const db = {
    query: () => ({
      selectFrom(table: string) {
        return {
          select() {
            return this;
          },
          where() {
            return this;
          },
          async execute() {
            expect(table).toBe('officeProfileBindings');
            return [];
          },
          async executeTakeFirst() {
            return table === 'officeProfileData'
              ? state
              : { value: JSON.stringify(rights) };
          },
        };
      },
      updateTable() {
        return {
          set(next: typeof state) {
            let guarded = false;
            return {
              where(condition: unknown) {
                if (typeof condition === 'function') guarded = true;
                return this;
              },
              async execute() {
                if (revokeBeforeUpdate) {
                  rights['Aktionen je Profil'] =
                    'Tabelle lesen, Anhänge, Mailtext, Tabelle ändern';
                  if (guarded) return { updatedCount: 0 };
                }
                state = next;
                return { updatedCount: 1 };
              },
            };
          },
        };
      },
    }),
  } as unknown as Parameters<typeof updateProfile>[0];
  const actor = {
    id: 'u',
    capabilities: { 'settings.manage': true },
  } as unknown as Parameters<typeof updateProfile>[1];
  await expect(updateProfile(db, actor, input)).rejects.toThrow();
  expect(state.revision).toBe(1);
  rights['Aktionen je Profil'] += ', Freigeben';
  revokeBeforeUpdate = true;
  await expect(updateProfile(db, actor, input)).rejects.toMatchObject({
    status: 403,
  });
  expect(state).toEqual({ revision: 1, model: JSON.stringify(model) });
  revokeBeforeUpdate = false;
  rights['Aktionen je Profil'] += ', Freigeben';
  const result = await updateProfile(db, actor, input);
  expect(result.model.receipts).toMatchObject([
    {
      field,
      row: 'L-02',
      value: '2027-01-12',
      change: { tableId, revision: 2, orderId: 'O-88', before: null },
    },
  ]);
  expect(result.model.tables).toEqual(model.tables);
  await expect(updateProfile(db, actor, input)).rejects.toThrow();
  await expect(
    updateProfile(db, actor, { ...input, revision: 2 }),
  ).rejects.toThrow();
  expect(state.revision).toBe(2);
});
import {
  profileTables,
  tablesInput,
} from '../../server/providers/crm/office-profile.js';
it('schema: inaccessible ancestor hides child and cyclic parent map fails', () => {
  const make = (name: string) => ({
    id: randomUUID(),
    name,
    kind: 'Eigene Tabelle',
    fields: [
      { id: randomUUID(), name: 'ID', type: 'Text', read: true, write: false },
    ],
  });
  const parent = { ...make('Werk'), restricted: 'Team' as const };
  const child = {
    ...make('Position'),
    parent: parent.id,
    remote: parent.fields[0].id,
  };
  const data = { tables: [parent, child], receipts: [] };
  expect(tablesInput.safeParse(data.tables).success).toBe(true);
  expect(profileTables(data, undefined, 'Leser')).toEqual([]);
  expect(profileTables(data, undefined, 'Team')).toHaveLength(2);
  expect(
    tablesInput.safeParse([
      { ...parent, parent: child.id, remote: child.fields[0].id },
      child,
    ]).success,
  ).toBe(false);
});
