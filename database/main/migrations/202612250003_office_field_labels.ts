import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612250003_office_field_labels',
 async up({builder}){
  await builder.createCollection('officeFieldLabels',c=>{
    c.string('ownerId',{length:128}).notNull();
    c.string('fieldId',{length:128}).notNull();
    c.integer('revision',{nullable:false});
    c.string('label',{length:128}).notNull();
    c.string('changedAt',{length:32}).notNull();
    c.primary(['ownerId','fieldId','revision'],{name:'pk_office_field_labels'});
  });
 },
 async down({builder}){await builder.dropCollection('officeFieldLabels');}
});
export default migration;
