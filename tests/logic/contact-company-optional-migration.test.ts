import { fileURLToPath } from 'node:url';

import {
  createTestDatabase,
  describeMigration,
  expectCollection,
} from '@nocobase/app-testing/server';
import { createMigrator, type DatabaseManager } from '@nocobase/db';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';

import migration from '../../database/main/migrations/202612280001_crm_contact_company_optional.js';

register();

const sources = [
  {
    packageName: 'crm',
    directory: fileURLToPath(
      new URL('../../database/main/migrations/', import.meta.url),
    ),
  },
];
const recordMetadata = {
  ownerId: 'owner-1',
  createdById: 'owner-1',
  createdAt: '2026-12-27T09:00:00.000Z',
  updatedAt: '2026-12-27T09:00:00.000Z',
};
const linkedContact = {
  id: 'contact-1',
  companyId: 'company-1',
  name: 'Example Linked Contact',
  email: 'linked@example.test',
};
const standaloneContact = {
  id: 'contact-2',
  companyId: null,
  name: 'Example Standalone Contact',
  email: 'standalone@example.test',
};

async function insertLinkedContact(database: DatabaseManager): Promise<void> {
  const query = database.query();
  await query
    .insertInto('crmCompanies')
    .values({
      ...recordMetadata,
      id: linkedContact.companyId,
      name: 'Example Company',
      status: 'customer',
      source: 'website',
    })
    .execute();
  await query
    .insertInto('crmContacts')
    .values({ ...recordMetadata, ...linkedContact })
    .execute();
}

describeMigration(migration.name, {
  sources,
  before: ({ database }) => insertLinkedContact(database),
  up: async ({ database, expectCollection }) => {
    await expectCollection('crmContacts').toHaveField('companyId', {
      type: 'string',
      length: 36,
      nullable: true,
    });
    await expectCollection('crmContacts').toHaveIndex(['companyId']);
    await expectCollection('crmOpportunities').toHaveField('companyId', {
      nullable: false,
    });
    await expect(
      database.query().selectFrom('crmContacts').selectAll().execute(),
    ).resolves.toMatchObject([linkedContact]);
  },
  down: async ({ database, expectCollection }) => {
    await expectCollection('crmContacts').toHaveField('companyId', {
      type: 'string',
      length: 36,
      nullable: false,
    });
    await expectCollection('crmContacts').toHaveIndex(['companyId']);
    await expect(
      database.query().selectFrom('crmContacts').selectAll().execute(),
    ).resolves.toMatchObject([linkedContact]);
    await expect(
      database
        .query()
        .insertInto('crmContacts')
        .values({ ...recordMetadata, ...standaloneContact })
        .execute(),
    ).rejects.toThrow();
  },
});

it('preserves both contacts and migration history when rollback is blocked by a missing company', async () => {
  const test = await createTestDatabase();
  try {
    const { database, connection } = test;
    const migrator = createMigrator({ database, sources });
    await migrator.upTo('202612260028_office_profile_shares');
    await insertLinkedContact(database);
    await migrator.upTo(migration.name);

    const query = database.query();
    await query
      .insertInto('crmContacts')
      .values({ ...recordMetadata, ...standaloneContact })
      .execute();
    const contacts = () =>
      query.selectFrom('crmContacts').selectAll().orderBy('id').execute();
    const beforeRollback = await contacts();
    expect(beforeRollback).toMatchObject([linkedContact, standaloneContact]);
    const history = await migrator.history();

    await expect(migrator.rollback()).rejects.toThrow(
      'contacts without a company exist',
    );
    await expect(contacts()).resolves.toEqual(beforeRollback);
    await expect(migrator.history()).resolves.toEqual(history);
    await expectCollection(connection, 'crmContacts').toHaveField('companyId', {
      nullable: true,
    });
    await expectCollection(connection, 'crmContacts').toHaveIndex([
      'companyId',
    ]);

    await query
      .updateTable('crmContacts')
      .set({ companyId: linkedContact.companyId })
      .where('id', '=', standaloneContact.id)
      .execute();
    await expect(migrator.rollback()).resolves.toMatchObject({
      rolledBack: [migration.name],
    });
    await expect(contacts()).resolves.toMatchObject([
      linkedContact,
      { ...standaloneContact, companyId: linkedContact.companyId },
    ]);
  } finally {
    await test.destroy();
  }
});
