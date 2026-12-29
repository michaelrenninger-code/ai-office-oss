import bindingSchema from '../../database/main/migrations/202612260023_office_profile_bindings.js';
import {
  createDatabaseManager,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { mappingOptions } from '../../client/pages/settings/office-mapping-options.js';
import versions from '../../database/main/migrations/202612180001_office_flow_versions.js';
import profiles from '../../database/main/migrations/202612180003_office_profile_data.js';
import states from '../../database/main/migrations/202612180006_office_flow_states.js';
import ledger from '../../database/main/migrations/202612190812_office_editor_ledger.js';
import type { Actor } from '../../server/providers/crm/authorization.js';
import { auditDependencies } from '../../server/providers/crm/office-dependency-catalog.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';

const input = {
  id: randomUUID(),
  name: 'Eingang',
  type: 'Text',
  read: true,
  write: true,
};
const output = { ...input, id: randomUUID(), name: 'Ziel' };
const inputTable = {
  id: randomUUID(),
  name: 'Quelle',
  kind: 'Tabelle',
  fields: [input],
};
const outputTable = {
  id: randomUUID(),
  name: 'Ergebnis',
  kind: 'Tabelle',
  fields: [output],
};
const original = {
  source: 'Quelle.Eingang',
  sourceBinding: { table: inputTable.id, field: input.id, type: input.type },
  table: outputTable.name,
  field: output.name,
  binding: { table: outputTable.id, field: output.id, type: output.type },
};

it('keeps form choices bound to IDs and requires an explicit new choice after a type change', () => {
  const renamed = {
    ...inputTable,
    name: 'Neue Quelle',
    fields: [{ ...input, name: 'Neuer Eingang' }],
  };
  const renamedTarget = {
    ...outputTable,
    name: 'Neue Ergebnisse',
    fields: [{ ...output, name: 'Neues Ziel' }],
  };
  const menu = mappingOptions([], [renamed, renamedTarget], false);
  expect(menu.choice('source', original)).toMatchObject({
    value: 'Neue Quelle.Neuer Eingang',
    ref: original.sourceBinding,
  });
  expect(menu.choice('field', original)).toMatchObject({
    value: 'Neues Ziel',
    ref: original.binding,
  });
  const revised = {
    ...renamed,
    fields: [{ ...renamed.fields[0], type: 'Datum' }],
  };
  const changed = mappingOptions([], [revised, renamedTarget], false);
  expect(changed.bindingState('source', original)).toEqual({
    status: 'typeChanged',
    label: 'Neue Quelle.Neuer Eingang',
  });
  expect(changed.choice('source', original)).toBeUndefined();
  const id = 'profile:' + inputTable.id + ':' + input.id;
  expect(changed.change('source', id, original)).toEqual({
    source: 'Neue Quelle.Neuer Eingang',
    sourceBinding: { ...original.sourceBinding, type: 'Datum' },
  });
  expect(original.sourceBinding.type).toBe('Text');
});

it('never selects or discloses a restricted, replaced, or read-only target by its stale label', () => {
  const replacement = { ...input, id: randomUUID() };
  const restricted = {
    ...inputTable,
    fields: [{ ...input, read: false }, replacement],
  };
  const readOnly = {
    ...outputTable,
    fields: [{ ...output, write: false }],
  };
  const menu = mappingOptions([], [restricted, readOnly], false);
  expect(menu.bindingState('source', original)).toEqual({
    status: 'unavailable',
  });
  expect(menu.bindingState('field', original)).toEqual({
    status: 'unavailable',
  });
  expect(menu.choice('source', original)).toBeUndefined();
  expect(menu.options('source', original)).toEqual([
    expect.objectContaining({
      ref: { ...original.sourceBinding, field: replacement.id },
    }),
    expect.objectContaining({ ref: original.binding }),
  ]);
  expect(menu.options('field', original)).toEqual([]);
});

it('reviews the same field and upstream writer after rename, but blocks type changes, removal and grant withdrawal', async () => {
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  await db.connect();
  try {
    const builder = db.builder();
    for (const migration of [bindingSchema, profiles, versions, states, ledger])
      await migration.up({ builder } as never);
    await builder.createCollection('userPreferences', (table) => {
      for (const field of ['id', 'userId', 'key', 'value'])
        table.string(field, { length: 1024 });
    });
    const q = db.query();
    const actor = {
      id: 'tester',
      capabilities: { 'settings.manage': true },
    } as Actor;
    const profileId = randomUUID();
    const flowId = randomUUID();
    const upstream = randomUUID();
    const draft = flowDefinition.parse({
      profileId,
      profileName: 'Prüfprofil',
      name: 'Abgleich',
      instructions: 'Wert zuordnen',
      goals: ['O2'],
      kind: 'automation',
      event: '',
      start: 'manual',
      mapping: [original],
      sourceSettings: {
        akLabel: '',
        akView: '4',
        akChat: false,
        origin: 'Tabelle',
        view: 'Auswahl',
        secondary: false,
        depth: 1,
        readTables: ['profile:' + inputTable.id],
        parts: [],
        before: '',
        after: '',
        time: '09:00',
        repeat: 'Einmalig',
        wait: 1,
        logic: 'Alle',
        conditions: [],
        filter: '',
        except: '',
      },
    });
    const rights = (actions: string) =>
      JSON.stringify({
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': actions,
      });
    const actions = 'Tabelle lesen, Tabelle ändern, Freigeben';
    await q
      .insertInto('userPreferences')
      .values({
        id: 'rights',
        userId: actor.id,
        key: 'office.r14.' + profileId + '.5.0',
        value: rights(actions),
      })
      .execute();
    const model = (table: typeof inputTable) =>
      JSON.stringify({
        tables: [table, outputTable],
        receipts: [],
      });
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: actor.id,
        profileId,
        revision: 1,
        model: model(inputTable),
      })
      .execute();
    const audit = () => auditDependencies(q, actor, flowId, draft, []);
    expect(await audit()).toMatchObject({
      current: true,
      references: [
        { kind: 'readTable', index: 0, label: 'Quelle', status: 'current' },
        {
          kind: 'source',
          index: 0,
          label: 'Quelle.Eingang',
          status: 'current',
        },
        { kind: 'target', index: 0, label: 'Ergebnis.Ziel', status: 'current' },
      ],
    });
    await q
      .insertInto('officeFlowVersions')
      .values({
        id: randomUUID(),
        ownerId: actor.id,
        flowId: upstream,
        revision: 1,
        savedAt: '1',
        definition: JSON.stringify({
          ...draft,
          sourceSettings: undefined,
          mapping: [
            {
              ...original,
              table: inputTable.name,
              field: input.name,
              binding: original.sourceBinding,
            },
          ],
        }),
      })
      .execute();
    await q
      .insertInto('officeFlowStates')
      .values({
        ownerId: actor.id,
        flowId: upstream,
        revision: 1,
        sequence: 1,
        state: 'active',
        changedAt: '1',
      })
      .execute();
    const replace = (revision: number, table: typeof inputTable) =>
      q
        .updateTable('officeProfileData')
        .where('ownerId', '=', actor.id)
        .where('profileId', '=', profileId)
        .set({ revision, model: model(table) })
        .execute();
    const fieldAudit = () =>
      auditDependencies(
        q,
        actor,
        flowId,
        {
          ...draft,
          sourceSettings: undefined,
        },
        [],
      );
    const updated = {
      ...inputTable,
      name: 'Eingänge',
      fields: [{ ...input, name: 'Wunsch' }],
    };
    await replace(2, updated);
    expect((await audit()).references).toEqual(
      expect.arrayContaining([
        {
          flowId,
          kind: 'readTable',
          index: 0,
          status: 'current',
          label: 'Eingänge',
        },
        {
          flowId: upstream,
          kind: 'target',
          index: 0,
          status: 'current',
          label: 'Eingänge.Wunsch',
        },
      ]),
    );
    await replace(3, {
      ...updated,
      fields: [{ ...updated.fields[0], type: 'Datum' }],
    });
    expect(await fieldAudit()).toMatchObject({
      current: false,
      references: expect.arrayContaining([
        {
          flowId,
          kind: 'source',
          index: 0,
          status: 'typeChanged',
          label: 'Eingänge.Wunsch',
        },
        {
          flowId: upstream,
          kind: 'target',
          index: 0,
          status: 'typeChanged',
          label: 'Eingänge.Wunsch',
        },
      ]),
    });
    const replacement = { ...updated.fields[0], id: randomUUID() };
    await replace(4, { ...updated, fields: [replacement] });
    expect(await fieldAudit()).toMatchObject({
      current: false,
      references: expect.arrayContaining([
        { flowId, kind: 'source', index: 0, status: 'unavailable' },
        { flowId: upstream, kind: 'target', index: 0, status: 'unavailable' },
      ]),
    });
    const hidden = {
      ...updated.fields[0],
      name: 'Nur Leitung',
      options: {
        fieldEN: '',
        choices: '',
        currency: '',
        relation: '',
        mandatory: false,
        initial: '',
        recordValue: 'geschützter Wert',
        visible: ['Leitung'],
        legacy: false,
      },
    };
    await replace(5, { ...updated, fields: [hidden, replacement] });
    const denied = await audit();
    expect(denied.current).toBe(false);
    expect(
      denied.references.find(
        (entry) => entry.flowId === flowId && entry.kind === 'source',
      ),
    ).toEqual({ flowId, kind: 'source', index: 0, status: 'unavailable' });
    expect(JSON.stringify(denied)).not.toContain('geschützter Wert');
    await q
      .updateTable('userPreferences')
      .where('id', '=', 'rights')
      .set({ value: rights('Freigeben') })
      .execute();
    const revoked = await audit();
    expect(revoked.current).toBe(false);
    expect(
      revoked.references.every(
        (reference) => reference.status === 'unavailable' && !reference.label,
      ),
    ).toBe(true);
    await q
      .updateTable('userPreferences')
      .where('id', '=', 'rights')
      .set({ value: rights(actions) })
      .execute();
    await replace(6, { ...updated, id: randomUUID(), fields: [replacement] });
    const removed = await audit();
    expect(removed.current).toBe(false);
    expect(
      removed.references.find((entry) => entry.kind === 'readTable'),
    ).toEqual({
      flowId,
      kind: 'readTable',
      index: 0,
      status: 'unavailable',
    });
  } finally {
    await db.destroy();
  }
});
