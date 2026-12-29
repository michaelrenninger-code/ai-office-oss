import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612180003_office_profile_data',
 async up({builder}){
  await builder.createCollection('officeProfileData',c=>{
    c.string('ownerId',{length:128}).notNull();
    c.string('profileId',{length:36}).notNull();
    c.integer('revision',{nullable:false});
    c.json('model').notNull();
    c.primary(['ownerId','profileId'],{name:'pk_office_profile_data'});
  });
 },
 async down({builder}){await builder.dropCollection('officeProfileData');}
});
export default migration;
