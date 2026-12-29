import { defineMigration, type MigrationDefinition } from '@nocobase/db';

const collection = 'officeContactProfiles';
const sourceIndex = 'office_contact_profile_source_key';
const mailReference = { type: 'string', length: 256 } as const;

const migration: MigrationDefinition = defineMigration({
  name: '202612280003_office_contact_sources',

  async up({ builder }) {
    await builder.alterCollection(collection, (table) => {
      table.alterField('accountId', { ...mailReference, nullable: true });
      table.alterField('messageId', { ...mailReference, nullable: true });
      table.string('sourceKind', { length: 16, nullable: true });
      table.string('sourceKey', { length: 64, nullable: true });
      table.string('sourceDigest', { length: 64, nullable: true });
      // The supported engines admit more than one NULL key.
      table.unique(['profileId', 'sourceKey'], { name: sourceIndex });
    });
  },

  async down({ builder, query }) {
    const newMembership = await query
      .selectFrom(collection)
      .select('id')
      .where((row) =>
        row.or([
          row('accountId', 'is', null),
          row('messageId', 'is', null),
          row('sourceKind', 'is not', null),
          row('sourceKey', 'is not', null),
          row('sourceDigest', 'is not', null),
        ]),
      )
      .limit(1)
      .executeTakeFirst();
    if (newMembership) {
      throw new Error(
        'Cannot restore mail-only contact memberships while non-mail source data or memberships without complete mail references exist.',
      );
    }

    await builder.dropConstraint(collection, sourceIndex);
    await builder.alterCollection(collection, (table) => {
      table.dropFields('sourceDigest', 'sourceKey', 'sourceKind');
      table.alterField('accountId', { ...mailReference, nullable: false });
      table.alterField('messageId', { ...mailReference, nullable: false });
    });
  },
});

export default migration;
