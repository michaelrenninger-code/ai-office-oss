// @vitest-environment node
import { databaseManagerToken } from '@nocobase/db';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { register } from 'tsx/esm/api';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  startEditorTestApp,
  editorSession,
  mutate,
} from '../playwright/office-editor-lifecycle-api.js';
register();

const field = (name: string) => ({
  id: randomUUID(),
  name,
  type: 'Text',
  read: true,
  write: true,
});
const table = (name: string) => ({
  id: randomUUID(),
  name,
  kind: 'Eigene Tabelle',
  fields: [field('Beleg')],
});
const path = '/systemSettings/officeProfile';
it('D15.06 protects a shared last slot across separate profile revisions and never reserves on preview', async () => {
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const read = async (id: string) => {
      const response = await session.fetch(path + '?profileId=' + id);
      expect(response.status).toBe(200);
      return (await response.json()).data;
    };
    const submit = (
      profileId: string,
      revision: number,
      tables: ReturnType<typeof table>[],
    ) =>
      mutate(session, path, {
        profileId,
        revision,
        change: { action: 'schema', tables },
      });
    const a = randomUUID(),
      b = randomUUID();
    const shared = {
      ...table('Anträge'),
      fields: Array.from({ length: 119 }, (_, i) => field('Feld ' + (i + 1))),
    };
    for (const profile of [a, b])
      expect((await submit(profile, 0, [shared])).status).toBe(200);
    const initial = await read(a);
    expect(initial.capacity.tables).toMatchObject({
      occupied: 1,
      reserved: 0,
      free: 79,
    });
    expect(initial.capacity.fields).toMatchObject([
      { id: shared.id, occupied: 119, notice: 'critical', free: 1 },
    ]);
    const proposals = [a, b].map((id, i) => ({
      id,
      next: { ...shared, fields: [...shared.fields, field('Antrag ' + i)] },
    }));
    for (const { id, next } of proposals)
      expect(
        (
          await mutate(session, path + '/probe', {
            profileId: id,
            revision: 1,
            tables: [next],
          })
        ).status,
      ).toBe(200);
    expect((await read(b)).capacity.fields[0].free).toBe(1);
    const results = await Promise.all(
      proposals.map(({ id, next }) => submit(id, 1, [next])),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    for (const [i, { id, next }] of proposals.entries()) {
      const saved = await read(id);
      const won = results[i].ok;
      expect(saved.revision).toBe(won ? 2 : 1);
      expect(saved.model.tables[0].fields).toEqual(
        won ? next.fields : shared.fields,
      );
      expect(saved.capacity.fields[0]).toMatchObject({
        occupied: 120,
        free: 0,
        reserved: 0,
      });
      if (!won) expect((await submit(id, 1, [next])).status).toBe(409);
    }
    const q = app.application.container.resolve(databaseManagerToken).query();
    const previous = randomUUID();
    const overflow = {
      ...table('Überbestand'),
      fields: Array.from({ length: 121 }, (_, i) => field('Spalte ' + (i + 1))),
    };
    const retired = table('Archiviert');
    await q
      .insertInto('officeProfileData')
      .values({
        ownerId: session.user.id,
        profileId: previous,
        revision: 1,
        model: JSON.stringify({
          tables: [overflow],
          archivedTables: [retired],
          receipts: [],
        }),
      })
      .execute();
    expect((await read(previous)).capacity.tables.occupied).toBe(3);
    expect((await submit(randomUUID(), 0, [retired])).status).toBe(409);
    expect(
      (
        await mutate(session, path, {
          profileId: previous,
          revision: 1,
          change: {
            action: 'reviseColumn',
            table: overflow.id,
            field: overflow.fields[0].id,
            name: 'Korrigiert',
          },
        })
      ).status,
    ).toBe(200);
    const corrected = await read(previous);
    expect(corrected.model.tables[0].fields).toHaveLength(121);
    expect(corrected.model.tables[0].fields[0].name).toBe('Korrigiert');
    const fill = Array.from({ length: 77 }, (_, i) => table('Bereich ' + i));
    expect((await submit(randomUUID(), 0, fill)).status).toBe(200);
    expect((await read(previous)).capacity.tables.free).toBe(0);
    expect((await submit(randomUUID(), 0, [table('Überlauf')])).status).toBe(
      409,
    );
    expect(
      (
        await mutate(session, '/systemSettings/officeDirectory', {
          action: 'new',
          blank: true,
          name: 'Keine Umgehung',
          kind: 3,
          private: true,
        })
      ).status,
    ).toBe(409);
    // A personal area and a mandate have independent totals. Another
    // operator's draft consumes a slot without exposing their inventory.
    const scope = 'd'.repeat(64);
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'scope',
        label: 'Synthetisch',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();
    const bound = async (
      ownerId: string,
      personalOnly: boolean,
      tables: ReturnType<typeof table>[],
      draft = false,
    ) => {
      const id = randomUUID();
      await q
        .insertInto('officeProfileBindings')
        .values({
          id,
          scope,
          ownerId,
          revision: 1,
          config: JSON.stringify({
            id,
            scope,
            draft,
            ...(personalOnly && { personalOnly: true }),
          }),
        })
        .execute();
      await q
        .insertInto('officeProfileData')
        .values({
          ownerId,
          profileId: id,
          revision: 1,
          model: JSON.stringify({ tables, receipts: [] }),
        })
        .execute();
      return id;
    };
    const separate = await bound(session.user.id, false, []);
    const privateId = await bound(session.user.id, true, []);
    expect((await submit(privateId, 1, [table('Privat')])).status).toBe(409);
    expect((await submit(separate, 1, [table('Mandat')])).status).toBe(200);
    expect((await read(separate)).capacity.tables.occupied).toBe(1);
    const foreign = randomUUID();
    await bound(
      foreign,
      false,
      Array.from({ length: 79 }, (_, i) => table('Fremd ' + i)),
      true,
    );
    expect((await read(separate)).capacity).toBeUndefined();
    const persisted = await read(separate);
    expect(
      (await submit(separate, 2, [...persisted.model.tables, table('Zusatz')]))
        .status,
    ).toBe(409);
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(a), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Tabelle lesen',
      });
    expect((await read(a)).capacity).toBeUndefined();
    expect((await read(b)).capacity).toBeUndefined();
  } finally {
    await app.close();
  }
}, 30000);
