import type {TimelineEvent} from './acquisition-timeline.js';
/** Report units are source events, not tracking IDs, opportunities or deliveries.
 * A label is an exact source code/controlled sample label, never a guess from prose. */
export function hasCode(e:TimelineEvent,code:string) {
  const aliases:Record<string,string[]>={SENT:['Erstversand'],REPLY:['Persönliche Antwort'],AWAY:['Abwesenheit'],BOUNCE:['Rückläufer'],INTEREST:['Interesse'],DECLINE:['Absage'],QUESTION:['Frage'],MEETING:['Termin'],HVT:['HVT Potential'],FOLLOWUP:['Nachfassen']};
  return e.labels.some(l=>l.split('|').some(t=>t.trim()===code||(aliases[code]??[]).includes(t.trim())));
}
export function eventReport(events:TimelineEvent[],companyIds:Set<string>,includeUnassigned:boolean,from='',to='') {
  const scope=[...new Map(events.map(e=>[e.id,e])).values()].filter(e=>
    (e.companyId?companyIds.has(e.companyId):includeUnassigned)&&(!from||e.at.slice(0,10)>=from)&&(!to||e.at.slice(0,10)<=to));
  const outgoing=scope.filter(e=>['AUS','Ausgang'].includes(e.kind));
  const incoming=scope.filter(e=>['EIN','Persönlich'].includes(e.kind));
  const personal=incoming.filter(e=>e.people.some(p=>p.role==='VON')&&['ORIGINAL','Testbeleg'].includes(e.proof));
  const signal=(code:string)=>personal.filter(e=>hasCode(e,code));
  const interest=signal('INTEREST'),decline=signal('DECLINE');
  return {scope,outgoing,incoming,personal,sent:outgoing.filter(e=>hasCode(e,'SENT')),away:scope.filter(e=>hasCode(e,'AWAY')||e.kind==='Abwesenheit'),bounce:scope.filter(e=>hasCode(e,'BOUNCE')),interest:interest.filter(e=>!hasCode(e,'DECLINE')),mixed:interest.filter(e=>hasCode(e,'DECLINE')),decline:decline.filter(e=>!hasCode(e,'INTEREST')),question:signal('QUESTION'),meeting:signal('MEETING'),tasks:scope.filter(e=>Boolean(e.taskReference)),unassigned:scope.filter(e=>!e.companyId)};
}
