import { z } from 'zod';

// Pure, internal review of an already authorized snapshot. No reader, writer,
// permissions or commit tokens here. CRM IDs and evidence never share a namespace.
const id = z.string().trim().min(1);
const source = z.strictObject({
  sheet: z.enum(['CUSTOMER_LOOKUP', 'KONTAKTE']),
  sourceId: id,
  reference: z.boolean().optional(),
  rows: z.array(z.record(z.string(), z.string())),
});
const base = {
  id,
  profileIds: z.array(id),
  locked: z.boolean().optional(),
  inactive: z.boolean().optional(),
  name: id,
};
const snapshot = z.strictObject({
  profileId: id,
  sources: z.array(source),
  companies: z.array(
    z.strictObject({
      ...base,
      // Source identifiers are scoped. Do not equate two suppliers' account numbers.
      customerNumbers: z.record(id, id).optional(),
      hubspotIds: z.record(id, id).optional(),
      registration: id.optional(),
      country: id.optional(),
      domain: id.optional(),
      city: id.optional(),
      address: id.optional(),
      postalCode: id.optional(),
    }),
  ),
  contacts: z.array(
    z.strictObject({
      ...base,
      companyId: id.nullable(),
      email: id.optional(),
      jobTitle: id.optional(),
      phone: id.optional(),
      mobile: id.optional(),
      kind: z.enum(['mailbox', 'person']).optional(),
    }),
  ),
});
export type MasterSnapshot = z.input<typeof snapshot>;
type Source = z.infer<typeof source>;
type Evidence = { sourceId: string; sheet: Source['sheet']; row: number };
type Issue =
  | 'locked'
  | 'status'
  | 'confidence'
  | 'identity'
  | 'duplicate'
  | 'conflict'
  | 'employer'
  | 'ambiguous';
type Review = {
  evidence: Evidence[];
  action: 'review' | 'reuse' | 'create';
  issue?: Issue;
  crmId?: string;
  addProfile?: string;
  fields?: Record<string, string>;
  identifiers?: Record<string, string>;
  employer?: { crmId: string } | { source: Evidence };
};
const norm = (value?: string) =>
  value?.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
const same = (a?: string, b?: string) =>
  Boolean(norm(a)) && norm(a) === norm(b);
const differs = (a?: string, b?: string) =>
  Boolean(norm(a) && norm(b) && !same(a, b));
