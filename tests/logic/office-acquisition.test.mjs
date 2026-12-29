import {test} from 'vitest';
import assert from 'node:assert/strict';
const {summarizeCompany,personCounts,metrics,quality,latestFacts}=await import('../../server/providers/crm/acquisition-model.ts');
const company={id:'c1',name:'Synthetic company',industry:'Verbindungstechnik',description:''};
const person={id:'p1',name:'Synthetic buyer',current:true,hasAddress:false};
const fact=(overrides={})=>({id:'f',key:'f',companyId:'c1',revision:1,sourceId:'src',kind:'program',label:'Synthetic evidence',detail:'',scope:'company',grade:'none',state:'verified',source:'example.test',locator:'Synthetic fixture',...overrides});
test('company program is potential without any invented part',()=>{
 const r=summarizeCompany(company,['Verbindungstechnik'],[],[fact()]);
 assert.equal(r.program,'company');assert.equal(r.verifiedParts,0);assert(metrics.programNoParts(r));assert(metrics.programNoAddress(r));
});
test('group evidence is not promoted, non-applicable criterion omitted',()=>{
 const r=summarizeCompany(company,['Verbindungstechnik'],[],[fact({scope:'group'})]);
 assert.equal(r.program,'group');assert(!metrics.programs(r));
 const other=summarizeCompany({...company,industry:'Hydraulik'},['Verbindungstechnik'],[],[fact()]);
 assert.equal(other.program,'na');assert(!metrics.programNoParts(other));
});
test('A and B require sources and company scope; C remains candidate',()=>{
 const r=summarizeCompany(company,['Verbindungstechnik'],[],[
 fact({id:'1',key:'1',kind:'part',grade:'A'}),fact({id:'2',key:'2',kind:'part',grade:'B'}),
 fact({id:'3',key:'3',kind:'part',grade:'C'}),fact({id:'4',key:'4',kind:'part',grade:'A',scope:'group'}),
 fact({id:'5',key:'5',kind:'part',grade:'B',source:''})]);
 assert.equal(r.verifiedParts,2);assert.equal(r.candidates,1);
});
test('direct, derived, unproven and historical remain distinct',()=>{
 const f=fact({kind:'email',state:'derived',address:'buyer@example.test',pattern:'first.last; peer@example.test'});
 assert.equal(quality(f),'derived');assert.equal(quality({...f,pattern:'buyer@example.test'}),'uncertain');
 assert.equal(quality({...f,state:'direct'}),'direct');assert.equal(quality({...f,state:'direct',source:''}),'uncertain');
 assert.equal(quality({...f,state:'bounced'}),'bounced');assert.equal(quality({...f,state:'historical'}),'historical');
});
test('only evidenced purchasing functions count; people deduplicate',()=>{
 const facts=[fact({id:'role',key:'role',kind:'purchasing',contactId:'p1'}),fact({id:'mail',key:'mail',kind:'email',contactId:'p1',state:'direct',address:'buyer@example.test'})];
 const r=summarizeCompany(company,[],[person],facts);
 assert.deepEqual(personCounts([r,r]),{people:1,buyers:1,direct:1,derived:0,open:0});
 assert(!metrics.noContacts(r));assert(metrics.buyers(r));
 const old=summarizeCompany(company,[],[{...person,current:false}],facts);
 assert.deepEqual(personCounts([old]),{people:0,buyers:0,direct:0,derived:0,open:0});
 for(const rows of [[r,old],[old,r]])assert.deepEqual(personCounts(rows),personCounts([r]));
 assert(!metrics.buyers(old));assert.equal(old.contacts[0].quality,'historical');
 const restricted=summarizeCompany(company,[],[],[],false);assert(!metrics.noContacts(restricted));
});
test('latest append-only revision wins; group customer terms do not count as company markets',()=>{
 const old=fact({key:'x',revision:1});const next=fact({id:'new',key:'x',revision:2,state:'open'});
 assert.deepEqual(latestFacts([next,old]),[next]);
 const r=summarizeCompany(company,['Verbindungstechnik'],[],[old,next,fact({key:'market',kind:'customerIndustry',scope:'group',label:'Energy'})]);
 assert.equal(r.program,'open');assert.deepEqual(r.customerIndustries,[]);
});
test('source classifications stay separate from verified evidence and preserve precise industry',()=>{
 const r=summarizeCompany({...company,industry:'fastenerTechnology'},['Verbindungselemente'],[person],[
   fact({key:'detail',kind:'industryDetail',state:'sourceRecorded',detail:'Sonderteile und Normteile'}),
   fact({key:'company-label',kind:'classification',state:'sourceRecorded',detail:JSON.stringify([{field:'Zusatzlabels',value:'Sperre | Prüfen',column:30}])}),
   fact({key:'contact-label',kind:'classification',contactId:'p1',state:'sourceRecorded',detail:JSON.stringify([{field:'AP-Status',value:'Historisch',column:14}])})]);
 assert(r.eligible);assert.equal(r.industry,'Verbindungstechnik');assert.equal(r.industryDetail,'Sonderteile und Normteile');
 assert.equal(r.sourceLabels[0].value,'Sperre | Prüfen');assert.equal(r.contacts[0].sourceLabels[0].value,'Historisch');
 assert.equal(r.program,'open');assert.equal(r.verifiedParts,0);assert(!r.contacts[0].purchasing);
});

