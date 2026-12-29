import {test} from 'vitest';
import assert from 'node:assert/strict';
import {selectTimeline,roundChronology} from '../../server/providers/crm/acquisition-timeline.ts';
const person=(id,role)=>({externalId:'edge-'+id,contactId:id,contactExternalId:id,role,name:id});
const event=(id,at,companyId,people)=>({id,externalId:id,at,companyId,companyName:'Synthetic company',title:'Synthetic event',summary:'Test',detail:'',proof:'ORIGINAL',labels:[],kind:'EIN',people,hints:[],taskReference:''});
test('single event with many participants is counted once and scoped by native contact IDs',()=>{
 const e=event('a','2026-12-22T13:00','f1',[person('k1','VON'),person('k2','CC')]);
 const f=event('b','2026-12-23T12:00','f2',[person('k2','AN')]);
 assert.deepEqual(selectTimeline([e,e,f],{}).map(e=>e.id),['b','a']);
 assert.deepEqual(selectTimeline([e,f],{companyId:'f1'}).map(e=>e.id),['a']);
 assert.deepEqual(selectTimeline([e,f],{contactId:'k2'}).map(e=>e.id),['b','a']);
 assert.deepEqual(selectTimeline([e,f],{from:'2026-12-23'}).map(e=>e.id),['b']);
});
test('unassigned companies stay unresolved even when a participant is known',()=>{
 const e=event('a','2026-12-22T13:00',undefined,[person('k1','VON')]);
 assert.equal(selectTimeline([e],{companyId:'f1'}).length,0);
 assert.equal(selectTimeline([e],{contactId:'k1'}).length,1);
});
test('semantic colors distinguish direction, warning and real positive or negative labels',async()=>{
 const {eventTone,labelTone}=await import('../../server/providers/crm/acquisition-timeline.ts');
 assert.equal(eventTone('EIN',[]),'incoming');
 assert.equal(eventTone('AUS',[]),'info');
 assert.equal(eventTone('AUTO',[]),'warning');
 assert.equal(eventTone('EIN',['Interesse']),'positive');
 assert.equal(eventTone('EIN',['Absage','Interesse']),'negative');
 assert.equal(labelTone('Nicht belegt'),'warning');
 assert.equal(labelTone('Noch nicht hinreichend belegt'),'warning');
 assert.equal(labelTone('Kein Interesse'),'negative');
 assert.equal(labelTone('Nicht gesperrt'),'neutral');
 assert.equal(labelTone('CC'),'internal');
 assert.equal(labelTone('Firmenzuordnung offen'),'warning');
});

test('round company and person timelines share stable event identity, but not unrelated contacts',()=>{
 const make=(id,name,company,providerId)=>({id,account:'test@example.invalid',ref:'K-'+id,companyRef:'F-'+company,contactId:'contact-'+id,companyId:'company-'+company,firm:'Firm '+company,name,job:'Einkauf',messages:[{providerId,day:'2026-12-24',kind:'Ausgang',subject:'Evidence',body:'Synthetic only'}]});
 const a=make(1,'A',1,'mail-a'),b=make(2,'B',1,'mail-b'),c=make(3,'C',2,'mail-c');
 const data=roundChronology([a,b,c]);
 assert.equal(data.events.length,3);
 assert.equal(selectTimeline(data.events,{companyId:'company-1'}).length,2);
 assert.equal(selectTimeline(data.events,{contactId:'contact-1'}).length,1);
 assert.equal(roundChronology([a]).events[0].id,data.events[0].id);
 assert.deepEqual(data.origins.get(data.events[0].id),[{contact:1,message:'mail-a'}]);
 const shared=roundChronology([a,make(2,'B',1,'mail-a')]);
 assert.equal(shared.events.length,1);
 assert.equal(shared.events[0].people.length,2);
 assert.equal(shared.origins.get(shared.events[0].id).length,2);
});

test('reports count source events once, distinguish mixed signals and never classify an automatic response as personal',async()=>{
 const {eventReport}=await import('../../server/providers/crm/acquisition-reports.ts');
 const a={...event('a','2026-12-22T13:00','f1',[person('k1','VON')]),labels:['|REPLY|INTEREST|DECLINE|']};
 const b={...event('b','2026-12-22T13:00','f1',[person('k2','VON')]),labels:['|REPLY|INTEREST|']};
 const c={...event('c','2026-12-22T13:00','f1',[person('k1','VON')]),kind:'AUTO',labels:['|AWAY|','|INTEREST|']};
 const d={...event('d','2026-12-22T13:00','f1',[person('k1','AN')]),kind:'AUS',labels:['|SENT|']};
 const e={...event('e','2026-12-23T13:00',undefined,[person('k2','VON')]),labels:['|BOUNCE|']};
 const report=eventReport([a,a,b,c,d,e],new Set(['f1']),false);
 assert.equal(report.scope.length,4);assert.equal(report.personal.length,2);
 assert.equal(report.mixed.length,1);assert.equal(report.interest.length,1);assert.equal(report.decline.length,0);
 assert.equal(report.away.length,1);assert.equal(report.sent.length,1);assert.equal(report.bounce.length,0);
 assert.equal(eventReport([a,b,c,d,e],new Set(['f1']),true).bounce.length,1);
 assert.equal(eventReport([a,b,c,d,e],new Set(['f1']),true,'2026-12-23').scope.length,1);
});
test('equal-time events retain source ordering across local ID assignments and page boundaries',()=>{
 const rows=Array.from({length:31},(_,i)=>event(String(i).padStart(2,'0'),'2026-12-22T13:00','f1',[]));
 const other=rows.map((row,i)=>({...row,id:rows[30-i].id}));
 for(const ascending of [false,true]){
   const page=data=>selectTimeline(data,{ascending}).slice(0,30).map(row=>row.externalId);
   assert.deepEqual(page(rows),page(other));
   assert.equal(page(rows)[0],ascending?'00':'30');
 }
});
