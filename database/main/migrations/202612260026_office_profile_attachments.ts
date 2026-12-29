import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612260026_office_profile_attachments',
  async up({ builder }) {
    await builder.createCollection('officeProfileAttachments', (table) => {
      table.string('id', { length: 36 }).primary();
      table.string('historyId', { length: 36 }).notNull();
      table.string('source', { length: 64 }).notNull();
      table.string('version', { length: 64 }).notNull();
      table.string('name', { length: 255 }).nullable();
      table.integer('size').nullable();
      table.json('payload').nullable();
      table.unique(['historyId', 'source'], { name: 'office_archive_file_source' });
      table.foreignKey('historyId', {
        references: { collection: 'officeProfileHistory', fields: ['id'] },
        onDelete: 'cascade',
      });
    });
  },
  async down({ builder }) {
    await builder.dropCollection('officeProfileAttachments');
  },
});