const domainOf = (s?: string) =>
  norm(s)
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .replace(/^www\./, '');
export const masterHeaders = {
  CUSTOMER_LOOKUP: [
    'domain',
    'customer_no',
    'customer_name',
    'customer_name_short',
    'hubspot_id',
    'match_tokens',
    'Straße',
    'PLZ',
    'Ort',
    'Land',
    'Company Registration',
    'Produkt (Artikel)',
    'Lieferung',
    'source_system',
    'source_detail',
    'confidence',
    'status',
    'manual_lock',
    'created_at',
    'updated_at',
  ],
  KONTAKTE: [
    'EMAIL ADRESSE',
    'Domain',
    'FullName',
    'FirstName',
    'LastName',
    'Gender',
    'Funktion',
    'Durchwahl',
    'Mobil',
    'FirmName',
    'customer_no',
    'customer_name',
    'hubspot_id',
    'LOOKUP_STATUS',
    'MATCH_METHOD',
    'Standort',
    'Firmenname (Signatur)',
  ],
};
function entries(s: Source) {
  return s.rows.map((raw, i) => {
    if (Object.keys(raw).some((key) => !masterHeaders[s.sheet].includes(key)))
      throw new Error('Unexpected master field');
    const row = Object.fromEntries(
      Object.entries(raw).map(([k, v]) => [k, v.trim()]),
    );
    const evidence: Evidence = {
      sourceId: s.sourceId,
      sheet: s.sheet,
      row: i + 2,
    };
    return { row, evidence };
  });
}
function restriction(row: Record<string, string>): Issue | undefined {
  if (!['', 'false', 'no', 'nein', '0'].includes(norm(row.manual_lock)))
    return 'locked';
  const status = norm(row.status || row.LOOKUP_STATUS);
  if (
    ![
      'verified',
      'ok',
      'valid',
      'active',
      'aktiv',
      'bestätigt',
      'matched',
      'confirmed',
      'geprüft',
      'exact',
    ].includes(status)
  )
    return 'status';
  if (
    row.confidence &&
    !['high', 'hoch', '1', '100%', 'verified', 'confirmed'].includes(
      norm(row.confidence),
    )
  )
    return 'confidence';
}
function unresolved(evidence: Evidence[], issue: Issue): Review {
  return { evidence, action: 'review', issue };
}
function summarize(rows: Review[]) {
  const count = (f: (r: Review) => boolean) => rows.filter(f).length;
  return {
    rows,
    summary: {
      read: rows.length,
      reused: count((r) => r.action === 'reuse'),
      created: count((r) => r.action === 'create'),
      updated: count(
        (r) =>
          r.action === 'reuse' &&
          Object.keys({ ...r.fields, ...r.identifiers }).length > 0,
      ),
      assigned: count((r) => !!r.addProfile),
      unresolved: count((r) => r.action === 'review'),
    },
  };
}
function propose(
  evidence: Evidence[],
  profileId: string,
  existing:
    | { id: string; profileIds: string[]; locked?: boolean; inactive?: boolean }
    | undefined,
  fields: Record<string, string>,
  identifiers: Record<string, string>,
): Review {
  if (existing?.locked || existing?.inactive)
    return unresolved(evidence, existing.locked ? 'locked' : 'status');
  const additions: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!value) continue;
    const before: unknown = existing && Reflect.get(existing, key);
    if (before !== undefined && typeof before !== 'string')
      return unresolved(evidence, 'conflict');
    if (differs(before, value)) return unresolved(evidence, 'conflict');
    if (!before) additions[key] = value;
  }
  return {
    evidence,
    action: existing ? 'reuse' : 'create',
    ...(existing ? { crmId: existing.id } : {}),
    ...(existing?.profileIds.includes(profileId)
      ? {}
      : { addProfile: profileId }),
    fields: additions,
    identifiers,
  };
}
function numberFor(
  numbers: Record<string, string> | undefined,
  profile: string,
) {
  return numbers && Object.hasOwn(numbers, profile)
    ? numbers[profile]
    : undefined;
}
function company({ row, evidence }: ReturnType<typeof entries>[number]) {
  return {
    row,
    evidence,
    name: row.customer_name,
    customer: row.customer_no,
    hub: row.hubspot_id,
    registration: row['Company Registration'],
    country: row.Land?.toUpperCase(),
    domain: domainOf(row.domain),
  };
}
type Company = ReturnType<typeof company>;
function connected(a: Company, b: Company) {
  return !!(
    (a.customer && a.customer === b.customer) ||
    (a.hub && a.hub === b.hub) ||
    (same(a.registration, b.registration) && same(a.country, b.country))
  );
}
function disagree(a: Company, b: Company) {
  return (
    differs(a.name, b.name) ||
    differs(a.customer, b.customer) ||
    differs(a.hub, b.hub) ||
    differs(a.registration, b.registration) ||
    differs(a.country, b.country) ||
    differs(a.domain, b.domain)
  );
}
const mailbox =
  /^(info|sales|office|orders?|support|buchhaltung|einkauf|vertrieb|kontakt|service|purchasing|accounts|rechnungen|invoice[s]?|admin|logistik|contact|reception|bestellung(?:en)?|mail)(?:[._+-][^@]*)?@/;
