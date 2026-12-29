// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createUserPreferencesService } from '@nocobase/app-plugin-users/server';
import { executeIdempotentMutation } from '@nocobase/app-server/router';
import { createDatabaseManager, type DatabaseManager } from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import { previewJournal } from '../../server/providers/crm/office-preview-journal.js';
import { jsonValue } from '../../server/providers/crm/values.js';

register();

const prior = '202612250003_office_field_labels';
const candidate = '202612260022_office_preference_usage';
const sources = [
  {
    packageName: 'crm',
    directory: resolve('database/main/migrations'),
  },
  ...['authentication', 'users'].map((plugin) => ({
    packageName: '@nocobase/app-plugin-' + plugin,
    directory: resolve(
      'node_modules/@nocobase/app-plugin-' +
        plugin +
        '/dist/database/migrations',
    ),
  })),
];
const ownerId = 'synthetic-office-owner';
const profileId = '80f316ee-8b10-4b9c-9f8c-bb11d9553147';
const existing = {
  key: 'office.r14.personal',
  value: { Sprache: 'Deutsch', Farbschema: 'Hell' },
};
const added = {
  key: 'office.r14.' + profileId + '.4.0',
  value: { Aufgabe: 'Synthetic preference created after upgrade' },
};
const operation = {
  before: Date.now() + '.' + randomUUID(),
  after: Date.now() + '.' + randomUUID(),
};
const journal = previewJournal.parse({
  account: ownerId,
  revision: '1',
  answers: {},
  rules: {},
  questions: [],
  results: [{ key: 'old-entry', view: 1, summary: 'Synthetic prior entry' }],
  pending: [],
  work: {
    visit: 'Geplant',
    report: '',
    switched: false,
    merged: false,
    archived: false,
  },
});
const updatedJournal = previewJournal.parse({
  ...journal,
  revision: '2',
  results: [
    ...journal.results,
    { key: 'new-entry', view: 2, summary: 'Synthetic entry after upgrade' },
  ],
});
const usage = {
  id: 'a'.repeat(64),
  ownerDigest: 'b'.repeat(64),
  scopeDigest: 'c'.repeat(64),
  notificationId: null,
};

// Use the native preference and idempotency stores from the old contract.
// The journal payload is synthetic and uses the existing profile schema.
function fixtureWrite(
  db: DatabaseManager,
  input: typeof existing | typeof added,
  key: string,
  executeWrite: () => void,
) {
  const preferences = createUserPreferencesService({ database: db });
  return executeIdempotentMutation({
    key,
    principal: ownerId,
    operation: 'officePreferences.write',
    connection: db.connection(),
    input,
    authorize: () => undefined,
    authorizeReplay: () => undefined,
    execute: async (transaction) => {
      executeWrite();
      await preferences.set(ownerId, input.key, input.value, transaction);
      const q = transaction.query;
      if (input.key === existing.key) {
        await q
          .insertInto('officeProfileData')
          .values({
            ownerId,
            profileId,
            revision: 1,
            model: JSON.stringify({
              tables: [],
              receipts: [],
              preview: journal,
            }),
          })
          .execute();
      } else {
        await q
          .updateTable('officeProfileData')
          .set({
            revision: 2,
            model: JSON.stringify({
              tables: [],
              receipts: [],
              preview: updatedJournal,
            }),
          })
          .where('ownerId', '=', ownerId)
          .where('profileId', '=', profileId)
          .execute();
      }
      return { key: input.key, saved: true };
    },
  });
}

async function readExistingContract(db: DatabaseManager) {
  const q = db.query();
  const profile = await q
    .selectFrom('officeProfileData')
    .select(['revision', 'model'])
    .where('ownerId', '=', ownerId)
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  const model = jsonValue(profile.model) as { preview: unknown };
  return {
    settings: await createUserPreferencesService({ database: db }).list(
      ownerId,
    ),
    journal: previewJournal.parse(model.preview),
    revision: profile.revision,
    receipts: await q
      .selectFrom('mutationReceipts')
      .selectAll()
      .orderBy('id')
      .execute(),
  };
}

