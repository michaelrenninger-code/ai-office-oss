import { fileURLToPath } from 'node:url';
import {
  createTestDatabase,
  expectCollection,
} from '@nocobase/app-testing/server';
import { createMigrator } from '@nocobase/db';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import previous from '../../database/main/migrations/202612280002_office_contact_profiles.js';
import migration from '../../database/main/migrations/202612280003_office_contact_sources.js';

register();

function mail(id: string) {
  return {
    id,
    ownerId: 'owner-1',
    mandateId: 'mandate-1',
    profileId: 'profile-1',
    contactId: 'contact-' + id,
    contactType: 'crmContact',
    revision: 1,
    accountId: 'account-1',
    messageId: 'message-' + id,
    confirmedAt: '2026-12-28T07:00:00.000Z',
  };
}

const legacy = [mail('existing-a'), mail('existing-b')];
const absentSource = { sourceKind: null, sourceKey: null, sourceDigest: null };

async function databaseWithLegacyMemberships() {
  const test = await createTestDatabase({
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  });
  try {
    const migrator = createMigrator({
      database: test.database,
      sources: [
        {
          packageName: 'crm',
          directory: fileURLToPath(
            new URL('../../database/main/migrations/', import.meta.url),
          ),
        },
      ],
      taskFilter: ({ name }) =>
        name === previous.name || name === migration.name,
    });
    await migrator.upTo(previous.name);
    const query = test.database.query();
    const insert = (
      record: Record<string, unknown> | Record<string, unknown>[],
    ) => query.insertInto('officeContactProfiles').values(record).execute();
    const read = () =>
      query
        .selectFrom('officeContactProfiles')
        .selectAll()
        .orderBy('id')
        .execute();
    await insert(legacy);
    const baseline = await read();
    await migrator.upTo(migration.name);
    return { ...test, migrator, query, insert, read, baseline };
  } catch (error) {
    await test.destroy();
    throw error;
  }
}

it('up preserves old mail rows and permits distinct sources and additional mail rows', async () => {
  const test = await databaseWithLegacyMemberships();
  try {
    const schema = expectCollection(test.connection, 'officeContactProfiles');
    for (const column of ['accountId', 'messageId']) {
      await schema.toHaveField(column, {
        type: 'string',
        length: 256,
        nullable: true,
      });
    }
    for (const [column, length] of [
      ['sourceKind', 16],
      ['sourceKey', 64],
      ['sourceDigest', 64],
    ] as const) {
      await schema.toHaveField(column, {
        type: 'string',
        length,
        nullable: true,
      });
    }
    await schema.toHaveIndex(['ownerId']);
    expect(await test.read()).toEqual(
      test.baseline.map((record) => ({ ...record, ...absentSource })),
    );

    const manual = {
      ...mail('manual'),
      accountId: null,
      messageId: null,
      sourceKind: 'manual',
      sourceKey: 'a'.repeat(64),
      sourceDigest: 'b'.repeat(64),
    };
    const list = {
      ...mail('list'),
      accountId: null,
      messageId: null,
      sourceKind: 'list',
      sourceKey: 'c'.repeat(64),
      sourceDigest: 'd'.repeat(64),
    };
    const laterMail = mail('later-mail');
    await test.insert([manual, list, laterMail]);
    await expect(
      test.insert({ ...list, id: 'list-new-id', contactId: 'other-contact' }),
    ).rejects.toThrow();
    await expect(
      test.insert({
        ...list,
        id: 'list-other-profile',
        profileId: 'profile-2',
      }),
    ).resolves.toBeDefined();
    await expect(
      test.insert({ ...laterMail, id: 'duplicate-membership' }),
    ).rejects.toThrow();
    expect(await test.read()).toEqual(
      expect.arrayContaining([
        expect.objectContaining(manual),
        expect.objectContaining(list),
        expect.objectContaining({ ...laterMail, ...absentSource }),
      ]),
    );
  } finally {
    await test.destroy();
  }
});

it('down rejects any data that requires the new schema and restores the exact mail layout when it is safe', async () => {
  const test = await databaseWithLegacyMemberships();
  try {
    const laterMail = mail('later-mail');
    await test.insert(laterMail);
    const history = await test.migrator.history();
    const unsupported = [
      { accountId: null },
      { messageId: null },
      { sourceKind: 'manual' },
      { sourceKind: 'list', accountId: null, messageId: null },
      { sourceKey: 'e'.repeat(64) },
      { sourceDigest: 'f'.repeat(64) },
    ];
    for (const fields of unsupported) {
      const row = { ...mail('pending'), ...fields };
      await test.insert(row);
      const before = await test.read();
      await expect(test.migrator.rollback()).rejects.toThrow(
        'Cannot restore mail-only contact memberships',
      );
      await expect(test.migrator.history()).resolves.toEqual(history);
      await expect(test.read()).resolves.toEqual(before);
      await test.query
        .deleteFrom('officeContactProfiles')
        .where('id', '=', row.id)
        .execute();
    }

    await expect(test.migrator.rollback()).resolves.toMatchObject({
      rolledBack: [migration.name],
    });
    const schema = expectCollection(test.connection, 'officeContactProfiles');
    for (const column of ['accountId', 'messageId']) {
      await schema.toHaveField(column, {
        type: 'string',
        length: 256,
        nullable: false,
      });
    }
    await schema.toHaveIndex(['ownerId']);
    expect(await test.read()).toEqual([
      ...test.baseline,
      expect.objectContaining(laterMail),
    ]);
    await expect(
      test.insert({ ...mail('invalid-mail'), accountId: null }),
    ).rejects.toThrow();
    await expect(
      test.insert({ ...laterMail, id: 'duplicate-membership' }),
    ).rejects.toThrow();
  } finally {
    await test.destroy();
  }
});
