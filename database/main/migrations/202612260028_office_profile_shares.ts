import {defineMigration} from '@nocobase/db'
export default defineMigration({
 name:'202612260028_office_profile_shares',
 async up({builder}){await builder.createCollection('officeProfileShares',t=>{
 t.string('id',{length:36}).primary()
 for(const field of ['ownerId','recipient','source','destination','company','mandate','stamp'])t.string(field,{length:128}).notNull()
 t.string('caption',{length:140}).notNull()
 t.integer('revision').notNull()
 t.unique(['source','destination','company'],{name:'office_share_key'})
 t.index(['recipient','destination'],{name:'office_share_recipient'})
 })},
 async down({builder}){await builder.dropCollection('officeProfileShares')}
})
