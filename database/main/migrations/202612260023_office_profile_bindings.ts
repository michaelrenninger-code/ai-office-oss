import {defineMigration} from '@nocobase/db';
export default defineMigration({
 name:'202612260023_office_profile_bindings',
 async up({builder}){
 await builder.createCollection('officeProfileBindings',t=>{
 t.string('id',{length:36}).primary(); t.string('ownerId',{length:128}).notNull();t.string('scope',{length:128}).notNull();t.integer('revision',{nullable:false}); t.json('config').notNull();t.json('origin').nullable();t.index(['ownerId','scope'],{name:'office_bind_owner'})
 })
 await builder.createCollection('officeMessageTargets',t=>{
 t.string('id',{length:64}).primary()
 for(const key of ['ownerId','accountId','messageId','profileId','operationId','due','zone','at'])t.string(key,{length:128}).notNull()
 t.integer('revision',{nullable:false});t.json('selection').notNull()
 t.index(['ownerId','accountId','due'],{name:'office_target_due'})
 t.index(['profileId','operationId'],{name:'office_target_profile'})
 })
 await builder.createCollection('officeAssignmentLog',t=>{
 t.string('id',{length:36}).primary();t.string('ownerId',{length:128}).notNull();t.string('target',{length:64}).notNull();t.string('at',{length:40}).notNull();t.json('effect').notNull()
 t.index(['ownerId','target'],{name:'office_assignment_history'})
 })
 },
 async down({builder}){for(const t of ['officeAssignmentLog','officeMessageTargets','officeProfileBindings'])await builder.dropCollection(t)}
})
