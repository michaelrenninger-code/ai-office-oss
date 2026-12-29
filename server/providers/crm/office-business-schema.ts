import {
  conflictPageSize,
  businessMigrationTypes,
  businessBooleanType,
  businessTextRepairType,
  canMigrateBusinessType,
  isBusinessCalendarTime,
  validTextSelectionLabels,
} from '../../../shared/office-business-types.js';
import { nativeKey, visibleRows } from './office-native-records.js';
import { convertCurrencyAmount, currencyRate } from './office-formula.js';
import {
  planLegacySelection,
  exactSelectionParser,
  selectionSnapshot,
  selectionTextRenderer,
} from './office-business-selection.js';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import {
  allowedBusinessTables,
  businessFields,
  businessRows,
  type BusinessField,
  type BusinessValue,
  businessScopeId,
  fenceBusinessProfile,
  parseBusinessRecord,
  relationDefaultKey,
  storedRelationKey,
  validBusinessValue,
} from './office-business-records.js';
import { profileFenceRevision } from './office-editor-ledger.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { archiveAccess } from './office-grants.js';
import {
  officeProfileField,
  readProfile,
  updateProfile,
} from './office-profile.js';
import { CrmError } from './schema.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

const id = z.uuid();
const migrationType = z.enum(businessMigrationTypes);
const calendarType = z.enum(['Datum', 'Datum und Uhrzeit']);
const calendarTime = z.string().refine(isBusinessCalendarTime);
const storedChoice = z.string().max(500);
const choiceType = z.enum(['Auswahlliste', 'Mehrfachauswahl']);
const selectionValue = z.union([id, z.array(id).max(120)]);
const selectionBinding = officeProfileField.shape.options
  .unwrap()
  .shape.selection.unwrap();
const textSelectionLabels = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(500)
      .regex(/^[^,\p{Cc}]+$/u),
  )
  .min(1)
  .max(120)
  .refine(validTextSelectionLabels);
const selectionFix = z.strictObject({
  id,
  revision: z.number().int().positive(),
  before: storedChoice,
  choices: z.array(id).min(1).max(120),
});
const correctionKey = z.strictObject({
  id,
  revision: z.number().int().positive(),
  reference: z.string().regex(/^[0-9a-f]{64}$/u),
});
const relationFix = correctionKey.extend({ to: id });
const typedFix = correctionKey.extend({
  value: z.union([z.boolean(), storedChoice]),
});
const typedEvidence = correctionKey
  .omit({ id: true })
  .extend({ before: storedChoice });
const change = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('type'),
    type: migrationType,
    fixes: z.array(typedFix).optional(),
  }),
  z.strictObject({
    kind: z.literal('selection'),
    fixes: z.array(selectionFix).optional(),
  }),
  z.strictObject({
    kind: z.literal('selectionText'),
    type: z.union([z.literal('Text'), choiceType]),
  }),
  z.strictObject({
    kind: z.literal('textSelection'),
    type: z.union([z.literal('Text'), choiceType]),
    labels: textSelectionLabels.optional(),
    fixes: z.array(selectionFix).optional(),
  }),
  z.strictObject({ kind: z.literal('currency'), rate: currencyRate }),
  z.strictObject({
    kind: z.literal('calendar'),
    type: calendarType,
    time: calendarTime,
  }),
  z.strictObject({
    kind: z.literal('relation'),
    targetTableId: id,
    mapping: z.array(z.strictObject({ from: id, to: id })),
    fixes: z.array(relationFix).optional(),
  }),
]);
const scope = z.strictObject({
  profileId: id,
  tableId: id,
  fieldId: id,
  schemaRevision: z.number().int().min(0).max(2147483645),
});
const proof = z.string().regex(/^[0-9a-f]{64}$/u);
const conflictPage = z.strictObject({
  index: z.number().int().min(0).max(214748364),
  token: proof,
});
export const businessSchemaInput = z.discriminatedUnion('action', [
  scope.extend({
    action: z.literal('preview'),
    change,
    page: conflictPage.optional(),
  }),
  scope.extend({ action: z.literal('apply'), change, proof }),
  scope.extend({
    action: z.literal('undoPreview'),
    page: conflictPage.optional(),
  }),
  scope.extend({ action: z.literal('undo'), proof }),
]);
export const businessSchemaResult = z.object({
  schemaRevision: z.number().int().nonnegative(),
  affected: z.number().int().nonnegative(),
  targetType: migrationType.optional(),
  calendar: z.object({ time: calendarTime }).optional(),
  booleanRepairs: z.number().int().positive().optional(),
  scalarRepairs: z.number().int().positive().optional(),
  exactUndo: z
    .object({
      changedRecords: z.number().int().nonnegative(),
      newRecords: z.number().int().nonnegative(),
      changedDefaults: z.literal(true).optional(),
      missingHistory: z.literal(true).optional(),
    })
    .optional(),
  selection: z
    .object({
      choices: z.number().int().min(0).max(120),
      defaults: z.number().int().min(0).max(2),
      restoring: z.boolean(),
      corrected: z.number().int().nonnegative().optional(),
      options: z
        .array(z.object({ id, label: z.string().min(1).max(500) }))
        .max(120)
        .optional(),
    })
    .optional(),
  selectionText: z
    .object({
      restoring: z.boolean(),
      newRecords: z.number().int().positive().optional(),
    })
    .optional(),
  textSelection: z
    .object({
      restoring: z.boolean(),
      choices: z.number().int().min(1).max(120),
      newRecords: z.number().int().nonnegative(),
      corrected: z.number().int().nonnegative().optional(),
      options: z
        .array(z.object({ id, label: z.string().min(1).max(500) }))
        .max(120)
        .optional(),
      profileDefaultsBlocked: z.literal(true).optional(),
    })
    .optional(),
  relationDefaults: z
    .object({ count: z.number().int().min(1).max(2), restoring: z.boolean() })
    .optional(),
  currency: z
    .object({
      rate: currencyRate,
      restoring: z.boolean(),
      rounded: z.number().int().nonnegative(),
      defaults: z.number().int().min(0).max(2),
      examples: z
        .array(z.object({ before: z.string(), after: z.string() }))
        .max(3),
    })
    .optional(),
  conflicts: z.number().int().nonnegative(),
  relationRecords: z
    .object({
      unresolved: z.number().int().nonnegative(),
      normalized: z.number().int().nonnegative(),
      changed: z.number().int().nonnegative(),
      added: z.number().int().nonnegative(),
      corrected: z.number().int().positive().optional(),
    })
    .optional(),
  legacyRelation: z.literal(true).optional(),
  blockedRows: z
    .array(
      z.strictObject({
        id,
        name: z.string().min(1).max(140),
        selection: selectionFix.omit({ id: true, choices: true }).optional(),
        relation: correctionKey.omit({ id: true }).optional(),
        boolean: typedEvidence.optional(),
        scalar: typedEvidence.optional(),
      }),
    )
    .min(1)
    .max(conflictPageSize)
    .optional(),
  page: conflictPage.extend({ count: z.number().int().positive() }).optional(),
  proof: proof.optional(),
});
type Input = z.infer<typeof businessSchemaInput>;
const originalBinding = nativeKey
  .extend({ companyId: id, opportunityId: id.nullable() })
  .nullable();
const relationOrigins = z.tuple([
  z.record(id, originalBinding),
  z.record(id, originalBinding),
]);
const replayRows = z.record(id, originalBinding);
const relationReplay = z
  .array(
    z.strictObject({
      tableId: id,
      bindings: replayRows,
    }),
  )
  .length(3);
type OriginalBinding = z.infer<typeof originalBinding>;
type Original = NonNullable<
  Awaited<ReturnType<typeof visibleRows>>[number]['original']
