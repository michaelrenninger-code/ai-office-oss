import {defineMigration} from '@nocobase/db';

export default defineMigration({
 name:'202612280002_office_contact_profiles',
 async up({builder}) {
 await builder.createCollection('officeContactProfiles', t=>{
 t.string('id',{length:36}).primary();
 for(const key of ['ownerId','mandateId','profileId','contactId','contactType','accountId','messageId']) t.string(key,{length:256}).notNull();
 t.integer('revision').notNull();
 t.datetimeTz('confirmedAt').notNull();
 t.unique(['profileId','contactId'],{name:'office_contact_profile_key'});
 t.index('ownerId');
 });
 },
 async down({builder,query}){
 if(await query.selectFrom('officeContactProfiles').select('id').executeTakeFirst()) throw new Error('Restore the pre-migration snapshot before removing confirmed profile memberships.');
 await builder.dropCollection('officeContactProfiles');
 }
});
