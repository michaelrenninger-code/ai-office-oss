import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612260027_office_profile_transfer_plans',
  async up({ builder }) {
    await builder.createCollection('officeProfileTransferPlans', (table) => {
      table.string('profileId', { length: 36 }).primary();
      table.string('sourceId', { length: 36 }).notNull();
      table.string('ownerId', { length: 128 }).notNull();
      table.integer('revision').notNull();
      table.json('excludedAccounts').notNull();
      table.json('choices').notNull();
    });
  },
  async down({ builder }) {
    await builder.dropCollection('officeProfileTransferPlans');
  },
});
