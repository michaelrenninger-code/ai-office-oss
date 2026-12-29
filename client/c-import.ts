import type { Catalog, Profile } from './c-contract.js';

export const importFields = [
  'companyId',
  'contactId',
  'email',
  'domain',
] as const;
export type ImportField = (typeof importFields)[number];
export type ImportMapping = Partial<Record<ImportField, number>>;
export type ImportTable = {
  columns: string[];
  rows: { number: number; values: string[]; unsafe?: boolean }[];
  header: number;
  sheet?: string;
};
type Changes = Partial<Pick<Profile, 'companies' | 'contacts' | 'domains'>>;
type Status = 'new' | 'existing' | 'conflict' | 'invalid' | 'blocked';
type Issue =
  | 'available'
  | 'duplicate'
  | 'values'
  | 'unsafe'
  | 'unavailable'
  | 'excluded'
  | 'ambiguous'
  | 'incompatible'
  | 'omitted'
  | 'outside'
  | 'capacity';
export type ImportRow = {
  number: number;
  status: Status;
  issue: Issue;
  matches?: {
    field: 'companyId' | 'contactId' | 'domain';
    id: string;
    name: string;
  }[];
  clarification?: { options: { id: string; name: string }[]; chosen: string };
  changes?: Changes;
};

const statuses: Record<Issue, Status> = {
  available: 'new',
  duplicate: 'existing',
  values: 'invalid',
  unsafe: 'invalid',
  unavailable: 'blocked',
  excluded: 'blocked',
  ambiguous: 'conflict',
  incompatible: 'conflict',
  omitted: 'blocked',
  outside: 'blocked',
  capacity: 'blocked',
};

// Recognize explicit reference headers only. A company name, customer
// number, personal label or generic address is not a directory identifier.
const headers: Record<ImportField, RegExp> = {
  companyId: /^(?:company|firma|firmen|unternehmen|unternehmens)[ _-]?id$/iu,
  contactId: /^(?:contact|kontakt)[ _-]?id$/iu,
  email: /^e-?mail(?:[ _-]?(?:address|adresse))?$/iu,
  domain: /^(?:domain|domäne|firmendomain)$/iu,
};

export function mapImportColumns(columns: string[]): ImportMapping {
  const mapping: ImportMapping = {};
  for (const field of importFields) {
    const matches = columns.flatMap((name, index) =>
      headers[field].test(name.trim()) ? [index] : [],
    );
    if (matches.length === 1) mapping[field] = matches[0];
  }
  return mapping;
}

