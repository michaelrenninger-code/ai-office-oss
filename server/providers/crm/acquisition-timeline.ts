import type { Case } from './office-sales-logic.js';
/** Chronology is independent from programme/part evidence and CRM sales status.
 * The upstream event identity and participant edge identity are preserved.
 * Unknown companies have no native ID; no company is inferred from a participant.
 */
export interface TimelineHint {id:string;kind:string;detail:string;scope:string;task:string}
export interface TimelinePersonInput {
  externalId:string;contactExternalId:string;companyExternalId:string;role:string;name:string;detail:string;proof:string;source:string;
}
export interface TimelineInput {
  externalId:string;companyExternalId:string;companyName:string;at:string;dateLabel:string;kind:string;title:string;summary:string;
  proof:string;assignment:string;gmailId:string;threadId:string;labels:string[];source:string;detail:string;taskReference:string;
  people:TimelinePersonInput[];hints:TimelineHint[];
}
export interface TimelinePerson extends TimelinePersonInput {contactId?:string;companyId?:string}
export interface TimelineEvent extends Omit<TimelineInput,'people'> {
  id:string;companyId?:string;people:TimelinePerson[];
}
export type SemanticTone='positive'|'negative'|'info'|'neutral'|'incoming'|'warning'|'internal'|'technical';
/** Color presentation only: never changes source classification, opportunity stage or permission. */
export function labelTone(value:string):SemanticTone {
  const tokens=value.normalize('NFKC').toLocaleLowerCase('de');
  if(/\bkein(?:e|en)?\s+(?:interesse|bedarf)\b/.test(tokens))return 'negative';
  if(/\b(?:nicht|noch nicht)\s+(?:(?:hinreichend|ausreichend|eindeutig|vollständig|sicher|abschließend|direkt|persönlich)\s+)*(?:belegt|freigegeben|geprüft)\b|\binteresse\s+offen\b/.test(tokens))return 'warning';
  if(/\b(?:nicht|kein(?:e|en)?)\s+(?:gesperrt|abgelehnt|absage|rückläufer)\b/.test(tokens))return 'neutral';
  if(/(?:^|[;|·,\s])(?:absage|rückläufer|gesperrt|abgelehnt|verloren|bounced|blocked|decline|bounce)(?:$|[;|·,\s])/i.test(tokens))return 'negative';
  if(/(?:^|[;|·,\s])(?:interesse|interest|hvt|meeting|gewonnen|genehmigt|verified|direct|belegt)(?:$|[;|·,\s])/i.test(tokens))return 'positive';
  if(/(?:^|[;|·,\s])(?:frage|question|followup|prüfen|offen|abwesenheit|away|automatik|unklar|missing|uncertain|derived)(?:$|[;|·,\s])/i.test(tokens))return 'warning';
  if(/^(reply|sent|original|an|aus|ausgang|eigener ausgang)$/i.test(tokens))return 'info';
  if(/^(von|ein|eingang|persönlich|persönliche antwort)$/i.test(tokens))return 'incoming';
  if(/^(cc|intern|crm|vertretung|zitat|bezug)$/i.test(tokens))return 'internal';
  if(/^(technik|technischer beleg|a|b)$/i.test(tokens))return 'technical';
  return 'neutral';
}
export function eventTone(kind:string,labels:string[]=[]):SemanticTone {
  const tones=labels.map(labelTone);
  if(tones.includes('negative'))return 'negative';
  if(tones.includes('positive'))return 'positive';
  if(['EIN','Persönlich'].includes(kind))return 'incoming';
  if(['AUS','Ausgang'].includes(kind))return 'info';
  if(['AUTO','Automatik','Abwesenheit'].includes(kind))return 'warning';
  if(['CRM','INTERN','DRITTE'].includes(kind))return 'internal';
  if(kind==='TECHNIK')return 'technical';
  return 'neutral';
}
export const eventLabels:Record<string,string>={AUS:'Eigener Ausgang',EIN:'Eingang',CRM:'CRM-Vermerk',AUTO:'Automatische Antwort',INTERN:'Intern',TECHNIK:'Technischer Beleg',SYSTEM:'System',DRITTE:'Dritte',Persönlich:'Persönliche Antwort',Ausgang:'Eigener Ausgang',Automatik:'Automatische Antwort',Abwesenheit:'Abwesenheitsmeldung'};
export function selectTimeline(rows:TimelineEvent[],filters:{companyId?:string;contactId?:string;query?:string;kind?:string;from?:string;to?:string;important?:boolean;ascending?:boolean}) {
  const q=(filters.query??'').trim().toLocaleLowerCase('de');
  return [...new Map(rows.map(e=>[e.id,e])).values()].filter(e=>
    (!filters.companyId||e.companyId===filters.companyId)&&
    (!filters.contactId||e.people.some(p=>p.contactId===filters.contactId))&&
    (!filters.kind||e.kind===filters.kind)&&
    (!filters.from||e.at.slice(0,10)>=filters.from)&&(!filters.to||e.at.slice(0,10)<=filters.to)&&
    (!filters.important||e.hints.length>0||Boolean(e.taskReference))&&
    (!q||[e.title,e.companyName,e.summary,e.detail,e.proof,...e.labels,...e.people.flatMap(p=>[p.name,p.role])].join(' ').toLocaleLowerCase('de').includes(q))
  // Storage IDs vary by installation. Keep equal-time source events on the
  // same page everywhere, retaining local IDs only for true source ties.
  ).sort((a,b)=>(a.at.localeCompare(b.at)||a.externalId.localeCompare(b.externalId,'en')||a.id.localeCompare(b.id))*(filters.ascending?1:-1));
}

/** Project existing sample records into the shared chronological representation.
 * IDs are stable provider IDs scoped to the mailbox; do not merge on a name or date.
 * The native sample CRM IDs remain the only record links.
 */
export function roundChronology(rows:Case[]) {
  const events=new Map<string,TimelineEvent>();
  const origins=new Map<string,{contact:number;message:string}[]>();
  for(const c of rows)for(const m of c.messages){
    const id=c.account+'|'+m.providerId;
    const person={externalId:id+'|'+c.id,contactExternalId:c.ref,companyExternalId:c.companyRef,contactId:c.contactId||undefined,companyId:c.companyId||undefined,role:m.kind==='Ausgang'?'AN':'VON',name:c.name,detail:c.job,proof:m.manual?'Vermerk ohne Original':'Testbeleg',source:''};
    const origin=origins.get(id)??[];
    if(!origin.some(o=>o.contact===c.id))origin.push({contact:c.id,message:m.providerId});
    origins.set(id,origin);
    const old=events.get(id);
    if(old){
      if(!old.people.some(p=>p.externalId===person.externalId))old.people.push(person);
      if(old.companyId!==c.companyId){old.companyId=undefined;old.companyExternalId='';old.companyName='Firmenzuordnung offen';old.assignment='F_OFFEN';}
      continue;
    }
    events.set(id,{id,externalId:id,companyExternalId:c.companyRef,companyId:c.companyId||undefined,companyName:c.firm,at:m.day,dateLabel:m.day,kind:m.kind,title:m.subject,summary:m.manual?'Vermerk ohne Original':m.body.length>280?m.body.slice(0,280)+' …':m.body,proof:m.manual?'CRM_AUSZUG':'Testbeleg',assignment:c.companyId?'VERKNÜPFT':'F_OFFEN',gmailId:'',threadId:'',labels:[],source:'',detail:m.body.length>280?m.body:'',taskReference:'',hints:[],people:[person]});
  }
  return {events:[...events.values()],origins};
}
