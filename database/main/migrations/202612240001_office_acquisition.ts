import {defineMigration,type MigrationDefinition} from '@nocobase/db';
// Private research collections. CRM IDs reference the native records; no duplicate CRM store.
const migration:MigrationDefinition=defineMigration({
  name:'202612240001_office_acquisition',
  async up({builder}){
    await builder.createCollection('officeAcqMandates',c=>{
      c.string('id',{length:64}).notNull(); c.string('ownerId',{length:128}).notNull();
      c.string('slug',{length:80}).notNull(); c.string('label',{length:160}).notNull();
      c.json('programIndustries').notNull(); c.primary('id'); c.index('ownerId');
    });
    await builder.createCollection('officeAcqMembers',c=>{
      c.string('id',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      c.string('companyId',{length:128}).notNull(); c.string('externalId',{length:128}).notNull();
      c.string('industry',{length:180}).notNull(); c.primary('id'); c.index('mandateId'); c.index('companyId');
    });
    await builder.createCollection('officeAcqPeople',c=>{
      c.string('id',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      c.string('companyId',{length:128}).notNull(); c.string('contactId',{length:128}).notNull();
      c.string('externalId',{length:128}).notNull();
      c.primary('id'); c.index('mandateId'); c.index('companyId'); c.index('contactId');
    });
    await builder.createCollection('officeAcqSources',c=>{
      c.string('id',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      c.text('source').notNull(); c.string('locator',{length:500}).notNull();
      c.primary('id'); c.index('mandateId');
    });
    await builder.createCollection('officeAcqTerms',c=>{
      c.string('id',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      c.string('kind',{length:40}).notNull(); c.string('label',{length:500}).notNull();
      c.primary('id'); c.index('mandateId');
    });
    await builder.createCollection('officeAcqFacts',c=>{
      c.string('id',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      for(const field of ['companyId','contactId','sourceId','termId','factKey']) c.string(field,{length:128}).notNull();
      c.string('kind',{length:40}).notNull(); c.string('grade',{length:8}).notNull();
      c.string('scope',{length:16}).notNull(); c.string('state',{length:40}).notNull();
      c.string('label',{length:500}).notNull(); c.text('detail').notNull(); c.text('address').notNull();
      c.text('pattern').notNull(); c.string('observedAt',{length:60}).notNull();
      c.string('createdAt',{length:60}).notNull(); c.integer('revision',{nullable:false});
      c.primary('id'); c.index('mandateId'); c.index('companyId'); c.index('contactId'); c.index('factKey');
    });
    await builder.createCollection('officeAcqEvents',c=>{
      c.string('id',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      c.string('eventKey',{length:64}).notNull(); c.string('companyId',{length:128}).notNull();
      c.string('at',{length:60}).notNull(); c.integer('revision',{nullable:false}); c.text('payload').notNull();
      c.primary('id'); c.index('mandateId'); c.index('companyId'); c.index('eventKey'); c.index('at');
    });
    await builder.createCollection('officeAcqEventPeople',c=>{
      c.string('id',{length:64}).notNull(); c.string('eventId',{length:64}).notNull(); c.string('mandateId',{length:64}).notNull();
      c.string('contactId',{length:128}).notNull(); c.string('companyId',{length:128}).notNull(); c.text('payload').notNull();
      c.primary('id'); c.index('eventId'); c.index('mandateId'); c.index('contactId'); c.index('companyId');
    });
  },
  async down({builder}){
    for(const name of ['officeAcqEventPeople','officeAcqEvents','officeAcqFacts','officeAcqTerms','officeAcqSources','officeAcqPeople','officeAcqMembers','officeAcqMandates']) await builder.dropCollection(name);
  }
});
export default migration;
