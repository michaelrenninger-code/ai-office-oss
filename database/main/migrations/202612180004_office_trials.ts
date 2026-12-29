import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612180004_office_trials',
 async up({builder}){
  await builder.createCollection('officeTrials',c=>{
    c.string('ownerId',{length:128}).notNull();
    c.string('flowId',{length:36}).notNull();
    c.integer('revision',{nullable:false});
    c.string('eventId',{length:36}).notNull();
    c.string('at',{length:32}).notNull();
    c.json('report').notNull();
    c.primary(['ownerId','flowId','revision','eventId'],{name:'pk_office_trials'});
  });
 },
 async down({builder}){await builder.dropCollection('officeTrials');}
});
export default migration;