export function previewOfficeMasters(input: MasterSnapshot) {
  const { sources, companies, contacts, profileId } = snapshot.parse(input);
  const primary = sources.filter((s) => !s.reference);
  const firms = primary.find((s) => s.sheet === 'CUSTOMER_LOOKUP');
  const people = primary.find((s) => s.sheet === 'KONTAKTE');
  if (
    !firms ||
    !people ||
    primary.length !== 2 ||
    sources.some((s) => s.reference && s.sheet !== 'CUSTOMER_LOOKUP') ||
    new Set(sources.map((s) => JSON.stringify([s.sourceId, s.sheet]))).size !==
      sources.length ||
    [companies, contacts].some(
      (list) => new Set(list.map((r) => r.id)).size !== list.length,
    )
  )
    throw new Error('Invalid master snapshot');
  const references = sources
    .filter((s) => s.reference)
    .flatMap(entries)
    .map(company);
  const incoming = entries(firms).map(company);
  const decisions = incoming.map((a): Review => {
    const refs = references.filter((b) => connected(a, b));
    const evidence = [a.evidence, ...refs.map((r) => r.evidence)];
    const issue = restriction(a.row);
    if (issue) return unresolved(evidence, issue);
    if (!a.name || !a.customer || !a.country)
      return unresolved(evidence, 'identity');
    if (
      refs.some(
        (b) =>
          disagree(a, b) ||
          (b.row.status && restriction(b.row)) ||
          (b.row.manual_lock && restriction(b.row) === 'locked'),
      )
    )
      return unresolved(evidence, 'conflict');
    if (
      incoming.some(
        (b) =>
          a !== b &&
          (connected(a, b) ||
            (same(a.name, b.name) && same(a.country, b.country))),
      )
    )
      return unresolved(evidence, 'duplicate');
    const matches = companies.filter(
      (c) =>
        numberFor(c.customerNumbers, profileId) === a.customer ||
        (a.hub && numberFor(c.hubspotIds, profileId) === a.hub) ||
        (same(c.registration, a.registration) && same(c.country, a.country)),
    );
    if (matches.length > 1) return unresolved(evidence, 'ambiguous');
    const current = matches[0];
    if (
      !current &&
      companies.some(
        (c) =>
          same(c.name, a.name) ||
          same(domainOf(c.domain), a.domain) ||
          same(c.registration, a.registration),
      )
    )
      return unresolved(evidence, 'ambiguous');
    const customer = numberFor(current?.customerNumbers, profileId);
    const hub = numberFor(current?.hubspotIds, profileId);
    if (differs(customer, a.customer) || differs(hub, a.hub))
      return unresolved(evidence, 'conflict');
    return propose(
      evidence,
      profileId,
      current,
      {
        name: a.name,
        country: a.country,
        domain: a.domain,
        address: a.row['Straße'],
        postalCode: a.row.PLZ,
        city: a.row.Ort,
        registration: a.registration,
      },
      {
        ...(!customer ? { customerNumber: a.customer } : {}),
        ...(a.hub && !hub ? { hubspotId: a.hub } : {}),
      },
    );
  });
  // Different input keys may still identify the same CRM record via different
  // evidence. Never allow two proposals to update one current record.
  const crmCounts = new Map<string, number>();
  for (const row of decisions)
    if (row.crmId)
      crmCounts.set(row.crmId, (crmCounts.get(row.crmId) ?? 0) + 1);
  decisions.forEach((row, index) => {
    if (row.crmId && crmCounts.get(row.crmId) !== 1)
      decisions[index] = unresolved(row.evidence, 'duplicate');
  });
  const register = entries(people);
  const emails = new Map<string, number>();
  for (const { row } of register) {
    const key = norm(row['EMAIL ADRESSE']);
    emails.set(key, (emails.get(key) ?? 0) + 1);
  }
  const customerIndex = new Map(incoming.map((a, i) => [a.customer, i]));
  const validEmail = z.email();
  const persons = register.map(({ row, evidence: origin }): Review => {
    const email = norm(row['EMAIL ADRESSE']);
    const refs = [origin];
    const issue = restriction(row);
    if (issue) return unresolved(refs, issue);
    if (
      !validEmail.safeParse(email).success ||
      !row.customer_no ||
      /^(domain|domain[_ -]?only|name|fuzzy)$/i.test(row.MATCH_METHOD)
    )
      return unresolved(refs, 'identity');
    const index = customerIndex.get(row.customer_no) ?? -1;
    const employer = decisions[index];
    if (!employer || employer.action === 'review')
      return unresolved(refs, 'employer');
    refs.push(...employer.evidence);
    const firm = incoming[index];
    if (
      differs(row.hubspot_id, firm.hub) ||
      differs(row.customer_name, firm.name) ||
      (differs(row.FirmName, firm.name) &&
        !same(row.FirmName, firm.row.customer_name_short)) ||
      differs(domainOf(row.Domain), firm.domain) ||
      differs(email.split('@')[1], firm.domain)
    )
      return unresolved(refs, 'employer');
    const kind = mailbox.test(email) ? 'mailbox' : 'person';
    const name =
      kind === 'mailbox'
        ? email
        : row.FullName ||
          [row.FirstName, row.LastName].filter(Boolean).join(' ');
    if (!name) return unresolved(refs, 'identity');
    if (emails.get(email) !== 1) return unresolved(refs, 'duplicate');
    const matches = contacts.filter((c) => same(c.email, email));
    if (matches.length > 1) return unresolved(refs, 'ambiguous');
    const current = matches[0];
    if (current && (!employer.crmId || current.companyId !== employer.crmId))
      return unresolved(refs, 'employer');
    if (
      !current &&
      employer.crmId &&
      contacts.some((c) => c.companyId === employer.crmId && same(c.name, name))
    )
      return unresolved(refs, 'ambiguous');
    const result = propose(
      refs,
      profileId,
      current,
      {
        name,
        email,
        kind,
        jobTitle: row.Funktion,
        phone: row.Durchwahl,
        mobile: row.Mobil,
      },
      {},
    );
    if (result.action !== 'review')
      result.employer = employer.crmId
        ? { crmId: employer.crmId }
        : { source: firm.evidence };
    return result;
  });
  return {
    profileId,
    companies: summarize(decisions),
    contacts: summarize(persons),
  };
}
