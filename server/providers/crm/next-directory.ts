import { crmDirectory } from './office-crm-read.js';
import {firmCountry,roleLevel} from './profile.js';
import {industrialIndustryLabel} from './industry-catalog.js';
import { acquisitionTimeline } from './acquisition.js';
import { mailAges, type Recency } from './reach.js';
import type { QueryAdapter, Row } from '@nocobase/db';
import type { Actor } from './authorization.js';
import type { CrmService } from './service.js';
import { nextAccess } from './next.js';
import { workingRows } from './next-work.js';
import { latestFacts } from './acquisition-model.js';
import { CrmError, toText } from './schema.js';

export type DirectoryContact = {
  // Read-only classification of the evidence. Never a compose address.
  directEvidence?:boolean;
  primary: boolean;
  duplicate?: { id: string; key: string };
  name: string;
  companyId: string;
  job: string;
  phone: string;
  email: string;
  historical: boolean;
  original: string;
  candidate: string;
  proof: string;
  status: string;
  personStatus: string;
  level?: string;
  responsibility: string;
  sourceKey: string;
};
export type DirectoryCompany = {
  name?:string;
  country?: string;
  sector?:string;
  website: string;
  location: string;
  description: string;
  products: string;
  decision: string;
  segment: string;
  sourceKey: string;
  contacts: string[];
};
export type Directory = {
  ages?: Record<string, Recency>;
  contacts: Record<string, DirectoryContact>;
  companies: Record<string, DirectoryCompany>;
};

