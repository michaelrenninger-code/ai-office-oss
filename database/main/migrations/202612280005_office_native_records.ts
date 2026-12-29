import { defineMigration } from '@nocobase/db';

const collection = 'officeBusinessRecords';
export default defineMigration({
  name: '202612280005_office_native_records',
  async up({ builder }) {
    await builder.alterCollection(collection, (table) => {
      table.string('nativeEntity', { length: 32, nullable: true });
      table.string('nativeId', { length: 36, nullable: true });
      table.string('nativeOpportunityId', { length: 36, nullable: true });
      table.string('nativeCompanyId', { length: 36, nullable: true });
    });
  },
  async down({ builder, query }) {
    const linked = await query
      .selectFrom(collection)
      .select('id')
      .where('nativeId', 'is not', null)
      .executeTakeFirst();
    if (linked) throw new Error('Native record links must be preserved.');
    await builder.alterCollection(collection, (table) => {
      table.dropFields(
        'nativeOpportunityId',
        'nativeCompanyId',
        'nativeId',
        'nativeEntity',
      );
    });
  },
});
