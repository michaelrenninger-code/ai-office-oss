import {defineMigration} from '@nocobase/db';
export default defineMigration({
 name:'202612290002_office_acq_runs',
 async up({builder}){
 await builder.createCollection('officeAcqRuns',t=>{
  t.string('id',{length:64}).primary();
  for(const key of ['projectId','profileId','ownerId','mandateId'])t.string(key,{length:128}).notNull();
  t.integer('revision').notNull();
  t.string('recordKey',{length:64}).notNull();
  t.string('createdAtIso',{length:32}).notNull();
  t.json('result').notNull();
  t.index(['ownerId','projectId','revision'],{name:'office_acq_run_scope'});
 });
 },
 async down({query,builder}){
 if(await query.selectFrom('officeAcqRuns').select('id').executeTakeFirst())throw Error('Preserve acquisition results before rollback.');
 await builder.dropCollection('officeAcqRuns');
 }
});
