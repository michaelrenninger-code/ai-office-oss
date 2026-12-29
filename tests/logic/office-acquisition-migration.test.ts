// @vitest-environment node
import {createTestDatabase} from '@nocobase/app-testing/server';
import {expect,it} from 'vitest';
import migration from '../../database/main/migrations/202612240001_office_acquisition.js';
it('creates and reverses only private acquisition tables, preserving existing CRM records',async()=>{
  const test=await createTestDatabase();
  try {
    const db=test.database,builder=db.builder(),query=db.query();
    for(const table of ['crmCompanies','crmContacts','crmOpportunities']){
      await builder.createCollection(table,c=>{c.string('id',{length:36});c.primary('id');c.string('name');});
      await query.insertInto(table).values({id:'native-'+table,name:'Unchanged synthetic row'}).execute();
    }
    const before=await Promise.all(['crmCompanies','crmContacts','crmOpportunities'].map(table=>query.selectFrom(table).selectAll().execute()));
    const ctx={builder,query,connection:db.connection()} as never;
    const added=['officeAcqMandates','officeAcqMembers','officeAcqPeople','officeAcqSources','officeAcqTerms','officeAcqFacts','officeAcqEvents','officeAcqEventPeople'];
    await migration.up(ctx);
    for(const table of added)expect(await builder.hasCollection(table)).toBe(true);
    await query.insertInto('officeAcqEvents').values({id:'event-one',mandateId:'mandate',eventKey:'stable',companyId:'',at:'2026-12-24T11:00',revision:1,payload:'{}'}).execute();
    await query.insertInto('officeAcqEventPeople').values({id:'edge-one',eventId:'event-one',mandateId:'mandate',contactId:'contact-one',companyId:'',payload:'{}'}).execute();
    expect(await query.selectFrom('officeAcqEventPeople').selectAll().where('eventId','=','event-one').execute()).toHaveLength(1);
    await expect(query.insertInto('officeAcqEvents').values({id:'event-one',mandateId:'mandate',eventKey:'stable',companyId:'',at:'2026-12-24T11:00',revision:1,payload:'{}'}).execute()).rejects.toThrow();
    await migration.down(ctx);
    for(const table of added)expect(await builder.hasCollection(table)).toBe(false);
    expect(await Promise.all(['crmCompanies','crmContacts','crmOpportunities'].map(table=>query.selectFrom(table).selectAll().execute()))).toEqual(before);
  } finally {await test.destroy();}
});
