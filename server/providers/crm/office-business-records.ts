import { legacyAcquisitionScope } from './acquisition-boundary.js';
import { businessScopeId } from './office-profile-mandate.js';
export { businessScopeId } from './office-profile-mandate.js';
import {
  nativeKey,
  nativeQuery,
  nativeView,
  originals,
  requireOriginal,
  visibleRows,
} from './office-native-records.js';
import { randomUUID } from 'node:crypto';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
  type QueryAdapter,
  type Row,
} from '@nocobase/db';
import { z } from 'zod';
import { directory } from './office-directory.js';
import { requireCapability, type Actor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import { isCaseFinanceBinding } from './office-case-finance.js';
import { formulaCurrency } from './office-formula.js';
import { fenceFlow, profileFenceRevision } from './office-editor-ledger.js';
import { archiveAccess } from './office-grants.js';
import { measure, validMeasurement } from './office-measure.js';
import { fieldVisible, readableChain } from './office-modul-fields.js';
import { readProfile, type officeProfileField } from './office-profile.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

import {
  businessDecimalPattern,
  validBusinessTextRepair,
} from '../../../shared/office-business-types.js';

const id = z.uuid();
export function relationDefaultKey(value: string) {
  return id.safeParse(value.trim()).data;
}
export function storedRelationKey(value: unknown) {
  return typeof value === 'string' ? relationDefaultKey(value) : undefined;
}
const revision = z.number().int().min(0).max(2147483645);
const fieldValue = z.union([
  z.string().max(500),
  z.boolean(),
  z.array(id).max(120),
]);
const storedValues = z.record(id, fieldValue);
const valuesPatch = z
  .record(id, fieldValue.nullable())
  .refine((values) => Object.keys(values).length <= 120);
const scopeQuery = z.object({ profileId: id });
const name = z
  .string()
  .trim()
  .min(1)
  .max(140)
  .regex(/^[^\p{Cc}]+$/u);
export const businessRecordQuery = scopeQuery
  .extend({
    tableId: id.optional(),
    recordId: id.optional(),
    incomingPage: z.coerce
      .number<string>()
      .int()
      .min(1)
      .max(1000000)
      .optional(),
    search: z.string().trim().max(140).optional(),
    page: z.coerce.number<string>().int().min(1).max(1000000).optional(),
  })
  .refine(({ tableId, recordId, search, page, incomingPage }) =>
    incomingPage !== undefined
      ? Boolean(tableId && recordId && !page && search === undefined)
      : !!tableId || (!recordId && !search && !page),
  );
export const businessRecordChange = scopeQuery
  .extend({
    tableId: id,
    schemaRevision: revision,
    recordId: id.optional(),
    revision,
    name,
    values: valuesPatch,
    native: nativeKey.nullable().optional(),
  })
  .refine(({ recordId, revision }) => Boolean(recordId) === revision > 0);
export const businessRecordReceipt = z.object({ id, revision });
const businessRecord = businessRecordReceipt.extend({
  name,
  values: storedValues,
  native: nativeView.optional(),
});
export const businessRecordView = scopeQuery.extend({
  schemaRevision: revision,
  tables: z.array(z.object({ id, name: z.string() })),
  table: z
    .object({
      id,
      name: z.string(),
      canWrite: z.boolean(),
      fields: z.array(
        z.object({
          id,
          name: z.string(),
          type: z.string(),
          writable: z.boolean(),
          unit: measure.shape.original.optional(),
          currency: formulaCurrency.optional(),
          legacySelection: z.literal(true).optional(),
          textSelectionAllowed: z.literal(true).optional(),
          targetTableId: id.optional(),
          relationDefault: z
            .object({
              required: z.boolean(),
              record: z.object({ id, name }).optional(),
            })
            .optional(),
          choices: z.array(z.object({ id, label: z.string() })).optional(),
        }),
      ),
    })
    .optional(),
  incoming: z
    .object({
      page: z.number().int().positive(),
      more: z.boolean(),
      rows: z.array(
        z.object({
          tableId: id,
          id,
          name,
          fields: z.array(z.object({ id, name: z.string() })),
        }),
      ),
    })
    .optional(),
  related: z.array(z.object({ fieldId: id, tableId: id, id, name })).optional(),
  rows: z.array(businessRecord),
  count: z.number().int().nonnegative(),
  page: z.number().int().positive(),
});

type Profile = Awaited<ReturnType<typeof readProfile>>;
type Table = Profile['model']['tables'][number];
export type BusinessField = z.infer<typeof officeProfileField>;
export type BusinessValue = z.infer<typeof fieldValue>;
export type BusinessRecord = z.infer<typeof businessRecord>;
type Query = z.infer<typeof businessRecordQuery>;
const supported = new Set([
  'Text',
  'Ganzzahl',
  'Zahl',
  'Dezimalzahl',
  'Währung',
  'Datum',
  'Datum und Uhrzeit',
  'Ja/Nein',
  'Ja / Nein',
  'Auswahlliste',
  'Mehrfachauswahl',
  'Beziehung',
  'Formel',
]);
const pageSize = 25;

function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}

