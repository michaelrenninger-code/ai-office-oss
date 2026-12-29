import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612180006_office_flow_states',
 async up({builder}){
  await builder.createCollection('officeFlowStates',c=>{
    c.string('ownerId',{length:128}).notNull()
    c.string('flowId',{length:36}).notNull()
    c.integer('sequence',{nullable:false})
    c.integer('revision',{nullable:false})
    c.string('state',{length:12}).notNull()
    c.string('changedAt',{length:32}).notNull()
    c.primary(['ownerId','flowId','sequence'],{name:'pk_office_flow_states'})
  })
 },
 async down({builder}){await builder.dropCollection('officeFlowStates')}
})
export default migration