function isEmail(value: string) {
  return /^[^\s@<>(),;:"[\]\\]+@[a-z\d][a-z\d.-]*\.[a-z\d-]+$/i.test(value);
}

function isDomain(value: string) {
  return /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(
    value,
  );
}

const keys = ['companies', 'contacts', 'domains'] as const;
const maxProfileReferences = 5000;
export type ImportTarget = (typeof keys)[number] | 'combined';

// These are existing reference fields. Never infer a customer relationship
// or a private classification from the file name or an email address.
export function importTargets(
  mapping: ImportMapping,
  profile: Profile,
  catalog: Catalog,
): ImportTarget[] {
  const options: ImportTarget[] = [];
  if (!catalog.scopes.some((s) => s.id === profile.scope)) return options;
  if (
    mapping.companyId !== undefined &&
    catalog.companies.some((c) => c.scope === profile.scope)
  )
    options.push('companies');
  if (
    (mapping.email !== undefined || mapping.contactId !== undefined) &&
    catalog.contacts.some((c) => c.scope === profile.scope)
  )
    options.push('contacts');
  if (mapping.domain !== undefined) options.push('domains');
  if (options.length > 1) options.push('combined');
  return options;
}

export function reviewImport(
  table: ImportTable,
  mapping: ImportMapping,
  profile: Profile,
  catalog: Catalog,
  answers: ReadonlyMap<number, string> = new Map(),
  target: ImportTarget = 'combined',
  omitted: ReadonlySet<number> = new Set(),
): ImportRow[] {
  const companies = new Map(
    catalog.companies
      .filter((c) => c.scope === profile.scope)
      .map((c) => [c.id, c]),
  );
  const contacts = new Map(
    catalog.contacts
      .filter((c) => c.scope === profile.scope)
      .map((c) => [c.id, c]),
  );
  const addresses = new Map<string, Catalog['contacts']>();
  for (const contact of contacts.values()) {
    const key = contact.email.trim().toLowerCase();
    if (!key) continue;
    const matches = addresses.get(key) ?? [];
    matches.push(contact);
    addresses.set(key, matches);
  }
  const allowed = catalog.scopes.some((scope) => scope.id === profile.scope);
  const excludes = new Set(
    profile.excluded.map((value) => value.trim().toLowerCase()),
  );
  const existing = {
    companies: new Set(profile.companies),
    contacts: new Set(profile.contacts),
    domains: new Set(
      profile.domains.map((value) => value.trim().toLowerCase()),
    ),
  };
  const seen = {
    companies: new Set(existing.companies),
    contacts: new Set(existing.contacts),
    domains: new Set(existing.domains),
  };
  return table.rows.flatMap(({ number, values, unsafe }) => {
    let clarification: ImportRow['clarification'];
    const row = (issue: Issue): ImportRow => ({
      ...(clarification && { clarification }),
      number,
      issue,
      status: statuses[issue],
    });
    if (unsafe || values.some((value) => /^[=+@-]/u.test(value.trim())))
      return [row('unsafe')];
    if (values.every((value) => !value.trim())) return [];
    if (!allowed) return [row('unavailable')];
    if (omitted.has(number)) return [row('omitted')];
    const value = (field: ImportField) =>
      (values[mapping[field] ?? -1] ?? '').trim();
    const companyId = value('companyId');
    const contactId = value('contactId');
    const email = value('email').toLowerCase();
    const domain = value('domain').toLowerCase();
    if (
      values.length !== table.columns.length ||
      ![companyId, contactId, email, domain].some(Boolean) ||
      [companyId, contactId, email, domain].some(
        (entry) => entry.length > 160,
      ) ||
      (email && !isEmail(email)) ||
      (domain && !isDomain(domain))
    )
      return [row('values')];

    const company = companies.get(companyId);
    let contact = contacts.get(contactId);
    if ((companyId && !company) || (contactId && !contact))
      return [row('unavailable')];
    if (email && !contactId) {
      const matches = addresses.get(email) ?? [];
      if (matches.length > 1) {
        if (
          excludes.has(email) ||
          excludes.has(email.split('@')[1]) ||
          excludes.has(domain)
        )
          return [row('excluded')];
        const candidates = matches.filter(
          (person) => !companyId || person.companyId === companyId,
        );
        if (!candidates.length) return [row('incompatible')];
        contact = candidates.find(
          (person) => person.id === answers.get(number),
        );
        clarification = {
          chosen: contact?.id ?? '',
          options: candidates.map((person) => {
            const firm = person.companyId
              ? companies.get(person.companyId)
              : undefined;
            return {
              id: person.id,
              name: [person.name, person.id, firm?.name, firm?.id]
                .filter(Boolean)
                .join(' · '),
            };
          }),
        };
        if (!contact) return [row('ambiguous')];
      } else contact = matches[0];
      if (!contact) return [row('unavailable')];
    }
    if (
      (email && contact?.email.trim().toLowerCase() !== email) ||
      (companyId && contact && contact.companyId !== companyId)
    )
      return [row('incompatible')];

    const address = contact?.email.trim().toLowerCase() ?? '';
    if (
      excludes.has(address) ||
      excludes.has(address.split('@')[1] ?? '') ||
      excludes.has(domain)
    )
      return [row('excluded')];

    const matches: NonNullable<ImportRow['matches']> = [];
    // Validate all mapped fields above, even if only one kind will be added.
    const include = (key: keyof Changes) =>
      target === 'combined' || target === key;
    if (company && include('companies'))
      matches.push({ field: 'companyId', id: company.id, name: company.name });
    if (contact && include('contacts'))
      matches.push({ field: 'contactId', id: contact.id, name: contact.name });
    if (domain && include('domains'))
      matches.push({ field: 'domain', id: domain, name: domain });
    if (!matches.length) return [row('outside')];
    const additions = {
      companies: company?.id,
      contacts: contact?.id,
      domains: domain,
    };
    const changes: Changes = {};
    let hasNew = false;
    for (const key of keys) {
      if (!include(key)) continue;
      const id = additions[key];
      if (!id || existing[key].has(id)) continue;
      if (!seen[key].has(id)) {
        if (seen[key].size >= maxProfileReferences) return [row('capacity')];
        hasNew = true;
      }
      changes[key] = [id];
    }
    for (const key of keys) {
      for (const id of changes[key] ?? []) seen[key].add(id);
    }
    return hasNew
      ? [{ ...row('available'), changes, matches }]
      : [{ ...row('duplicate'), matches }];
  });
}

export function importChanges(
  rows: ImportRow[],
  selected: ReadonlySet<number>,
  profile: Profile,
): Changes {
  const changes: Changes = {};
  for (const key of keys) {
    const additions = rows.flatMap((row) =>
      selected.has(row.number) ? (row.changes?.[key] ?? []) : [],
    );
    if (additions.length)
      changes[key] = [...new Set([...profile[key], ...additions])];
  }
  return changes;
}