>;
function originalBindingOf(original: Original | undefined): OriginalBinding {
  return original
    ? {
        entity: original.entity,
        id: original.id,
        companyId: original.companyId,
        opportunityId: original.opportunityId ?? null,
      }
    : null;
}
function sameOriginal(
  current: OriginalBinding,
  previous: OriginalBinding | undefined,
) {
  return (
    current === previous ||
    (!!current &&
      !!previous &&
      current.entity === previous.entity &&
      current.id === previous.id &&
      current.companyId === previous.companyId &&
      current.opportunityId === previous.opportunityId)
  );
}
const currencyValues = z.strictObject({
  initial: z.string(),
  recordValue: z.string(),
});
const relationDefaultsHistory = z.strictObject({
  before: currencyValues,
  after: currencyValues,
});
const currencyHistory = z.strictObject({
  before: currencyValues,
  after: currencyValues,
  rows: z.record(
    id,
    z.strictObject({
      before: z.string(),
      after: z.string(),
      binding: originalBinding,
    }),
  ),
});
const selectionHistory = z.strictObject({
  binding: proof,
  rows: z.record(
    id,
    z.strictObject({
      before: z.string().max(500),
      after: selectionValue,
      binding: originalBinding,
    }),
  ),
});
const selectionTextHistory = z.strictObject({
  binding: selectionBinding,
  textOptions: proof,
  rows: z.record(
    id,
    z.strictObject({
      before: selectionValue,
      after: storedChoice,
      binding: originalBinding,
    }),
  ),
});
const textSelectionHistory = selectionHistory.extend({
  priorChoices: z.string().max(1000),
});
const relationRecordHistory = z.record(
  id,
  z.strictObject({
    before: storedChoice,
    after: id,
    binding: originalBinding,
    repaired: z.literal(true).optional(),
  }),
);
const exactTypeValue = z.union([
  storedChoice,
  z.boolean(),
  z.array(id).max(120),
]);
const exactTypeHistory = z.strictObject({
  options: proof,
  rows: z.record(
    id,
    z.strictObject({
      before: exactTypeValue,
      after: exactTypeValue,
      binding: originalBinding,
      repaired: z.literal(true).optional(),
    }),
  ),
});
function exactTypeOptions(options: BusinessField['options']) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        options?.initial ?? '',
        options?.recordValue ?? '',
        options?.selection,
      ]),
    )
    .digest('hex');
}
const undoEntry = z.object({
  inverse: change,
  fieldRevision: z.number(),
  relationOrigins: relationOrigins.optional(),
  currencyHistory: currencyHistory.optional(),
  selectionHistory: selectionHistory.optional(),
  selectionTextHistory: selectionTextHistory.optional(),
  textSelectionHistory: textSelectionHistory.optional(),
  relationDefaultsHistory: relationDefaultsHistory.optional(),
  relationRecordHistory: relationRecordHistory.optional(),
  exactTypeHistory: exactTypeHistory.optional(),
  replayRows: replayRows.optional(),
});
const replayEntry = z.object({
  relationReplay: relationReplay.optional(),
  replayRows: replayRows.optional(),
  currencyHistory: currencyHistory.optional(),
  selectionHistory: selectionHistory.optional(),
  selectionTextHistory: selectionTextHistory.optional(),
  textSelectionHistory: textSelectionHistory.optional(),
});
const previewSecret = randomBytes(32);

function deny(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}

async function source(
  q: QueryAdapter,
  actor: Actor,
  input: z.infer<typeof scope>,
) {
  if (actor.origin || actor.via || actor.scope.identity.keyScope) deny();
  const db = { query: () => q };
  const profile = await readProfile(db, actor, input.profileId);
  const scopeId = await businessScopeId(q, actor, input.profileId);
  const tables = allowedBusinessTables(profile);
  const table = tables.find(({ id }) => id === input.tableId);
  if (!table || !profile.canChangeTables) deny();
  const prices =
    (await archiveAccess(db, actor, input.profileId))?.prices === true;
  const field = businessFields(profile, table, prices).find(
    ({ id }) => id === input.fieldId,
  );
  if (!field?.write) deny();
  return { profile, scopeId, tables, table, field, prices };
}

type SchemaScope = z.infer<typeof scope>;
function schemaStream(
  actorId: string,
  scopeId: string | null,
  input: SchemaScope,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'businessSchema',
        actorId,
        scopeId,
        input.profileId,
        input.tableId,
        input.fieldId,
      ]),
    )
    .digest('hex');
}
export async function requireBusinessSchemaAccess(
  q: QueryAdapter,
  actor: Actor,
  input: SchemaScope,
) {
  await source(q, actor, input);
}

async function affectedRecords(
  q: QueryAdapter,
  actor: Actor,
  input: SchemaScope,
  scopeId: string | null,
  formerlyAffected?: ReadonlySet<string>,
) {
  const inTable = (tableId: string) =>
    businessRows(q, actor.id, input.profileId, scopeId, tableId);
  const candidates = await inTable(input.tableId)
    .selectAll()
    .orderBy('id')
    .execute();
  const visible = await visibleRows(
    q,
    actor,
    { mandate: scopeId, profileId: input.profileId },
    candidates,
  );
  if (visible.length !== candidates.length) deny();
  return visible
    .map(({ row, original }) => ({ ...parseBusinessRecord(row), original }))
    .filter(
      ({ id, values }) =>
        values[input.fieldId] !== undefined || formerlyAffected?.has(id),
    );
}

type RelationTarget = {
  name: string;
  revision: number;
  binding: OriginalBinding;
  originalName?: string;
  originalVersion?: string;
};
type RelationSnapshot = {
  tableId: string;
  rows: Map<string, RelationTarget>;
};

async function recheckRelationTargets(
  q: QueryAdapter,
  actor: Actor,
  input: SchemaScope,
  scopeId: string | null,
  snapshots: readonly RelationSnapshot[],
) {
  for (const { tableId, rows } of snapshots) {
    if (!rows.size) continue;
    const current = await readableTargets(
      q,
      actor,
      input,
      scopeId,
      tableId,
      rows.keys(),
    );
    if (current.size !== rows.size) deny();
    for (const [id, prior] of rows) {
      const next = current.get(id)!;
      if (
        prior.revision !== next.revision ||
        prior.name !== next.name ||
        prior.originalName !== next.originalName ||
        prior.originalVersion !== next.originalVersion ||
        !sameOriginal(next.binding, prior.binding)
      )
        conflict();
    }
  }
}
async function readableTargets(
  q: QueryAdapter,
  actor: Actor,
  input: SchemaScope,
  scopeId: string | null,
  tableId: string,
  requested?: Iterable<string>,
) {
  // Bound SQL parameters and native access checks per read. An apply/undo
  // needs only the selected keys, not another copy of both whole catalogs.
  const batchSize = 400;
  const ids = requested ? [...new Set(requested)] : undefined;
  const readable = new Map<string, RelationTarget>();
  const base = businessRows(q, actor.id, input.profileId, scopeId, tableId)
    .select([
      'id',
      'name',
      'revision',
      'nativeEntity',
      'nativeId',
      'nativeCompanyId',
      'nativeOpportunityId',
    ])
    .orderBy('id');
  let cursor: string | undefined;
  for (let offset = 0; !ids || offset < ids.length; offset += batchSize) {
    const query = ids
      ? base.where('id', 'in', ids.slice(offset, offset + batchSize))
      : cursor
        ? base.where('id', '>', cursor)
        : base;
    const rows = await query.limit(batchSize).execute();
    for (const { row, original } of await visibleRows(
      q,
      actor,
      { mandate: scopeId, profileId: input.profileId },
      rows,
    ))
      readable.set(String(row.id), {
        name: String(row.name),
        revision: Number(row.revision),
        binding: originalBindingOf(original),
        originalName: original?.name,
        originalVersion: original?.version,
      });
    if (!ids && rows.length < batchSize) break;
    if (!ids) cursor = String(rows[rows.length - 1].id);
  }
  return readable;
}

