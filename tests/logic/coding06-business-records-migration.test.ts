import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  createTestDatabase,
  describeMigration,
  expectCollection,
} from '@nocobase/app-testing/server';
import { createMigrator } from '@nocobase/db';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';

register();

const records = 'officeBusinessRecords';
const recordMigration = '202612280004_office_business_records';
const nativeMigration = '202612280005_office_native_records';
const previous = '202612280003_office_contact_sources';
const sources = [
  {
    packageName: 'business-records-test',
    directory: path.resolve(
      import.meta.dirname,
      '../../database/main/migrations',
    ),
  },
];

describeMigration(recordMigration, {
  sources,
  up: async ({ expectCollection }) => {
    const collection = expectCollection(records);
    await collection.toHaveField('id', { nullable: false });
    await collection.toHaveField('revision', {
      type: 'integer',
      nullable: false,
    });
    await collection.toHaveField('schemaRevision', {
      type: 'integer',
      nullable: false,
    });
    await collection.toHaveField('scopeId', { nullable: true });
    await collection.toHaveField('values', { type: 'json', nullable: false });
    await collection.toHaveIndex([
      'ownerId',
      'profileId',
      'tableId',
      'scopeId',
    ]);
  },
  down: async ({ expectCollection }) => {
    await expectCollection(records).not.toExist();
  },
});

describeMigration(nativeMigration, {
  sources,
  up: async ({ expectCollection }) => {
    for (const field of [
      'nativeEntity',
      'nativeId',
      'nativeCompanyId',
      'nativeOpportunityId',
    ])
      await expectCollection(records).toHaveField(field, { nullable: true });
  },
  down: async ({ expectCollection }) => {
    await expectCollection(records).toHaveField('revision', {
      nullable: false,
    });
    for (const field of [
      'nativeEntity',
      'nativeId',
      'nativeCompanyId',
      'nativeOpportunityId',
    ])
      await expectCollection(records).not.toHaveField(field);
  },
});

it('preserves the prior profile and stored records, refuses destructive rollback and reverses the empty release batch', async () => {
  const test = await createTestDatabase({
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  });
  try {
    const migrator = createMigrator({ database: test.database, sources });
    const collection = expectCollection(test.connection, records);
    await migrator.upTo(previous);
    const legacyHistory = await migrator.history();
    await collection.not.toExist();

    const query = test.database.query();
    const profileId = randomUUID();
    const tableId = randomUUID();
    const quantity = randomUUID();
    const flag = randomUUID();
    const choice = randomUUID();
    const cells = {
      [quantity]: '0007,50',
      [flag]: true,
      [choice]: [randomUUID(), randomUUID()],
    };
    const ownerId = 'synthetic-business-owner';
    await query
      .insertInto('officeProfileData')
      .values({
        ownerId,
        profileId,
        revision: 3,
        model: JSON.stringify({
          info: { name: 'Synthetisches Lager', kind: 0, private: true },
          tables: [
            {
              id: tableId,
              name: 'Lieferungen',
              kind: 'Eigene Tabelle',
              fields: [
                {
                  id: quantity,
                  name: 'Menge',
                  type: 'Zahl',
                  read: true,
                  write: true,
                },
              ],
            },
          ],
        }),
      })
      .execute();
    const readProfile = () =>
      query
        .selectFrom('officeProfileData')
        .selectAll()
        .where('ownerId', '=', ownerId)
        .where('profileId', '=', profileId)
        .executeTakeFirstOrThrow();
    const priorProfile = await readProfile();

    await migrator.upTo(recordMigration);
    const id = randomUUID();
    await query
      .insertInto(records)
      .values({
        id,
        ownerId,
        profileId,
        scopeId: null,
        tableId,
        revision: 7,
        schemaRevision: 3,
        name: 'Synthetische Lieferung',
        values: JSON.stringify(cells),
      })
      .execute();
    const readRecord = () =>
      query
        .selectFrom(records)
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirstOrThrow();
    const priorRecord = await readRecord();
    const recordHistory = await migrator.history();
    await expect(migrator.rollback()).rejects.toThrow(
      'Cannot remove business record storage while it contains records.',
    );
    await expect(migrator.history()).resolves.toEqual(recordHistory);
    await expect(readRecord()).resolves.toEqual(priorRecord);

    await migrator.upTo(nativeMigration);
    const unlinked = {
      nativeEntity: null,
      nativeId: null,
      nativeCompanyId: null,
      nativeOpportunityId: null,
    };
    await expect(readRecord()).resolves.toEqual({
      ...priorRecord,
      ...unlinked,
    });
    await expect(readProfile()).resolves.toEqual(priorProfile);
    const nativeLink = {
      nativeEntity: 'tasks',
      nativeId: randomUUID(),
      nativeCompanyId: randomUUID(),
      nativeOpportunityId: randomUUID(),
    };
    const updateLink = (link: typeof nativeLink | typeof unlinked) =>
      query.updateTable(records).set(link).where('id', '=', id).execute();
    await updateLink(nativeLink);
    const nativeHistory = await migrator.history();
    await expect(migrator.rollback()).rejects.toThrow(
      'Native record links must be preserved.',
    );
    await expect(migrator.history()).resolves.toEqual(nativeHistory);
    await expect(readRecord()).resolves.toEqual({
      ...priorRecord,
      ...nativeLink,
    });
    await expect(readProfile()).resolves.toEqual(priorProfile);

    await updateLink(unlinked);
    await expect(migrator.rollback()).resolves.toMatchObject({
      rolledBack: [nativeMigration],
    });
    for (const column of Object.keys(unlinked))
      await collection.not.toHaveField(column);
    await expect(readRecord()).resolves.toEqual(priorRecord);
    await expect(migrator.history()).resolves.toEqual(recordHistory);
    await query.deleteFrom(records).where('id', '=', id).execute();
    await expect(migrator.rollback()).resolves.toMatchObject({
      rolledBack: [recordMigration],
    });
    await collection.not.toExist();
    await expect(migrator.history()).resolves.toEqual(legacyHistory);

    await migrator.upTo(nativeMigration);
    await expect(
      query.selectFrom(records).select('id').execute(),
    ).resolves.toEqual([]);
    await expect(migrator.rollback()).resolves.toMatchObject({
      rolledBack: [nativeMigration, recordMigration],
    });
    await collection.not.toExist();
    await expect(readProfile()).resolves.toEqual(priorProfile);
    await expect(migrator.history()).resolves.toEqual(legacyHistory);
  } finally {
    await test.destroy();
  }
}, 60_000);