export async function fenceBusinessProfile(
  query: QueryAdapter,
  owner: string,
  profileId: string,
) {
  try {
    await fenceFlow(query, owner, 'profile:' + profileId);
  } catch (error) {
    if (error instanceof Error && isUniqueConstraintViolation(error.cause))
      conflict();
    throw error;
  }
}

export function allowedBusinessTables(
  profile: Pick<Profile, 'model' | 'role' | 'canReadTables'>,
) {
  return profile.canReadTables
    ? profile.model.tables.filter(
        (table) =>
          table.kind === 'Eigene Tabelle' &&
          readableChain(table, profile.model.tables, profile.role),
      )
    : [];
}
export function businessFields(
  profile: Profile,
  table: Table,
  prices: boolean,
) {
  return table.fields.filter(
    (field) =>
      supported.has(field.type) &&
      !field.protected &&
      fieldVisible(field, profile.role) &&
      (prices || !isCaseFinanceBinding(field.options?.fieldEN)),
  );
}
function writable(field: BusinessField, tables: readonly Table[]) {
  if (!field.write || field.type === 'Formel') return false;
  if (field.type === 'Beziehung')
    return tables.some(({ id }) => id === field.options?.relationTableId);
  if (field.type === 'Auswahlliste' || field.type === 'Mehrfachauswahl')
    return !!field.options?.selection;
  return true;
}
export function validBusinessValue(field: BusinessField, value: BusinessValue) {
  const { type, options } = field;
  if (type === 'Ja/Nein' || type === 'Ja / Nein')
    return typeof value === 'boolean';
  if (type === 'Mehrfachauswahl' || type === 'Auswahlliste') {
    const items = new Set(options?.selection?.items.map(({ id }) => id));
    return type === 'Mehrfachauswahl'
      ? Array.isArray(value) &&
          new Set(value).size === value.length &&
          value.every((choice) => items.has(choice))
      : typeof value === 'string' && items.has(value);
  }
  if (typeof value !== 'string') return false;
  if (type === 'Text') return true;
  if (type === 'Beziehung') return id.safeParse(value).success;
  if (type === 'Datum' || type === 'Datum und Uhrzeit')
    return validBusinessTextRepair(type, value);
  if (['Währung', 'Ganzzahl', 'Dezimalzahl', 'Zahl'].includes(type)) {
    if (
      !businessDecimalPattern.test(value) ||
      (type === 'Ganzzahl' && /[.,]/u.test(value))
    )
      return false;
    if (type === 'Währung') return /^[A-Z]{3}$/u.test(options?.currency ?? '');
    return (
      !options?.measure || validMeasurement(type, options.measure, [value])
    );
  }
  return false;
}

export function businessRows(
  query: QueryAdapter,
  ownerId: string,
  profileId: string,
  scopeId: string | null,
  tableId: string | string[],
) {
  const base = query
    .selectFrom('officeBusinessRecords')
    .where('ownerId', '=', ownerId)
    .where('profileId', '=', profileId);
  const selected =
    typeof tableId === 'string'
      ? base.where('tableId', '=', tableId)
      : base.where('tableId', 'in', tableId);
  return scopeId === null
    ? selected.where('scopeId', 'is', null)
    : selected.where('scopeId', '=', scopeId);
}
export function parseBusinessRecord(row: Row): BusinessRecord {
  return businessRecord.parse({
    id: row.id,
    name: row.name,
    revision: Number(row.revision),
    values: jsonValue(row.values),
  });
}
function recordTarget(field: BusinessField, tables: readonly Table[]) {
  return field.type === 'Beziehung'
    ? tables.find(({ id }) => id === field.options?.relationTableId)
    : undefined;
}

