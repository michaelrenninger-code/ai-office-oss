import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612280004_office_business_records',
  async up({ builder }) {
    await builder.createCollection('officeBusinessRecords', (table) => {
      table.string('id', { length: 36 }).primary();
      table.string('ownerId', { length: 64 }).notNull();
      table.string('profileId', { length: 36 }).notNull();
      table.string('scopeId', { length: 160 }).nullable();
      table.string('tableId', { length: 36 }).notNull();
      table.integer('revision').notNull();
      table.integer('schemaRevision').notNull();
      table.string('name', { length: 140 }).notNull();
      table.json('values').notNull();
      table.index(['ownerId', 'profileId', 'tableId', 'scopeId'], {
        name: 'office_business_record_table_idx',
      });
    });
  },
  async down({ builder, query }) {
    const record = await query.selectFrom('officeBusinessRecords')
      .select('id').limit(1).executeTakeFirst();
    if (record)
      throw new Error('Cannot remove business record storage while it contains records.');
    await builder.dropCollection('officeBusinessRecords');
  },
});
