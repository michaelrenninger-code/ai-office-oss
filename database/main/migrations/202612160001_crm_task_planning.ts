import {defineMigration, type MigrationContext, type MigrationDefinition} from '@nocobase/db';

const migration: MigrationDefinition = defineMigration({
 name:'202612160001_crm_task_planning',
 async up({builder}: MigrationContext) {
 await builder.alterCollection('crmTasks', c=>{
 c.string('priority',{length: 255, nullable:true});
 c.string('followUp',{length: 255, nullable:true});
 });
 },
 async down({builder}: MigrationContext) {
 await builder.alterCollection('crmTasks', c=>{
 c.dropField('followUp');
 c.dropField('priority');
 });
 },
});
export default migration;
