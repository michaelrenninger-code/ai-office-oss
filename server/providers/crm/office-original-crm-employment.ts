import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import {
  parseBusinessRecord,
  storedRelationKey,
} from './office-business-records.js';
import { originals } from './office-native-records.js';
import type { OriginalContext } from './office-original-contract.js';
import {
  exactCompanyBinding,
  exactContactBinding,
  trackOriginalCoverage,
  originalProfileTables,
  type OriginalProfile,
} from './office-original-crm-tables.js';

const date = z.iso.date();
const roleText = z.string().trim().min(1).max(255);
const roleLimit = 100;
const fieldBindings = {
  employer: 'employment.company',
  role: 'employment.role',
  from: 'employment.start',
  until: 'employment.end',
} as const;
const roleBindings = new Set<string>(Object.values(fieldBindings));

type NativeContacts = Awaited<ReturnType<typeof originals>>;
type Records = ReturnType<typeof originalProfileTables>;
type Table = Records['tables'][number];
type RoleEvidence = {
  contactId: string;
  companyId: string;
  role: string;
  from: string;
  until?: string;
  ref: string;
};

function employmentMapping(records: Records, table: Table) {
  if (!records.tables.includes(table)) return;
  const employer = records.relation(table, fieldBindings.employer);
  const role = records.field(table, fieldBindings.role, 'Text');
  const from = records.field(table, fieldBindings.from, 'Datum');
  const until = records.field(table, fieldBindings.until, 'Datum');
  if (employer && role && from && until)
    return { table, employer, role, from, until };
}

type Mapping = NonNullable<ReturnType<typeof employmentMapping>>;

async function candidateRoles(
  records: Records,
  mappings: Mapping[],
  contactId: string,
  companyId: string,
) {
  const candidates: {
    role: RoleEvidence;
    revision: number;
    employerId: string;
    employerRevision: unknown;
  }[] = [];
  const coverage = trackOriginalCoverage();
  for (const { table, employer, role, from, until } of mappings) {
    const rows = await coverage.read(
      records
        .contactCoverage(table, contactId, companyId)
        .limit(roleLimit - candidates.length + 1),
    );
    if (
      candidates.length + rows.length > roleLimit ||
      rows.some((row) => !exactContactBinding(row, contactId, companyId))
    )
      return;
    const periods = [];
    for (const row of rows) {
      const record = parseBusinessRecord(row);
      const employerId = storedRelationKey(record.values[employer.link.id]);
      const title = roleText.safeParse(record.values[role.id]);
      const start = date.safeParse(record.values[from.id]);
      const endValue = record.values[until.id];
      const end =
        endValue === undefined || endValue === ''
          ? undefined
          : date.safeParse(endValue);
      if (
        !employerId ||
        !title.success ||
        !start.success ||
        (end && (!end.success || end.data < start.data))
      )
        return;
      periods.push({
        record,
        employerId,
        title: title.data,
        start: start.data,
        end: end?.data,
      });
    }
    if (!periods.length) continue;
    const employerIds = [
      ...new Set(periods.map(({ employerId }) => employerId)),
    ];
    const links = await coverage.read(
      records
        .bound(employer.target, 'companies')
        .where('id', 'in', employerIds),
      false,
    );
    const employers = new Map(links.map((link) => [link.id, link]));
    for (const { record, employerId, title, start, end } of periods) {
      const link = employers.get(employerId);
      const linkedCompany = link?.nativeId;
      if (
        !link ||
        typeof linkedCompany !== 'string' ||
        !exactCompanyBinding(link, linkedCompany)
      )
        return;
      candidates.push({
        role: {
          contactId,
          companyId: linkedCompany,
          role: title,
          from: start,
          ...(end && { until: end }),
          ref: records.ref(table, record.id),
        },
        revision: record.revision,
        employerId,
        employerRevision: link.revision,
      });
    }
  }
  return { candidates, verify: coverage.verify };
}

export async function employerRoles(
  q: QueryAdapter,
  actor: OriginalContext['actor'],
  scope: string,
  profile: OriginalProfile,
  contacts: NativeContacts,
) {
  const result = new Map<
    string,
    {
      roles: RoleEvidence[];
      versions: unknown[];
      companies: NativeContacts;
      verify: () => Promise<boolean>;
    }
  >();
  const records = originalProfileTables(q, actor.id, profile, scope);
  const mappings: Mapping[] = [];
  for (const table of profile.model.tables) {
    if (
      table.kind !== 'Eigene Tabelle' ||
      !table.fields.some(
        ({ options }) => options && roleBindings.has(options.fieldEN),
      )
    )
      continue;
    const mapping = employmentMapping(records, table);
    // A configured but unreadable role table may contain a competing period.
    if (!mapping) return result;
    mappings.push(mapping);
  }
  if (!mappings.length) return result;
  for (const contact of contacts.values()) {
    const complete = await candidateRoles(
      records,
      mappings,
      contact.id,
      contact.companyId,
    ).catch((error: unknown) => {
      if (!(error instanceof z.ZodError)) throw error;
    });
    if (!complete) continue;
    const { candidates, verify } = complete;
    const companyIds = [
      ...new Set(candidates.map(({ role }) => role.companyId)),
    ];
    const companies = companyIds.length
      ? await originals(q, actor, scope, 'companies', companyIds)
      : (new Map() as NativeContacts);
    if (companies.size !== companyIds.length) continue;
    candidates.sort(
      (left, right) =>
        left.role.from.localeCompare(right.role.from) ||
        left.role.ref.localeCompare(right.role.ref),
    );
    result.set(contact.id, {
      companies,
      verify,
      roles: candidates.map(({ role }) => role),
      versions: candidates.map(
        ({ role, revision, employerId, employerRevision }) => [
          role.ref,
          revision,
          employerId,
          employerRevision,
          companies.get(role.companyId)?.version,
        ],
      ),
    });
  }
  return result;
}