// Only derive display data. Never populate the recipient, campaign or automation fields.
export async function projectDirectory(
  q: QueryAdapter,
  mid: string,
  companies: Row[],
  contacts: Row[],
): Promise<Directory> {
  const firms = new Map(companies.map((r) => [r.id, r]));
  const people = new Map(contacts.map((r) => [r.id, r]));
  const result: Directory = {
    contacts: {},
    companies: {},
  };
  const aliases = new Map<string, string>();
  const facts = await q
    .selectFrom('officeAcqFacts')
    .select([
      'factKey',
      'revision',
      'contactId',
      'companyId',
      'address',
      'state',
    ])
    .where('mandateId', '=', mid)
    .where('kind', '=', 'email')
    .execute();
  const proof = new Map(
    latestFacts(
      facts.map((f) => ({
        contactId: f.contactId,
        companyId: f.companyId,
        address: f.address,
        state: f.state,
        key: toText(f.factKey),
        revision: Number(f.revision),
      })),
    ).map((f) => [f.contactId, f]),
  );
  const rows = await q
    .selectFrom('officeNextEvidence')
    .selectAll()
    .where('mandateId', '=', mid)
    .where('sheet', 'in', ['FIRMEN', 'KONTAKTE'])
    .orderBy('sourceKey')
    .execute();
  for (let i = 0; i < rows.length; i += 400) {
    for (const r of await workingRows(q, mid, rows.slice(i, i + 400))) {
      const value = (j: number) =>
        toText(r.work.changes[j] ?? r.values[j]).trim();
      const f = firms.get(r.companyId);
      if (!f) continue;
      const sourceKey = toText(r.sourceKey);
      if (r.sheet === 'FIRMEN') {
        const location =
          [f.address, f.city, f.state, f.country].filter(Boolean).join(' · ') ||
          value(31);
        result.companies[r.companyId] = {
          sourceKey,
          website: toText(f.website),
          location,
          description: toText(f.description),
          products: value(6),
          country: firmCountry(toText(f.country),[f.address,f.city,f.state].filter(Boolean).join(' · ')||value(31),toText(f.website),toText(f.name),toText(f.description)),
          sector:industrialIndustryLabel(toText(f.industry))||toText(f.industry),
          decision: value(28),
          segment: value(3),
          contacts: [],
        };
      } else {
        const p = people.get(r.contactId);
        if (!p || p.companyId !== r.companyId) continue;
        const fact = proof.get(p.id);
        const original = value(8),
          candidate = value(9);
        const fallback =
          fact?.companyId === p.companyId &&
          !('8' in r.work.changes || '9' in r.work.changes)
            ? toText(fact?.address).trim()
            : '';
        if (
          /Dublettenverweis/i.test(value(10)) &&
          /gleiche Person/i.test(value(11))
        ) {
          const keys = [...new Set(value(11).match(/\bK-\d{4}\b/g))].filter(
            (key) => key !== sourceKey,
          );
          if (keys.length === 1) aliases.set(r.contactId, keys[0]);
        }
        result.contacts[r.contactId] = {
          primary: p.primary === true || p.primary === 1,
          sourceKey,
          name: toText(p.name),
          companyId: r.companyId,
          job: toText(p.jobTitle),
          phone: toText(p.phone),
          email: toText(p.email),
          historical: p.employed === false || p.employed === 0,
          directEvidence: fact?.state==='direct' && !!fallback &&
            original.toLowerCase()===fallback.toLowerCase() && !('10' in r.work.changes),
          original,
          candidate,
          proof: [original, candidate].some(
            (x) => x.toLowerCase() === fallback.toLowerCase(),
          )
            ? ''
            : fallback,
          status: value(10),
          personStatus: value(13),
          level: roleLevel(toText(p.jobTitle),value(6)),
          responsibility: value(5),
        };
      }
    }
  }
  for (const [id, p] of Object.entries(result.contacts))
    if (!p.historical) result.companies[p.companyId]?.contacts.push(id);
  const byKey = new Map(
    Object.entries(result.contacts).map(([id, c]) => [c.sourceKey, id]),
  );
  for (const [from, key] of aliases) {
    const id = byKey.get(key);
    if (id && !aliases.has(id)) result.contacts[from].duplicate = { id, key };
  }
  return result;
}
export async function directory(service: CrmService, actor: Actor, withHistory=true) {
  const mid = await nextAccess(service, actor);
  // This legacy enrichment has no profile tag. Do not mix the DEMOMETAL
  // evidence or e-mail ages into a second profile's shared master rows.
  const bindings = await crmDirectory(service.database.query(), actor);
  if (bindings && (!bindings.single || bindings.profiles[0]?.mandate !== mid))
    return { companies: {}, contacts: {} } as Directory;
  async function read(entity: 'companies' | 'contacts') {
    const rows: Row[] = [];
    for (let page = 1; ; page++) {
      const { data, total } = await service.list(actor, entity, {
        page,
        pageSize: 1000,
        sort: '-createdAt',
      });
      rows.push(...data);
      if (rows.length >= total || !data.length) return rows;
    }
  }
  const companies=await read('companies');
  const contacts=await read('contacts');
  const projected = await projectDirectory(
    service.database.query(),
    mid,
    companies,
    contacts,
  );
  // The CRM also lists accessible companies without acquisition evidence.
  for(const row of companies){
    const id=toText(row.id);
    if(projected.companies[id])continue;
    const location=[row.address,row.city,row.state].filter(Boolean).join(' · ');
    projected.companies[id]={country:firmCountry(toText(row.country),location,toText(row.website),toText(row.name),toText(row.description)),location,website:toText(row.website),sector:industrialIndustryLabel(toText(row.industry))||toText(row.industry),description:toText(row.description),contacts:[],decision:'',segment:'',products:'',sourceKey:''};
  }
  // Source rows describe the employer at import. After a move only expose
  // permitted native fields at the new employer, never the old address proof.
  for(const p of contacts){
    const id=toText(p.id), companyId=toText(p.companyId), firm=projected.companies[companyId];
    if(!firm||projected.contacts[id]||!('employed' in p)||!p.name)continue;
    const historical=p.employed===false||p.employed===0;
    projected.contacts[id]={
      name:toText(p.name),companyId,primary:p.primary===true||p.primary===1,
      job:toText(p.jobTitle),phone:toText(p.phone),email:toText(p.email),historical,
      original:'',candidate:'',proof:'',status:'',personStatus:'',responsibility:'',sourceKey:'',
    };
    if(!historical)firm.contacts.push(id);
  }
  for(const row of companies){
    const firm=projected.companies[toText(row.id)];
    if(firm)firm.name=toText(row.name);
  }
  if(withHistory)projected.ages = Object.fromEntries(
    mailAges(await acquisitionTimeline(service, actor, 'demometal')),
  );
  return projected;
}
export async function optionalDirectory(service: CrmService, actor: Actor, withHistory=true) {
  if (
    process.env.OFFICE_ACQUISITION_MANDATE !== 'demometal' ||
    process.env.OFFICE_ACQUISITION_IMPORT !== '1' ||
    actor.origin ||
    actor.via
  )
    return;
  try {
    return await directory(service, actor, withHistory);
  } catch (e) {
    if (e instanceof CrmError && [403, 409].includes(e.status)) return;
    throw e;
  }
}
