import {defineMigration} from '@nocobase/db';
export default defineMigration({
 name:'202612290003_office_acq_follow',
 async up({builder}){
 await builder.createCollection('officeAcqFollow',t=>{
  t.string('id',{length:64}).primary();
  for(const key of ['projectId','profileId','ownerId','mandateId','companyId','entityId'])t.string(key,{length:128}).notNull();
  t.string('target',{length:32}).notNull();
  t.string('runId',{length:64}).notNull();
  t.string('requestHash',{length:64}).notNull();
  t.index(['entityId'],{name:'office_acq_follow_entity'});
  t.index(['projectId','ownerId'],{name:'office_acq_follow_scope'});
 });
 },
 async down({query,builder}){
 if(await query.selectFrom('officeAcqFollow').select('id').executeTakeFirst())throw Error('Preserve acquisition follow-up links before rollback.');
 await builder.dropCollection('officeAcqFollow');
 }
});
