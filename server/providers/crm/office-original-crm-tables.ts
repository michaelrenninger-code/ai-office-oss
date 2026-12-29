import type { QueryAdapter, Row } from '@nocobase/db';
import {
  allowedBusinessTables,
  businessFields,
  businessRows,
} from './office-business-records.js';
import type { readProfile } from './office-profile.js';
import { returnDigest } from './office-return-store.js';

export type OriginalProfile = Awaited<ReturnType<typeof readProfile>>;
type OriginalTable = ReturnType<typeof allowedBusinessTables>[number];

export function originalProfileTables(
  q: QueryAdapter,
  ownerId: string,
  profile: OriginalProfile,
  scopeId: string,
) {
  const tables = allowedBusinessTables(profile);
  function rows(table: OriginalTable) {
    return businessRows(q, ownerId, profile.profileId, scopeId, table.id);
  }
  function bound(
    table: OriginalTable,
    entity: 'contacts' | 'companies' | 'tasks',
  ) {
    const assigned = rows(table).where('nativeEntity', '=', entity);
    return entity === 'tasks'
      ? assigned
      : assigned.where('nativeOpportunityId', 'is', null);
  }
  function field(table: OriginalTable, binding: string, ...types: string[]) {
    const matches = table.fields.filter(
      ({ options, archived }) => !archived && options?.fieldEN === binding,
    );
    if (matches.length !== 1) return;
    const [field] = matches;
    if (
      types.includes(field.type) &&
      businessFields(profile, table, false).includes(field)
    )
      return field;
  }
  return {
    tables,
    field,
    bound,
    rows,
    company(table: OriginalTable, companyId: string) {
      return bound(table, 'companies')
        .where('nativeId', '=', companyId)
        .where('nativeCompanyId', '=', companyId);
    },
    companyCoverage(table: OriginalTable, companyId: string) {
      // Coverage includes records that might belong to the requested company.
      // The reader rejects an incomplete or contradictory native assignment.
      return rows(table).where((eb) =>
        eb.or([
          eb('nativeId', '=', companyId),
          eb('nativeCompanyId', '=', companyId),
          eb('nativeCompanyId', 'is', null),
          eb('nativeCompanyId', '=', ''),
        ]),
      );
    },
    contactCoverage(
      table: OriginalTable,
      contactId: string,
      companyId: string,
    ) {
      return rows(table).where((eb) =>
        eb.or([
          eb('nativeId', '=', contactId),
          eb.and([
            eb.or([
              eb('nativeEntity', 'is', null),
              eb('nativeEntity', '!=', 'contacts'),
              eb('nativeId', 'is', null),
              eb('nativeId', '=', ''),
            ]),
            eb.or([
              eb('nativeCompanyId', '=', companyId),
              eb('nativeCompanyId', 'is', null),
              eb('nativeCompanyId', '=', ''),
            ]),
          ]),
        ]),
      );
    },
    relation(table: OriginalTable, binding: string) {
      const link = field(table, binding, 'Beziehung');
      const target = tables.find(
        ({ id }) => id === link?.options?.relationTableId,
      );
      if (link && target) return { link, target };
    },
    ref(table: OriginalTable, recordId: string) {
      return `profile:records:${profile.profileId}:${table.id}:${recordId}`;
    },
  };
}

export const nativeCompanyColumns = [
  'nativeEntity',
  'nativeId',
  'nativeCompanyId',
  'nativeOpportunityId',
] as const;

export function exactCompanyBinding(row: Row, companyId: string) {
  return (
    row.nativeEntity === 'companies' &&
    row.nativeId === companyId &&
    row.nativeCompanyId === companyId &&
    row.nativeOpportunityId == null
  );
}

export function exactContactBinding(
  row: Row,
  contactId: string,
  companyId: string,
) {
  return (
    row.nativeEntity === 'contacts' &&
    row.nativeId === contactId &&
    row.nativeCompanyId === companyId &&
    row.nativeOpportunityId == null
  );
}

export const originalRowColumns = [
  'id',
  'revision',
  'name',
  ...nativeCompanyColumns,
] as const;

// Revision pins the row values. Recheck coverage, identity and native
// bindings without rereading values or reassembling the document.
export function verifyOriginalRows(rows: Row[], reread: () => Promise<Row[]>) {
  const fingerprint = (entries: Row[]) =>
    returnDigest(
      entries.map((row) => originalRowColumns.map((column) => row[column])),
    );
  const expected = fingerprint(rows);
  return async () => expected === fingerprint(await reread());
}

export async function verifyCompleteOriginalRows(
  checks: ReturnType<typeof verifyOriginalRows>[],
) {
  for (const check of checks) {
    if (!(await check())) return false;
  }
  return true;
}

export function trackOriginalCoverage() {
  const checks: ReturnType<typeof verifyOriginalRows>[] = [];
  return {
    read: async (
      query: ReturnType<ReturnType<typeof originalProfileTables>['rows']>,
      includeValues = true,
    ) => {
      const ordered = query.orderBy('id');
      const rows = await ordered
        .select(
          includeValues
            ? [...originalRowColumns, 'values']
            : originalRowColumns,
        )
        .execute();
      checks.push(
        verifyOriginalRows(rows, () =>
          ordered.select(originalRowColumns).execute(),
        ),
      );
      return rows;
    },
    verify: () => verifyCompleteOriginalRows(checks),
  };
}