export const nativeLinks = z.object({
  archive: z
    .strictObject({
      companyId: id,
      profiles: z.array(
        z.strictObject({ profileId: id, profileName: z.string() }),
      ),
    })
    .optional(),
  rows: z.array(
    z.object({
      profileId: id,
      profileName: z.string(),
      tableId: id,
      tableName: z.string(),
      recordId: id,
      recordName: name,
    }),
  ),
});

// The original is the only client input. Discover the owner's candidate profiles
// by key, then apply the same mandate, table and parent checks as the target.
export async function readNativeLinks(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: z.infer<typeof nativeKey>,
  onlyProfile?: string,
) {
  if (actor.origin || actor.via || actor.scope.identity.keyScope) deny();
  await requireCapability(actor, 'manage', 'settings');
  if (
    !(await actor.scope.can({
      resource: { type: 'page', id: 'crm-reports' },
      action: 'access',
    }))
  )
    deny();
  const q = db.query();
  const grants = await grantSnapshot(q, actor.id);
  const candidates = q
    .selectFrom('officeBusinessRecords')
    .where('ownerId', '=', actor.id)
    .where('nativeEntity', '=', input.entity)
    .where('nativeId', '=', input.id);
  if (!onlyProfile && (await legacyAcquisitionScope(q, actor.id)) !== 'single')
    return { rows: [], companyId: undefined };
  const profiles = onlyProfile
    ? [{ profileId: onlyProfile }]
    : await candidates.select('profileId').distinct().execute();
  let companyId: string | undefined;
  const rows: z.infer<typeof nativeLinks>['rows'] = [];
  let fallback: Awaited<ReturnType<typeof directory>> | undefined;
  for (const entry of profiles) {
    const profileId = String(entry.profileId);
    try {
      const profile = await readProfile(db, actor, profileId);
      const tables = new Map(
        allowedBusinessTables(profile).map((t) => [t.id, t.name]),
      );
      if (!tables.size) continue;
      const scope = await businessScopeId(q, actor, profileId);
      if (!scope) continue;
      const fence = await profileFenceRevision(q, actor.id, profileId);
      const links = await candidates
        .where('profileId', '=', profileId)
        .where('scopeId', '=', scope)
        .select([
          'id',
          'name',
          'tableId',
          'nativeEntity',
          'nativeId',
          'nativeCompanyId',
          'nativeOpportunityId',
        ])
        .execute();
      const visible = await visibleRows(
        q,
        actor,
        { mandate: scope, profileId: profileId },
        links.filter((link) => tables.has(String(link.tableId))),
      );
      if (!visible.length) continue;
      let profileName = profile.model.info?.name;
      if (!profileName) {
        fallback ??= await directory(db, actor);
        profileName = fallback.find(
          (item) => item.profileId === profileId && !item.inactive,
        )?.name;
      }
      if (!profileName) continue;
      const fresh = await readProfile(db, actor, profileId);
      if (
        !fresh.canReadTables ||
        fresh.role !== profile.role ||
        scope !== (await businessScopeId(q, actor, profileId))
      )
        continue;
      if (
        fresh.revision !== profile.revision ||
        fence !== (await profileFenceRevision(q, actor.id, profileId))
      )
        conflict();
      for (const { row, original } of visible) {
        if (!original) continue;
        if (companyId && companyId !== original.companyId) conflict();
        companyId = original.companyId;
        const tableId = String(row.tableId);
        rows.push({
          profileId,
          profileName,
          tableId,
          tableName: tables.get(tableId)!,
          recordId: String(row.id),
          recordName: String(row.name),
        });
      }
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 403)) throw error;
    }
  }
  if (grants !== (await grantSnapshot(q, actor.id))) deny();
  rows.sort(
    (a, b) =>
      a.profileName.localeCompare(b.profileName, actor.locale) ||
      a.tableName.localeCompare(b.tableName, actor.locale) ||
      a.recordName.localeCompare(b.recordName, actor.locale) ||
      a.recordId.localeCompare(b.recordId),
  );
  // Internal parent key only. The route projects it through the archive grants.
  return { rows, companyId };
}