test('synthetic sample covers every fixed research and address category without real identities',async()=>{
 const {sampleAcquisitionBundle}=await import('../../server/providers/crm/acquisition-sample.ts');
 const {sourceFields}=await import('../../server/providers/crm/acquisition-model.ts');
 const b=sampleAcquisitionBundle(),rows=b.companies;
 assert.equal(rows.length,20);
 assert.equal(rows.reduce((n,c)=>n+c.contacts.length,0),36);
 assert.equal(b.events.length,60);
 const summary=rows.map(c=>summarizeCompany({id:c.externalId,name:c.name,industry:c.industry,description:c.description},b.programIndustries,c.contacts.map(p=>({id:p.externalId,name:p.name,current:true,hasAddress:false})),c.facts.map(f=>({...f,id:c.externalId+f.key,sourceId:f.locator,revision:1,companyId:c.externalId,contactId:f.contactExternalId}))));
 assert.deepEqual(new Set(summary.map(r=>r.program)),new Set(['na','company','group','open']));
 assert.deepEqual(new Set(summary.flatMap(r=>r.contacts.map(c=>c.quality))),new Set(['direct','derived','uncertain','general','missing','historical','bounced']));
 assert(summary.some(r=>r.program==='company'&&r.verifiedParts===0));
 assert.equal(new Set(b.events.map(e=>e.kind)).size,8);
 const fields=rows.flatMap(c=>c.facts.flatMap(sourceFields));
 for(const field of ['DEMOMETAL-Entscheidung','Firmenstatus / Sperre','Recherche-Label','Zusatzlabels','Kontaktführung','Mandat','Zugang','E-Mail-Status','AP-Status','DEMOMETAL-Entscheidung ƒ','Zusatzlabels ƒ']) assert(fields.some(f=>f.field===field),field);
 assert.equal(new Set(fields.filter(f=>f.field==='Firmenstatus / Sperre').map(f=>f.value)).size,17);
 assert.equal(new Set(fields.filter(f=>f.field==='Zugang').map(f=>f.value)).size,5);
 const {eventReport}=await import('../../server/providers/crm/acquisition-reports.ts');
 const report=eventReport(b.events.map(e=>({...e,id:e.externalId,companyId:e.companyExternalId||undefined})),new Set(rows.map(c=>c.externalId)),true);
 for(const key of ['sent','away','bounce','interest','mixed','decline','question','meeting'])assert(report[key].length>0,key);
 const labels=new Set(b.events.flatMap(e=>e.labels.flatMap(l=>l.split('|').filter(Boolean))));
 for(const label of ['SENT','REPLY','INTEREST','DECLINE','QUESTION','MEETING','FOLLOWUP','HVT','AWAY','CONTACT','BOUNCE'])assert(labels.has(label),label);
 assert(rows.every(c=>c.name.startsWith('AI OFFICE Beispiel ·')&&c.contacts.every(p=>p.name.startsWith('Beispielkontakt '))));
 assert(rows.flatMap(c=>c.facts).every(f=>!f.address||f.address.endsWith('@example.invalid')));
});
