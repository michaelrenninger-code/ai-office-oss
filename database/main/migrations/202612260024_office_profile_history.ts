import {defineMigration} from '@nocobase/db'
export default defineMigration({
 name:'202612260024_office_profile_history',
 async up({builder}){
 await builder.createCollection('officeProfileHistory',t=>{
 t.string('id',{length:36}).primary()
 t.string('ownerId',{length:128}).notNull()
 for(const key of ['sourceId','profileId','sourceOperation'])t.string(key,{length:36}).notNull()
 t.string('target',{length:64}).notNull()
 t.string('mode',{length:10}).notNull()
 t.string('createdAt',{length:40}).notNull()
 t.json('snapshot').nullable()
 t.unique(['profileId','target'],{name:'office_history_unique'})
 t.index(['ownerId','profileId'],{name:'office_profile_history_idx'})
 })
 },
 async down({builder}){await builder.dropCollection('officeProfileHistory')}
})
