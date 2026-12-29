import { defineMigration, type MigrationDefinition } from '@nocobase/db';
// Internal server projections and private, non-delivering target records.
// No generic collection API exposes originals, grants or review contents.
export const evidenceMigration: MigrationDefinition = defineMigration({
  name: '202612190812_office_evidence',
  async up({ builder }) {
    for (const name of [
      'officeEvidenceSources',
      'officeEvidenceObjects',
      'officeEvidenceEvents',
    ]) {
      await builder.createCollection(name, (c) => {
        c.string('id', { length: 64 }).notNull();
        c.string('partitionId', { length: 64 }).notNull();
        c.integer('revision', { nullable: false });
        c.json('data').notNull();
        c.primary('id');
        c.index('partitionId');
      });
    }
  },
  async down({ builder }) {
    for (const name of [
      'officeEvidenceEvents',
      'officeEvidenceObjects',
      'officeEvidenceSources',
    ])
      await builder.dropCollection(name);
  },
});
