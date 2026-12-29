import {protectsMandate} from './acquisition-boundary.js';
import { visibleCorrespondence } from './acquisition-mail-access.js';
import {activeMandateRole,mandateAccess,legacyEnabled,mandatePrefix} from './acquisition-access.js';
import { reviewedImportTarget as importTarget } from './acquisition-import-grants.js';
import {isCountry} from './geography.js';
import {bundleInput} from './acquisition-input.js';
import {employmentByCompany} from './acquisition-employment.js';
import {createHash} from 'node:crypto';
import type {QueryAdapter,Row} from '@nocobase/db';
import {z} from 'zod';
import {compileFilter,conditions,outputFields,requireCapability,type Actor} from './authorization.js';
import {CrmError,definitions,toText,industries,stages,type CrmRecord,type Entity} from './schema.js';
import {type CrmService} from './service.js';
import {applicable,latestFacts,summarizeCompany,type Bundle,type CompanySummary,type Fact} from './acquisition-model.js';

import {roundChronology,type TimelineEvent,type TimelineInput,type TimelinePersonInput} from './acquisition-timeline.js';
import {officeRound} from './office-round.js';
import {project} from './office-sales-logic.js';
import {sampleAcquisitionBundle} from './acquisition-sample.js';
import {currentResearchIndustry,industrialIndustry} from './industry-catalog.js';

