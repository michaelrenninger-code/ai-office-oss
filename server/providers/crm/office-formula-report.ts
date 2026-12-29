import { isDeepStrictEqual } from 'node:util';
import { nativeView, visibleRows } from './office-native-records.js';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { capability, type Actor } from './authorization.js';
import {
  formula,
  formulaResult,
  formulaCurrency,
  type NativeMoney,
  nativeDependencies,
} from './office-formula.js';
import {
  allowedBusinessTables,
  businessRows,
  businessScopeId,
  parseBusinessRecord,
} from './office-business-records.js';
import { profileFenceRevision } from './office-editor-ledger.js';
import { grantSnapshot } from './grant-snapshot.js';
import { archiveAccess, profileRightsKey } from './office-grants.js';
import { compatibleUnits, unitRatio, measure } from './office-measure.js';
import {
  profileFormulaResults,
  profileQuery,
  readProfile,
} from './office-profile.js';
import { CrmError } from './schema.js';

const decimal = /^-?\d{1,36}(?:[.,]\d{1,12})?$/u;
const unit = formula.shape.unit;
export const formulaReportQuery = profileQuery
  .extend({
    tableId: z.uuid().optional(),
    fieldId: z.uuid().optional(),
    view: z
      .enum([
        'search',
        'records',
        'recordSearch',
        'allRecords',
        'allRecordSearch',
      ])
      .optional(),
    recordId: z.uuid().optional(),
    search: z.string().trim().min(1).max(180).optional(),
    unit: unit.optional(),
    comparison: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']).optional(),
    threshold: z.string().regex(decimal).optional(),
    order: z.enum(['asc', 'desc']).optional(),
    purpose: z.literal('export').optional(),
  })
  .refine(
    ({ unit, comparison, threshold }) =>
      Boolean(comparison) === (threshold !== undefined) &&
      (!comparison || Boolean(unit)),
  )
  .refine(
    ({ fieldId, tableId, view, purpose, search, recordId }) =>
      (!fieldId || !!tableId) &&
      (view !== 'recordSearch' || !!tableId) &&
      ((view !== 'allRecords' && view !== 'allRecordSearch') || !tableId) &&
      ((view !== 'search' &&
        view !== 'recordSearch' &&
        view !== 'allRecordSearch') ||
        (!!search && !purpose)) &&
      (view === 'records' ? !!tableId : !recordId),
  );

const reportRow = z.object({
  tableId: z.uuid(),
  tableName: z.string(),
  fieldId: z.uuid(),
  fieldName: z.string(),
  result: formulaResult,
  native: nativeView.optional(),
  recordId: z.uuid().optional(),
  recordName: z.string().optional(),
  recordRevision: z.number().int().positive().optional(),
});
export const formulaReport = z.object({
  profileId: z.uuid(),
  revision: z.number().int().nonnegative(),
  rows: z.array(reportRow),
  count: z.number().int().nonnegative(),
  groups: z.array(z.object({ unit, count: z.number().int().positive() })),
  canExport: z.boolean(),
});

type ReportQuery = z.infer<typeof formulaReportQuery>;
type Result = Extract<z.infer<typeof formulaResult>, { ok: true }>;
type Unit = Result['unit'];
type Ratio = { numerator: bigint; denominator: bigint };

function exact(result: Result, target: Unit): Ratio | undefined {
  const ratio =
    result.unit === target
      ? { numerator: 1n, denominator: 1n }
      : unitRatio(result.unit, target);
  return (
    ratio && {
      numerator: BigInt(result.numerator) * ratio.numerator,
      denominator: BigInt(result.denominator) * ratio.denominator,
    }
  );
}

