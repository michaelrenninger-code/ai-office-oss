import type { QueryAdapter, Row } from '@nocobase/db';
import { mailAddress as normalize } from '../mail-target.js';
import { toText } from '../schema.js';

const pageSize = 256;

export async function recipientCandidates(
  query: QueryAdapter,
  table: 'crmContacts' | 'crmLeads',
  addresses: string[],
) {
  if (!addresses.length) return [];

  // A substring also admits legacy ECMAScript whitespace around the address.
  // Leave LIKE metacharacters, Kelvin-sign K and locale-sensitive I to the
  // exact JavaScript check. For long lists, bound the SQL predicate by using
  // the first domain character as the candidate filter.
  const patterns = [
    ...new Set(
      addresses.map((address) => {
        const candidate =
          addresses.length <= pageSize
            ? address
            : address.slice(address.indexOf('@'), address.indexOf('@') + 2);
        return '%' + candidate.replace(/[ki%_]/gu, '_') + '%';
      }),
    ),
  ];
  const wanted = new Set(addresses);
  const candidates = query
    .selectFrom(table)
    .select(
      table === 'crmContacts' ? ['id', 'email', 'companyId'] : ['id', 'email'],
    )
    .where((eb) =>
      eb.or(
        patterns.map((pattern) => eb(eb.fn.lower('email'), 'like', pattern)),
      ),
    )
    .orderBy('id')
    .limit(pageSize);

  let page = candidates;
  const matches: Row[] = [];
  for (;;) {
    const rows = await page.execute();
    for (const row of rows) {
      if (wanted.has(normalize(row.email))) matches.push(row);
    }
    if (rows.length < pageSize) return matches;
    page = candidates.where('id', '>', rows[rows.length - 1].id);
  }
}

async function indexedRows(
  query: QueryAdapter,
  table: 'officeAcqPeople' | 'officeAcqMembers',
  nativeTable: 'crmContacts' | 'crmCompanies',
  key: 'contactId' | 'companyId',
  ids: string[],
  fields: string[],
) {
  const grouped = new Map<string, Row[]>();
  const distinct = [...new Set(ids)];
  for (let offset = 0; offset < distinct.length; offset += pageSize) {
    const rows = await query
      .selectFrom(table)
      .innerJoin(nativeTable, nativeTable + '.id', table + '.' + key)
      .select([
        nativeTable + '.id as lookupId',
        ...fields.map((field) => table + '.' + field),
      ])
      .where(
        nativeTable + '.id',
        'in',
        distinct.slice(offset, offset + pageSize),
      )
      .orderBy(table + '.id')
      .execute();
    for (const row of rows) {
      const id = toText(row.lookupId);
      const group = grouped.get(id);
      if (group) group.push(row);
      else grouped.set(id, [row]);
    }
  }
  return grouped;
}

export async function recipientMemberships(
  query: QueryAdapter,
  matches: Row[],
) {
  const people = await indexedRows(
    query,
    'officeAcqPeople',
    'crmContacts',
    'contactId',
    matches.map((row) => toText(row.id)),
    ['id', 'mandateId', 'companyId'],
  );
  const members = await indexedRows(
    query,
    'officeAcqMembers',
    'crmCompanies',
    'companyId',
    matches.map((row) => toText(row.companyId)).filter(Boolean),
    ['id', 'mandateId'],
  );
  return { people, members };
}