const hash=(...parts:string[])=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const str=(length:number)=>z.string().max(length);
export {bundleInput};
const key=str(128).min(1);
export const importInput=z.strictObject({action:z.enum(['preview','commit']),bundle:bundleInput,confirmation:str(64).optional(),details:z.boolean().optional()});
export const viewInput=z.object({projectId:z.uuid().optional(),profileId:key.optional(),mandate:str(80).optional(),companyId:key.optional(),contactId:key.optional(),timeline:z.enum(['1','mail','original']).optional(),eventId:key.optional()});
type ReadResult={rows:CrmRecord[];available:boolean};
export interface MandateView {id?:string;slug:string;label:string;programIndustries:string[]}
export interface AcquisitionView {mandates:MandateView[];active:string;rows:CompanySummary[];opportunities:{id:string;name:string;companyId:string;stage:string}[];importEnabled:boolean;nativeInventory?:boolean;privateArchive?:boolean;sample:boolean;contactsKnown:boolean;pipelineKnown:boolean}
export interface CompanyAcquisition {mandate:MandateView;summary:CompanySummary;facts:Fact[];history:Fact[]}
type ReviewCode = 'blocked' | 'linked' | 'ambiguous' | 'new';
type Difference = { field: string; current: string; incoming: string };
function differencesFor<T extends object>(record: CrmRecord, source: T, fields: (keyof T & string)[]) {
  const differences: Difference[] = [];
  for (const field of fields) {
    if (!Object.hasOwn(record, field)) continue;
    const incoming = toText(source[field]);
    const current = toText(record[field]);
    if (!incoming.trim() || incoming === current) continue;
    if (field === 'industry') {
      const mapped = industrialIndustry(incoming)?.code;
      if (mapped && mapped === (industrialIndustry(current)?.code ?? current)) continue;
    }
    differences.push({ field, current, incoming });
  }
  return differences;
}
const candidateLimit = 20;
type Candidate = {id:string; name:string; website?:string; city?:string; country?:string; jobTitle?:string};
export interface ReviewRow {
  externalId:string; code:ReviewCode; source:string; companyId?:string;
  candidates:Candidate[]; moreCandidates?:boolean; issues:string[];
  differences:Difference[];
  contacts:{externalId:string; contactId?:string; code:ReviewCode; candidates:Candidate[]; moreCandidates?:boolean; differences?:Difference[]}[];
}
export interface ImportPreview {rows?:ReviewRow[];companies:number;contacts:number;facts:number;events:number;participants:number;newCompanies:number;newContacts:number;linkedCompanies:number;linkedContacts:number;conflicts:string[];enabled:boolean;token:string;committed?:boolean}
const s=(r:Row,k:string)=>toText(r[k]);
function readList(value:unknown):string[] {
  try {const v:unknown=typeof value==='string'?JSON.parse(value):value;return Array.isArray(v)?v.map(toText):[];} catch{return [];}
}
const mandateView=(r:Row):MandateView=>({id:s(r,'id'),slug:s(r,'slug'),label:s(r,'label'),programIndustries:readList(r.programIndustries)});
async function readable(service:CrmService,actor:Actor,entity:Entity,required:string[],q:QueryAdapter,companyId?:string):Promise<ReadResult>{
  try {
    const fields=outputFields(entity,await conditions(actor,entity,'read'));
    if(!required.every(k=>fields.includes(k)))return {rows:[],available:false};
    const rows:CrmRecord[]=[];
    for(let page=1;;page++){
      const result=await service.list(actor,entity,{page,pageSize:1000,sort:'-createdAt',...(companyId?(entity==='companies'?{ids:companyId}:{companyId}):{})},q);
      rows.push(...result.data);if(rows.length>=result.total||!result.data.length)break;
    }
    return {rows,available:true};
  } catch(e) {if(e instanceof CrmError&&e.status===403)return {rows:[],available:false};throw e;}
}
// Slugs are owner-relative. A shared operator must never combine two
// mandates under one selected name or silently fall back to another one.
function checkMandate(mandates: Row[], slug?: string) {
  if (!slug) return;
  const matching = mandates.filter(m => m.slug === slug);
  if (!matching.length) throw new CrmError('forbidden', 403);
  if (matching.length > 1) throw new CrmError('conflict', 409);
}
function factFrom(row:Row,source:Row|undefined):Fact {
  return {id:s(row,'id'),key:s(row,'factKey'),revision:Number(row.revision),companyId:s(row,'companyId'),contactId:s(row,'contactId')||undefined,
    sourceId:s(row,'sourceId'),kind:s(row,'kind') as Fact['kind'],scope:s(row,'scope') as Fact['scope'],grade:s(row,'grade') as Fact['grade'],
    state:s(row,'state'),label:s(row,'label'),detail:s(row,'detail'),source:source?s(source,'source'):'',locator:source?s(source,'locator'):'',
    observedAt:s(row,'observedAt'),address:s(row,'address'),pattern:s(row,'pattern')};
}
function nativeContact(r:CrmRecord){return {id:r.id,name:r.name,current:r.employed!==false&&r.employed!==0,hasAddress:!!r.email};}
type Projection={companies:string[],contacts:string[],sources:string[],opportunities:string[]};
// Keep original references on the server. They must never be serialized by the list endpoint.
const scopedResearch = new WeakMap<CompanySummary, Fact[]>();
export function currentResearchFacts(company:CompanySummary) {
  return scopedResearch.get(company) ?? [];
}
async function dataFor(service:CrmService,actor:Actor,mandates:Row[],slug?:string,companyId?:string,scope?:Projection,q=service.database.query()) {
  const selected=slug??toText(mandates[0]?.slug);
  const [companies,contacts,opportunities]=await Promise.all([
    readable(service,actor,'companies',['id','name','industry'],q,companyId),
    readable(service,actor,'contacts',['id','name','companyId','email','jobTitle','employed'],q),
    readable(service,actor,'opportunities',['id','name','companyId','stage'],q,companyId),
  ]);
  if(!companies.available)throw new CrmError('forbidden',403);
  if(scope){
    companies.rows=companies.rows.filter(c=>scope.companies.includes(c.id));
    contacts.rows=contacts.rows.filter(c=>scope.contacts.includes(c.id));
    opportunities.rows=opportunities.rows.filter(o=>scope.opportunities.includes(o.id));
  }
  const companyMap=new Map(companies.rows.map(r=>[r.id,r]));
  const contactsByCompany=new Map<string,CrmRecord[]>();
  for(const c of contacts.rows){const id=toText(c.companyId);const row=contactsByCompany.get(id)??[];row.push(c);contactsByCompany.set(id,row);}
  const employers=new Map(contacts.rows.map(c=>[c.id,toText(c.companyId)])), assigned=new Set<string>(), details:CompanyAcquisition[]=[];
  const collected:CompanySummary[]=[];
  for(const m of mandates){
    const mid=s(m,'id'),mv=mandateView(m);
    const members=await q.selectFrom('officeAcqMembers').selectAll().where('mandateId','=',mid).execute();
    for(const member of members)assigned.add(s(member,'companyId'));
    if((!companyId || slug !== undefined) && mv.slug !== selected)continue;
    const people=await q.selectFrom('officeAcqPeople').selectAll().where('mandateId','=',mid).execute();
    // Only permitted native contact fields and records can expose personal research data.
    const permittedPeople=new Set(people.filter(p=>{
      const employer=employers.get(s(p,'contactId'));
      return employer!==undefined&&(!scope||employer===s(p,'companyId'));
    }).map(p=>s(p,'contactId')));
    const visibleMembers=new Set(members.map(r=>s(r,'companyId')).filter(id=>companyMap.has(id)));
    const employment=await employmentByCompany(q,contacts.rows.filter(c=>permittedPeople.has(c.id)),visibleMembers);
    const scopedFacts=q.selectFrom('officeAcqFacts').selectAll().where('mandateId','=',mid);
    const raw=await (companyId?scopedFacts.where('companyId','=',companyId):scopedFacts).execute();
    const sources=await q.selectFrom('officeAcqSources').selectAll().where('mandateId','=',mid).execute();
    const sourceMap=new Map(sources.map(r=>[s(r,'id'),r]));
    const grouped=new Map<string,Fact[]>();
    // A replacement may move to another source or person outside this project.
    // Determine the head first, otherwise filtering resurrects the old evidence.
    const heads=new Map<string,Row>();
    const allowedSources=new Set(scope?.sources);
    if(scope)for(const r of raw){
      const key=s(r,'factKey'), head=heads.get(key);
      if(!head||Number(r.revision)>Number(head.revision))heads.set(key,r);
    }
    const readableFact=(r:Row)=>companyMap.has(s(r,'companyId'))&&allowedSources.has(s(r,'sourceId'))&&
      (!r.contactId||(permittedPeople.has(s(r,'contactId'))&&employers.get(s(r,'contactId'))===s(r,'companyId')));
    for(const r of raw){
      const head=heads.get(s(r,'factKey'));
      if(scope&&(!head||!readableFact(head)||!readableFact(r)))continue;
      const id=s(r,'companyId'), cid=s(r,'contactId');
      if(!companyMap.has(id)||(cid&&!permittedPeople.has(cid)))continue;
      const v=grouped.get(id)??[]; v.push(factFrom(r,sourceMap.get(s(r,'sourceId'))));grouped.set(id,v);
    }
    for(const member of members){
      const id=s(member,'companyId'), c=companyMap.get(id);
      if(!c||(companyId&&id!==companyId))continue;
      const facts=grouped.get(id)??[], people=(contactsByCompany.get(id)??[]).filter(p=>permittedPeople.has(p.id));
      const industry = currentResearchIndustry(toText(c.industry), s(member, 'industry'), industries);
      const summary=summarizeCompany({id,name:c.name,industry,description:toText(c.description),...(c.country?{country:toText(c.country)}:{})},mv.programIndustries,people.map(nativeContact),facts,contacts.available);
      if(scope)scopedResearch.set(summary,latestFacts(facts).sort((a,b)=>a.id.localeCompare(b.id)));
      summary.employment=employment.get(id)??[];
      if(companyId){const current=latestFacts(facts), latest=new Set(current.map(f=>f.id));details.push({mandate:mv,summary,facts:current,history:facts.filter(f=>!latest.has(f.id))});}
      else collected.push(summary);
    }
  }
  if(companyId)return {mandates,details,companies,contacts,opportunities,collected,selected};
  if(!selected)for(const c of companies.rows){
    if(assigned.has(c.id))continue;
    collected.push(summarizeCompany({id:c.id,name:c.name,industry:toText(c.industry)||'Nicht zugeordnet',description:toText(c.description),...(c.country?{country:toText(c.country)}:{})},[],(contactsByCompany.get(c.id)??[]).map(nativeContact),[],contacts.available));
  }
  return {mandates,details,companies,contacts,opportunities,collected,selected};
}
export async function acquisitionView(service:CrmService,actor:Actor,slug?:string,scope?:Projection,q=service.database.query()):Promise<AcquisitionView>{
  const access=await mandateAccess(q,actor);
  if(!access.root&&(!access.read.length||slug===''))throw new CrmError('forbidden',403);
  checkMandate(access.read,slug??toText(access.read[0]?.slug));
  const d=await dataFor(service,actor,access.read,slug,undefined,scope,q),ids=new Set(d.collected.map(r=>r.id));
  return {mandates:d.mandates.filter(m=>!scope||m.slug===d.selected).map(mandateView),active:toText(d.selected),rows:d.collected,
    opportunities:d.opportunities.rows.filter(r=>ids.has(toText(r.companyId))).map(r=>({id:r.id,name:r.name,companyId:toText(r.companyId),stage:toText(r.stage)})),
    importEnabled:access.read.some(m=>m.slug===d.selected&&access.write.has(s(m,'id'))),nativeInventory:access.root,privateArchive:access.privateImport&&d.selected==='demometal'&&legacyEnabled(d.selected),sample:process.env.APP_SAMPLE_DATA==='true',
    contactsKnown:d.contacts.available,pipelineKnown:d.opportunities.available};
}
export async function companyAcquisition(service:CrmService,actor:Actor,id:string,slug?:string,scope?:Projection):Promise<CompanyAcquisition[]>{
  const { read, root } = await mandateAccess(service.database.query(),actor);
  if (slug === '' && !root) throw new CrmError('forbidden',403);
  checkMandate(read,slug);
  await service.get(actor,'companies',id);
  return (await dataFor(service,actor,read,slug,id,scope)).details;
}
const normalized=(v:string)=>v.normalize('NFKC').trim().toLocaleLowerCase('de');
const domain=(v:string)=>{try{return new URL(/^https?:\/\//i.test(v)?v:'https://'+v).hostname.replace(/^www\./,'').toLowerCase();}catch{return '';}};
const website=(v?:string)=>v&&domain(v)?(/^https?:\/\//i.test(v)?v:'https://'+v):undefined;
// Check the full input before classifying a row. A collision must not
// let its first occurrence through as a new record or a confirmed link.
function occurrences() {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  function add(value: string) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return { seen, repeated, add };
}

// Keep one extra position so the UI can report truncated candidate lists.
// Index only records already projected for the current reader.
function candidatePositions() {
  const groups = new Map<string, number[]>();
  return {
    add(key: string, position: number) {
      if (!key) return;
      const group = groups.get(key) ?? [];
      if (group.length <= candidateLimit) group.push(position);
      groups.set(key, group);
    },
    get: (key: string) => groups.get(key) ?? [],
  };
}

async function plan(service:CrmService,actor:Actor,bundle:Bundle,q:QueryAdapter,details=false,sample=false,receipt=false) {
  const target=await importTarget(q,actor,bundle.mandate,hash(actor.id,bundle.mandate),sample);
  const mid=target.id,existing=await q.selectFrom('officeAcqMembers').selectAll().where('mandateId','=',mid).execute();
  const linked=await q.selectFrom('officeAcqPeople').selectAll().where('mandateId','=',mid).execute();
  const [companies,contacts]=await Promise.all([readable(service,actor,'companies',['id','name','website','industry'],q),readable(service,actor,'contacts',['id','name','companyId','email','jobTitle','employed'],q)]);
  const conflicts:string[]=[];
  const byCompany = new Map(existing.map(row=>[s(row,'externalId'),row]));
  const byContact = new Map(linked.map(row=>[s(row,'externalId'),row]));
  const nativeCompanies = new Map(companies.rows.map(row=>[row.id,row]));
  const nativeContacts = new Map(contacts.rows.map(row=>[row.id,row]));
  const assignedCompanies = new Set(existing.map(row=>s(row,'companyId')));
  const assignedContacts = new Set(linked.map(row=>s(row,'contactId')));
  const names = candidatePositions(), domains = candidatePositions(), contactNames = candidatePositions();
  companies.rows.forEach((row, i) => {
    names.add(normalized(row.name), i);
    if (row.website) domains.add(domain(toText(row.website)), i);
  });
  const personKey = (companyId: string, name: string) => JSON.stringify([companyId, normalized(name)]);
  contacts.rows.forEach((row, i) => contactNames.add(personKey(toText(row.companyId), row.name), i));
  const companyKeys = occurrences(), contactKeys = occurrences();
  const companyTargets = occurrences(), contactTargets = occurrences();
  const resolveCompany = (c:Bundle['companies'][number]) => {
    const member = byCompany.get(c.externalId);
    return member ? s(member,'companyId') : c.companyId;
  };
  const resolveContact = (p:Bundle['companies'][number]['contacts'][number]) => {
    const prior = byContact.get(p.externalId);
    return prior ? s(prior,'contactId') : p.contactId;
  };
  for (const c of bundle.companies) {
    companyKeys.add(c.externalId);
    const id = resolveCompany(c);
    if (id && nativeCompanies.has(id)) companyTargets.add(id);
    for (const p of c.contacts) {
      contactKeys.add(p.externalId);
      const pid = resolveContact(p);
      if (pid && nativeContacts.has(pid)) contactTargets.add(pid);
    }
  }
  const seen = companyKeys.seen, seenContacts = contactKeys.seen;
  let newCompanies=0,newContacts=0,linkedCompanies=0,linkedContacts=0,facts=0;
  const rows:ReviewRow[]=[];
  const readableTargets = companies.available && contacts.available;
  // The write path never replaces an existing mandate's program list.
  // Flag an incompatible source before offering a confirmation.
  const mandate = await q.selectFrom('officeAcqMandates')
    .select('programIndustries').where('id', '=', mid).executeTakeFirst();
  if (mandate && JSON.stringify(readList(mandate.programIndustries)) !== JSON.stringify(bundle.programIndustries))
    conflicts.push('PROGRAM_INDUSTRIES_MISMATCH');
  const planned=bundle.companies.map(c=>{
    const start=conflicts.length;
    if(c.country&&!isCountry(c.country))conflicts.push(c.externalId+': ungültiger Ländercode');
    if(companyKeys.repeated.has(c.externalId))conflicts.push(c.externalId+': doppelte Firmen-ID');
    const member=byCompany.get(c.externalId);
    // Re-imports may omit the original industry but cannot replace source evidence.
    const sourceIndustry = member ? s(member, 'industry') : c.industry;
    if (member && c.industry.trim() && c.industry !== sourceIndustry &&
        (industrialIndustry(c.industry)?.code ?? c.industry.trim()) !==
        (industrialIndustry(sourceIndustry)?.code ?? sourceIndustry.trim()))
      conflicts.push('SOURCE_INDUSTRY_MISMATCH:' + c.externalId);
    const id=resolveCompany(c);
    if(member&&c.companyId&&c.companyId!==id)conflicts.push(c.externalId+': vorhandene Zuordnung darf nicht geändert werden');
    const native=id ? nativeCompanies.get(id) : undefined;
    if(id&&native&&!member&&assignedCompanies.has(id))conflicts.push(c.externalId+': CRM-Unternehmen bereits im Mandat zugeordnet');
    if(id&&!native)conflicts.push(c.externalId+': CRM-Unternehmen fehlt oder nicht lesbar');
    if(id&&companyTargets.repeated.has(id))conflicts.push(c.externalId+': CRM-Unternehmen mehrfach zugeordnet');
    const matches = id ? [] : [...new Set([
      ...names.get(normalized(c.name)),
      ...domains.get(c.website ? domain(c.website) : ''),
    ])].sort((a,b)=>a-b).map(i=>companies.rows[i]);
    if(matches.length)conflicts.push(c.externalId+': Namens-/Domain-Kollision; CRM-ID explizit zuordnen');
    const keys=new Set<string>();
    for(const f of c.facts){
      if(keys.has(f.key))conflicts.push(c.externalId+': doppelter Belegschlüssel '+f.key);keys.add(f.key);
      if(f.contactExternalId&&!c.contacts.some(p=>p.externalId===f.contactExternalId))conflicts.push(c.externalId+': unbekannte Beleg-Kontakt-ID');
      if(['program','customerIndustry','application'].includes(f.kind)&&!applicable(sourceIndustry,bundle.programIndustries))conflicts.push(c.externalId+': branchenspezifischer Beleg nicht anwendbar');
      if(['classification','sourceProfile','industryDetail'].includes(f.kind)&&(f.state!=='sourceRecorded'||f.grade!=='none'))conflicts.push(c.externalId+': Quellprofil darf kein verifizierter Beleg sein');
      if(['email','purchasing'].includes(f.kind)&&!f.contactExternalId)conflicts.push(c.externalId+': Personenbeleg ohne Kontakt');
      facts++;
    }
    // Contacts are only ready if their company and its evidence pass review.
    const companyReady = readableTargets && conflicts.length === start;
    const contactRows:ReviewRow['contacts']=[];
    const people=c.contacts.map(p=>{
      const contactStart=conflicts.length;
      if(p.country&&!isCountry(p.country))conflicts.push(p.externalId+': ungültiger Ländercode');
      if(contactKeys.repeated.has(p.externalId))conflicts.push(p.externalId+': doppelte Kontakt-ID');
      const prior=byContact.get(p.externalId),pid=resolveContact(p);
      if(prior&&p.contactId&&p.contactId!==pid)conflicts.push(p.externalId+': Zuordnung darf nicht geändert werden');
      const contact = pid ? nativeContacts.get(pid) : undefined;
      if(pid&&contact&&!prior&&assignedContacts.has(pid))conflicts.push(p.externalId+': CRM-Kontakt bereits im Mandat zugeordnet');
      // An existing receipt serves the completed operation. Its contact must
      // still be readable but may have moved since the evidence was written.
      const needsCurrentEmployer = !receipt || !prior;
      if (pid && (!contact || (needsCurrentEmployer && toText(contact.companyId) !== id)))
        conflicts.push(p.externalId + ': Kontakt gehört nicht zur zugeordneten Firma oder ist nicht lesbar');
      if(pid&&contactTargets.repeated.has(pid))conflicts.push(p.externalId+': CRM-Kontakt mehrfach zugeordnet');
      const options = !pid && native ? contactNames.get(personKey(native.id,p.name)).map(i=>contacts.rows[i]) : [];
      if(options.length)conflicts.push(p.externalId+': Kontaktkollision; CRM-ID explizit zuordnen');
      const code: ReviewCode = !companyReady ? 'blocked'
        : options.length ? 'ambiguous'
        : conflicts.length > contactStart ? 'blocked'
        : pid ? 'linked' : 'new';
      if (code === 'linked') linkedContacts++;
      if (code === 'new') newContacts++;
      if(details)contactRows.push({
        externalId:p.externalId,contactId:contact?.id,
        differences: contact && native && contact.companyId === native.id
          ? differencesFor(contact, p, ['name','jobTitle'])
          : [],
        code,
        moreCandidates:companyReady && options.length>candidateLimit,
        candidates:companyReady ? options.slice(0,candidateLimit).map(({id,name,jobTitle})=>({
          id,name,...(jobTitle?{jobTitle:toText(jobTitle)}:{}),
        })) : [],
      });
      return {p,pid,contact,correctedEmployer:!!prior && s(prior,'companyId')!==id};
    });
    // Both compact and detailed previews count only resolved rows.
    const code: ReviewCode = !readableTargets ? 'blocked'
      : matches.length ? 'ambiguous'
      : conflicts.length > start ? 'blocked'
      : id ? 'linked' : 'new';
    if (code === 'linked') linkedCompanies++;
    if (code === 'new') newCompanies++;
    if(details){
      const issues=conflicts.slice(start);
      const differences = native
        ? differencesFor(native, c, ['name', 'industry', 'website', 'description', 'country'])
        : [];
      rows.push({
        externalId:c.externalId, companyId:native?.id, source:bundle.label,
        code,
        moreCandidates:readableTargets && matches.length>candidateLimit,
        candidates:readableTargets?matches.slice(0,candidateLimit).map(r=>({
          id:r.id,name:r.name,website:toText(r.website),
          ...(r.city?{city:toText(r.city)}:{}),
          ...(r.country?{country:toText(r.country)}:{}),
        })):[],
        issues,differences,contacts:contactRows,
      });
    }
    return {c,id,member,native,people};
  });
  const eventIds=new Set<string>(),edgeIds=new Set<string>();
  for(const event of bundle.events??[]){
    if(eventIds.has(event.externalId))conflicts.push(event.externalId+': doppelte Ereignis-ID');eventIds.add(event.externalId);
    if(event.companyExternalId&&!seen.has(event.companyExternalId))conflicts.push(event.externalId+': unbekannte Firmen-ID');
    for(const person of event.people){
      if(edgeIds.has(person.externalId))conflicts.push(event.externalId+': doppelte Personenbeteiligung');edgeIds.add(person.externalId);
      if(person.contactExternalId&&!seenContacts.has(person.contactExternalId))conflicts.push(event.externalId+': unbekannte Kontakt-ID');
      if(person.companyExternalId&&!seen.has(person.companyExternalId))conflicts.push(event.externalId+': unbekannte Personen-Firmen-ID');
    }
  }
  if(!companies.available||!contacts.available)conflicts.push('CRM-Leseberechtigungen für Zuordnungsprüfung fehlen');
  // The confirmation is for the records actually read at preview time.
  // Stable IDs alone miss a change to an explicitly linked CRM record.
  const targets = planned.map(({ id, member, native, people }) => ({
    id,
    native,
    industry: member?.industry,
    people: people.map(({ pid, contact }) => ({ pid, contact })),
  }));
  // The target of a reviewed import also includes the append-only histories.
  const factKeys = new Set(bundle.companies.flatMap(c => c.facts.map(f => hash(mid,c.externalId,f.key))));
  const eventKeys = new Set((bundle.events ?? []).map(e => hash(mid,e.externalId)));
  const heads = async (table:string, column:string, keys:Set<string>) => {
    const versions = new Map<string,number>();
    const ordered = [...keys].sort();
    for (let offset = 0; offset < ordered.length; offset += 400) {
      const rows = await q.selectFrom(table)
        .select(column)
        .select(eb => [eb.fn.max('revision').as('latest')])
        .where('mandateId', '=', mid)
        .where(column, 'in', ordered.slice(offset, offset + 400))
        .groupBy(column)
        .execute();
      for (const row of rows) versions.set(s(row, column), Number(row.latest));
    }
    return ordered.map(id => [id, versions.get(id) ?? 0]);
  };
  const reviewed = [
    await heads('officeAcqFacts','factKey',factKeys),
    await heads('officeAcqEvents','eventKey',eventKeys),
  ];
  const summary:ImportPreview={companies:bundle.companies.length,contacts:seenContacts.size,facts,events:eventIds.size,participants:edgeIds.size,newCompanies,newContacts,linkedCompanies,linkedContacts,conflicts,enabled:!sample,token:hash(actor.id,mid,JSON.stringify(target.assignments),JSON.stringify(bundle),JSON.stringify(targets),JSON.stringify(reviewed),JSON.stringify(conflicts))};
  if(details)summary.rows=rows;
  return {mid,planned,summary,target};
}
type ImportSubmission = { key: string; onReplay: () => void };
type ImportReceipt = ImportPreview & { reviewedMandateId?: string };
async function applyAcquisition(service:CrmService,actor:Actor,action:'preview'|'commit',bundle:Bundle,confirmation?:string,sample=false,submission?:ImportSubmission,details=false):Promise<ImportPreview>{
  if(actor.via||actor.origin)throw new CrmError('forbidden',403);
  if(sample)await requireCapability(actor,'manage','settings');
  const privateId = hash(actor.id, bundle.mandate);
  const authorize=()=>importTarget(service.database.query(),actor,bundle.mandate,privateId,sample);
  // CRM contacts have no native country column. Keep an explicit person
  // country in that person's append-only profile, separate from the company.
  bundle={...bundle,companies:bundle.companies.map(c=>({
    ...c,facts:[...c.facts,...c.contacts.flatMap(p=>p.country?[{
      key:hash('contactCountry',p.externalId),kind:'sourceProfile' as const,
      contactExternalId:p.externalId,label:'contactCountry',
      detail:JSON.stringify([{field:'contactCountry',value:p.country,column:1}]),
      source:bundle.label,locator:p.externalId,scope:'unknown' as const,grade:'none' as const,state:'sourceRecorded',
    }]:[])],
  }))};
  if(action==='preview')return (await plan(service,actor,bundle,service.database.query(),details,sample)).summary;
  const authorized = await authorize();
  const operational = authorized.assignments[0].some((assignment) => {
    const role = s(assignment, 'permissionSetKey');
    return (
      role === mandatePrefix + 'import-' + authorized.id ||
      (role.startsWith(mandatePrefix + 'cover-') &&
        role.endsWith('-' + authorized.id) && activeMandateRole(role))
    );
  });
  const result = await service.mutate<ImportReceipt>({...actor,quiet:true},async(a,q)=>{
    // Serialize review and append for the mandate, including competing aliases
    // whose distinct source keys otherwise have no unique constraint in common.
    if (operational) {
      await q.updateTable('officeAcqMandates').set({id:authorized.id})
        .where('id','=',authorized.id).execute();
    }
    const {mid,planned,summary,target}=await plan(service,a,bundle,q,false,sample);
    if(mid!==authorized.id||summary.conflicts.length||confirmation!==summary.token)throw new CrmError('conflict',409);
    if (operational) {
      const corrections = planned.flatMap(({people}) => people)
        .flatMap(({correctedEmployer,contact}) => correctedEmployer && contact ? [contact] : [])
        .sort((a,b) => a.id.localeCompare(b.id));
      for (const contact of corrections) {
        // A native CRM edit can run independently of the mandate lock.
        // Hold the reviewed relationship through the evidence commit.
        const companyId = toText(contact.companyId);
        const locked = await q.updateTable('crmContacts').set({companyId})
          .where('id','=',contact.id).where('companyId','=',companyId).execute();
        if (!locked.updatedCount) throw new CrmError('conflict',409);
      }
    }
    const m=await q.selectFrom('officeAcqMandates').selectAll().where('id','=',mid).executeTakeFirst();
    if(!m)await q.insertInto('officeAcqMandates').values({id:mid,ownerId:a.id,slug:bundle.mandate,label:bundle.label,programIndustries:JSON.stringify(bundle.programIndustries)}).execute();
    else if(JSON.stringify(readList(m.programIndustries))!==JSON.stringify(bundle.programIndustries))throw new CrmError('conflict',409);
    const now=new Date().toISOString();
    const nativeCompanies=new Map<string,string>(),nativePeople=new Map<string,string>();
    for(const {c,id,member,people} of planned){
      const nativeIndustry=industrialIndustry(c.industry)?.code??(industries.includes(c.industry)?c.industry:undefined);
      const companyId=id??(await service.save(a,'companies',{name:c.name,...(c.country?{country:c.country}:{}),...(nativeIndustry?{industry:nativeIndustry}:{}),...(website(c.website)?{website:website(c.website)}:{}),...(c.description?{description:c.description}:{})},undefined,q)).id;
      nativeCompanies.set(c.externalId,companyId);
      if(!member)await q.insertInto('officeAcqMembers').values({id:hash(mid,c.externalId),mandateId:mid,companyId,externalId:c.externalId,industry:c.industry}).execute();
      const personMap=new Map<string,string>();
      for(const {p,pid} of people){
        const contactId=pid??(await service.save(a,'contacts',{name:p.name,companyId,...(p.jobTitle?{jobTitle:p.jobTitle}:{})},undefined,q)).id;
        personMap.set(p.externalId,contactId);nativePeople.set(p.externalId,contactId);
        const rid=hash(mid,p.externalId);
        if(!await q.selectFrom('officeAcqPeople').select('id').where('id','=',rid).executeTakeFirst())await q.insertInto('officeAcqPeople').values({id:rid,mandateId:mid,companyId,contactId,externalId:p.externalId}).execute();
      }
      if(sample&&!member&&!id){
        const index=bundle.companies.indexOf(c),stage=stages[index];
        if(stage)await service.save(a,'opportunities',{name:'Synthetische Verkaufschance · '+stage,companyId,stage,currency:'EUR',amount:5000*(index+1),description:'Ausschließlich künstliche, vom Recherchepotenzial getrennte Testchance.',...(stage==='lost'?{lostReason:'noDecision'}:{}),...(stage==='paused'?{pauseReason:'decisionDelayed'}:{})},undefined,q);
      }
      for(const f of c.facts){
        const key=hash(mid,c.externalId,f.key),sourceId=hash(mid,f.source,f.locator),termId=hash(mid,f.kind,normalized(f.label));
        if(!await q.selectFrom('officeAcqSources').select('id').where('id','=',sourceId).executeTakeFirst())await q.insertInto('officeAcqSources').values({id:sourceId,mandateId:mid,source:f.source,locator:f.locator}).execute();
        if(!await q.selectFrom('officeAcqTerms').select('id').where('id','=',termId).executeTakeFirst())await q.insertInto('officeAcqTerms').values({id:termId,mandateId:mid,kind:f.kind,label:f.label}).execute();
        const value={mandateId:mid,companyId,contactId:f.contactExternalId?personMap.get(f.contactExternalId)??'':'',sourceId,termId,factKey:key,kind:f.kind,grade:f.grade,scope:f.scope,state:f.state,label:f.label,detail:f.detail,address:f.address??'',pattern:f.pattern??'',observedAt:f.observedAt??''};
        const previous=await q.selectFrom('officeAcqFacts').selectAll().where('factKey','=',key).orderBy('revision','desc').executeTakeFirst();
        if(previous&&Object.entries(value).every(([k,v])=>s(previous,k)===v))continue;
        const revision=Number(previous?.revision??0)+1;
        await q.insertInto('officeAcqFacts').values({id:hash(key,String(revision)),...value,revision,createdAt:now}).execute();
      }
    }
    for(const e of bundle.events??[]){
      const eventKey=hash(mid,e.externalId),companyId=nativeCompanies.get(e.companyExternalId)??'';
      const previous=await q.selectFrom('officeAcqEvents').selectAll().where('eventKey','=',eventKey).orderBy('revision','desc').executeTakeFirst();
      const payload=JSON.stringify(e);
      if(previous&&s(previous,'payload')===payload&&s(previous,'companyId')===companyId)continue;
      const revision=Number(previous?.revision??0)+1,eventId=hash(eventKey,String(revision));
      // Payload retains original source identifiers; the normalized edge table provides native-ID joins.
      await q.insertInto('officeAcqEvents').values({id:eventId,mandateId:mid,eventKey,companyId,at:e.at,revision,payload}).execute();
      for(const person of e.people)await q.insertInto('officeAcqEventPeople').values({id:hash(eventId,person.externalId),eventId,mandateId:mid,contactId:nativePeople.get(person.contactExternalId)??'',companyId:nativeCompanies.get(person.companyExternalId)??'',payload:JSON.stringify(person)}).execute();
    }
    const last=await importTarget(q,a,bundle.mandate,hash(a.id,bundle.mandate),sample);
    if(JSON.stringify(last)!==JSON.stringify(target))throw new CrmError('conflict',409);
    return {...summary,committed:true,reviewedMandateId:mid};
  }, submission && {
    ...submission,
    operation: 'officeAcquisition.import',
    input: { bundle, confirmation },
    authorize: async () => {
      await authorize();
    },
    authorizeReplay: async (saved) => {
      // Receipts written by the old private importer omit the mandate ID.
      // That importer could only write to its principal's derived mandate.
      const reviewedMandateId = saved.reviewedMandateId ?? privateId;
      if (reviewedMandateId !== authorized.id) throw new CrmError('forbidden', 403);
      const {mid,summary:current} = await plan(
        service, actor, bundle, service.database.query(), false, false, true,
      );
      if (
        reviewedMandateId !== mid ||
        current.conflicts.length ||
        current.linkedCompanies !== current.companies ||
        current.linkedContacts !== current.contacts
      ) throw new CrmError('forbidden', 403);
    },
  });
  const {reviewedMandateId: _reviewedMandateId, ...preview} = result;
  return preview;
}

export async function importAcquisition(service:CrmService,actor:Actor,action:'preview'|'commit',bundle:Bundle,confirmation?:string,submission?:ImportSubmission,details=false):Promise<ImportPreview>{
  return applyAcquisition(service,actor,action,bundle,confirmation,false,submission,details);
}
export async function seedSampleAcquisition(service:CrmService,actor:Actor):Promise<ImportPreview>{
  const bundle=sampleAcquisitionBundle();
  const preview=await applyAcquisition(service,actor,'preview',bundle,undefined,true);
  if(preview.conflicts.length)return preview;
  return applyAcquisition(service,actor,'commit',bundle,preview.token,true);
}

const timelineCompanyFields = ['id', 'name'];
const timelineContactFields = [
  'id',
  'name',
  'companyId',
  'email',
  'jobTitle',
  'employed',
];
const timelineBatchSize = 400;

type TimelineEntity = 'companies' | 'contacts';
type TimelineAccess = Awaited<ReturnType<typeof conditions>>;
type TimelineSource = { event: Row; linked: Row[] };

async function timelineNativeAccess(actor: Actor, entity: TimelineEntity) {
  try {
    const access = await conditions(actor, entity, 'read');
    const required =
      entity === 'companies' ? timelineCompanyFields : timelineContactFields;
    const fields = outputFields(entity, access);
    return required.every((field) => fields.includes(field))
      ? access
      : undefined;
  } catch (error) {
    if (error instanceof CrmError && error.status === 403) return undefined;
    throw error;
  }
}

async function timelineNativeNames(
  q: QueryAdapter,
  entity: TimelineEntity,
  access: TimelineAccess | undefined,
  ids: Set<string>,
): Promise<Map<string, string> | undefined> {
  if (!access) return undefined;
  try {
    const keys = [...ids];
    const visible = new Map<string, string>();
    for (let offset = 0; offset < keys.length; offset += timelineBatchSize) {
      const rows = await q
        .selectFrom(definitions[entity].table)
        .select(['id', 'name'])
        .where('id', 'in', keys.slice(offset, offset + timelineBatchSize))
        .where((eb) => compileFilter(eb, access.scope))
        .execute();
      for (const row of rows) visible.set(s(row, 'id'), s(row, 'name'));
    }
    return visible;
  } catch (error) {
    if (error instanceof CrmError && error.status === 403) return undefined;
    throw error;
  }
}

function collectTimelineIds(
  rows: TimelineSource[],
  companies: Set<string>,
  contacts: Set<string>,
) {
  for (const { event, linked } of rows) {
    const company = s(event, 'companyId');
    if (company) companies.add(company);
    for (const edge of linked) {
      const firm = s(edge, 'companyId');
      const person = s(edge, 'contactId');
      if (firm) companies.add(firm);
      if (person) contacts.add(person);
    }
  }
}

function groupTimelineRows(events: Row[], edges: Row[]): TimelineSource[] {
  const links = new Map<string, Row[]>();
  for (const edge of edges) {
    const id = s(edge, 'eventId');
    const group = links.get(id) ?? [];
    group.push(edge);
    links.set(id, group);
  }
  return events.map((event) => ({
    event,
    linked: links.get(s(event, 'id')) ?? [],
  }));
}

function timelineEdges(q: QueryAdapter, mandateId: string) {
  return q
    .selectFrom('officeAcqEventPeople')
    .selectAll()
    .where('mandateId', '=', mandateId);
}

const timelineEvidence = new WeakMap<TimelineEvent, {
  revision: number;
  at: string;
  internal: boolean;
}>();
export function currentTimelineEvidence(event: TimelineEvent) {
  return timelineEvidence.get(event);
}

async function* mandateTimelineBatches(
  q: QueryAdapter,
  mandateId: string,
  contactId?: string,
) {
  let latest = q
    .selectFrom('officeAcqEvents as event')
    .select([
      'event.id', 'event.eventKey', 'event.companyId', 'event.payload',
      'event.revision', 'event.at',
    ])
    .where('event.mandateId', '=', mandateId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('officeAcqEvents as newer')
            .select('newer.id')
            .whereRef('newer.eventKey', '=', 'event.eventKey')
            .whereRef('newer.mandateId', '=', 'event.mandateId')
            .whereRef('newer.revision', '>', 'event.revision'),
        ),
      ),
    )
    .orderBy('event.eventKey', 'asc')
    .limit(timelineBatchSize);
  if (contactId)
    latest = latest.where((eb) =>
      eb.exists(
        eb
          .selectFrom('officeAcqEventPeople as participant')
          .select('participant.id')
          .whereRef('participant.eventId', '=', 'event.id')
          .where('participant.mandateId', '=', mandateId)
          .where('participant.contactId', '=', contactId),
      ),
    );
  let cursor: string | undefined;
  for (;;) {
    const page = await (
      cursor === undefined
        ? latest
        : latest.where('event.eventKey', '>', cursor)
    ).execute();
    if (!page.length) return;
    const edges = await timelineEdges(q, mandateId)
      .where(
        'eventId',
        'in',
        page.map((row) => s(row, 'id')),
      )
      .execute();
    yield groupTimelineRows(page, edges);
    if (page.length < timelineBatchSize) return;
    // Revisions share the event key, so a newer revision cannot re-enter a later batch.
    cursor = s(page[page.length - 1], 'eventKey');
  }
}

async function timelineRows(
  q: QueryAdapter,
  mandateId: string,
  companyId?: string,
) {
  let revisions = q
    .selectFrom('officeAcqEvents')
    .selectAll()
    .where('mandateId', '=', mandateId);
  if (companyId)
    revisions = revisions.where((eb) =>
      eb(
        'eventKey',
        'in',
        eb
          .selectFrom('officeAcqEvents')
          .select('eventKey')
          .where('companyId', '=', companyId)
          .where('mandateId', '=', mandateId),
      ),
    );
  const events = await revisions.execute();
  // A newer revision can move an event to another firm. Pick the latest
  // revision before filtering the result by company.
  const latest = new Map<string, Row>();
  for (const event of events) {
    const key = s(event, 'eventKey');
    if (
      !latest.has(key) ||
      Number(latest.get(key)?.revision) < Number(event.revision)
    )
      latest.set(key, event);
  }
  const current = [...latest.values()].filter(
    (event) => !companyId || s(event, 'companyId') === companyId,
  );
  const links = timelineEdges(q, mandateId);
  if (!companyId) return groupTimelineRows(current, await links.execute());
  const rows: TimelineSource[] = [];
  for (let offset = 0; offset < current.length; offset += timelineBatchSize) {
    const batch = current.slice(offset, offset + timelineBatchSize);
    const edges = await links
      .where(
        'eventId',
        'in',
        batch.map((event) => s(event, 'id')),
      )
      .execute();
    rows.push(...groupTimelineRows(batch, edges));
  }
  return rows;
}

function appendTimeline(
  result: TimelineEvent[],
  rows: TimelineSource[],
  companies: Map<string, string>,
  contacts: Map<string, string>,
  contactId?: string,
) {
  for (const { event: e, linked } of rows) {
    const cid = s(e, 'companyId');
    if (cid && !companies.has(cid)) continue;
    if (contactId && !linked.some((p) => s(p, 'contactId') === contactId))
      continue;
    // Do not leak source text naming a participant whose native record is not readable.
    if (
      linked.some(
        (p) =>
          (s(p, 'contactId') && !contacts.has(s(p, 'contactId'))) ||
          (s(p, 'companyId') && !companies.has(s(p, 'companyId'))),
      )
    )
      continue;
    const input = JSON.parse(s(e, 'payload')) as TimelineInput;
    const participants = linked.map((p) => {
      const item = JSON.parse(s(p, 'payload')) as TimelinePersonInput;
      const pid = s(p, 'contactId');
      const fid = s(p, 'companyId');
      return {
        ...item,
        contactId: pid || undefined,
        companyId: fid || undefined,
        name: item.name || contacts.get(pid) || '',
      };
    });
    const projected = {
      ...input,
      id: s(e, 'eventKey'),
      companyId: cid || undefined,
      companyName: input.companyName || companies.get(cid) || '',
      people: participants,
    };
    timelineEvidence.set(projected, {
      revision: Number(e.revision),
      at: s(e, 'at'),
      internal: !input.gmailId && !input.threadId &&
        ['CRM', 'INTERN', 'SYSTEM'].includes(input.kind),
    });
    result.push(projected);
  }
}

function latestFirst(a: TimelineEvent, b: TimelineEvent) {
  return b.at.localeCompare(a.at);
}

/** Only latest revisions, native record ACLs and owner/mandate membership apply.
 * Source-only unresolved company rows stay unresolved; they never create a second firm.
 * Native history is not overwritten or re-inserted as email records.
 */
export async function acquisitionTimeline(
  service: CrmService,
  actor: Actor,
  slug?: string,
  companyId?: string,
  contactId?: string,
  projectResolver = false,
  q = service.database.query(),
  mailAccounts?: readonly string[],
): Promise<TimelineEvent[]> {
  const { read: mandates, root } = await mandateAccess(q, actor);
  if (slug === '' && !root) throw new CrmError('forbidden', 403);
  checkMandate(mandates, slug);
  if (!projectResolver) {
    const scoped = await q.selectFrom('officeAcqProjects').select(['mandateId','status','history']).where('ownerId','=',actor.id).execute();
    if(scoped.some(p=>protectsMandate({status:p.status,history:p.history})&&mandates.some(m=>m.id===p.mandateId&&(slug===undefined||slug===m.slug))))return [];
  }
  const includeRound =
    (companyId || contactId) &&
    slug === undefined &&
    process.env.APP_SAMPLE_DATA === 'true' &&
    process.env.OFFICE_SAMPLE_ROUND === '1';
  const selected = mandates.filter(
    (mandate) => slug === undefined || s(mandate, 'slug') === slug,
  );
  const result: TimelineEvent[] = [];
  const [companyAccess, contactAccess] = await Promise.all([
    timelineNativeAccess(actor, 'companies'),
    timelineNativeAccess(actor, 'contacts'),
  ]);
  if (!companyAccess || !contactAccess) return [];
  if (!companyId && !includeRound) {
    for (const mandate of selected) {
      for await (const batch of mandateTimelineBatches(
        q,
        s(mandate, 'id'),
        contactId,
      )) {
        const firmIds = new Set<string>();
        const personIds = new Set<string>();
        collectTimelineIds(batch, firmIds, personIds);
        const [companies, contacts] = await Promise.all([
          timelineNativeNames(q, 'companies', companyAccess, firmIds),
          timelineNativeNames(q, 'contacts', contactAccess, personIds),
        ]);
        if (!companies || !contacts) return [];
        appendTimeline(result, batch, companies, contacts, contactId);
      }
    }
    return visibleCorrespondence(q,actor,result.sort(latestFirst),mailAccounts);
  }

  const scopedRows = new Map<string, TimelineSource[]>();
  let companies: Map<string, string> | undefined;
  let contacts: Map<string, string> | undefined;
  if (companyId && !includeRound) {
    // Linked people may now work for another company or no longer be employed.
    const firmIds = new Set([companyId]);
    const personIds = new Set<string>();
    for (const mandate of selected) {
      const id = s(mandate, 'id');
      const rows = await timelineRows(q, id, companyId);
      scopedRows.set(id, rows);
      collectTimelineIds(rows, firmIds, personIds);
    }
    [companies, contacts] = await Promise.all([
      timelineNativeNames(q, 'companies', companyAccess, firmIds),
      timelineNativeNames(q, 'contacts', contactAccess, personIds),
    ]);
  } else {
    const [firms, people] = await Promise.all([
      readable(service, actor, 'companies', timelineCompanyFields, q),
      readable(service, actor, 'contacts', timelineContactFields, q),
    ]);
    if (!firms.available || !people.available) return [];
    companies = new Map(firms.rows.map(({ id, name }) => [id, name]));
    contacts = new Map(people.rows.map(({ id, name }) => [id, name]));
  }
  if (!companies || !contacts) return [];
  for (const mandate of selected) {
    const id = s(mandate, 'id');
    const rows = scopedRows.get(id) ?? (await timelineRows(q, id, companyId));
    appendTimeline(result, rows, companies, contacts, contactId);
  }
  // Native detail for an existing test-round company/contact uses exactly the
  // same source projection as the test workspace. The round enforces its own
  // operator capability and sample-environment gate; native record ACLs apply too.
  if (includeRound) {
    try {
      const data = await officeRound(service, actor, { type: 'read' });
      const rows = project(data).filter(
        (r) =>
          r.companyId &&
          r.contactId &&
          companies.has(r.companyId) &&
          contacts.has(r.contactId),
      );
      for (const event of roundChronology(rows).events) {
        if (companyId && event.companyId !== companyId) continue;
        if (contactId && !event.people.some((p) => p.contactId === contactId))
          continue;
        result.push(event);
      }
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
    }
  }
  return visibleCorrespondence(q,actor,result.sort(latestFirst),mailAccounts);
}