function compare(a: Ratio, b: Ratio) {
  const difference = a.numerator * b.denominator - b.numerator * a.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function asRatio(value: string): Ratio {
  const [whole, fraction = ''] = value.split(/[.,]/u);
  return {
    numerator: BigInt(whole + fraction),
    denominator: 10n ** BigInt(fraction.length),
  };
}

// Recognise the displayed unit as well as the stored identifier. A plain
// number remains a text search. Never infer a currency from an ambiguous sign.
const searchUnits = new Map([
  ['stück', 'piece'],
  ['stk', 'piece'],
  ['stk.', 'piece'],
  ['pieces', 'piece'],
  ['件', 'piece'],
  ['€', 'EUR'],
  ['£', 'GBP'],
]);
const operators = new Map<string, keyof typeof thresholdMatches>([
  ['<', 'lt'],
  ['<=', 'lte'],
  ['≤', 'lte'],
  ['=', 'eq'],
  ['>=', 'gte'],
  ['≥', 'gte'],
  ['>', 'gt'],
]);
function searchQuantity(query: string | undefined) {
  const parts =
    /^(?<operator><=|>=|[=<>≤≥])?\s*(?<amount>-?\d{1,36}(?:[.,]\d{1,12})?)\s*(?<unit>[a-zü]+\.?|[件€£])?$/iu.exec(
      query ?? '',
    )?.groups;
  if (!parts?.amount || (!parts.unit && !parts.operator)) return;
  const mark = parts.unit?.toLowerCase() ?? 'scalar';
  const parsedUnit = unit.safeParse(
    searchUnits.get(mark) ??
      formulaCurrency.safeParse(mark.toUpperCase()).data ??
      mark,
  );
  if (!parsedUnit.success) return;
  return {
    unit: parsedUnit.data,
    exact: asRatio(parts.amount),
    comparison: operators.get(parts.operator) ?? 'eq',
  };
}

const thresholdMatches = {
  lt: (sign: number) => sign < 0,
  lte: (sign: number) => sign <= 0,
  eq: (sign: number) => sign === 0,
  gte: (sign: number) => sign >= 0,
  gt: (sign: number) => sign > 0,
};

function sortUnit(value: Unit): Unit {
  const physical = measure.shape.original.safeParse(value);
  return physical.success
    ? (compatibleUnits(physical.data)[0] ?? value)
    : value;
}

// A browser may watch accessible origins without reading any record values.
export async function formulaAccessState(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
) {
  if (actor.origin || actor.via || actor.scope.identity.keyScope)
    throw new CrmError('forbidden', 403);
  const query = db.query();
  const profile = await readProfile(db, actor, profileId);
  // A contact transfer can happen independently of profile edits. Hidden
  // tables do not contribute native changes to the opaque revision.
  const scope = await businessScopeId(query, actor, profileId);
  const allowedTables = allowedBusinessTables(profile).map(({ id }) => id);
  const links =
    scope && allowedTables.length
      ? await query
          .selectFrom('officeBusinessRecords')
          .select([
            'nativeEntity',
            'nativeId',
            'nativeCompanyId',
            'nativeOpportunityId',
          ])
          .where('ownerId', '=', actor.id)
          .where('profileId', '=', profileId)
          .where('scopeId', '=', scope)
          .where('tableId', 'in', allowedTables)
          .where('nativeId', 'is not', null)
          .distinct()
          .orderBy('nativeEntity')
          .orderBy('nativeId')
          .orderBy('nativeCompanyId')
          .orderBy('nativeOpportunityId')
          .execute()
      : [];
  const [originals, rights, fence, binding] = await Promise.all([
    visibleRows(
      query,
      actor,
      { mandate: scope, profileId: profileId },
      links,
    ).then((rows) => rows.map(({ original }) => original)),
    query
      .selectFrom('userPreferences')
      .select(['value', 'updatedAt'])
      .where('userId', '=', actor.id)
      .where('key', '=', profileRightsKey(profileId))
      .executeTakeFirst(),
    profileFenceRevision(query, actor.id, profileId),
    query
      .selectFrom('officeProfileBindings')
      .select('revision')
      .where('ownerId', '=', actor.id)
      .where('id', '=', profileId)
      .executeTakeFirst(),
  ]);
  return [scope, originals, profile.revision, rights, fence, binding] as const;
}

export async function readFormulaReport(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  query: ReportQuery,
): Promise<z.infer<typeof formulaReport>> {
  if (actor.origin || actor.via || actor.scope.identity.keyScope)
    throw new CrmError('forbidden', 403);
  const q = db.query();
  const grants = await grantSnapshot(q, actor.id);
  const {
    profileId,
    tableId,
    fieldId,
    recordId,
    view,
    search,
    unit,
    threshold,
    comparison,
    order,
    purpose,
  } = query;
  const allTables = view === 'allRecords' || view === 'allRecordSearch';
  const searching =
    view === 'search' || view === 'recordSearch' || view === 'allRecordSearch';
  const recordsView =
    allTables || view === 'records' || view === 'recordSearch';
  const fence = recordsView
    ? await profileFenceRevision(q, actor.id, profileId)
    : undefined;
  const profile = await readProfile(db, actor, profileId);
  const prices = (await archiveAccess(db, actor, profileId))?.prices === true;
  const canExport =
    !searching && profile.canReadTables && (await capability(actor, 'export'));
  if (purpose === 'export' && !canExport) throw new CrmError('forbidden', 403);

  const money = new Map<string, NativeMoney>();
  type Recheck = () => Promise<'changed' | 'revoked' | undefined>;
  const rechecks: Recheck[] = [];
  const sources: {
    sourceTable?: string;
    record?: ReturnType<typeof parseBusinessRecord>;
  }[] = recordsView ? [] : [{}];
  const selections = new Map<string, Map<string, Set<string>>>();
  if (recordsView) {
    const tables = allowedBusinessTables(profile).filter(
      (t) => allTables || t.id === tableId,
    );
    if (!tables.length) throw new CrmError('forbidden', 403);
    const scope = await businessScopeId(q, actor, profileId);
    const requested = tables.filter(
      (t) => !allTables || t.fields.some((f) => f.options?.formula),
    );
    // Scope the combined read once, then evaluate each record only with
    // its own table's fields and native money dependencies.
    const records = businessRows(
      q,
      actor.id,
      profileId,
      scope,
      requested.map((t) => t.id),
    );
    const loaded = requested.length
      ? await (recordId ? records.where('id', '=', recordId) : records)
          .selectAll()
          .orderBy('id')
          .execute()
      : [];
    const grouped = new Map<string, typeof loaded>();
    for (const row of loaded) {
      if (typeof row.tableId !== 'string') throw new CrmError('conflict', 409);
      const rows = grouped.get(row.tableId) ?? [];
      rows.push(row);
      grouped.set(row.tableId, rows);
    }
    for (const table of requested) {
      const candidates = grouped.get(table.id);
      if (!candidates) continue;
      const selected = table.fields.filter(
        (f) => f.options?.formula && (!fieldId || f.id === fieldId),
      );
      selections.set(
        table.id,
        new Map([[table.id, new Set(selected.map((f) => f.id))]]),
      );
      const readMoney = prices
        ? nativeDependencies(table.fields, fieldId ? [fieldId] : undefined)
        : undefined;
      const visible = await visibleRows(
        q,
        actor,
        { mandate: scope, profileId: profileId },
        candidates,
        readMoney,
      );
      const nativeEvidence = (rows: typeof visible) =>
        new Map(
          rows.flatMap(({ row, original }) =>
            original ? [[row.id, original] as const] : [],
          ),
        );
      const originalEvidence = nativeEvidence(visible);
      if (
        originalEvidence.size ||
        candidates.some((row) => row.nativeId != null)
      )
        rechecks.push(async () => {
          const linked = candidates.filter(({ nativeId }) => nativeId != null);
          if (!linked.length) return;
          const current = nativeEvidence(
            await visibleRows(
              q,
              actor,
              { mandate: scope, profileId: profileId },
              linked,
              readMoney,
            ),
          );
          if ([...originalEvidence.keys()].some((id) => !current.has(id)))
            return 'revoked';
          if (!isDeepStrictEqual(originalEvidence, current)) return 'changed';
        });
      for (const { row, original } of visible) {
        const item = parseBusinessRecord(row);
        if (original?.money) money.set(item.id, original.money);
        if (original)
          item.native = {
            entity: original.entity,
            id: original.id,
            name: original.name,
          };
        sources.push({ sourceTable: table.id, record: item });
      }
    }
    rechecks.push(async () =>
      scope !== (await businessScopeId(q, actor, profileId))
        ? 'revoked'
        : undefined,
    );
    if (recordId && !sources.length) throw new CrmError('forbidden', 403);
  }
  const selection = tableId
    ? new Map([
        [
          tableId,
          new Set(
            fieldId
              ? [fieldId]
              : (profile.model.tables
                  .find((t) => t.id === tableId)
                  ?.fields.map((f) => f.id) ?? []),
          ),
        ],
      ])
    : undefined;

  const needle = search?.toLocaleLowerCase();
  const searchedQuantity = searchQuantity(search);
  const limit = threshold === undefined ? undefined : asRatio(threshold);
  const rows = sources.flatMap(({ sourceTable, record }) => {
    const projected = profileFormulaResults(
      profile.model,
      prices,
      profile,
      sourceTable ? selections.get(sourceTable) : selection,
      record?.values,
      record && money.get(record.id),
    );
    return profile.model.tables.flatMap((table) => {
      if ((sourceTable || tableId) && table.id !== (sourceTable ?? tableId))
        return [];
      return table.fields.flatMap((field) => {
        const result = projected[field.id];
        if (!result || (searching && !result.ok)) return [];
        const fieldName = profile.model.fieldAliases?.[field.id] ?? field.name;
        if (searchedQuantity) {
          const amount = result.ok && exact(result, searchedQuantity.unit);
          if (
            !amount ||
            !thresholdMatches[searchedQuantity.comparison](
              compare(amount, searchedQuantity.exact),
            )
          )
            return [];
        }
        if (
          needle &&
          !searchedQuantity &&
          !fieldName.toLocaleLowerCase().includes(needle) &&
          !table.name.toLocaleLowerCase().includes(needle) &&
          !record?.native?.name.toLocaleLowerCase().includes(needle) &&
          !record?.name.toLocaleLowerCase().includes(needle)
        )
          return [];
        if (unit) {
          const amount = result.ok && exact(result, unit);
          if (
            !amount ||
            (comparison &&
              limit &&
              !thresholdMatches[comparison](compare(amount, limit)))
          )
            return [];
        }
        return [
          {
            tableId: table.id,
            tableName: table.name,
            fieldId: field.id,
            fieldName,
            result,
            ...(record && {
              ...(record.native && { native: record.native }),
              recordId: record.id,
              recordName: record.name,
              recordRevision: record.revision,
            }),
          },
        ];
      });
    });
  });
  if (!order) {
    rows.sort(
      (a, b) =>
        (a.recordName ?? '').localeCompare(b.recordName ?? '', actor.locale) ||
        a.fieldName.localeCompare(b.fieldName, actor.locale),
    );
  } else {
    rows.sort(({ result: a }, { result: b }) => {
      if (!a.ok || !b.ok) return Number(b.ok) - Number(a.ok);
      const left = sortUnit(a.unit);
      const right = sortUnit(b.unit);
      if (left !== right) return left.localeCompare(right);
      const x = exact(a, left);
      const y = exact(b, right);
      return x && y ? (order === 'asc' ? 1 : -1) * compare(x, y) : 0;
    });
  }
  const counts = new Map<Unit, number>();
  for (const { result } of rows) {
    if (result.ok) counts.set(result.unit, (counts.get(result.unit) ?? 0) + 1);
  }
  // CRM changes can occur independently of the profile fence. Recheck the
  // original records before releasing any rows, counts or export results.
  let originals: 'changed' | 'revoked' | undefined;
  for (const recheck of rechecks) {
    const status = await recheck();
    if (status === 'revoked') {
      originals = status;
      break;
    }
    if (status) originals = status;
  }
  const current = await readProfile(db, actor, profileId);
  const currentPrices =
    (await archiveAccess(db, actor, profileId))?.prices === true;
  if (
    originals === 'revoked' ||
    grants !== (await grantSnapshot(q, actor.id)) ||
    current.role !== profile.role ||
    current.canReadTables !== profile.canReadTables ||
    currentPrices !== prices
  )
    throw new CrmError('forbidden', 403);
  if (
    originals === 'changed' ||
    current.revision !== profile.revision ||
    (fence !== undefined &&
      fence !== (await profileFenceRevision(q, actor.id, profileId)))
  )
    throw new CrmError('conflict', 409);
  return {
    profileId,
    revision: profile.revision,
    rows: searching ? rows.slice(0, 5) : rows,
    count: rows.length,
    groups: [...counts].map(([unit, count]) => ({ unit, count })),
    canExport,
  };
}
