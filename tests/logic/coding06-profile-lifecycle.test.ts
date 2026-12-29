// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { profileModel } from '../../server/providers/crm/office-profile.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import {
  data,
  editorSession,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { provisionSyntheticSeller } from './acquisition-owner.js';

register();

const settingsPath = '/systemSettings/officeProfile';
const recordsPath = settingsPath + '/businessRecords';
const settings = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: '',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Leitung', 'Vertrieb'],
  legacy: false,
};

const field = (name: string, type = 'Text') => ({
  id: randomUUID(),
  name,
  type,
  read: true,
  write: true,
});
const table = (
  name: string,
  fields: z.infer<typeof profileModel>['tables'][number]['fields'],
) => ({
  id: randomUUID(),
  name,
  kind: 'Eigene Tabelle',
  fields,
});

it('protects formula inputs, original required values and archived identity collisions', async () => {
  const app = await startEditorTestApp();
  const outside = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Offline test'));
  try {
    const owner = await editorSession(app);
    await provisionSyntheticSeller(owner);
    const q = app.database.query();
    const profileId = randomUUID();
    let revision = 0;
    const submit = (change: unknown) =>
      mutate(owner, settingsPath, { profileId, revision, change });
    const commit = async (change: unknown) => {
      revision = z
        .object({ revision: z.int() })
        .parse(await data(await submit(change))).revision;
    };
    const activate = (
      tableId: string,
      fieldId: string,
      state: 'archived' | 'active',
    ) => ({
      action: 'fieldLifecycle',
      table: tableId,
      field: fieldId,
      state,
      confirm: true,
    });
    const area = (
      action: 'archiveTable' | 'restoreTable',
      tableId: string,
    ) => ({
      action,
      table: tableId,
      confirm: true,
    });
    const left = field('Packstücke', 'Ganzzahl');
    const right = field('Paletten', 'Ganzzahl');
    const total = {
      ...field('Summe', 'Formel'),
      write: false,
      options: {
        ...settings,
        formula: {
          version: 1 as const,
          operator: 'add' as const,
          left: left.id,
          right: right.id,
          result: 'decimal' as const,
          unit: 'piece' as const,
          precision: 0,
          rounding: 'halfAwayFromZero' as const,
        },
      },
    };
    const formulaTable = table('Berechnung', [left, right, total]);
    const required = {
      ...field('Zählnummer', 'Ganzzahl'),
      options: {
        ...settings,
        mandatory: true,
        initial: '17',
        recordValue: '17',
      },
    };
    const requiredTable = table('Pflichtbestand', [required]);
    const legacy = field('Archivvermerk');
    const archive = table('Altbereich', [legacy]);
    await commit({
      action: 'schema',
      tables: [formulaTable, requiredTable, archive],
    });

    expect(
      (await submit(activate(formulaTable.id, left.id, 'archived'))).status,
    ).toBe(409);
    await commit(activate(formulaTable.id, total.id, 'archived'));
    await commit(activate(formulaTable.id, left.id, 'archived'));
    expect(
      (await submit(activate(formulaTable.id, total.id, 'active'))).status,
    ).toBe(409);
    await commit(activate(formulaTable.id, left.id, 'active'));
    await commit(activate(formulaTable.id, total.id, 'active'));

    const save = async (name: string) =>
      z.object({ id: z.uuid() }).parse(
        await data(
          await mutate(owner, recordsPath, {
            profileId,
            tableId: requiredTable.id,
            schemaRevision: revision,
            revision: 0,
            name,
            values: {},
          }),
        ),
      ).id;
    const original = await save('Originalbestand');
    await commit(activate(requiredTable.id, required.id, 'archived'));
    const later = await save('Später hinzugefügt');
    expect(
      (await submit(activate(requiredTable.id, required.id, 'active'))).status,
    ).toBe(409);
    const stored = await q
      .selectFrom('officeBusinessRecords')
      .select(['id', 'values'])
      .where('id', 'in', [original, later])
      .execute();
    expect(jsonValue(stored.find(({ id }) => id === original)?.values)).toEqual(
      { [required.id]: '17' },
    );
    expect(jsonValue(stored.find(({ id }) => id === later)?.values)).toEqual(
      {},
    );

    const nativeModel = async () =>
      profileModel.parse(
        jsonValue(
          (
            await q
              .selectFrom('officeProfileData')
              .select('model')
              .where('profileId', '=', profileId)
              .executeTakeFirstOrThrow()
          ).model,
        ),
      );
    const nativeView = async () =>
      z
        .object({ model: z.object({ tables: profileModel.shape.tables }) })
        .parse(
          await data(
            await owner.fetch(settingsPath + '?profileId=' + profileId),
          ),
        ).model;
    // An older schema archive has no trustworthy record of write access.
    const former = await nativeView();
    await commit({
      action: 'schema',
      tables: former.tables.map((candidate) =>
        candidate.id === archive.id
          ? {
              ...candidate,
              fields: [{ ...legacy, archived: true, write: false }],
            }
          : candidate,
      ),
    });
    await commit(activate(archive.id, legacy.id, 'active'));
    expect(
      (await nativeModel()).tables.find(({ id }) => id === archive.id)
        ?.fields[0],
    ).toMatchObject({ archived: false, write: false, id: legacy.id });
    await commit(activate(archive.id, legacy.id, 'archived'));
    await commit(area('archiveTable', archive.id));
    const replacement = table('Altbereich', [field('Neuer Vermerk')]);
    await commit({
      action: 'schema',
      tables: [...(await nativeView()).tables, replacement],
    });
    expect((await submit(area('restoreTable', archive.id))).status).toBe(409);
    const final = await nativeModel();
    expect(final.archivedTables?.map(({ id }) => id)).toEqual([archive.id]);
    expect(final.tables.find(({ name }) => name === archive.name)?.id).toBe(
      replacement.id,
    );
    expect(outside).not.toHaveBeenCalled();
  } finally {
    outside.mockRestore();
    await app.close();
  }
}, 60_000);