it('keeps preferences, journal entries and receipts on the same SQLite installation across the preference usage upgrade and compatible return', async () => {
  const folder = await mkdtemp(
    join(tmpdir(), 'office-preference-usage-upgrade-'),
  );
  const filename = join(folder, 'crm.sqlite');
  async function start<T>(
    revision: string,
    run: (
      db: DatabaseManager,
      migrations: { executed: string[]; warnings: readonly unknown[] },
      history: string[],
    ) => Promise<T>,
  ) {
    const db = createDatabaseManager({
      default: 'main',
      connections: { main: sqlite({ filename }) },
    });
    try {
      await db.connect();
      const migrator = db.createMigrator({
        sources,
        onChecksumMismatch: 'error',
        onMissingSource: 'error',
      });
      const migrations = await migrator.upTo(revision);
      const history = (await migrator.history()).map(({ name }) => name);
      return await run(db, migrations, history);
    } finally {
      await db.destroy();
    }
  }

  try {
    const baseline = await start(prior, async (db, migrations, history) => {
      expect(migrations.executed).toContain(prior);
      expect(history).not.toContain(candidate);
      expect(migrations.warnings).toEqual([]);
      const createdAt = new Date();
      await db
        .query()
        .insertInto('user')
        .values({
          id: ownerId,
          name: 'Synthetic Office owner',
          email: 'office-upgrade-owner@example.test',
          createdAt,
          updatedAt: createdAt,
        })
        .execute();
      expect(
        await fixtureWrite(db, existing, operation.before, () => undefined),
      ).toEqual({ data: { key: existing.key, saved: true }, replayed: false });
      const state = await readExistingContract(db);
      expect(state.settings).toEqual({ [existing.key]: existing.value });
      expect(state.journal).toEqual(journal);
      expect(state.receipts).toHaveLength(1);
      return { state, history };
    });
    const file = await stat(filename);

    const migrated = await start(candidate, async (db, migrations, history) => {
      expect(migrations.executed).toEqual([candidate]);
      expect(migrations.warnings).toEqual([]);
      expect(history).toEqual([...baseline.history, candidate]);
      expect(await readExistingContract(db)).toEqual(baseline.state);
      expect(
        await fixtureWrite(db, added, operation.after, () => undefined),
      ).toEqual({ data: { key: added.key, saved: true }, replayed: false });
      await db
        .query()
        .insertInto('officePreferenceUsage')
        .values(usage)
        .execute();
      const state = await readExistingContract(db);
      expect(state.settings).toEqual({
        ...baseline.state.settings,
        [added.key]: added.value,
      });
      expect(state.journal).toEqual(updatedJournal);
      expect(state.revision).toBe(2);
      expect(state.receipts).toHaveLength(2);
      expect(state.receipts).toContainEqual(baseline.state.receipts[0]);
      return { state, history };
    });

    // A compatible return retains the additive migration source and schema.
    // The readers and receipt replay use only the pre-upgrade data contract.
    let expected = migrated.state;
    async function compatibleStart(save: boolean) {
      await start(candidate, async (db, migrations, history) => {
        expect(migrations.executed).toEqual([]);
        expect(migrations.warnings).toEqual([]);
        expect(history).toEqual(migrated.history);
        expect(await readExistingContract(db)).toEqual(expected);
        expect(
          await fixtureWrite(db, added, operation.after, () => {
            throw new Error(
              'The saved operation must be replayed without writing',
            );
          }),
        ).toEqual({ data: { key: added.key, saved: true }, replayed: true });
        expect(await readExistingContract(db)).toEqual(expected);
        expect(
          await db
            .query()
            .selectFrom('officePreferenceUsage')
            .selectAll()
            .execute(),
        ).toEqual([usage]);
        if (save) {
          const key = 'office.r14.' + profileId + '.3.0';
          const value = { Sprache: 'Englisch' };
          await createUserPreferencesService({ database: db }).set(
            ownerId,
            key,
            value,
          );
          expected = {
            ...expected,
            settings: { ...expected.settings, [key]: value },
          };
          expect(await readExistingContract(db)).toEqual(expected);
        }
        const reopened = await stat(filename);
        expect([reopened.dev, reopened.ino]).toEqual([file.dev, file.ino]);
      });
    }
    await compatibleStart(true);
    await compatibleStart(false);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