export async function readNativeRecords(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: z.infer<typeof nativeQuery>,
) {
  const q = db.query();
  const grants = await grantSnapshot(q, actor.id);
  const profile = await readProfile(db, actor, input.profileId);
  if (!profile.canReadTables || !profile.canChangeTables) deny();
  const scope = await businessScopeId(q, actor, input.profileId);
  const page = input.page ?? 1;
  const needle = input.search?.toLowerCase();
  const items = await originals(
    q,
    actor,
    { mandate: scope, profileId: input.profileId },
    input.entity,
  );
  const matches = [...items.values()].filter(
    (item) => !needle || item.name.toLowerCase().includes(needle),
  );
  const fresh = await readProfile(db, actor, input.profileId);
  if (
    !fresh.canReadTables ||
    !fresh.canChangeTables ||
    grants !== (await grantSnapshot(q, actor.id)) ||
    scope !== (await businessScopeId(q, actor, input.profileId))
  )
    deny();
  return {
    page,
    count: matches.length,
    rows: matches
      .slice((page - 1) * pageSize, page * pageSize)
      .map(({ id, name }) => ({ id, name })),
  };
}

// Request inverse links only for an opened detail. Walk bounded batches in
// stable table/key order. Filter hidden fields and CRM rows before pagination,
// so neither an empty slot nor the next-page signal reveals a hidden source.
async function incomingRecords(
  q: QueryAdapter,
  actor: Actor,
  scopeId: string | null,
  profile: Profile,
  tables: Table[],
  prices: boolean,
  target: { tableId: string; recordId: string; page: number },
) {
  let skip = (target.page - 1) * pageSize;
  const rows: NonNullable<
    z.infer<typeof businessRecordView>['incoming']
  >['rows'] = [];
  for (const table of tables) {
    const fields = businessFields(profile, table, prices).filter(
      (field) =>
        field.type === 'Beziehung' &&
        field.options?.relationTableId === target.tableId,
    );
    if (!fields.length) continue;
    const base = businessRows(q, actor.id, profile.profileId, scopeId, table.id)
      .select([
        'id',
        'name',
        'values',
        'nativeEntity',
        'nativeId',
        'nativeCompanyId',
        'nativeOpportunityId',
      ])
      .orderBy('id')
      .limit(200);
    let cursor: string | undefined;
    for (;;) {
      const batch = await (
        cursor ? base.where('id', '>', cursor) : base
      ).execute();
      const matches = batch.flatMap((row) => {
        if (row.id === target.recordId && table.id === target.tableId)
          return [];
        const values = storedValues.safeParse(jsonValue(row.values)).data;
        const refs = fields.filter(
          (field) => storedRelationKey(values?.[field.id]) === target.recordId,
        );
        return refs.length
          ? [{ ...row, id: row.id, name: row.name, refs }]
          : [];
      });
      if (matches.length)
        for (const { row } of await visibleRows(
          q,
          actor,
          { mandate: scopeId, profileId: profile.profileId },
          matches,
        )) {
          if (skip > 0) {
            skip--;
            continue;
          }
          if (rows.length === pageSize)
            return { page: target.page, more: true, rows };
          rows.push({
            tableId: table.id,
            id: String(row.id),
            name: String(row.name),
            fields: row.refs.map((field) => ({
              id: field.id,
              name: profile.model.fieldAliases?.[field.id] ?? field.name,
            })),
          });
        }
      if (batch.length < 200) break;
      cursor = String(batch[batch.length - 1].id);
    }
  }
  return { page: target.page, more: false, rows };
}

