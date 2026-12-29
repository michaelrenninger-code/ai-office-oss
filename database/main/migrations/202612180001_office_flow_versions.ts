import {defineMigration,type MigrationDefinition} from '@nocobase/db';

const migration:MigrationDefinition=defineMigration({
 name:'202612180001_office_flow_versions',
 async up({builder}){
  await builder.createCollection('officeFlowVersions',c=>{
    c.string('id',{length:36}).notNull();
    c.string('ownerId',{length:128}).notNull();
    c.string('flowId',{length:36}).notNull();
    c.integer('revision',{nullable:false});
    c.string('savedAt',{length:32}).notNull();
    c.json('definition').notNull();
    c.primary('id',{name:'pk_office_flow_versions'});
    c.unique(['ownerId','flowId','revision'],{name:'uq_office_flow_revision'});
  });
 },
 async down({builder}){await builder.dropCollection('officeFlowVersions');}
});
export default migration;
