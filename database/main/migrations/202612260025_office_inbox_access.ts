import {defineMigration} from '@nocobase/db';
export default defineMigration({
 name:'202612260025_office_inbox_access',
 async up({builder}){
 await builder.createCollection('officeInboxAccess',t=>{
 t.string('id',{length:36}).primary()
 for(const field of ['ownerId','accountId','delegateId'])t.string(field,{length:128}).notNull()
 t.string('stamp',{length:64}).notNull()
 t.unique(['accountId','delegateId'],{name:'office_access_member'})
 t.index('delegateId',{name:'office_access_inbox'})
 })
 },
 async down({builder}){await builder.dropCollection('officeInboxAccess')}
})