export async function readBusinessRecords(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: Query,
) {
  if (actor.origin || actor.via || actor.scope.identity.keyScope) deny();
  const q = db.query();
  const grants = await grantSnapshot(q, actor.id);
  const fence = await profileFenceRevision(q, actor.id, input.profileId);
  const profile = await readProfile(db, actor, input.profileId);
  const scopeId = await businessScopeId(q, actor, profile.profileId);
  const prices =
    (await archiveAccess(db, actor, profile.profileId))?.prices === true;
  const tables = allowedBusinessTables(profile);
  const result: z.infer<typeof businessRecordView> = {
    profileId: profile.profileId,
    schemaRevision: profile.revision,
    tables: tables.map(({ id, name }) => ({ id, name })),
    rows: [],
    count: 0,
    page: input.page ?? 1,
  };
  if (input.tableId) {
    const table = tables.find(({ id }) => id === input.tableId);
    if (!table) deny();
    const fields = businessFields(profile, table, prices);
    const canWrite = profile.canChangeTables;
    result.table = {
      id: table.id,
      name: table.name,
      canWrite,
      fields: fields.map((field) => ({
        id: field.id,
        name: profile.model.fieldAliases?.[field.id] ?? field.name,
        type: field.type,
        writable: canWrite && writable(field, tables),
        unit: field.options?.measure?.original,
        currency:
          prices && field.type === 'Währung'
            ? formulaCurrency.safeParse(field.options?.currency).data
            : undefined,
        targetTableId: recordTarget(field, tables)?.id,
        choices: field.options?.selection?.items,
        textSelectionAllowed:
          canWrite && field.write && field.type === 'Text' && field.options
            ? true
            : undefined,
        legacySelection:
          canWrite &&
          field.write &&
          field.options &&
          !field.options.selection &&
          (field.type === 'Auswahlliste' || field.type === 'Mehrfachauswahl')
            ? true
            : undefined,
      })),
    };
    let rows = businessRows(q, actor.id, profile.profileId, scopeId, table.id);
    if (input.recordId) rows = rows.where('id', '=', input.recordId);
    const offset = (result.page - 1) * pageSize;
    const candidates = await rows
      .select([
        'id',
        'name',
        'nativeEntity',
        'nativeId',
        'nativeCompanyId',
        'nativeOpportunityId',
      ])
      .orderBy('name')
      .orderBy('id')
      .execute();
    const needle = input.search?.toLowerCase();
    const visible = await visibleRows(
      q,
      actor,
      { mandate: scopeId, profileId: profile.profileId },
      candidates,
    );
    if (input.recordId && !visible.length) deny();
    const matches = visible.filter(
      ({ row }) => !needle || String(row.name).toLowerCase().includes(needle),
    );
    result.count = matches.length;
    const ids = matches
      .slice(offset, offset + pageSize)
      .map(({ row }) => String(row.id));
    const page = ids.length
      ? await rows
          .where('id', 'in', ids)
          .selectAll()
          .orderBy('name')
          .orderBy('id')
          .execute()
      : [];
    const readableTargets = new Set<string>();
    for (const [index, field] of fields.entries()) {
      const target = recordTarget(field, tables);
      if (!target) continue;
      const projected = result.table.fields[index];
      const initial =
        !input.recordId && projected.writable ? field.options?.initial : '';
      const configured = initial ? relationDefaultKey(initial) : undefined;
      if (initial)
        projected.relationDefault = {
          required: field.options?.mandatory === true,
        };
      const selected = page
        .map((row) =>
          storedRelationKey(parseBusinessRecord(row).values[field.id]),
        )
        .filter((value): value is string => value !== undefined);
      if (configured) selected.push(configured);
      if (!selected.length) continue;
      const linked = await businessRows(
        q,
        actor.id,
        profile.profileId,
        scopeId,
        target.id,
      )
        .where('id', 'in', selected)
        .select([
          'id',
          'name',
          'nativeEntity',
          'nativeId',
          'nativeCompanyId',
          'nativeOpportunityId',
        ])
        .execute();
      for (const { row } of await visibleRows(
        q,
        actor,
        { mandate: scopeId, profileId: profile.profileId },
        linked,
      )) {
        readableTargets.add(field.id + '/' + String(row.id));
        if (row.id === configured && projected.relationDefault)
          projected.relationDefault.record = {
            id: String(row.id),
            name: String(row.name),
          };
        if (input.recordId)
          (result.related ??= []).push({
            fieldId: field.id,
            tableId: target.id,
            id: String(row.id),
            name: String(row.name),
          });
      }
    }
    result.rows = (
      await visibleRows(
        q,
        actor,
        { mandate: scopeId, profileId: profile.profileId },
        page,
      )
    ).map(({ row, original }) => {
      const item = parseBusinessRecord(row);
      if (original)
        item.native = {
          entity: original.entity,
          id: original.id,
          name: original.name,
        };
      item.values = Object.fromEntries(
        fields.flatMap((field) => {
          const value = item.values[field.id];
          if (value === undefined) return [];
          if (field.type !== 'Beziehung') return [[field.id, value]];
          const key = storedRelationKey(value);
          return key && readableTargets.has(field.id + '/' + key)
            ? [[field.id, key]]
            : [];
        }),
      );
      return item;
    });
    if (input.recordId && result.rows.length !== 1) deny();
    if (input.recordId && input.incomingPage)
      result.incoming = await incomingRecords(
        q,
        actor,
        scopeId,
        profile,
        tables,
        prices,
        {
          tableId: table.id,
          recordId: input.recordId,
          page: input.incomingPage,
        },
      );
  }
  const fresh = await readProfile(db, actor, profile.profileId);
  const freshPrices =
    (await archiveAccess(db, actor, profile.profileId))?.prices === true;
  if (
    grants !== (await grantSnapshot(q, actor.id)) ||
    fresh.role !== profile.role ||
    fresh.canReadTables !== profile.canReadTables ||
    fresh.canChangeTables !== profile.canChangeTables ||
    prices !== freshPrices
  )
    deny();
  if (
    fresh.revision !== profile.revision ||
    fence !== (await profileFenceRevision(q, actor.id, profile.profileId))
  )
    conflict();
  return result;
}

