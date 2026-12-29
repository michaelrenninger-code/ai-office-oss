import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612180005_office_documents',
 async up({builder}){
  await builder.createCollection('officeDocuments',c=>{
    for(const k of ['ownerId','profileId','companyId','category','number','flowId','digest','at']) c.string(k,{length:128}).notNull();
    c.integer('revision',{nullable:false});
    c.json('items').notNull();
    c.text('pdf').notNull();
    c.primary(['ownerId','profileId','companyId','category','number'],{name:'pk_office_documents'});
  });
 },
 async down({builder}){await builder.dropCollection('officeDocuments');}
});
export default migration;
