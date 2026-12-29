import { defineMigration, type MigrationDefinition } from '@nocobase/db';

const migration: MigrationDefinition = defineMigration({
  name: '202612280001_crm_contact_company_optional',

  async up({ builder }) {
    await builder.alterField('crmContacts', 'companyId', {
      type: 'string',
      length: 36,
      nullable: true,
    });
  },

  async down({ builder, query }) {
    const unaffiliatedContact = await query
      .selectFrom('crmContacts')
      .select('id')
      .where('companyId', 'is', null)
      .limit(1)
      .executeTakeFirst();
    if (unaffiliatedContact) {
      throw new Error(
        'Cannot restore crmContacts.companyId as required while contacts without a company exist. Assign a company to those contacts before retrying the rollback.',
      );
    }

    await builder.alterField('crmContacts', 'companyId', {
      type: 'string',
      length: 36,
      nullable: false,
    });
  },
});

export default migration;
