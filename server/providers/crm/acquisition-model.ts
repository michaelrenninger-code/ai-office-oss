import {researchIndustry} from './industry-catalog.js';
import type {TimelineInput} from './acquisition-timeline.js';
/** Evidence is separate from sales activity. This module has no database or mail dependency. */
export type Kind = 'program'|'part'|'customerIndustry'|'application'|'purchasing'|'email'|'research'|'industryDetail'|'classification'|'sourceProfile';
export type Scope = 'company'|'group'|'unknown';
export type Grade = 'A'|'B'|'C'|'none';
export type AddressQuality = 'direct'|'derived'|'uncertain'|'general'|'missing'|'historical'|'bounced';
export interface FactInput {
  key:string; kind:Kind; label:string; detail:string; source:string; locator:string;
  scope:Scope; grade:Grade; state:string; contactExternalId?:string;
  observedAt?:string; address?:string; pattern?:string;
}
export interface Fact extends FactInput { id:string; revision:number; companyId:string; contactId?:string; sourceId:string }
export interface CompanyInput {
  externalId:string; name:string; industry:string; country?:string; website?:string; description?:string; companyId?:string;
  contacts:{ externalId:string; name:string; country?:string; jobTitle?:string; contactId?:string }[];
  facts:FactInput[];
}
export interface Bundle { version:1; mandate:string; label:string; programIndustries:string[]; companies:CompanyInput[]; events?:TimelineInput[] }
export interface SourceField {field:string;value:string;column:number}
export function sourceFields(fact:Pick<FactInput,'kind'|'detail'>):SourceField[] {
  if(!['classification','sourceProfile'].includes(fact.kind))return [];
  try {const v:unknown=JSON.parse(fact.detail);return Array.isArray(v)?v.filter((x:unknown):x is SourceField=>typeof x==="object"&&x!==null&&"field" in x&&"value" in x&&"column" in x&&typeof x.field==='string'&&typeof x.value==='string'&&Number.isInteger(x.column)):[];} catch{return [];}
}
const summaryFields=new Set(['DEMOMETAL-Entscheidung','DEMOMETAL-Entscheidung ƒ','Zusatzlabels','Zusatzlabels ƒ','Recherche-Label','Firmenstatus / Sperre','AP-Status','E-Mail-Status','Priorität (Vorgänge)','Warengruppe / Zuständigkeit','Ebene','Mandat']);
function sourceLabels(facts:Fact[]):SourceField[]{return facts.flatMap(f=>f.kind==='classification'?sourceFields(f):[]).filter(f=>summaryFields.has(f.field));}
export interface ContactSummary { country?:string; id:string; name:string; role:string; quality:AddressQuality; current:boolean; purchasing:boolean; evidenceAddress:string; sourceLabels:SourceField[] }
export interface Employment {id:string;contactId:string;name:string;validFrom:string|null;validTo:string|null}
export interface CompanySummary {
  country?: string;
  employment?:Employment[];
  id:string; name:string; industry:string; description:string; industryDetail:string; sourceLabels:SourceField[];
  eligible:boolean; program:'company'|'group'|'open'|'na'; verifiedParts:number; candidates:number;
  customerIndustries:string[]; applications:string[]; contacts:ContactSummary[];
  research:string; nextStep:string; sources:number; contactsKnown:boolean;
}
const normalize = (value:string) => value.normalize('NFKC').trim().toLocaleLowerCase('de');
export const applicable = (industry:string, configured:string[]) => configured.some(x=>normalize(researchIndustry(x))===normalize(researchIndustry(industry)));
export function latestFacts<T extends {key:string;revision:number}>(facts:T[]):T[] {
  const keys=new Map<string,T>();
  for(const fact of facts) if(!keys.has(fact.key)||keys.get(fact.key)!.revision<fact.revision) keys.set(fact.key,fact);
  return [...keys.values()];
}
export const isEvidence = (fact:Pick<FactInput,'source'|'locator'>) => Boolean(fact.source.trim()&&fact.locator.trim());
export function verifiedPart(fact:FactInput):boolean {
  return fact.kind==='part'&&['A','B'].includes(fact.grade)&&fact.scope==='company'&&fact.state==='verified'&&isEvidence(fact);
}
export function quality(f?:FactInput):AddressQuality {
  if(!f) return 'missing';
  if(f.state==='historical'||f.state==='bounced') return f.state;
  if(f.state==='general') return 'general';
  if(!f.address) return 'missing';
  if(f.state==='direct'&&isEvidence(f)) return 'direct';
  if(f.state==='derived'&&isEvidence(f)&&[...(f.pattern??'').matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].some(m=>m[0].toLowerCase()!==f.address?.toLowerCase())) return 'derived';
  return 'uncertain';
}
export function summarizeCompany(
  company:{id:string;name:string;industry:string;description:string;country?:string}, configured:string[],
  contacts:{id:string;name:string;current:boolean;hasAddress:boolean}[], raw:Fact[], contactsKnown=true,
):CompanySummary {
  const facts=latestFacts(raw), eligible=applicable(company.industry,configured);
  const programs=facts.filter(x=>x.kind==='program'&&x.state==='verified'&&isEvidence(x));
  const terms=(kind:Kind)=>[...new Set(facts.filter(x=>x.kind===kind&&x.scope==='company'&&x.state==='verified'&&isEvidence(x)).map(x=>x.label))].sort();
  const people=contacts.map(c=>{
    const f=facts.filter(x=>x.contactId===c.id);
    const role=f.find(x=>x.kind==='purchasing');
    const address=f.find(x=>x.kind==='email');
    const current=c.current&&role?.state!=='historical';
    const country=f.flatMap(sourceFields).find(field=>field.field==='contactCountry')?.value;
    return {id:c.id,name:c.name,...(country?{country}:{}),role:role?.label??'',current,purchasing:current&&role?.state==='verified'&&isEvidence(role),evidenceAddress:address?.address??'',sourceLabels:sourceLabels(f),quality:!current?'historical' as const:address?quality(address):c.hasAddress?'uncertain' as const:'missing' as const};
  });
  const research=facts.find(x=>x.kind==='research');
  return {...company,industry:researchIndustry(company.industry),industryDetail:facts.find(x=>x.kind==='industryDetail'&&!x.contactId)?.detail??'',sourceLabels:sourceLabels(facts.filter(x=>!x.contactId)),eligible,program:!eligible?'na':programs.some(x=>x.scope==='company')?'company':programs.some(x=>x.scope==='group')?'group':'open',
    verifiedParts:new Set(facts.filter(verifiedPart).map(x=>x.key)).size,
    candidates:new Set(facts.filter(x=>x.kind==='part'&&x.grade==='C').map(x=>x.key)).size,
    customerIndustries:eligible?terms('customerIndustry'):[],applications:eligible?terms('application'):[],
    contacts:people,contactsKnown,research:research?.label??'Nicht geprüft',nextStep:research?.detail??'',
    sources:new Set(facts.filter(isEvidence).map(x=>x.sourceId)).size};
}
export const metrics={
  companies:(_r:CompanySummary)=>true,
  programs:(r:CompanySummary)=>r.program==='company',
  groups:(r:CompanySummary)=>r.program==='group',
  parts:(r:CompanySummary)=>r.verifiedParts>0,
  noContacts:(r:CompanySummary)=>r.contactsKnown&&r.contacts.filter(c=>c.current).length===0,
  buyers:(r:CompanySummary)=>r.contacts.some(c=>c.purchasing),
  direct:(r:CompanySummary)=>r.contacts.some(c=>c.purchasing&&c.quality==='direct'),
  derived:(r:CompanySummary)=>r.contacts.some(c=>c.purchasing&&c.quality==='derived'),
  noBuyingContact:(r:CompanySummary)=>r.contactsKnown&&!r.contacts.some(c=>c.purchasing),
  programNoAddress:(r:CompanySummary)=>r.program==='company'&&r.contactsKnown&&!r.contacts.some(c=>c.purchasing&&['direct','derived'].includes(c.quality)),
  programNoParts:(r:CompanySummary)=>r.program==='company'&&!r.verifiedParts,
  patternOpen:(r:CompanySummary)=>r.contacts.some(c=>c.purchasing&&['uncertain','missing'].includes(c.quality)),
  historical:(r:CompanySummary)=>!!r.employment?.some(e=>e.validTo)||r.contacts.some(c=>!c.current||c.quality==='historical'),
  candidates:(r:CompanySummary)=>r.candidates>0,
} satisfies Record<string,(r:CompanySummary)=>boolean>;
export type Metric=keyof typeof metrics;
export function personCounts(rows:CompanySummary[]) {
  const p=new Map(rows.flatMap(r=>r.contacts.filter(c=>c.current)).map(c=>[c.id,c]));
  const people=[...p.values()], buyers=people.filter(c=>c.purchasing);
  return {people:people.length,buyers:buyers.length,direct:buyers.filter(c=>c.quality==='direct').length,
    derived:buyers.filter(c=>c.quality==='derived').length,open:buyers.filter(c=>['missing','uncertain','general','bounced'].includes(c.quality)).length};
}
export function pastAssignments(company: CompanySummary) {
  const periods = (company.employment ?? []).filter((p) => p.validTo);
  const known = new Set(periods.map((p) => p.contactId));
  const others = company.contacts
    .filter(
      (c) => (!c.current || c.quality === 'historical') && !known.has(c.id),
    )
    .map((c) => ({
      id: c.id,
      contactId: c.id,
      name: c.name,
      validFrom: null,
      validTo: null,
    }));
  return [...periods, ...others].sort(
    (a, b) =>
      (b.validTo ?? '').localeCompare(a.validTo ?? '') ||
      a.name.localeCompare(b.name),
  );
}
