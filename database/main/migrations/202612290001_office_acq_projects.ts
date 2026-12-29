import {defineMigration} from '@nocobase/db';
// Legacy memberships identify a mandate only. Never infer a project from a
// matching name, owner or company. Attach existing IDs in an approved preview.
export default defineMigration({
 name:'202612290001_office_acq_projects',
 async up({builder}) {
 await builder.createCollection('officeAcqProjects', t=>{
 t.string('id',{length:36}).primary();
 for(const k of ['ownerId','profileId','mandateId']) t.string(k,{length:128}).notNull();
 t.string('nameKey',{length:64}).notNull();
 t.string('status',{length:16}).notNull();
 t.integer('revision').notNull();
 t.json('definition').notNull();
 t.json('history').notNull();
 t.unique(['ownerId','profileId','nameKey'],{name:'office_acq_project_name'});
 t.index(['mandateId'],{name:'office_acq_project_scope'});
 });
 },
 async down({query,builder}){
 if(await query.selectFrom('officeAcqProjects').select('id').executeTakeFirst())throw Error('Preserve acquisition projects and their history before rollback.');
 await builder.dropCollection('officeAcqProjects');
 }
});
