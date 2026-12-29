import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612250002_demometal_revisions',
 async up({builder}){
 await builder.createCollection('officeNextRevisions',c=>{
 for(const k of ['id','mandateId','evidenceId','actorId','changedAt']) c.string(k,{length:128}).notNull();
 c.primary('id'); c.index('evidenceId');c.index('mandateId');
 c.integer('revision',{nullable:false});
 c.text('changes').notNull();
 c.text('note').notNull();
 });
 },
 async down(){throw new Error('Retain the complete revision history when restoring the application.')}
});
export default migration;