export const relationOptionsQuery = scope.extend({
  schemaRevision: z.coerce.number<string>().int().min(0).max(2147483645),
  targetTableId: id,
});
const choice = z.object({ id, name: z.string() });
export const relationOptions = z.object({
  sources: z.array(
    choice.extend({
      count: z.number().int().nonnegative(),
      defaults: z.number().int().min(1).max(2).optional(),
    }),
  ),
  targets: z.array(choice),
  legacyDefaults: z.literal(true).optional(),
  unresolvedRecords: z.number().int().positive().optional(),
  normalizedRecords: z.number().int().positive().optional(),
});
const relationSlots = ['initial', 'recordValue'] as const;
function relationProfileKeys(options: z.infer<typeof currencyValues>) {
  const keys = new Map<string, number>();
  for (const name of relationSlots) {
    const stored = options[name];
    if (!stored.trim()) continue;
    const key = relationDefaultKey(stored);
    if (!key) return;
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  return keys;
}

function relationKeyCounts(
  records: Awaited<ReturnType<typeof affectedRecords>>,
  fieldId: string,
) {
  const counts = new Map<string, number>();
  let unresolved = 0;
  let normalized = 0;
  for (const { values } of records) {
    const value = values[fieldId];
    // Only legacy text values have a manual repair path. A collection cannot
    // be used as a single record ID, even when it contains only one item.
    if (typeof value !== 'string') conflict();
    const key = storedRelationKey(value);
    if (!key) unresolved++;
    else {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (value !== key) normalized++;
    }
  }
  return { counts, unresolved, normalized };
}

export async function readRelationOptions(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof relationOptionsQuery>,
) {
  const q = service.database.query();
  const grants = await grantSnapshot(q, actor.id);
  const fence = await profileFenceRevision(q, actor.id, input.profileId);
  const { field, tables, scopeId, profile, prices } = await source(
    q,
    actor,
    input,
  );
  const previous = field.options?.relationTableId;
  if (
    profile.revision !== input.schemaRevision ||
    field.type !== 'Beziehung' ||
    !field.options ||
    !previous ||
    previous === input.targetTableId
  )
    conflict();
  if (
    ![previous, input.targetTableId].every((id) =>
      tables.some((table) => table.id === id),
    )
  )
    deny();
  async function recheckSource() {
    const current = await source(q, actor, input);
    if (
      current.profile.role !== profile.role ||
      current.prices !== prices ||
      current.scopeId !== scopeId ||
      grants !== (await grantSnapshot(q, actor.id))
    )
      deny();
    if (
      current.profile.revision !== profile.revision ||
      fence !== (await profileFenceRevision(q, actor.id, input.profileId))
    )
      conflict();
  }
  const defaults = relationProfileKeys(field.options);
  if (!defaults) {
    await recheckSource();
    return relationOptions.parse({
      sources: [],
      targets: [],
      legacyDefaults: true,
    });
  }
  const currentKeys = async () =>
    relationKeyCounts(
      await affectedRecords(q, actor, input, scopeId),
      field.id,
    );
  const { counts, unresolved, normalized } = await currentKeys();
  const needsMapping = new Set([...counts.keys(), ...defaults.keys()]);
  const old = await readableTargets(
    q,
    actor,
    input,
    scopeId,
    previous,
    needsMapping,
  );
  const next = await readableTargets(
    q,
    actor,
    input,
    scopeId,
    input.targetTableId,
  );
  const byName = (
    a: { name: string; id: string },
    b: { name: string; id: string },
  ) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  const sources = [...old].flatMap(([id, { name }]) => {
    const count = counts.get(id) ?? 0;
    const fieldDefaults = defaults.get(id);
    return count || fieldDefaults
      ? [{ id, name, count, defaults: fieldDefaults }]
      : [];
  });
  // An inaccessible original must not be reconstructed from a stored key.
  if (sources.length !== needsMapping.size) deny();
  await recheckRelationTargets(q, actor, input, scopeId, [
    { tableId: previous, rows: old },
    { tableId: input.targetTableId, rows: next },
  ]);
  const fresh = await currentKeys();
  if (
    fresh.unresolved !== unresolved ||
    fresh.normalized !== normalized ||
    fresh.counts.size !== counts.size ||
    [...counts].some(([key, count]) => fresh.counts.get(key) !== count)
  )
    conflict();
  await recheckSource();
  return relationOptions.parse({
    sources: sources.sort(byName),
    targets: [...next].map(([id, { name }]) => ({ id, name })).sort(byName),
    ...(unresolved > 0 && { unresolvedRecords: unresolved }),
    ...(normalized > 0 && { normalizedRecords: normalized }),
  });
}

function convertTypeValue(
  field: BusinessField,
  target: BusinessField,
  original: BusinessValue,
): BusinessValue | undefined {
  if (!validBusinessValue(field, original)) return undefined;
  if (businessBooleanType(field.type) && businessBooleanType(target.type))
    return original;
  // A scalar selection can be wrapped and restored without changing its ID.
  // Empty and multi-item selections have no exact scalar representation.
  let value = original;
  if (businessBooleanType(target.type) && typeof original === 'string') {
    // Match the exact strings already used by business defaults. Accepting
    // case variants or whitespace would lose the original spelling on return.
    if (original !== 'Ja' && original !== 'Nein') return undefined;
    value = original === 'Ja';
  } else if (businessBooleanType(field.type) && typeof original === 'boolean') {
    value = original ? 'Ja' : 'Nein';
  }
  if (field.type === 'Auswahlliste' && typeof original === 'string')
    value = [original];
  if (field.type === 'Mehrfachauswahl' && Array.isArray(original)) {
    if (original.length !== 1) return undefined;
    value = original[0];
  }
  return validBusinessValue(target, value) ? value : undefined;
}

function changeCalendarValue(
  from: BusinessField,
  to: BusinessField,
  time: string,
  current: BusinessValue,
) {
  if (typeof current !== 'string' || !validBusinessValue(from, current)) return;
  const suffix = 'T' + time;
  // Accept only the exact representation that the opposite operation
  // would write. Seconds, offsets and alternative times carry extra facts.
  const next =
    from.type === 'Datum'
      ? current + suffix
      : current.endsWith(suffix)
        ? current.slice(0, -suffix.length)
        : undefined;
  return next !== undefined && validBusinessValue(to, next) ? next : undefined;
}

function preservesProfileLexemes(
  field: BusinessField,
  target: BusinessField,
): boolean {
  // Selection mirrors contain labels. Their ID binding and the cardinality
  // of defaults are validated by the checked profile revision below.
  const options = field.options;
  if (!options || options.selection) return true;
  if (businessBooleanType(field.type) && businessBooleanType(target.type))
    return true;
  return [options.initial, options.recordValue].every((value) => {
    if (value === '') return true;
    if (businessBooleanType(field.type) || businessBooleanType(target.type))
      return value === 'Ja' || value === 'Nein';
    return (
      validBusinessValue(field, value) && validBusinessValue(target, value)
    );
  });
}

async function plan(
  q: QueryAdapter,
  actor: Actor,
  input: Input,
  fence: number,
) {
  const { profile, scopeId, tables, field, prices } = await source(
    q,
    actor,
    input,
  );
  if (profile.revision !== input.schemaRevision) conflict();
  const stream = schemaStream(actor.id, scopeId, input);
  const fieldRevision = profile.model.fieldRevisions?.[field.id]?.type ?? 0;
  let requested: z.infer<typeof change>;
  let previousExact: z.infer<typeof exactTypeHistory> | undefined;
  let previousReplay: z.infer<typeof replayRows> | undefined;
  let previousOrigins: z.infer<typeof relationOrigins> | undefined;
  let previousRelationRecords:
    z.infer<typeof relationRecordHistory> | undefined;
  let previousCurrency: z.infer<typeof currencyHistory> | undefined;
  let previousSelection: z.infer<typeof selectionHistory> | undefined;
  let previousSelectionText: z.infer<typeof selectionTextHistory> | undefined;
  let previousTextSelection: z.infer<typeof textSelectionHistory> | undefined;
  let previousRelationDefaults:
    z.infer<typeof relationDefaultsHistory> | undefined;
  if ('change' in input) {
    requested = input.change;
  } else {
    const head = await ledgerHead(q, stream);
    const previous = undoEntry.safeParse(head?.entry);
    if (
      head?.kind !== 'businessSchemaApply' ||
      !previous.success ||
      previous.data.fieldRevision !== fieldRevision
    )
      conflict();
    requested = previous.data.inverse;
    previousExact = previous.data.exactTypeHistory;
    previousReplay = previous.data.replayRows;
    previousOrigins = previous.data.relationOrigins;
    previousRelationRecords = previous.data.relationRecordHistory;
    previousCurrency = previous.data.currencyHistory;
    previousSelection = previous.data.selectionHistory;
    previousSelectionText = previous.data.selectionTextHistory;
    previousTextSelection = previous.data.textSelectionHistory;
    previousRelationDefaults = previous.data.relationDefaultsHistory;
  }
  const restoring = !('change' in input);
  const usesExactHistory =
    requested.kind === 'type' || requested.kind === 'calendar';
  const historicalIds = restoring
    ? Object.keys(
        usesExactHistory
          ? (previousExact?.rows ?? previousReplay ?? {})
          : (previousRelationRecords ?? {}),
      )
    : [];
  const records = await affectedRecords(
    q,
    actor,
    input,
    scopeId,
    new Set(historicalIds),
  );
  const patches = new Map<string, BusinessValue>();
  let conflicts = 0;
  const blockedRows: NonNullable<
    z.infer<typeof businessSchemaResult>['blockedRows']
  > = [];
  const exampleIds: string[] = [];
  const page = 'page' in input ? input.page : undefined;
  const start = (page?.index ?? 0) * conflictPageSize;
  let blockedCount = 0;
  function blockRow(
    row: { id: string; name: string },
    selection?: { before: string; revision: number },
    relation?: Omit<z.infer<typeof correctionKey>, 'id'>,
    typed?: {
      kind: 'boolean' | 'scalar';
      evidence: z.infer<typeof typedEvidence>;
    },
  ) {
    conflicts++;
    if (blockedCount++ >= start && blockedRows.length < conflictPageSize)
      blockedRows.push({
        id: row.id,
        name: row.name,
        selection,
        relation,
        ...(typed && { [typed.kind]: typed.evidence }),
      });
  }
  function correctionReference(
    kind: 'relationFix' | 'booleanFix' | 'scalarFix',
    target: string,
    row: (typeof records)[number],
    current: string,
  ) {
    return createHmac('sha256', previewSecret)
      .update(
        JSON.stringify([
          kind,
          stream,
          profile.revision,
          fence,
          target,
          row.id,
          row.revision,
          current,
          originalBindingOf(row.original),
          row.original?.version,
        ]),
      )
      .digest('hex');
  }
  function matchesCorrection(
    reference: string,
    revision: number,
    fix: z.infer<typeof correctionKey>,
  ) {
    return (
      revision === fix.revision &&
      timingSafeEqual(
        Buffer.from(reference, 'hex'),
        Buffer.from(fix.reference, 'hex'),
      )
    );
  }
  function bindSavedChoices(
    target: BusinessField,
    convert: (raw: string) => string | string[] | undefined,
    corrections: readonly z.infer<typeof selectionFix>[],
  ) {
    const rows: z.infer<typeof selectionHistory>['rows'] = {};
    const fixes = new Map(corrections.map((fix) => [fix.id, fix]));
    if (fixes.size !== corrections.length) conflict();
    let corrected = 0;
    for (const row of records) {
      const before = row.values[field.id];
      let after = typeof before === 'string' ? convert(before) : undefined;
      const fix = fixes.get(row.id);
      if (fix) {
        if (
          after !== undefined ||
          before !== fix.before ||
          row.revision !== fix.revision ||
          (target.type === 'Auswahlliste' && fix.choices.length !== 1)
        )
          conflict();
        after = target.type === 'Auswahlliste' ? fix.choices[0] : fix.choices;
        if (!validBusinessValue(target, after)) conflict();
        fixes.delete(row.id);
        corrected++;
      }
      if (typeof before !== 'string' || after === undefined) {
        blockRow(
          row,
          typeof before === 'string'
            ? { before, revision: row.revision }
            : undefined,
        );
      } else {
        patches.set(row.id, after);
        rows[row.id] = {
          before,
          after,
          binding: originalBindingOf(row.original),
        };
      }
    }
    if (fixes.size) conflict();
    return {
      rows,
      corrected,
      ...(blockedRows.some((row) => row.selection) && {
        options: target.options?.selection?.items,
      }),
    };
  }
  let storedExact: z.infer<typeof exactTypeHistory> | undefined;
  let exactUndo: z.infer<typeof businessSchemaResult>['exactUndo'];
  let booleanRepairs = 0;
  let scalarRepairs = 0;
  function preserveExactRows(
    target: BusinessField,
    convert: (current: BusinessValue) => BusinessValue | undefined,
    corrections?: readonly z.infer<typeof typedFix>[],
  ) {
    const fixes = new Map((corrections ?? []).map((fix) => [fix.id, fix]));
    if (fixes.size !== (corrections?.length ?? 0)) conflict();
    const format =
      !restoring &&
      field.type === 'Text' &&
      !field.options?.measure &&
      businessTextRepairType(target.type);
    if (fixes.size && !format) conflict();
    const repairKind = format === 'boolean' ? 'boolean' : 'scalar';
    const captured: z.infer<typeof exactTypeHistory>['rows'] = {};
    const changedDefaults =
      previousExact &&
      previousExact.options !== exactTypeOptions(field.options);
    const missingHistory =
      restoring &&
      !previousExact &&
      (!previousReplay || historicalIds.length > 0);
    const present = new Set(records.map(({ id }) => id));
    let changedRecords = historicalIds.filter((id) => !present.has(id)).length;
    let newRecords = 0;
    conflicts +=
      changedRecords +
      Number(Boolean(changedDefaults)) +
      Number(missingHistory);
    for (const row of records) {
      const current = row.values[field.id];
      const prior = previousExact?.rows[row.id];
      const binding = originalBindingOf(row.original);
      if (restoring && !prior && !Object.hasOwn(previousReplay ?? {}, row.id))
        newRecords++;
      let next: BusinessValue | undefined;
      if (prior) {
        if (
          JSON.stringify(current) === JSON.stringify(prior.after) &&
          sameOriginal(binding, prior.binding) &&
          validBusinessValue(target, prior.before)
        )
          next = prior.before;
      } else if (
        current !== undefined &&
        (!Object.hasOwn(previousReplay ?? {}, row.id) ||
          sameOriginal(binding, previousReplay?.[row.id]))
      ) {
        next = convert(current);
      }
      const before =
        format && next === undefined && typeof current === 'string'
          ? current
          : undefined;
      const reference =
        before !== undefined
          ? correctionReference(
              repairKind === 'boolean' ? 'booleanFix' : 'scalarFix',
              target.type,
              row,
              before,
            )
          : undefined;
      const fix = fixes.get(row.id);
      if (fix) {
        if (
          !reference ||
          !matchesCorrection(reference, row.revision, fix) ||
          !validBusinessValue(target, fix.value)
        )
          conflict();
        fixes.delete(row.id);
        next = fix.value;
        if (typeof fix.value === 'boolean') booleanRepairs++;
        else scalarRepairs++;
      } else if (prior?.repaired && next !== undefined) {
        if (typeof prior.after === 'boolean') booleanRepairs++;
        else scalarRepairs++;
      }
      if (next === undefined) {
        blockRow(
          row,
          undefined,
          undefined,
          reference && before !== undefined
            ? {
                kind: repairKind,
                evidence: { before, reference, revision: row.revision },
              }
            : undefined,
        );
        if (prior || Object.hasOwn(previousReplay ?? {}, row.id))
          changedRecords++;
      } else if (current !== undefined) {
        if (JSON.stringify(next) !== JSON.stringify(current))
          patches.set(row.id, next);
        if (!restoring)
          captured[row.id] = {
            before: current,
            after: next,
            binding,
            ...(fix && { repaired: true as const }),
          };
      }
    }
    if (fixes.size) conflict();
    if (!restoring)
      storedExact = {
        options: exactTypeOptions(target.options),
        rows: captured,
      };
    if (
      restoring &&
      (changedRecords || newRecords || changedDefaults || missingHistory)
    )
      exactUndo = {
        changedRecords,
        newRecords,
        ...(changedDefaults && { changedDefaults: true as const }),
        ...(missingHistory && { missingHistory: true as const }),
      };
  }
  let inverse: z.infer<typeof change>;
  let options = field.options;
  let relationTargets: RelationSnapshot[] | undefined;
  let appliedOrigins: z.infer<typeof relationOrigins> | undefined;
  let legacyRelation = false;
  let storedRelationRecords: z.infer<typeof relationRecordHistory> | undefined;
  let relationRecords: z.infer<typeof businessSchemaResult>['relationRecords'];
  let storedCurrency: z.infer<typeof currencyHistory> | undefined;
  let storedSelection: z.infer<typeof selectionHistory> | undefined;
  let storedSelectionText: z.infer<typeof selectionTextHistory> | undefined;
  let storedTextSelection: z.infer<typeof textSelectionHistory> | undefined;
  let storedRelationDefaults:
    z.infer<typeof relationDefaultsHistory> | undefined;
  let relationDefaults: z.infer<
    typeof businessSchemaResult
  >['relationDefaults'];
  let selection: z.infer<typeof businessSchemaResult>['selection'];
  let selectionText: z.infer<typeof businessSchemaResult>['selectionText'];
  let textSelection: z.infer<typeof businessSchemaResult>['textSelection'];
  let currency: z.infer<typeof businessSchemaResult>['currency'];
  let calendar: z.infer<typeof businessSchemaResult>['calendar'];
  let newType: z.infer<typeof migrationType> | undefined;
  if (requested.kind === 'type') {
    const oldType = migrationType.safeParse(field.type);
    if (
      !oldType.success ||
      !canMigrateBusinessType(
        field.type,
        requested.type,
        Boolean(field.options?.measure),
        !('change' in input),
      )
    )
      conflict();
    if (
      (field.type === 'Mehrfachauswahl' || field.type === 'Auswahlliste') &&
      !field.options?.selection
    )
      conflict();
    inverse = { kind: 'type', type: oldType.data };
    newType = requested.type;
    const target = { ...field, type: newType };
    if (!preservesProfileLexemes(field, target)) conflicts++;
    preserveExactRows(
      target,
      (current) => convertTypeValue(field, target, current),
      requested.fixes,
    );
  } else if (requested.kind === 'selection') {
    if (!options) conflict();
    const restoring = !('change' in input);
    inverse = { kind: 'selection' };
    const schema = planLegacySelection(field);
    const previousBinding = options.selection;
    const defaults =
      Number(options.initial.trim() !== '') +
      Number(options.recordValue.trim() !== '');
    selection = {
      choices:
        (restoring ? previousBinding : schema?.binding)?.items.length ?? 0,
      defaults,
      restoring,
    };
    if (restoring) {
      if (!previousSelection || !previousBinding) conflict();
      if (selectionSnapshot(options) !== previousSelection.binding) conflicts++;
      options = { ...options, selection: undefined };
      for (const row of records) {
        const current = row.values[field.id];
        const prior = previousSelection.rows[row.id];
        if (
          !prior ||
          JSON.stringify(current) !== JSON.stringify(prior.after) ||
          !sameOriginal(originalBindingOf(row.original), prior.binding)
        )
          blockRow(row);
        else patches.set(row.id, prior.before);
      }
      const currentIds = new Set(records.map(({ id }) => id));
      conflicts += Object.keys(previousSelection.rows).filter(
        (id) => !currentIds.has(id),
      ).length;
    } else if (schema) {
      options = { ...options, selection: schema.binding };
      const { rows, ...corrections } = bindSavedChoices(
        { ...field, options },
        (value) => schema.convert(value),
        requested.fixes ?? [],
      );
      selection = { ...selection, ...corrections };
      storedSelection = { binding: selectionSnapshot(options), rows };
    } else {
      conflicts++;
    }
  } else if (requested.kind === 'selectionText') {
    if (!options) conflict();
    const restoring = !('change' in input);
    newType = requested.type;
    selectionText = { restoring };
    if (restoring) {
      if (
        field.type !== 'Text' ||
        requested.type === 'Text' ||
        options.selection ||
        !previousSelectionText
      )
        conflict();
      inverse = { kind: 'selectionText', type: 'Text' };
      if (selectionSnapshot(options) !== previousSelectionText.textOptions)
        conflicts++;
      options = { ...options, selection: previousSelectionText.binding };
      const target = { ...field, type: requested.type, options };
      const parseNewText = exactSelectionParser(
        target,
        previousSelectionText.binding,
      );
      let newRecords = 0;
      for (const row of records) {
        const prior = previousSelectionText.rows[row.id];
        const current = row.values[field.id];
        const value = prior
          ? current === prior.after &&
            sameOriginal(originalBindingOf(row.original), prior.binding)
            ? prior.before
            : undefined
          : parseNewText(current);
        if (value === undefined || !validBusinessValue(target, value))
          blockRow(row);
        else {
          patches.set(row.id, value);
          if (!prior) newRecords++;
        }
      }
      if (newRecords) selectionText.newRecords = newRecords;
      const currentIds = new Set(records.map(({ id }) => id));
      conflicts += Object.keys(previousSelectionText.rows).filter(
        (id) => !currentIds.has(id),
      ).length;
    } else {
      const current = choiceType.safeParse(field.type);
      const binding = options.selection;
      if (!current.success || requested.type !== 'Text' || !binding) conflict();
      inverse = { kind: 'selectionText', type: current.data };
      const renderText = selectionTextRenderer(binding);
      const rows: z.infer<typeof selectionTextHistory>['rows'] = {};
      options = { ...options, selection: undefined };
      for (const row of records) {
        const source = row.values[field.id];
        const before = selectionValue.safeParse(source);
        const after =
          before.success && validBusinessValue(field, before.data)
            ? renderText(before.data)
            : undefined;
        if (!before.success || after === undefined) blockRow(row);
        else {
          patches.set(row.id, after);
          rows[row.id] = {
            before: before.data,
            after,
            binding: originalBindingOf(row.original),
          };
        }
      }
      storedSelectionText = {
        binding,
        textOptions: selectionSnapshot(options),
        rows,
      };
    }
  } else if (requested.kind === 'textSelection') {
    if (!options) conflict();
    const restoring = !('change' in input);
    newType = requested.type;
    if (restoring) {
      const current = choiceType.safeParse(field.type);
      if (
        !current.success ||
        requested.type !== 'Text' ||
        !options.selection ||
        !previousTextSelection
      )
        conflict();
      const prior = previousTextSelection;
      const binding = options.selection;
      const renderText = selectionTextRenderer(binding);
      let newRecords = 0;
      inverse = { kind: 'textSelection', type: current.data };
      if (selectionSnapshot(options) !== prior.binding) conflicts++;
      options = {
        ...options,
        choices: prior.priorChoices,
        selection: undefined,
      };
      for (const row of records) {
        const saved = prior.rows[row.id];
        const current = row.values[field.id];
        const restored = saved
          ? JSON.stringify(current) === JSON.stringify(saved.after) &&
            sameOriginal(originalBindingOf(row.original), saved.binding)
            ? saved.before
            : undefined
          : validBusinessValue(field, current)
            ? renderText(current)
            : undefined;
        if (restored === undefined) blockRow(row);
        else {
          patches.set(row.id, restored);
          if (!saved) newRecords++;
        }
      }
      const currentIds = new Set(records.map(({ id }) => id));
      conflicts += Object.keys(prior.rows).filter(
        (id) => !currentIds.has(id),
      ).length;
      textSelection = {
        restoring: true,
        choices: binding.items.length,
        newRecords,
      };
    } else {
      if (
        field.type !== 'Text' ||
        requested.type === 'Text' ||
        !requested.labels ||
        options.selection
      )
        conflict();
      const priorChoices = options.choices;
      options = { ...options, choices: requested.labels.join(', ') };
      const target = { ...field, type: requested.type, options };
      const selection = planLegacySelection(target, input.schemaRevision);
      inverse = { kind: 'textSelection', type: 'Text' };
      textSelection = {
        restoring: false,
        choices: requested.labels.length,
        newRecords: 0,
      };
      if (!selection) {
        textSelection.profileDefaultsBlocked = true;
        conflicts++;
      } else {
        options = { ...options, selection: selection.binding };
        const { rows, ...corrections } = bindSavedChoices(
          { ...target, options },
          (before) =>
            !before && target.type === 'Mehrfachauswahl'
              ? []
              : selection.convert(before),
          requested.fixes ?? [],
        );
        textSelection = { ...textSelection, ...corrections };
        storedTextSelection = {
          priorChoices,
          binding: selectionSnapshot(options),
          rows,
        };
      }
    }
  } else if (requested.kind === 'calendar') {
    const currentType = calendarType.safeParse(field.type);
    if (!currentType.success || currentType.data === requested.type) conflict();
    newType = requested.type;
    const target = { ...field, type: newType };
    const time = requested.time;
    inverse = { kind: 'calendar', type: currentType.data, time };
    calendar = { time };
    if (options) {
      const initial =
        options.initial === ''
          ? ''
          : changeCalendarValue(field, target, time, options.initial);
      const recordValue =
        options.recordValue === ''
          ? ''
          : changeCalendarValue(field, target, time, options.recordValue);
      if (initial === undefined || recordValue === undefined) conflicts++;
      else options = { ...options, initial, recordValue };
    }
    preserveExactRows({ ...target, options }, (current) =>
      changeCalendarValue(field, target, time, current),
    );
  } else if (requested.kind === 'currency') {
    if (!prices) deny();
    const { rate } = requested;
    const restoring = !('change' in input);
    if (
      field.type !== 'Währung' ||
      options?.currency !== (restoring ? rate.to : rate.from) ||
      (restoring && !previousCurrency)
    )
      conflict();
    if (
      options.measure ||
      options.formula ||
      options.selection ||
      options.relationTableId
    )
      conflict();
    const before = {
      initial: options.initial,
      recordValue: options.recordValue,
    };
    const after = restoring
      ? previousCurrency!.before
      : {
          initial:
            before.initial === ''
              ? ''
              : convertCurrencyAmount(before.initial, rate)?.value,
          recordValue:
            before.recordValue === ''
              ? ''
              : convertCurrencyAmount(before.recordValue, rate)?.value,
        };
    if (after.initial === undefined || after.recordValue === undefined)
      conflicts++;
    if (
      previousCurrency &&
      (before.initial !== previousCurrency.after.initial ||
        before.recordValue !== previousCurrency.after.recordValue)
    )
      conflicts++;
    options = {
      ...options,
      currency: restoring ? rate.from : rate.to,
      initial: after.initial ?? before.initial,
      recordValue: after.recordValue ?? before.recordValue,
    };
    inverse = requested;
    const captured: z.infer<typeof currencyHistory>['rows'] = {};
    let rounded = 0;
    const examples: { before: string; after: string }[] = [];
    for (const row of records) {
      const current = row.values[field.id];
      const binding = originalBindingOf(row.original);
      const prior = previousCurrency?.rows[row.id];
      if (typeof current !== 'string' || !validBusinessValue(field, current)) {
        blockRow(row);
        continue;
      }
      const converted = restoring
        ? undefined
        : convertCurrencyAmount(current, rate);
      const next = restoring
        ? prior &&
          current === prior.after &&
          sameOriginal(binding, prior.binding)
          ? prior.before
          : undefined
        : converted?.value;
      if (
        next === undefined ||
        !validBusinessValue({ ...field, options }, next)
      ) {
        blockRow(row);
        continue;
      }
      patches.set(row.id, next);
      if (converted?.rounded) rounded++;
      if (examples.length < 3) {
        exampleIds.push(row.id);
        examples.push({ before: current, after: next });
      }
      if (!restoring)
        captured[row.id] = { before: current, after: next, binding };
    }
    if (previousCurrency) {
      // A formerly converted amount has been cleared or its record has gone.
      // Keep that newer state and require correction before a whole-field undo.
      const currentIds = new Set(records.map(({ id }) => id));
      conflicts += Object.keys(previousCurrency.rows).filter(
        (id) => !currentIds.has(id),
      ).length;
    } else {
      storedCurrency = {
        before,
        after: { initial: options.initial, recordValue: options.recordValue },
        rows: captured,
      };
    }
    currency = {
      rate,
      restoring,
      rounded,
      defaults:
        Number(before.initial !== '') + Number(before.recordValue !== ''),
      examples,
    };
  } else {
    const oldTarget = options?.relationTableId;
    if (
      field.type !== 'Beziehung' ||
      !options ||
      !oldTarget ||
      oldTarget === requested.targetTableId
    )
      conflict();
    const target = tables.find(({ id }) => id === requested.targetTableId);
    if (!target || !tables.some(({ id }) => id === oldTarget)) deny();
    const defaults = relationProfileKeys(options);
    if (!defaults) conflict();
    const sources = new Set(defaults.keys());
    for (const record of records) {
      const key = storedRelationKey(record.values[field.id]);
      if (key) sources.add(key);
    }
    const entries = requested.mapping;
    // Forward consent covers exactly the source keys used by the records.
    // Undo may have fewer remaining source keys after ordinary row edits.
    const usedEntries = entries.filter(({ from }) => sources.has(from));
    if ('change' in input) conflicts += entries.length - usedEntries.length;
    const mapping = new Map(usedEntries.map(({ from, to }) => [from, to]));
    const targets = new Set(usedEntries.map(({ to }) => to));
    const restoring = !('change' in input);
    const fixes = new Map((requested.fixes ?? []).map((fix) => [fix.id, fix]));
    if (
      fixes.size !== (requested.fixes?.length ?? 0) ||
      (restoring && fixes.size)
    )
      conflict();
    const previousRepairs = Object.values(previousRelationRecords ?? {}).filter(
      (row) => row.repaired,
    );
    // Older receipts kept only business row keys. Even an unbound row today
    // may have pointed to a different original when the change was made.
    legacyRelation =
      restoring &&
      !previousOrigins &&
      (records.length > 0 || defaults.size > 0);
    if (legacyRelation) conflicts++;
    const oldIds = await readableTargets(q, actor, input, scopeId, oldTarget, [
      ...mapping.keys(),
      ...previousRepairs.map(({ after }) => after),
    ]);
    const newIds = await readableTargets(q, actor, input, scopeId, target.id, [
      ...targets,
      ...[...fixes.values()].map(({ to }) => to),
    ]);
    if ([...fixes.values()].some(({ to }) => !newIds.has(to))) deny();
    relationTargets = [
      { tableId: oldTarget, rows: oldIds },
      { tableId: target.id, rows: newIds },
    ];
    conflicts += usedEntries.length - Math.min(mapping.size, targets.size);
    conflicts += usedEntries.filter(({ from, to }) => {
      const currentFrom = oldIds.get(from);
      const currentTo = newIds.get(to);
      if (!currentFrom || !currentTo) return true;
      // Undo follows the same originals through ordinary value/name edits.
      // Reusing a business key for a different original needs a new mapping.
      return Boolean(
        previousOrigins &&
        (!sameOriginal(currentFrom.binding, previousOrigins[1][from]) ||
          !sameOriginal(currentTo.binding, previousOrigins[0][to])),
      );
    }).length;
    appliedOrigins = [
      Object.fromEntries([...oldIds].map(([id, row]) => [id, row.binding])),
      Object.fromEntries([...newIds].map(([id, row]) => [id, row.binding])),
    ];
    const captured: z.infer<typeof relationRecordHistory> = {};
    const present = new Set(records.map(({ id }) => id));
    let changed = historicalIds.filter((id) => !present.has(id)).length;
    conflicts += changed;
    let normalized = 0;
    let unresolved = 0;
    let added = 0;
    let corrected = 0;
    for (const record of records) {
      const current = record.values[field.id];
      const key = storedRelationKey(current);
      const destination = key ? mapping.get(key) : undefined;
      const previous = previousRelationRecords?.[record.id];
      const binding = originalBindingOf(record.original);
      const fix = fixes.get(record.id);
      if (previous) {
        const original = oldIds.get(previous.after);
        if (
          current !== previous.after ||
          !sameOriginal(binding, previous.binding) ||
          (previous.repaired
            ? !original ||
              !sameOriginal(
                original.binding,
                previousOrigins?.[1][previous.after],
              )
            : destination !== storedRelationKey(previous.before))
        ) {
          changed++;
          blockRow(record);
        } else {
          if (previous.repaired) corrected++;
          else if (previous.before !== destination) normalized++;
          patches.set(record.id, previous.before);
        }
      } else if (typeof current !== 'string' || !key || !destination) {
        const reference =
          !restoring && !key && typeof current === 'string'
            ? correctionReference('relationFix', target.id, record, current)
            : undefined;
        if (fix) {
          if (
            !reference ||
            typeof current !== 'string' ||
            !matchesCorrection(reference, record.revision, fix)
          )
            conflict();
          fixes.delete(record.id);
          corrected++;
          patches.set(record.id, fix.to);
          captured[record.id] = {
            before: current,
            after: fix.to,
            binding,
            repaired: true,
          };
        } else {
          if (!key) unresolved++;
          blockRow(
            record,
            undefined,
            reference ? { reference, revision: record.revision } : undefined,
          );
        }
      } else {
        patches.set(record.id, destination);
        if (!restoring) {
          if (current !== key) normalized++;
          captured[record.id] = {
            before: current,
            after: destination,
            binding,
          };
        } else if (previousRelationRecords) added++;
      }
    }
    if (fixes.size) conflict();
    if (!restoring) storedRelationRecords = captured;
    if (normalized || unresolved || changed || added || corrected)
      relationRecords = {
        normalized,
        unresolved,
        changed,
        added,
        ...(corrected > 0 && { corrected }),
      };
    if (defaults.size || previousRelationDefaults) {
      const before = {
        initial: options.initial,
        recordValue: options.recordValue,
      };
      const observed = previousRelationDefaults?.before ?? before;
      const count = relationSlots.filter((slot) =>
        observed[slot].trim(),
      ).length;
      if (!count) conflict();
      relationDefaults = {
        count,
        restoring,
      };
      if (restoring) {
        if (
          !previousRelationDefaults ||
          before.initial !== previousRelationDefaults.after.initial ||
          before.recordValue !== previousRelationDefaults.after.recordValue
        )
          conflicts++;
        else options = { ...options, ...previousRelationDefaults.before };
      } else {
        const remap = (value: string) => {
          const key = relationDefaultKey(value);
          if (!key) return value;
          const destination = mapping.get(key);
          if (!destination) conflicts++;
          return destination ?? value;
        };
        const after = {
          initial: remap(before.initial),
          recordValue: remap(before.recordValue),
        };
        options = { ...options, ...after };
        storedRelationDefaults = { before, after };
      }
    }
    options = { ...options, relationTableId: target.id, relation: target.name };
    inverse = {
      kind: 'relation',
      targetTableId: oldTarget,
      mapping: entries.map(({ from, to }) => ({ from: to, to: from })),
    };
  }
  const profileChange = {
    profileId: input.profileId,
    revision: input.schemaRevision,
    change: {
      action: 'reviseColumn' as const,
      table: input.tableId,
      field: input.fieldId,
      name: field.name,
      options,
      newType,
    },
  };
  if (
    !conflicts &&
    (input.action === 'preview' || input.action === 'undoPreview')
  ) {
    try {
      await updateProfile({ query: () => q }, actor, profileChange, {
        previewColumn: true,
        businessMigration: true,
        ...(currency && { businessCurrencyMigration: true }),
        ...(calendar && { businessCalendarMigration: true }),
        ...(selection && { businessSelectionMigration: true }),
        ...(selectionText && { businessSelectionTextMigration: true }),
        ...(textSelection && { businessTextSelectionMigration: true }),
        ...(relationDefaults && { businessRelationMigration: true }),
      });
    } catch (error) {
      if (!(error instanceof CrmError) || error.status !== 409) throw error;
      conflicts++;
    }
  }
  const confirmation = createHmac('sha256', previewSecret)
    .update(
      JSON.stringify([
        stream,
        profile.revision,
        fieldRevision,
        fence,
        profile.role,
        prices,
        requested,
        records.map(({ id, revision, name, values, original }) => [
          id,
          revision,
          name,
          values[field.id],
          originalBindingOf(original),
          original?.name,
          original?.version,
        ]),
        relationTargets?.map(({ tableId, rows }) => [tableId, [...rows]]),
        previousCurrency,
        previousSelection,
        previousSelectionText,
        previousTextSelection,
        previousRelationDefaults,
        previousRelationRecords,
        previousExact,
        previousReplay,
      ]),
    )
    .digest('hex');
  // A continuation is read-only. Bind it to the same rows, actor, intent
  // and revisions without ever returning a write proof for a blocked plan.
  const token = createHmac('sha256', previewSecret)
    .update(
      JSON.stringify(['blockedRows', input.action, confirmation, blockedCount]),
    )
    .digest('hex');
  if (page && (page.token !== token || start >= blockedCount)) conflict();
  return {
    records,
    patches,
    exampleIds,
    relationTargets,
    inverse,
    relationOrigins: appliedOrigins,
    currencyHistory: storedCurrency,
    selectionHistory: storedSelection,
    selectionTextHistory: storedSelectionText,
    textSelectionHistory: storedTextSelection,
    relationDefaultsHistory: storedRelationDefaults,
    relationRecordHistory: storedRelationRecords,
    exactTypeHistory: storedExact,
    profileChange,
    stream,
    profile,
    prices,
    scopeId,
    result: {
      schemaRevision: profile.revision,
      affected: records.length,
      ...(newType && { targetType: newType }),
      ...(currency && { currency }),
      ...(calendar && { calendar }),
      ...(exactUndo && { exactUndo }),
      ...(booleanRepairs > 0 && { booleanRepairs }),
      ...(scalarRepairs > 0 && { scalarRepairs }),
      ...(selection && { selection }),
      ...(selectionText && { selectionText }),
      ...(textSelection && { textSelection }),
      ...(relationDefaults && { relationDefaults }),
      ...(relationRecords && { relationRecords }),
      conflicts,
      ...(legacyRelation && { legacyRelation: true as const }),
      ...(blockedRows.length > 0 && { blockedRows }),
      ...(blockedCount > conflictPageSize && {
        page: { index: page?.index ?? 0, count: blockedCount, token },
      }),
      ...(conflicts === 0 && { proof: confirmation }),
    },
  };
}

export async function reviseBusinessSchema(
  service: CrmService,
  actor: Actor,
  input: Input,
  key: string | undefined,
  onReplay: () => void,
) {
  const q = service.database.query();
  const authorize = async () => {
    const snapshot = await source(service.database.query(), actor, input);
    const { field, prices } = snapshot;
    if (
      !prices &&
      ('change' in input
        ? input.change.kind === 'currency'
        : field.type === 'Währung')
    )
      deny();
    return snapshot;
  };
  if (input.action === 'preview' || input.action === 'undoPreview') {
    const grants = await grantSnapshot(q, actor.id);
    const fence = await profileFenceRevision(q, actor.id, input.profileId);
    const preview = await plan(q, actor, input, fence);
    if (preview.relationTargets)
      await recheckRelationTargets(
        q,
        actor,
        input,
        preview.scopeId,
        preview.relationTargets,
      );
    // A transfer can invalidate a native original without changing the
    // profile revision. Verify the rows behind any disclosed names or values.
    const disclosed = new Set([
      ...(preview.result.blockedRows ?? []).map(({ id }) => id),
      ...preview.exampleIds,
    ]);
    if (disclosed.size) {
      const rows = await businessRows(
        q,
        actor.id,
        input.profileId,
        preview.scopeId,
        input.tableId,
      )
        .where('id', 'in', [...disclosed])
        .selectAll()
        .execute();
      const visible = await visibleRows(
        q,
        actor,
        { mandate: preview.scopeId, profileId: input.profileId },
        rows,
      );
      if (visible.length !== disclosed.size) deny();
      const current = new Map(
        visible.map(({ row, original }) => [
          String(row.id),
          { ...parseBusinessRecord(row), original },
        ]),
      );
      if (
        preview.records.some((prior) => {
          if (!disclosed.has(prior.id)) return false;
          const next = current.get(prior.id);
          return (
            !next ||
            prior.revision !== next.revision ||
            prior.name !== next.name ||
            JSON.stringify(prior.values[input.fieldId]) !==
              JSON.stringify(next.values[input.fieldId]) ||
            prior.original?.version !== next.original?.version ||
            prior.original?.name !== next.original?.name ||
            !sameOriginal(
              originalBindingOf(prior.original),
              originalBindingOf(next.original),
            )
          );
        })
      )
        conflict();
    }
    const current = await source(q, actor, input);
    if (
      current.profile.role !== preview.profile.role ||
      current.prices !== preview.prices ||
      current.scopeId !== preview.scopeId ||
      grants !== (await grantSnapshot(q, actor.id))
    )
      deny();
    if (
      current.profile.revision !== preview.profile.revision ||
      fence !== (await profileFenceRevision(q, actor.id, input.profileId))
    )
      conflict();
    return preview.result;
  }
  if (!key) throw new CrmError('invalidInput');
  return service.mutate(
    { ...actor, users: [] },
    (prepared, query) => applyBusinessSchema(query, prepared, input),
    {
      key,
      operation: 'officeBusinessRecords.schema',
      input,
      authorize: async () => {
        await authorize();
      },
      authorizeReplay: async () => {
        const { field, scopeId, tables, profile } = await authorize();
        const relation =
          ('change' in input && input.change.kind === 'relation') ||
          (input.action === 'undo' && field.type === 'Beziehung');
        const grants = await grantSnapshot(q, actor.id);
        const receipt = await q
          .selectFrom('officeEditorLedger')
          .select(['entry', 'kind'])
          .where('stream', '=', schemaStream(actor.id, scopeId, input))
          .where('revision', '=', input.schemaRevision + 1)
          .executeTakeFirst();
        const checked = replayEntry.safeParse(jsonValue(receipt?.entry));
        if (
          !checked.success ||
          receipt?.kind !==
            (input.action === 'apply'
              ? 'businessSchemaApply'
              : 'businessSchemaUndo')
        )
          deny();
        const stored = checked.data;
        if (relation && !stored.relationReplay) deny();
        const former: Record<string, { binding: OriginalBinding }> | undefined =
          stored.currencyHistory?.rows ??
          stored.selectionHistory?.rows ??
          stored.selectionTextHistory?.rows ??
          stored.textSelectionHistory?.rows;
        const bindings: Record<string, OriginalBinding> | undefined =
          stored.replayRows ??
          (former &&
            Object.fromEntries(
              Object.entries(former).map(([id, row]) => [id, row.binding]),
            ));
        const origins =
          stored.relationReplay ??
          (bindings ? [{ tableId: input.tableId, bindings }] : []);
        // Early type-change entries recorded no row identities. Such receipts
        // may only be recovered if the entire current source is still visible.
        if (!origins.length) await affectedRecords(q, actor, input, scopeId);
        for (const { tableId, bindings } of origins) {
          if (!tables.some(({ id }) => id === tableId)) deny();
          const current = await readableTargets(
            q,
            actor,
            input,
            scopeId,
            tableId,
            Object.keys(bindings),
          );
          if (
            Object.entries(bindings).some(([id, prior]) => {
              const row = current.get(id);
              return !row || !sameOriginal(row.binding, prior);
            })
          )
            deny();
        }
        const current = await authorize();
        if (
          current.scopeId !== scopeId ||
          current.profile.revision !== profile.revision ||
          grants !== (await grantSnapshot(q, actor.id))
        )
          deny();
      },
      onReplay,
    },
  );
}

// The caller owns a transaction and an idempotency receipt. Both the settings
// editor and a confirmed profile amendment use this same migration writer.
export async function applyBusinessSchema(
  query: QueryAdapter,
  prepared: Actor,
  input: Extract<Input, { action: 'apply' | 'undo' }>,
) {
  const fence = await profileFenceRevision(query, prepared.id, input.profileId);
  await fenceBusinessProfile(query, prepared.id, input.profileId);
  const migration = await plan(query, prepared, input, fence);
  if (
    !migration.result.proof ||
    !timingSafeEqual(
      Buffer.from(migration.result.proof, 'hex'),
      Buffer.from(input.proof, 'hex'),
    )
  )
    conflict();
  const next = await updateProfile(
    { query: () => query },
    prepared,
    migration.profileChange,
    {
      businessMigration: true,
      ...(migration.result.currency && { businessCurrencyMigration: true }),
      ...(migration.result.calendar && { businessCalendarMigration: true }),
      ...(migration.result.selection && { businessSelectionMigration: true }),
      ...(migration.result.selectionText && {
        businessSelectionTextMigration: true,
      }),
      ...(migration.result.textSelection && {
        businessTextSelectionMigration: true,
      }),
      ...(migration.result.relationDefaults && {
        businessRelationMigration: true,
      }),
    },
  );
  for (const record of migration.records) {
    const replacement = migration.patches.get(record.id);
    const values =
      replacement === undefined
        ? record.values
        : { ...record.values, [input.fieldId]: replacement };
    if (record.revision >= 2147483645) conflict();
    const updated = await query
      .updateTable('officeBusinessRecords')
      .set({
        values: JSON.stringify(values),
        revision: record.revision + 1,
        schemaRevision: next.revision,
      })
      .where('id', '=', record.id)
      .where('ownerId', '=', prepared.id)
      .where('profileId', '=', input.profileId)
      .where('tableId', '=', input.tableId)
      .where('revision', '=', record.revision)
      .execute();
    if (!updated.updatedCount) conflict();
  }
  const applying = input.action === 'apply';
  const affected = Object.fromEntries(
    migration.records.map(({ id, original }) => [
      id,
      originalBindingOf(original),
    ]),
  );
  const replay = migration.relationTargets
    ? {
        relationReplay: [
          {
            tableId: input.tableId,
            bindings: affected,
          },
          ...migration.relationTargets.map(({ tableId, rows }) => ({
            tableId,
            bindings: Object.fromEntries(
              [...rows].map(([id, row]) => [id, row.binding]),
            ),
          })),
        ],
      }
    : { replayRows: affected };
  await appendLedger(
    query,
    migration.stream,
    next.revision,
    applying ? 'businessSchemaApply' : 'businessSchemaUndo',
    applying
      ? {
          inverse: migration.inverse,
          ...(migration.relationOrigins && {
            relationOrigins: migration.relationOrigins,
          }),
          ...(migration.currencyHistory && {
            currencyHistory: migration.currencyHistory,
          }),
          ...(migration.selectionHistory && {
            selectionHistory: migration.selectionHistory,
          }),
          ...(migration.selectionTextHistory && {
            selectionTextHistory: migration.selectionTextHistory,
          }),
          ...(migration.textSelectionHistory && {
            textSelectionHistory: migration.textSelectionHistory,
          }),
          ...(migration.relationDefaultsHistory && {
            relationDefaultsHistory: migration.relationDefaultsHistory,
          }),
          ...(migration.relationRecordHistory && {
            relationRecordHistory: migration.relationRecordHistory,
          }),
          ...(migration.exactTypeHistory && {
            exactTypeHistory: migration.exactTypeHistory,
          }),
          ...replay,
          fieldRevision: next.model.fieldRevisions?.[input.fieldId]?.type ?? 0,
        }
      : replay,
  );
  return {
    schemaRevision: next.revision,
    affected: migration.records.length,
    conflicts: 0,
  };
}