function defaultValue(field: BusinessField): BusinessValue | undefined {
  const options = field.options;
  if (!options) return;
  if (field.type === 'Auswahlliste') return options.selection?.initialIds[0];
  if (field.type === 'Mehrfachauswahl')
    return options.selection?.initialIds.length
      ? options.selection.initialIds
      : undefined;
  if (!options.initial) return;
  if (field.type === 'Beziehung')
    return options.relationTableId && relationDefaultKey(options.initial);
  if (field.type === 'Ja/Nein' || field.type === 'Ja / Nein')
    return options.initial === 'Ja'
      ? true
      : options.initial === 'Nein'
        ? false
        : undefined;
  return options.initial;
}

export async function writeBusinessRecord(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof businessRecordChange>,
  key: string,
  onReplay: () => void,
) {
  if (actor.origin || actor.via || actor.scope.identity.keyScope) deny();
  const db = service.database;
  const grants = await grantSnapshot(db.query(), actor.id);
  const authorize = async () => {
    const scope = await readProfile(db, actor, input.profileId);
    if (
      !scope.canChangeTables ||
      !allowedBusinessTables(scope).some(({ id }) => id === input.tableId)
    )
      deny();
  };
  return service.mutate(
    { ...actor, users: [] },
    async (prepared, q) => {
      if (grants !== (await grantSnapshot(q, actor.id))) conflict();
      await fenceBusinessProfile(q, actor.id, input.profileId);
      const reader = { query: () => q };
      const profile = await readProfile(reader, prepared, input.profileId);
      if (input.schemaRevision !== profile.revision) conflict();
      const tables = allowedBusinessTables(profile);
      const table = tables.find(({ id }) => id === input.tableId);
      if (!table || !profile.canChangeTables) deny();
      const scopeId = await businessScopeId(q, actor, profile.profileId);
      const records = businessRows(
        q,
        actor.id,
        profile.profileId,
        scopeId,
        table.id,
      );
      const row = input.recordId
        ? await records
            .where('id', '=', input.recordId)
            .selectAll()
            .executeTakeFirst()
        : undefined;
      if (input.recordId && !row) deny();
      if (
        row &&
        !(
          await visibleRows(
            q,
            prepared,
            { mandate: scopeId, profileId: profile.profileId },
            [row],
          )
        ).length
      )
        deny();
      const native = input.native
        ? await requireOriginal(
            q,
            prepared,
            { mandate: scopeId, profileId: profile.profileId },
            input.native,
          )
        : undefined;
      const existing = row && parseBusinessRecord(row);
      if (
        (existing?.revision ?? 0) !== input.revision ||
        input.revision >= 2147483645
      )
        conflict();
      const prices =
        (await archiveAccess(reader, prepared, profile.profileId))?.prices ===
        true;
      const fields = businessFields(profile, table, prices).filter((field) =>
        writable(field, tables),
      );
      const byId = new Map(fields.map((field) => [field.id, field]));
      const values = { ...existing?.values };
      async function assertRelation(
        field: BusinessField,
        value: BusinessValue,
      ) {
        const target = recordTarget(field, tables);
        if (!target) return;
        const linked = await businessRows(
          q,
          actor.id,
          profile.profileId,
          scopeId,
          target.id,
        )
          .where('id', '=', String(value))
          .selectAll()
          .executeTakeFirst();
        if (
          !linked ||
          !(
            await visibleRows(
              q,
              prepared,
              { mandate: scopeId, profileId: profile.profileId },
              [linked],
            )
          ).length
        )
          deny();
      }
      if (!existing)
        for (const field of fields) {
          if (Object.hasOwn(input.values, field.id)) continue;
          const value = defaultValue(field);
          if (value !== undefined && validBusinessValue(field, value)) {
            await assertRelation(field, value);
            values[field.id] = value;
          }
        }
      for (const [fieldId, value] of Object.entries(input.values)) {
        const field = byId.get(fieldId);
        if (!field) deny();
        if (value === null) {
          if (field.options?.mandatory) throw new CrmError('invalidInput');
          delete values[fieldId];
        } else {
          if (!validBusinessValue(field, value))
            throw new CrmError('invalidInput');
          await assertRelation(field, value);
          values[fieldId] = value;
        }
      }
      if (
        !existing &&
        table.fields.some((field) => {
          const value = values[field.id];
          return (
            !field.archived &&
            field.type !== 'Formel' &&
            field.options?.mandatory &&
            (value === undefined ||
              value === '' ||
              (Array.isArray(value) && value.length === 0))
          );
        })
      )
        throw new CrmError('invalidInput');
      const changes = {
        ...(input.native !== undefined && {
          nativeEntity: native?.entity ?? null,
          nativeId: native?.id ?? null,
          nativeCompanyId: native?.companyId ?? null,
          nativeOpportunityId: native?.opportunityId ?? null,
        }),
        name: input.name,
        revision: input.revision + 1,
        schemaRevision: profile.revision,
        values: JSON.stringify(values),
      };
      const recordId = input.recordId ?? randomUUID();
      if (!existing)
        await q
          .insertInto('officeBusinessRecords')
          .values({
            ...changes,
            id: recordId,
            ownerId: actor.id,
            profileId: profile.profileId,
            tableId: table.id,
            scopeId,
          })
          .execute();
      else {
        const updated = await q
          .updateTable('officeBusinessRecords')
          .set(changes)
          .where('id', '=', recordId)
          .where('ownerId', '=', actor.id)
          .where('revision', '=', input.revision)
          .execute();
        if (!updated.updatedCount) conflict();
      }
      return { id: recordId, revision: changes.revision };
    },
    {
      key,
      operation: 'officeBusinessRecords.write',
      input,
      authorize,
      authorizeReplay: async () => {
        await authorize();
        const q = db.query();
        const scope = await businessScopeId(q, actor, input.profileId);
        if (input.native)
          await requireOriginal(
            q,
            actor,
            { mandate: scope, profileId: input.profileId },
            input.native,
          );
        if (input.recordId) {
          const row = await businessRows(
            q,
            actor.id,
            input.profileId,
            scope,
            input.tableId,
          )
            .selectAll()
            .where('id', '=', input.recordId)
            .executeTakeFirst();
          if (
            !row ||
            !(
              await visibleRows(
                q,
                actor,
                { mandate: scope, profileId: input.profileId },
                [row],
              )
            ).length
          )
            deny();
        }
      },
      onReplay,
    },
  );
}
