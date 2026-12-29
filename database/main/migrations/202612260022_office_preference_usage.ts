import { defineMigration } from '@nocobase/db';

export default defineMigration({
  name: '202612260022_office_preference_usage',
  async up({ builder }) {
    await builder.createCollection('officePreferenceUsage', (table) => {
      table.string('id', { length: 64 }).primary();
      table.string('ownerDigest', { length: 64 }).notNull();
      table.string('scopeDigest', { length: 64 }).nullable();
      table.string('notificationId', { length: 36 }).nullable();
      table.index(['ownerDigest', 'scopeDigest'], {
        name: 'office_preference_usage_scope_idx',
      });
    });
  },
  async down({ builder }) {
    await builder.dropCollection('officePreferenceUsage');
  },
});
