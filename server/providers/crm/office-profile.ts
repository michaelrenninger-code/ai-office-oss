import { canMigrateBusinessType } from '../../../shared/office-business-types.js';
import { allowedNativeOperands } from './office-native-records.js';
import {
  formula,
  formulaResult,
  evaluateFormula,
  formulaInputUnit,
  nativeOperand,
  nativeDependencies,
  type NativeMoney,
} from './office-formula.js';
import {
  boundLifecycleConfig,
  checkRetainedFieldValues,
  checkRetainedTableRows,
  ProfileLifecycleConflict,
} from './office-profile-lifecycle.js';
import { compareFieldNames } from './office-field-comparison.js';
import { guardCapacity } from './office-capacity-store.js';
import {
  measure,
  validMeasurement,
  semanticOptions,
} from './office-measure.js';
import {
  businessScopeId,
  requireProfileMandate,
} from './office-profile-mandate.js';
import type { OfficeTable } from './office-audit.js';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  profileRules,
  customerKey,
  previewRules,
} from './office-profile-rules.js';
import type { CrmService } from './service.js';
import { grantSnapshot } from './grant-snapshot.js';
import {
  blocksFieldEdit,
  fieldUse,
  linkedFields,
  typeImpact,
} from './office-field-impact.js';
import { fieldVisible, readableChain } from './office-modul-fields.js';
import {
  archiveAccess,
  orderConfirmationGrant,
  profileRightsKey,
} from './office-grants.js';
import { isCaseFinanceBinding } from './office-case-finance.js';
import { patchRow } from './office-beleg-adapter.js';
import { listOfficeFlows } from './office-flows.js';
import { fenceFlow } from './office-editor-ledger.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { inspectFieldEvidence } from './office-field-evidence.js';
import { previewJournal } from './office-preview-journal.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
} from '@nocobase/db';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError, entities, definitions } from './schema.js';
import { jsonValue } from './values.js';
import { proposeDeliveryDate } from './order-evidence.js';

const label = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^./\\\p{Cc}]+$/u);
const choiceIds = z.array(z.uuid()).max(120);
const selection = z.strictObject({
  version: z.literal(1),
  items: z
    .array(
      z.strictObject({
        id: z.uuid(),
        label: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .regex(/^[^,\p{Cc}]+$/u),
      }),
    )
    .min(1)
    .max(120),
  initialIds: choiceIds,
  recordIds: choiceIds,
  retiredIds: z.array(z.uuid()).max(1000).optional(),
});
const settings = z.strictObject({
  formula: formula.optional(),
  measure: measure.optional(),
  selection: selection.optional(),
  relationTableId: z.uuid().optional(),
  fieldEN: z.string().trim().max(64),
  choices: z.string().max(1000),
  currency: z.string().max(3),
  relation: z.string().max(64),
  mandatory: z.boolean(),
  initial: z.string().max(500),
  recordValue: z.string().max(500),
  visible: z
    .array(z.enum(['Vertrieb', 'Leitung']))
    .min(1)
    .max(2)
    .refine((a) => new Set(a).size === a.length),
  legacy: z.boolean(),
});
const field = z.strictObject({
  options: settings.optional(),
  id: z.uuid(),
  name: label,
  type: z.union([label, z.literal('Ja / Nein'), z.literal('Ja/Nein')]),
  read: z.boolean(),
  write: z.boolean(),
  protected: z.boolean().optional(),
  archived: z.boolean().optional(),
});
export { field as officeProfileField };

const selectionType = (type: string) =>
  type === 'Auswahlliste' || type === 'Mehrfachauswahl';
const values = (value: string) =>
  value.trim() ? value.split(',').map((part) => part.trim()) : [];

function validSelection(type: string, options: z.infer<typeof settings>) {
  const binding = options.selection;
  if (!binding) return true;
  const items = new Map(binding.items.map(({ id, label }) => [id, label]));
  const retired = new Set(binding.retiredIds);
  const mirrors = [
    [binding.initialIds, options.initial],
    [binding.recordIds, options.recordValue],
  ] as const;
  return (
    selectionType(type) &&
    items.size === binding.items.length &&
    retired.size === (binding.retiredIds?.length ?? 0) &&
    [...items.keys()].every((id) => !retired.has(id)) &&
    isDeepStrictEqual([...items.values()], values(options.choices)) &&
    mirrors.every(
      ([ids, text]) =>
        (type === 'Mehrfachauswahl' || ids.length <= 1) &&
        new Set(ids).size === ids.length &&
        ids.every((id) => items.has(id)) &&
        isDeepStrictEqual(
          ids.map((id) => items.get(id)),
          values(text),
        ),
    )
  );
}

export function selectionBindingState(
  type: string,
  options?: z.infer<typeof settings>,
) {
  if (!selectionType(type) || !options) return undefined;
  if (options.selection)
    return validOptions({ type, options }) ? 'bound' : 'unavailable';
  const labels = values(options.choices);
  if (
    new Set(labels.map((label) => label.toLowerCase())).size !== labels.length
  )
    return 'ambiguous';
  return validOptions({ type, options }) ? 'legacy' : 'unavailable';
}

function validOptions(f: Pick<z.infer<typeof field>, 'type' | 'options'>) {
  const o = f.options;
  if (!o) return true;
  if (o.formula)
    return (
      f.type === 'Formel' &&
      !o.measure &&
      !o.selection &&
      !o.relationTableId &&
      !o.initial &&
      !o.recordValue &&
      !o.legacy &&
      !o.mandatory
    );
  if (
    !validSelection(f.type, o) ||
    (o.relationTableId && f.type !== 'Beziehung')
  )
    return false;
  if (
    o.measure &&
    !validMeasurement(f.type, o.measure, [o.initial, o.recordValue])
  )
    return false;
  if (
    (o.legacy && !o.initial.trim()) ||
    (o.mandatory && !o.recordValue.trim() && !(o.legacy && o.initial.trim()))
  )
    return false;
  const choices = o.choices.split(',').map((s) => s.trim());
  if (
    ['Auswahlliste', 'Mehrfachauswahl'].includes(f.type) &&
    (choices.some((v) => !v) ||
      new Set(choices.map((v) => v.toLowerCase())).size !== choices.length)
  )
    return false;
  if (f.type === 'Währung' && !/^[A-Z]{3}$/.test(o.currency)) return false;
  if (f.type === 'Beziehung' && !o.relation.trim()) return false;
  return [o.initial, o.recordValue]
    .map((v) => v.trim())
    .filter(Boolean)
    .every((v) => {
      if (f.type === 'Auswahlliste') return choices.includes(v);
      if (f.type === 'Mehrfachauswahl')
        return v.split(',').every((t) => choices.includes(t.trim()));
      if (f.type === 'Datum' || f.type === 'Datum und Uhrzeit') {
        const day = v.slice(0, 10);
        return (
          /^\d{4}-\d{2}-\d{2}$/.test(day) &&
          Number.isFinite(Date.parse(day)) &&
          new Date(day).toISOString().slice(0, 10) === day &&
          (f.type === 'Datum'
            ? v === day
            : /^T([01]\d|2[0-3]):[0-5]\d$/.test(v.slice(10)))
        );
      }
      if (f.type === 'Ganzzahl') return /^-?\d+$/.test(v);
      if (['Währung', 'Dezimalzahl', 'Zahl', 'Betrag'].includes(f.type))
        return /^-?\d+([.,]\d+)?$/.test(v);
      if (f.type === 'Ja/Nein' || f.type === 'Ja / Nein')
        return /^(ja|nein)$/i.test(v);
      return true;
    });
}
const restriction = z.enum(['', 'Team', 'Eigentümer']);
const table = z.strictObject({
  id: z.uuid(),
  name: label,
  kind: label,
  restricted: restriction.optional(),
  fields: z.array(field).min(1),
  parent: z.uuid().optional(),
  remote: z.uuid().optional(),
  join: z.uuid().optional(),
  link: z.enum(['1 : n', '1 : 1', 'n : m']).optional(),
  key: z.array(z.uuid()).max(120).optional(),
  conflict: z.enum(['Rückfrage', 'Anhalten', 'Nur anzeigen']).optional(),
});
// Stored legacy models may exceed current entry limits. Validate all identities
// on read and keep the tighter limits on new schemas and planner inputs.
const storedTables = z.array(table).refine((tables) => {
  const names = tables.map((t) => t.name.toLowerCase());
  const ids = tables.flatMap((t) => [t.id, ...t.fields.map((f) => f.id)]);
  return (
    new Set(ids).size === ids.length &&
    new Set(names).size === names.length &&
    !names.includes('musterbeleg a-9') &&
    !entities.some((e) => names.includes(definitions[e].table.toLowerCase())) &&
    tables.every(
      (t) =>
        new Set(t.fields.map((f) => f.name.toLowerCase())).size ===
          t.fields.length &&
        (!t.parent ||
          (t.parent !== t.id &&
            tables.some(
              (other) =>
                other.id === t.parent &&
                other.fields.some((f) => f.id === t.remote && !f.archived),
            ))),
    )
  );
});
const tableStructure = storedTables
  .refine((tables) =>
    tables.every((t) => readableChain(t, tables, undefined, false)),
  )
  .refine((tables) =>
    tables.every(
      (t) =>
        t.fields.every(
          (f) =>
            !f.write ||
            (f.read && !f.archived && !f.protected && f.type !== 'Formel'),
        ) &&
        (!t.key ||
          (new Set(t.key).size === t.key.length &&
            t.key.every((id) =>
              t.fields.some((f) => f.id === id && f.read && !f.archived),
            ))) &&
        (!t.join ||
          (t.parent &&
            t.link &&
            t.fields.some((f) => f.id === t.join && f.read && !f.archived))) &&
        (!t.link || t.join) &&
        (!t.remote || t.parent) &&
        (!t.parent ||
          tables.some(
            (other) =>
              other.id === t.parent &&
              other.fields.some(
                (f) => f.id === t.remote && f.read && !f.archived,
              ),
          )),
    ),
  );
// Formulas bind local fields or one linked CRM original. Never store a computed
// value. A missing input is allowed on a new schema, but cannot yield a value.
function validFormulaLinks(table: z.infer<typeof storedTables>[number]) {
  const sources = new Map(table.fields.map((f) => [f.id, f]));
  const done = new Set<string>();
  const path = new Set<string>();
  const origins = new Map<string, string>();
  function visit(id: string): boolean {
    if (nativeOperand.safeParse(id).success) {
      origins.set(id, id);
      return table.kind === 'Eigene Tabelle';
    }
    if (path.has(id)) return false;
    if (done.has(id)) return true;
    const field = sources.get(id);
    if (!field || field.archived || field.protected || !field.read)
      return false;
    const definition = field.options?.formula;
    if (!definition)
      return field.type === 'Währung'
        ? formulaInputUnit(field) !== undefined
        : ['Ganzzahl', 'Dezimalzahl', 'Zahl'].includes(field.type);
    path.add(id);
    const valid = visit(definition.left) && visit(definition.right);
    path.delete(id);
    const left = origins.get(definition.left);
    const right = origins.get(definition.right);
    if (left && right && left !== right) return false;
    const source = left ?? right;
    if (source) origins.set(id, source);
    done.add(id);
    return valid;
  }
  return table.fields.every(
    (f) => !f.options?.formula || f.archived || visit(f.id),
  );
}
const validStoredStructure = tableStructure
  .refine((tables) => tables.every(validFormulaLinks))
  .refine((tables) =>
    tables.every((table) =>
      table.fields.every((field) => {
        if (!validOptions(field)) return false;
        const options = field.options;
        return (
          !options?.relationTableId ||
          field.archived ||
          tables.some(
            (target) =>
              target.id === options.relationTableId &&
              target.name === options.relation,
          )
        );
      }),
    ),
  );
const withinProfileLimits = (rows: z.infer<typeof storedTables>) =>
  rows.every((row) => row.fields.length <= 120);
export const tablesInput = validStoredStructure
  .max(80)
  .refine(withinProfileLimits);
const editableTablesInput = tableStructure
  .max(80)
  .refine(withinProfileLimits)
  .refine((tables) =>
    tables.every((table) =>
      table.fields.every((field) => {
        const options = field.options;
        return (
          validOptions(field) ||
          (options &&
            // A redacted value is restored by ID before full validation.
            !options.initial &&
            !options.recordValue)
        );
      }),
    ),
  );
const receipt = z.object({
  id: z.uuid(),
  at: z.string(),
  message: z.string(),
  row: z.string(),
  field: z.string(),
  value: z.string(),
  original: z.string(),
  change: z
    .object({
      tableId: z.uuid(),
      relationshipId: z.string(),
      orderId: z.string(),
      before: z.string().nullable(),
      revision: z.number().int(),
    })
    .optional(),
  authorization: z
    .object({
      actorId: z.string().min(1),
      capability: z.literal('crm/settings:manage'),
      profileId: z.uuid(),
      profileRevision: z.number().int().positive(),
      testRole: z.enum(['Team', 'Eigentümer']),
    })
    .optional(),
});
export const profileInfo = z.strictObject({
  name: z.string().trim().min(1).max(140),
  kind: z.number().int().min(0).max(3),
  private: z.boolean(),
});
const stamp = z.number().int().nonnegative();
const fieldPurposes = z.record(
  z.uuid(),
  z
    .string()
    .trim()
    .min(3)
    .max(180)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
);
export const profileModel = z.object({
  fieldAliases: z.record(z.uuid(), label).optional(),
  fieldPurposes: fieldPurposes.optional(),
  rules: profileRules.optional(),
  tableRevisions: z.record(z.uuid(), stamp).optional(),
  fieldRevisions: z
    .record(
      z.uuid(),
      z.strictObject({ display: stamp, type: stamp, value: stamp }),
    )
    .optional(),
  localDesign: z.string().optional(),
  info: profileInfo.optional(),
  preview: previewJournal.optional(),
  tables: storedTables,
  archivedTables: z.array(table).optional(),
  receipts: z.array(receipt),
  sample: z.enum(['north', 'south', 'private', 'workshop']).optional(),
});
const model = profileModel;
export const profileQuery = z.object({ profileId: z.uuid() });
export const profileView = profileQuery.extend({
  formulaNativeOperands: z.array(nativeOperand).optional(),
  canReadTables: z.boolean().optional(),
  canChangeTables: z.boolean().optional(),
  role: z.string().optional(),
  revision: z.number().int(),
  model: model.extend({
    formulaResults: z.record(z.uuid(), formulaResult).optional(),
  }),
});
const rev = profileQuery.extend({
  revision: z.number().int().min(0).max(2147483645),
});
const lifecycleActions = [
  z.strictObject({
    action: z.literal('fieldLifecycle'),
    table: z.uuid(),
    field: z.uuid(),
    state: z.enum(['archived', 'active']),
    confirm: z.literal(true),
  }),
  z.strictObject({
    action: z.literal('archiveTable'),
    table: z.uuid(),
    confirm: z.literal(true),
  }),
  z.strictObject({
    action: z.literal('restoreTable'),
    table: z.uuid(),
    confirm: z.literal(true),
  }),
] as const;
const lifecycleProof = z.string().regex(/^[0-9a-f]{64}$/u);
export const lifecyclePreviewInput = rev.extend({
  change: z.discriminatedUnion('action', lifecycleActions),
});
export const lifecyclePreviewView = z.strictObject({
  profileId: z.uuid(),
  revision: z.int().positive(),
  change: lifecyclePreviewInput.shape.change,
  retained: z.int().nonnegative(),
  writable: z.boolean(),
  mandatory: z.boolean().optional(),
  fields: z.int().nonnegative().optional(),
  proof: lifecycleProof,
});
const lifecycleReviewKey = randomBytes(32);

function signLifecycleReview(
  actor: Actor,
  input: z.infer<typeof lifecyclePreviewInput>,
  fingerprint: string,
  writable: boolean,
) {
  return createHmac('sha256', lifecycleReviewKey)
    .update(
      JSON.stringify([
        actor.id,
        input.profileId,
        input.revision,
        input.change,
        fingerprint,
        writable,
      ]),
    )
    .digest('hex');
}

export const profileChange = rev.extend({
  lifecycleReview: lifecycleProof.optional(),
  change: z.discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('fieldAlias'),
      table: z.uuid(),
      field: z.uuid(),
      label,
    }),
    z.strictObject({ action: z.literal('rules'), rules: profileRules }),
    z.strictObject({
      action: z.literal('reviseTable'),
      table: z.uuid(),
      name: label,
      restricted: restriction,
    }),
    z.strictObject({
      action: z.literal('reviseColumn'),
      table: z.uuid(),
      field: z.uuid(),
      name: label,
      newType: z
        .enum([
          'Text',
          'Datum',
          'Datum und Uhrzeit',
          'Ganzzahl',
          'Dezimalzahl',
          'Zahl',
          'Währung',
          'Auswahlliste',
          'Mehrfachauswahl',
          'Ja/Nein',
          'Ja / Nein',
        ])
        .optional(),
      options: settings.optional(),
    }),
    ...lifecycleActions,
    z.strictObject({ action: z.literal('preview'), preview: previewJournal }),
    z.strictObject({
      action: z.literal('schema'),
      purposes: fieldPurposes.optional(),
      tables: editableTablesInput,
      sample: z.enum(['north', 'south', 'private', 'workshop']).optional(),
    }),
    z.strictObject({
      action: z.literal('confirm'),
      message: z.literal('M-82'),
      row: z.literal('L-02'),
      value: z.literal('2027-01-12'),
      field: z.uuid(),
    }),
  ]),
});
type Model = z.infer<typeof model>;
type Options = z.infer<typeof settings>;
function valueOptions(options: Options, original?: Options) {
  return {
    ...options,
    initial: original?.initial ?? '',
    recordValue: original?.recordValue ?? '',
    ...(options.selection && {
      selection: {
        ...options.selection,
        initialIds: original?.selection?.initialIds ?? [],
        recordIds: original?.selection?.recordIds ?? [],
      },
    }),
  };
}
function carriesValue(options: Options) {
  return (
    options.initial ||
    options.recordValue ||
    options.selection?.initialIds.length ||
    options.selection?.recordIds.length
  );
}
function maskPriceValues(field: Model['tables'][number]['fields'][number]) {
  const options = field.options;
  return options && isCaseFinanceBinding(options.fieldEN)
    ? { ...field, options: valueOptions(options) }
    : field;
}

type TableAccess = { role: string; canReadTables: boolean };
function visibleValue(
  access: TableAccess,
  tables: Model['tables'],
  table: Model['tables'][number],
  field: Model['tables'][number]['fields'][number],
) {
  return (
    access.canReadTables &&
    readableChain(table, tables, access.role) &&
    fieldVisible(field, access.role)
  );
}
function redactValue(field: Model['tables'][number]['fields'][number]) {
  return field.options
    ? { ...field, options: valueOptions(field.options) }
    : field;
}
// Every consumer evaluates the current field projection. Mark inaccessible
// operands before evaluation, including finance fields and dependent formulas.
export function profileFormulaResults(
  data: Model,
  prices: boolean,
  access: TableAccess,
  selection?: ReadonlyMap<string, ReadonlySet<string>>,
  recordValues?: Readonly<Record<string, unknown>>,
  money?: NativeMoney,
) {
  const formulaResults: Record<string, ReturnType<typeof evaluateFormula>> = {};
  for (const table of data.tables) {
    const selected = selection?.get(table.id);
    if (selection && !selected) continue;
    if (!table.fields.some((f) => f.options?.formula)) continue;
    const fields = table.fields.map((field) => {
      const read =
        visibleValue(access, data.tables, table, field) &&
        (prices || !isCaseFinanceBinding(field.options?.fieldEN));
      if (!recordValues) return { ...field, read };
      const value = recordValues[field.id];
      // Record reports never use the profile's demonstration or default value.
      return {
        ...field,
        read: read && !field.protected,
        options: {
          ...field.options,
          recordValue: typeof value === 'string' ? value : undefined,
        },
      };
    });
    for (const f of fields) {
      if (!f.read || !f.options?.formula || (selected && !selected.has(f.id)))
        continue;
      const result = evaluateFormula(
        fields,
        f.id,
        prices && recordValues ? money : undefined,
      );
      if (result.ok || result.error !== 'unavailable')
        formulaResults[f.id] = result;
    }
  }
  return formulaResults;
}
export function profileModelForReader(
  data: Model,
  prices: boolean,
  access: TableAccess & { canChangeTables?: boolean },
) {
  const visible = new Set(
    data.tables.flatMap((t) =>
      t.fields
        .filter((f) => visibleValue(access, data.tables, t, f) && !f.protected)
        .map((f) => f.id),
    ),
  );
  const archivedAliases = new Set(
    access.canChangeTables
      ? data.tables.flatMap((t) =>
          t.fields
            .filter(
              (f) =>
                f.archived &&
                !f.protected &&
                visibleValue(access, data.tables, t, { ...f, archived: false }),
            )
            .map((f) => f.id),
        )
      : [],
  );
  const permitted = (values: Record<string, string>, extras?: Set<string>) =>
    Object.fromEntries(
      Object.entries(values).filter(
        ([id]) => visible.has(id) || extras?.has(id),
      ),
    );
  const tables = data.tables.map((table) => ({
    ...table,
    fields: table.fields.map((field) =>
      !visibleValue(access, data.tables, table, field)
        ? redactValue(field)
        : prices
          ? field
          : maskPriceValues(field),
    ),
  }));
  const formulaResults = profileFormulaResults(data, prices, access);
  return {
    ...data,
    ...(data.fieldAliases && {
      fieldAliases: permitted(data.fieldAliases, archivedAliases),
    }),
    ...(data.fieldPurposes && { fieldPurposes: permitted(data.fieldPurposes) }),
    ...(data.localDesign ? { localDesign: undefined } : {}),
    tables,
    ...(Object.keys(formulaResults).length ? { formulaResults } : {}),
    archivedTables: data.archivedTables?.map((table) => ({
      ...table,
      fields: table.fields.map(redactValue),
    })),
  };
}
// Redaction is a view, never an update. Resolve the original from the same
// owner, table, column and revision before applying an otherwise valid edit.
function restoreHiddenValues(
  access: TableAccess,
  current: Model['tables'],
  proposed: Model['tables'],
) {
  const tables = new Map(current.map((t) => [t.id, t]));
  return proposed.map((t) => {
    const old = tables.get(t.id);
    if (!old) return t;
    return {
      ...t,
      fields: t.fields.map((f) => {
        const existing = old.fields.find((x) => x.id === f.id);
        if (!existing?.options || visibleValue(access, current, old, existing))
          return f;
        if (!f.options || carriesValue(f.options))
          throw new CrmError('forbidden', 403);
        return {
          ...f,
          options: valueOptions(f.options, existing.options),
        };
      }),
    };
  });
}

function tableGrant(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
) {
  return db
    .query()
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
}

export async function readProfile(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
) {
  await requireCapability(actor, 'manage', 'settings');
  await requireProfileMandate(db.query(), actor, profileId);
  const row = await db
    .query()
    .selectFrom('officeProfileData')
    .select(['revision', 'model'])
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', profileId)
    .executeTakeFirst();
  const preference = await tableGrant(db, actor, profileId);
  const role = preference
    ? (z
        .object({ 'Rolle der Testperson': z.string() })
        .safeParse(jsonValue(preference.value)).data?.[
        'Rolle der Testperson'
      ] ?? '')
    : 'Eigentümer';
  const access =
    preference &&
    z
      .object({ 'Aktionen je Profil': z.string() })
      .safeParse(jsonValue(preference.value));
  return {
    role,
    canChangeTables:
      role === 'Eigentümer' &&
      (!preference ||
        !!access?.data?.['Aktionen je Profil']
          .split(/,\s*/u)
          .includes('Tabelle ändern')),
    canReadTables:
      !preference ||
      !!access?.data?.['Aktionen je Profil']
        .split(/,\s*/u)
        .includes('Tabelle lesen'),
    profileId,
    revision: Number(row?.revision ?? 0),
    model: model.parse(
      row ? jsonValue(row.model) : { tables: [], receipts: [] },
    ),
  };
}
export function profileTables(
  data: Model,
  profileId?: string,
  role?: string,
  allowed?: ReadonlySet<string>,
) {
  const choices = data.tables
    .filter((t) => readableChain(t, data.tables, role))
    .map((t) => {
      const readable = t.fields.filter(
        (f) => fieldVisible(f, role) && (!allowed || allowed.has(f.id)),
      );
      const writable = readable.filter((f) => f.write && !f.protected);
      const reference = ({
        id,
        type,
        name,
        options,
      }: (typeof readable)[number]) => ({
        id,
        type,
        name,
        ...(options?.measure && { measure: options.measure }),
      });
      return {
        id: 'profile:' + t.id,
        readable: readable.map(reference),
        bindings: writable.map(reference),
        name: t.name,
        read: readable.map((f) => f.name),
        update: writable.map((f) => f.name),
      };
    });
  if (profileId && orderProof(profileId, data, role)?.kind === 'proposal')
    choices.push({
      id: 'proof:A-9',
      readable: [],
      bindings: [],
      name: 'Musterbeleg A-9',
      read: ['Wunschposition 02'],
      update: [],
    });
  return choices;
}
// Definition readers need the same field access as the eventual trial.
export async function flowProfileTables(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profile: Awaited<ReturnType<typeof readProfile>>,
  nativeTables: readonly OfficeTable[],
) {
  if (!profile.canReadTables) return [];
  const { model, role, profileId } = profile;
  const prices = (await archiveAccess(db, actor, profileId))?.prices === true;
  const native = new Set<string>();
  if (
    prices &&
    !actor.scope.identity.keyScope &&
    (await businessScopeId(db.query(), actor, profileId))
  ) {
    for (const [source, entity, column] of [
      ['crm:companies.annualRevenue', 'companies', 'annualRevenue'],
      ['crm:opportunities.amount', 'opportunities', 'amount'],
    ] as const) {
      const read = nativeTables.find((table) => table.entity === entity)?.read;
      const fields = ['id', 'name', 'updatedAt', column, 'currency'];
      if (entity === 'opportunities') fields.push('companyId');
      if (fields.every((field) => read?.includes(field))) native.add(source);
    }
  }
  // The stored model enforces unique field IDs across its active tables.
  const allowed = new Set<string>();
  for (const table of model.tables) {
    if (!readableChain(table, model.tables, role)) continue;
    const visible = new Map(
      table.fields
        .filter(
          (field) =>
            fieldVisible(field, role) &&
            (prices || !isCaseFinanceBinding(field.options?.fieldEN)),
        )
        .map((field) => [field.id, field]),
    );
    const operandAccess = new Map<string, boolean>();
    function readableOperand(id: string): boolean {
      if (table.kind === 'Eigene Tabelle' && native.has(id)) return true;
      const cached = operandAccess.get(id);
      if (cached !== undefined) return cached;
      const operand = visible.get(id);
      if (!operand || operand.protected) return false;
      if (operand.type !== 'Formel')
        return formulaInputUnit(operand) !== undefined;
      // Mark the current path before descending to reject legacy cycles.
      operandAccess.set(id, false);
      const rule = operand.options?.formula;
      const readable =
        !!rule && readableOperand(rule.left) && readableOperand(rule.right);
      operandAccess.set(id, readable);
      return readable;
    }
    for (const field of visible.values()) {
      if (field.type !== 'Formel' || readableOperand(field.id))
        allowed.add(field.id);
    }
  }
  return profileTables(model, profileId, role, allowed);
}
// The synthetic order stays in a private profile. No mail or CRM record is mutated.
export function orderProof(profileId: string, data: Model, role?: string) {
  if (data.sample !== 'north' && data.sample !== 'south') return;
  const t = data.tables.find(
    (t) =>
      t.name === 'Bestellpositionen' && readableChain(t, data.tables, role),
  );
  const wish = t?.fields.find(
    (f) =>
      f.name === 'Wunsch' &&
      fieldVisible(f, role) &&
      f.write &&
      !f.protected &&
      !f.archived &&
      f.type === 'Datum',
  );
  const confirmed = t?.fields.find(
    (f) => f.name === 'Bestätigung' && fieldVisible(f, role) && f.protected,
  );
  if (!t || !wish || !confirmed) return;
  const key = {
    tenantId: 'Muster',
    profileId,
    sourceId: 'erp',
    numberRangeId: data.sample === 'north' ? 'Nr. P-N' : 'Nr. P-S',
    customerNumber: 'K-17',
    plantId: 'W-3',
    orderNumber: 'PO 4711',
  };
  const original = {
    ...key,
    accountId: data.sample === 'north' ? 'MB-1' : 'MB-P-S',
    messageId: 'M-82',
    documentId: 'A-9',
    location: 'Seite 2 · Position 02',
    sender: 'einkauf.nord@gruppe.example',
    lineNumber: '02',
    receivedAt: Date.parse('2026-12-18'),
  };
  const rows = ['02', '03'].map((lineNumber) => ({
    ...key,
    lineNumber,
    relationshipId: 'B-17',
    companyId: 'U-17',
    contactId: 'C-51',
    contactCompanyId: 'U-17',
    roleAddress: 'einkauf.nord@gruppe.example',
    contactActive: true,
    validFrom: Date.parse('2025-01-01'),
    validUntil: Date.parse('2028-12-31'),
    orderId: 'O-88',
    lineId: 'L-' + lineNumber,
    tableId: t.id,
    requestedDateFieldId: wish.id,
    confirmedDateFieldId: confirmed.id,
    confirmedDate: lineNumber === '02' ? '2027-01-10' : '2027-01-19',
  }));
  return proposeDeliveryDate(original, rows, '2027-01-12');
}
async function preservePriceValues(
  access: TableAccess,
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  current: Model['tables'],
  proposed: Model['tables'],
) {
  const priceFields = new Map(
    current.flatMap((table) =>
      table.fields
        .filter((field) => isCaseFinanceBinding(field.options?.fieldEN))
        .map((field) => [table.id + ':' + field.id, field] as const),
    ),
  );
  const changed = new Set<NativeMoney['key']>();
  for (const table of proposed) {
    const old = current.find((t) => t.id === table.id);
    const edits = table.fields.filter(
      (f) =>
        f.options?.formula &&
        !isDeepStrictEqual(
          f.options.formula,
          old?.fields.find((field) => field.id === f.id)?.options?.formula,
        ),
    );
    if (edits.length)
      for (const key of nativeDependencies(
        table.fields,
        edits.map((f) => f.id),
      ))
        changed.add(key);
  }
  await requireNativeFormulaAccess(db, actor, profileId, changed);
  if (
    !priceFields.size &&
    !proposed.some((table) =>
      table.fields.some((field) =>
        isCaseFinanceBinding(field.options?.fieldEN),
      ),
    )
  )
    return proposed;
  if ((await archiveAccess(db, actor, profileId))?.prices) return proposed;
  return proposed.map((table) => ({
    ...table,
    fields: table.fields.map((field) => {
      const existing = priceFields.get(table.id + ':' + field.id);
      if (!existing && !isCaseFinanceBinding(field.options?.fieldEN))
        return field;
      if (
        !existing ||
        !isDeepStrictEqual(
          field.options,
          visibleValue(
            access,
            current,
            current.find((t) => t.id === table.id)!,
            existing,
          )
            ? maskPriceValues(existing).options
            : existing.options,
        )
      )
        throw new CrmError('forbidden', 403);
      return { ...field, options: existing.options };
    }),
  }));
}

async function requireNativeFormulaAccess(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  keys: ReadonlySet<NativeMoney['key']>,
) {
  if (!keys.size) return;
  if (!(await archiveAccess(db, actor, profileId))?.prices)
    throw new CrmError('forbidden', 403);
  const allowed = await allowedNativeOperands(actor);
  if ([...keys].some((key) => !allowed.includes(key)))
    throw new CrmError('forbidden', 403);
}

function checkFormulaAccess(
  access: TableAccess,
  tables: Model['tables'],
  table: Model['tables'][number],
  definition: z.infer<typeof formula>,
) {
  const pending = new Set([definition.left, definition.right]);
  for (const id of pending) {
    if (nativeOperand.safeParse(id).success && table.kind === 'Eigene Tabelle')
      continue;
    const source = table.fields.find((f) => f.id === id);
    if (
      !source ||
      source.protected ||
      !visibleValue(access, tables, table, source)
    )
      throw new CrmError('forbidden', 403);
    if (source.options?.formula) {
      pending.add(source.options.formula.left);
      pending.add(source.options.formula.right);
    }
  }
}

const priorFormula = z.strictObject({ revision: stamp, rule: formula });
export const previousFormulaView = z.object({
  previous: priorFormula.nullable(),
});
export const previousFormulaQuery = profileQuery.extend({
  tableId: z.uuid(),
  fieldId: z.uuid(),
  revision: z.coerce.number<string>().int().positive().max(2147483645),
});
function formulaStream(
  ownerId: string,
  profileId: string,
  tableId: string,
  fieldId: string,
) {
  return createHash('sha256')
    .update(
      JSON.stringify(['office.formula', ownerId, profileId, tableId, fieldId]),
    )
    .digest('hex');
}

export async function readPreviousFormula(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  {
    profileId,
    tableId,
    fieldId,
    revision,
  }: z.infer<typeof previousFormulaQuery>,
): Promise<z.infer<typeof previousFormulaView>> {
  if (actor.origin || actor.via || actor.scope.identity.keyScope)
    throw new CrmError('forbidden', 403);
  const grants = await grantSnapshot(db.query(), actor.id);
  const profile = await readProfile(db, actor, profileId);
  if (!profile.canChangeTables || !profile.canReadTables)
    throw new CrmError('forbidden', 403);
  if (profile.revision !== revision) throw new CrmError('conflict', 409);
  const table = profile.model.tables.find(
    (candidate) => candidate.id === tableId,
  );
  const field = table?.fields.find((candidate) => candidate.id === fieldId);
  if (
    !table ||
    !field ||
    field.protected ||
    !visibleValue(profile, profile.model.tables, table, field)
  )
    throw new CrmError('forbidden', 403);
  const options = field.options;
  if (!options?.formula) return { previous: null };
  const latest = await ledgerHead(
    db.query(),
    formulaStream(actor.id, profileId, tableId, fieldId),
  );
  const version = profile.model.fieldRevisions?.[fieldId]?.type;
  const previous =
    latest?.kind === 'formula' && latest.revision === version
      ? priorFormula.safeParse(latest.entry).data
      : undefined;
  if (!previous || version === undefined || previous.revision >= version)
    return { previous: null };
  const prices = (await archiveAccess(db, actor, profileId))?.prices === true;
  const tableFields = table.fields.map((candidate) => ({
    ...candidate,
    read:
      visibleValue(profile, profile.model.tables, table, candidate) &&
      (prices || !isCaseFinanceBinding(candidate.options?.fieldEN)),
    options:
      candidate.id === fieldId
        ? { ...options, formula: previous.rule }
        : candidate.options,
  }));
  const keys = nativeDependencies(tableFields, [fieldId]);
  if (
    keys.size &&
    (!prices ||
      keys.size > 1 ||
      !(await allowedNativeOperands(actor)).some((key) => keys.has(key)))
  )
    return { previous: null };
  // History validates the binding only. A null value cannot produce a preview.
  const key = keys.values().next().value;
  const result = evaluateFormula(
    tableFields,
    fieldId,
    key ? { key, amount: null, currency: null } : undefined,
  );
  if (!result.ok && ['unavailable', 'cycle'].includes(result.error))
    return { previous: null };
  const current = await readProfile(db, actor, profileId);
  if (
    !current.canReadTables ||
    !current.canChangeTables ||
    prices !== ((await archiveAccess(db, actor, profileId))?.prices === true) ||
    grants !== (await grantSnapshot(db.query(), actor.id))
  )
    throw new CrmError('forbidden', 403);
  if (current.revision !== revision) throw new CrmError('conflict', 409);
  return { previous };
}

function prepareNewFieldBindings(
  access: TableAccess,
  data: Model,
  proposed: Model['tables'],
) {
  const known = new Set(data.tables.flatMap((t) => t.fields.map((f) => f.id)));
  return proposed.map((table) => ({
    ...table,
    fields: table.fields.map((f) => {
      const options = f.options;
      if (!options || known.has(f.id)) return f;
      if (options.formula)
        checkFormulaAccess(access, proposed, table, options.formula);
      if (options.selection?.retiredIds?.length)
        fieldConflict(f.id, 'A new field has no retired selection identities.');
      if (f.type !== 'Beziehung') return f;
      const target = proposed.find((candidate) =>
        options.relationTableId
          ? candidate.id === options.relationTableId
          : candidate.name === options.relation,
      );
      if (!target && !options.relationTableId) return f;
      if (
        !target ||
        !access.canReadTables ||
        !readableChain(target, proposed, access.role)
      )
        throw new CrmError('forbidden', 403);
      return { ...f, options: { ...options, relationTableId: target.id } };
    }),
  }));
}

function verifyTableRevision(data: Model, proposed: Model['tables']) {
  if (!tablesInput.safeParse(proposed).success)
    throw new CrmError('conflict', 409);
  const retired = new Set(
    data.archivedTables?.flatMap((t) => [t.id, ...t.fields.map((f) => f.id)]),
  );
  for (const t of proposed) {
    if (
      retired.has(t.id) ||
      t.fields.some((f) => retired.has(f.id)) ||
      unsafe(t.name) ||
      t.fields.some((f) => unsafe(f.name))
    )
      throw new CrmError('conflict', 409);
  }
  for (const t of data.tables) {
    const next = proposed.find((n) => n.id === t.id);
    if (
      !next ||
      next.name !== t.name ||
      next.kind !== t.kind ||
      next.parent !== t.parent ||
      next.remote !== t.remote ||
      next.join !== t.join ||
      next.link !== t.link ||
      !isDeepStrictEqual(next.key, t.key) ||
      next.restricted !== t.restricted
    )
      throw new CrmError('conflict', 409);
    for (const f of t.fields) {
      const nf = next.fields.find((n) => n.id === f.id);
      if (
        !nf ||
        nf.type !== f.type ||
        nf.name !== f.name ||
        nf.protected !== f.protected ||
        !isDeepStrictEqual(nf.options, f.options) ||
        (f.archived && !nf.archived) ||
        (f.protected && (nf.archived || nf.write))
      )
        throw new CrmError('conflict', 409);
    }
  }
}
function unsafe(name: string) {
  return /^(constructor|prototype|__proto__|toString)$/i.test(name);
}
function systemField(name: string) {
  return /^(Name|Status|Zuständigkeit)$/i.test(name);
}
type ProfileTable = Model['tables'][number];
type Version = Awaited<ReturnType<typeof listOfficeFlows>>[number];

function tableUse(
  d: Version['definition'],
  tables: Model['tables'],
  table: ProfileTable,
  mode: 'all' | 'name' | 'indirect' = 'all',
) {
  const legacy = d.mapping.some(
    (m) =>
      (!m.binding && m.table === table.name) ||
      (!m.sourceBinding && m.source.startsWith(table.name + '.')),
  );
  if (mode === 'name') return legacy;
  if (legacy && mode === 'all') return true;
  const roots = new Set([
    ...(d.sourceSettings?.readTables ?? [])
      .filter((id) => id.startsWith('profile:'))
      .map((id) => id.slice(8)),
    ...(d.sourceSettings?.formulaFields ?? []).map(({ tableId }) => tableId),
    ...d.mapping.flatMap((m) =>
      [
        m.binding?.table,
        m.sourceBinding?.table,
        ...tables
          .filter(
            (t) =>
              (!m.binding && t.name === m.table) ||
              (!m.sourceBinding && m.source.startsWith(t.name + '.')),
          )
          .map((t) => t.id),
      ].filter((id) => id !== undefined),
    ),
  ]);
  if (mode === 'indirect') roots.delete(table.id);
  const byId = new Map(tables.map((t) => [t.id, t]));
  const byName = new Map(tables.map((t) => [t.name, t.id]));
  for (const id of roots) {
    if (id === table.id) return true;
    const source = byId.get(id);
    if (!source) continue;
    if (source.parent) roots.add(source.parent);
    for (const f of source.fields) {
      if (f.archived || f.type !== 'Beziehung' || !f.options) continue;
      const linked =
        f.options.relationTableId ?? byName.get(f.options.relation);
      if (linked) roots.add(linked);
    }
  }
  return false;
}

function fieldConflict(field: string, detail: string): never {
  throw new CrmError('conflict', 409, field, detail);
}

/** Compatibility labels are presentation once the value and target have UUIDs. */
function profileFieldSemantics(options?: Options) {
  if (!options) return undefined;
  const { selection, ...base } = semanticOptions(options)!;
  return {
    ...base,
    ...(options.relationTableId && { relation: options.relationTableId }),
    ...(selection && {
      choices: '',
      initial: '',
      recordValue: '',
      selection: {
        version: selection.version,
        items: selection.items.map(({ id }) => id).sort(),
        initialIds: selection.initialIds,
        recordIds: selection.recordIds,
      },
    }),
  };
}

function prepareSelectionChange(
  fieldId: string,
  old: Options | undefined,
  next: Options | undefined,
) {
  const prior = old?.selection;
  const proposed = next?.selection;
  if (!prior) {
    if (
      next &&
      proposed &&
      (proposed.retiredIds?.length ||
        (old &&
          (!isDeepStrictEqual(values(old.choices), values(next.choices)) ||
            !isDeepStrictEqual(values(old.initial), values(next.initial)) ||
            !isDeepStrictEqual(
              values(old.recordValue),
              values(next.recordValue),
            ))))
    )
      fieldConflict(
        fieldId,
        'Review legacy labels and values before changing their selection.',
      );
    return next;
  }
  if (!proposed || !next)
    fieldConflict(fieldId, 'Stable selection identities cannot be removed.');
  const available = new Set(proposed.items.map(({ id }) => id));
  if (
    [...prior.initialIds, ...prior.recordIds, ...(prior.retiredIds ?? [])].some(
      (id) =>
        prior.retiredIds?.includes(id) ? available.has(id) : !available.has(id),
    )
  )
    fieldConflict(
      fieldId,
      'An assigned or retired selection identity cannot be removed or reused.',
    );
  const retiredIds = [
    ...(prior.retiredIds ?? []),
    ...prior.items.map(({ id }) => id).filter((id) => !available.has(id)),
  ];
  if (retiredIds.length > 1000)
    fieldConflict(
      fieldId,
      'The field has reached its retained selection identity limit.',
    );
  return {
    ...next,
    selection: {
      ...proposed,
      retiredIds: retiredIds.length ? retiredIds : undefined,
    },
  };
}

async function guardEvidence(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  changes: Parameters<typeof inspectFieldEvidence>[3],
) {
  if (!changes.length) return;
  const impact = await inspectFieldEvidence(
    db.query(),
    actor.id,
    profileId,
    changes,
  );
  const target = changes.length === 1 ? changes[0].fieldId : 'tables';
  if (impact.incompatible)
    fieldConflict(
      target,
      'Stored order evidence contains incompatible values.',
    );
  if (impact.bound)
    fieldConflict(
      target,
      'The order evidence adapter owns this field binding.',
    );
}

type FieldLifecycleChange = Extract<
  z.infer<typeof profileChange>['change'],
  { action: 'fieldLifecycle' }
>;
type LifecycleAccess = Awaited<ReturnType<typeof readProfile>>;
type TableLifecycleChange = Extract<
  z.infer<typeof profileChange>['change'],
  { action: 'archiveTable' | 'restoreTable' }
>;

function lifecycleTable(
  actor: Actor,
  current: LifecycleAccess,
  tableId: string,
) {
  const { tables, archivedTables = [] } = current.model;
  const active = tables.some(({ id }) => id === tableId);
  const table = [...tables, ...archivedTables].find(({ id }) => id === tableId);
  if (
    actor.origin ||
    actor.via ||
    actor.scope.identity.keyScope ||
    !current.canReadTables ||
    !current.canChangeTables ||
    !table ||
    table.kind !== 'Eigene Tabelle' ||
    !readableChain(table, active ? tables : [...tables, table], current.role)
  )
    throw new CrmError('forbidden', 403);
  return { table, active };
}

export async function inspectTableLifecycle(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  tableId: string,
) {
  return lifecycleTable(
    actor,
    await readProfile(db, actor, profileId),
    tableId,
  );
}

function lifecycleField(
  actor: Actor,
  current: LifecycleAccess,
  tableId: string,
  fieldId: string,
  includeArchivedTable = false,
) {
  const archived =
    includeArchivedTable &&
    current.model.archivedTables?.find(({ id }) => id === tableId);
  const tables = archived
    ? [...current.model.tables, archived]
    : current.model.tables;
  const table = tables.find((candidate) => candidate.id === tableId);
  const column = table?.fields.find((candidate) => candidate.id === fieldId);
  if (
    actor.origin ||
    actor.via ||
    actor.scope.identity.keyScope ||
    !current.canChangeTables ||
    !table ||
    table.kind !== 'Eigene Tabelle' ||
    !column ||
    column.protected ||
    systemField(column.name) ||
    !visibleValue(current, tables, table, {
      ...column,
      archived: false,
    }) ||
    column.options?.fieldEN.toLowerCase().startsWith('case.')
  )
    throw new CrmError('forbidden', 403);
  return { table, column };
}

export async function inspectFieldLifecycle(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  tableId: string,
  fieldId: string,
  includeArchivedTable = false,
) {
  const current = await readProfile(db, actor, profileId);
  return lifecycleField(actor, current, tableId, fieldId, includeArchivedTable);
}

const priorFieldWrite = z.strictObject({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
  write: z.boolean(),
});
function fieldArchiveFingerprint(column: z.infer<typeof field>) {
  return createHash('sha256')
    .update(JSON.stringify(field.parse(column)))
    .digest('hex');
}

function fieldArchiveStream(
  ownerId: string,
  profileId: string,
  tableId: string,
  fieldId: string,
) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'office.field.lifecycle',
        ownerId,
        profileId,
        tableId,
        fieldId,
      ]),
    )
    .digest('hex');
}

function fieldNameInUse(
  data: Model,
  table: ProfileTable,
  columnId: string,
  names: string[],
) {
  const normalize = (value: string) =>
    value.normalize('NFKC').trim().toLowerCase();
  const selected = new Set(names.map(normalize));
  return table.fields.some(
    (other) =>
      other.id !== columnId &&
      !other.archived &&
      [other.name, data.fieldAliases?.[other.id]].some(
        (name) => name && selected.has(normalize(name)),
      ),
  );
}

type FieldLifecycleTarget = { tableId: string; fieldId: string };

async function reviseFieldLifecycle(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  current: LifecycleAccess,
  change: FieldLifecycleChange,
  targets: FieldLifecycleTarget[],
  tableArchiving = false,
) {
  const data = current.model;
  const archived = change.state === 'archived';
  const columns = [];
  for (const { tableId, fieldId } of targets) {
    const { table, column } = lifecycleField(actor, current, tableId, fieldId);
    if (archived === Boolean(column.archived))
      throw new CrmError('conflict', 409);
    if (
      !archived &&
      fieldNameInUse(data, table, column.id, [
        column.name,
        data.fieldAliases?.[column.id] ?? column.name,
      ])
    )
      throw new ProfileLifecycleConflict('fieldNameUnavailable');
    if (
      !archived &&
      column.type === 'Beziehung' &&
      column.options?.relationTableId
    ) {
      const target = data.archivedTables?.find(
        ({ id }) => id === column.options?.relationTableId,
      );
      if (target) {
        if (!readableChain(target, [...data.tables, target], current.role))
          throw new CrmError('forbidden', 403);
        throw new ProfileLifecycleConflict('relationshipTargetArchived');
      }
    }
    const stream = fieldArchiveStream(actor.id, profileId, table.id, column.id);
    const previous = archived
      ? undefined
      : await ledgerHead(db.query(), stream);
    const history =
      previous?.kind === 'fieldArchived' &&
      previous.revision === data.fieldRevisions?.[column.id]?.type
        ? priorFieldWrite.safeParse(previous.entry).data
        : undefined;
    const write =
      !archived &&
      Boolean(
        history?.write &&
        history.fingerprint === fieldArchiveFingerprint(column),
      );
    const revised = { ...column, archived, write };
    columns.push({
      table,
      column,
      revised,
      stream,
      kind: archived ? 'fieldArchived' : 'fieldReactivated',
      entry: archived
        ? { fingerprint: fieldArchiveFingerprint(revised), write: column.write }
        : {},
    });
  }
  const byTable = new Map<
    string,
    { table: ProfileTable; columns: z.infer<typeof field>[] }
  >();
  for (const { table, revised } of columns) {
    const group = byTable.get(table.id);
    if (group) group.columns.push(revised);
    else byTable.set(table.id, { table, columns: [revised] });
  }
  const tables = data.tables.map((candidate) => {
    const group = byTable.get(candidate.id);
    if (!group) return candidate;
    const adjusted = new Map(
      group.columns.map((column) => [column.id, column]),
    );
    return {
      ...candidate,
      fields: candidate.fields.map(
        (column) => adjusted.get(column.id) ?? column,
      ),
    };
  });
  if (!tablesInput.safeParse(tables).success)
    fieldConflict(
      change.field,
      'The field has dependencies or an invalid retained definition.',
    );
  if (archived) {
    const saved = await listOfficeFlows(db, actor);
    for (const { table, column } of columns) {
      if (
        linkedFields(
          [...data.tables, ...(data.archivedTables ?? [])],
          table,
          column.id,
        ).length
      )
        fieldConflict(
          column.id,
          'The field participates in a saved key or relationship.',
        );
      if (
        saved.some(({ definition }) => {
          const use = fieldUse(definition, profileId, table, column);
          return use === 'name' || use === 'id';
        })
      )
        fieldConflict(column.id, 'A saved flow revision depends on the field.');
    }
    await guardFieldArchive(db, actor, profileId, data, tables);
  }
  for (const { table, revised } of columns) {
    if (!archived && revised.options?.formula) {
      checkFormulaAccess(current, tables, table, revised.options.formula);
      await requireNativeFormulaAccess(
        db,
        actor,
        profileId,
        nativeDependencies(table.fields, [revised.id]),
      );
    }
  }
  const originals = [];
  for (const { table, columns } of byTable.values()) {
    const retained = await checkRetainedFieldValues(
      db,
      actor,
      profileId,
      current,
      table,
      columns,
      !archived,
    );
    originals.push(
      ...retained.map((review) => ({ ...review, tableId: table.id })),
    );
  }
  const binding = tableArchiving
    ? undefined
    : await boundLifecycleConfig(
        db,
        actor,
        profileId,
        columns.map(({ column }) => ({
          id: column.id,
          kind: 'field',
          active: !archived,
        })),
        current.revision + 1,
      );
  return {
    tables,
    binding,
    entries: columns.map(({ stream, kind, entry }) => ({
      stream,
      kind,
      entry,
    })),
    retained: originals.reduce(
      (total, original) => total + original.retained,
      0,
    ),
    retainedLinked: originals.reduce(
      (total, original) =>
        original.tableId === change.table ? total : total + original.retained,
      0,
    ),
    fingerprint: createHash('sha256')
      .update(JSON.stringify(originals))
      .digest('hex'),
    write: columns.length === 1 && originals[0].write,
    mandatory: columns.length === 1 ? originals[0].mandatory : undefined,
    fields: undefined,
  };
}

async function reviseTableLifecycle(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  current: LifecycleAccess,
  change: TableLifecycleChange,
  archivedFields: string[] = [],
) {
  const { table, active } = lifecycleTable(actor, current, change.table);
  const data = current.model;
  const archiving = change.action === 'archiveTable';
  if (archiving !== active) throw new CrmError('conflict', 409);
  if (table.fields.some((f) => !f.archived))
    throw new ProfileLifecycleConflict('activeTableFields');
  if (archiving) {
    const versions = (await listOfficeFlows(db, actor)).filter(
      (version) => version.definition.profileId === profileId,
    );
    if (
      versions.some(({ definition }) =>
        tableUse(definition, data.tables, table),
      )
    )
      throw new ProfileLifecycleConflict('tableDependency');
    await guardEvidence(
      db,
      actor,
      profileId,
      table.fields.map((column) => ({
        tableId: table.id,
        fieldId: column.id,
        from: column.type,
        to: column.type,
      })),
    );
    if (
      data.tables.some(
        (other) =>
          other.parent === table.id ||
          other.fields.some(
            (column) =>
              !column.archived &&
              column.type === 'Beziehung' &&
              (column.options?.relationTableId
                ? column.options.relationTableId === table.id
                : column.options?.relation === table.name),
          ),
      )
    )
      throw new ProfileLifecycleConflict('tableDependency');
  }
  const tables = archiving
    ? data.tables.filter(({ id }) => id !== table.id)
    : [...data.tables, table];
  const archivedTables = archiving
    ? [...(data.archivedTables ?? []), table]
    : (data.archivedTables ?? []).filter(({ id }) => id !== table.id);
  if (!tablesInput.safeParse(tables).success)
    fieldConflict(
      table.id,
      'The retained table conflicts with the current schema.',
    );
  const values = await checkRetainedTableRows(db, actor, profileId, table.id);
  const binding = await boundLifecycleConfig(
    db,
    actor,
    profileId,
    [
      { id: table.id, kind: 'area', active: !archiving },
      ...archivedFields.map((id) => ({
        id,
        kind: 'field' as const,
        active: false,
      })),
    ],
    current.revision + 1,
  );
  return {
    tables,
    archivedTables,
    binding,
    entries: [
      {
        stream: fieldArchiveStream(actor.id, profileId, table.id, table.id),
        kind: archiving ? 'tableArchived' : 'tableReactivated',
        entry: {},
      },
    ],
    ...values,
    retainedLinked: 0,
    write: false,
    mandatory: undefined,
    fields: table.fields.filter(
      (f) =>
        !f.protected && fieldVisible({ ...f, archived: false }, current.role),
    ).length,
  };
}

async function guardFieldArchive(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  data: Model,
  proposed: Model['tables'],
) {
  const changes = [];
  for (const table of data.tables) {
    const next = proposed.find((candidate) => candidate.id === table.id)!;
    for (const f of table.fields) {
      if (f.archived || !next.fields.some((n) => n.id === f.id && n.archived))
        continue;
      if (data.receipts.some((r) => r.field === f.id))
        fieldConflict(
          f.id,
          'The field is referenced by a confirmation receipt.',
        );
      changes.push({
        tableId: table.id,
        fieldId: f.id,
        from: f.type,
        to: f.type,
      });
    }
  }
  if (!changes.length) return;
  const active = (await listOfficeFlows(db, actor)).filter(
    (v) => v.active && v.definition.profileId === profileId,
  );
  for (const table of data.tables) {
    if (
      changes.some((c) => c.tableId === table.id) &&
      active.some((v) => tableUse(v.definition, data.tables, table))
    )
      fieldConflict(table.id, 'An active flow depends on this table.');
  }
  await guardEvidence(db, actor, profileId, changes);
}
function reviewNewFields(
  current: Awaited<ReturnType<typeof readProfile>>,
  tables: Model['tables'],
  purposes: Record<string, string> = {},
) {
  const data = current.model;
  const accepted: Record<string, string> = {};
  for (const t of data.tables) {
    if (t.kind !== 'Eigene Tabelle') continue;
    const before = new Set(t.fields.map((f) => f.id));
    const added =
      tables
        .find((item) => item.id === t.id)
        ?.fields.filter((f) => !before.has(f.id)) ?? [];
    if (!added.length) continue;
    const visible = t.fields.filter((f) =>
      visibleValue(current, data.tables, t, f),
    );
    for (const item of compareFieldNames(
      { id: t.id, fields: visible },
      added,
      data.fieldAliases,
    )) {
      const reason = purposes[item.id];
      if (
        !reason ||
        item.matches.some((m) =>
          [data.fieldPurposes?.[m.id], m.name, data.fieldAliases?.[m.id]].some(
            (v) =>
              v &&
              v.normalize('NFKC').toLowerCase() ===
                reason.normalize('NFKC').toLowerCase(),
          ),
        )
      )
        throw new CrmError('conflict', 409);
      accepted[item.id] = reason;
    }
  }
  if (Object.keys(purposes).some((id) => !accepted[id]))
    throw new CrmError('conflict', 409);
  if (Object.keys(accepted).length)
    data.fieldPurposes = { ...data.fieldPurposes, ...accepted };
}
export const schemaProbe = rev.extend({
  tables: editableTablesInput,
  purposes: fieldPurposes.optional(),
});
export async function probeTables(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: z.infer<typeof schemaProbe>,
) {
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const current = await readProfile(db, actor, input.profileId);
  if (current.revision !== input.revision) throw new CrmError('conflict', 409);
  const permitted = await preservePriceValues(
    current,
    db,
    actor,
    input.profileId,
    current.model.tables,
    restoreHiddenValues(current, current.model.tables, input.tables),
  );
  if (
    !current.canChangeTables &&
    !isDeepStrictEqual(current.model.tables, permitted)
  )
    throw new CrmError('forbidden', 403);
  const tables = prepareNewFieldBindings(current, current.model, permitted);
  verifyTableRevision(current.model, tables);
  reviewNewFields(current, tables, input.purposes);
  await guardFieldArchive(db, actor, input.profileId, current.model, tables);
  await guardCapacity(
    db.query(),
    actor.id,
    input.profileId,
    { ...current.model, tables },
    { probe: true },
  );
  if (
    (await readProfile(db, actor, input.profileId)).revision !== input.revision
  )
    throw new CrmError('conflict', 409);
  return {
    revision: current.revision,
    fields: input.tables.reduce((sum, t) => sum + t.fields.length, 0),
  };
}
// A display rename must not invalidate UUID bindings. Changes to values,
// access or structure advance a monotone revision, even if later reversed.
function tableInputs(tables: Model['tables']) {
  const identities = new Map(tables.map((t) => [t.name, t.id]));
  return new Map(
    tables.map((t) => [
      t.id,
      {
        kind: t.kind,
        restricted: t.restricted ?? '',
        parent: t.parent,
        remote: t.remote,
        join: t.join,
        link: t.link,
        key: t.key,
        conflict: t.conflict,
        fields: t.fields.map((f) => ({
          id: f.id,
          type: f.type,
          read: f.read,
          write: f.write,
          protected: !!f.protected,
          archived: !!f.archived,
          options: f.options && {
            ...profileFieldSemantics(f.options),
            relation:
              f.options.relationTableId ??
              identities.get(f.options.relation) ??
              f.options.relation,
          },
        })),
      },
    ]),
  );
}
function businessStorageSemantics(column: z.infer<typeof field> | undefined) {
  if (!column || column.archived) return undefined;
  const o = column.options;
  return [
    column.type,
    o?.relationTableId,
    o?.measure?.original,
    o?.currency || undefined,
    Boolean(o?.mandatory),
    o?.selection?.items.map(({ id }) => id).sort(),
  ];
}
function comparableSelectionSettings(value: Options) {
  const { selection: _selection, ...rest } = value;
  return rest;
}

function preservesLegacySelection(
  column: z.infer<typeof field>,
  proposed?: Options,
) {
  const original = column.options;
  if (
    !original ||
    !proposed ||
    !selectionType(column.type) ||
    Boolean(original.selection) === Boolean(proposed.selection)
  )
    return false;
  const selection = original.selection ?? proposed.selection;
  return (
    selection &&
    !selection.retiredIds?.length &&
    isDeepStrictEqual(
      comparableSelectionSettings(original),
      comparableSelectionSettings(proposed),
    ) &&
    isDeepStrictEqual(
      selection.items.map(({ label }) => label),
      values(original.choices),
    ) &&
    validOptions(column) &&
    validOptions({ ...column, options: proposed })
  );
}

function comparableCalendarSettings(value?: Options) {
  if (!value) return;
  const { initial: _initial, recordValue: _recordValue, ...rest } = value;
  return rest;
}

function comparableCurrencySettings(value: Options) {
  const {
    currency: _currency,
    initial: _initial,
    recordValue: _recordValue,
    ...rest
  } = value;
  return rest;
}

function comparableRelationSettings(value: Options) {
  const {
    relation: _relation,
    relationTableId: _relationTableId,
    initial: _initial,
    recordValue: _recordValue,
    ...rest
  } = value;
  return rest;
}

function preservesRelationDefaults(prior?: Options, next?: Options) {
  if (!prior?.relationTableId || !next?.relationTableId) return false;
  const samePresence = (before: string, after: string) =>
    before.trim() || after.trim()
      ? z.uuid().safeParse(before.trim()).success &&
        z.uuid().safeParse(after.trim()).success
      : before === after;
  return (
    prior.relationTableId !== next.relationTableId &&
    samePresence(prior.initial, next.initial) &&
    samePresence(prior.recordValue, next.recordValue) &&
    isDeepStrictEqual(
      comparableRelationSettings(prior),
      comparableRelationSettings(next),
    ) &&
    validOptions({ type: 'Beziehung', options: prior }) &&
    validOptions({ type: 'Beziehung', options: next })
  );
}

function applyFieldAlias(
  data: Model,
  current: TableAccess,
  table: ProfileTable,
  f: z.infer<typeof field>,
  alias: string,
) {
  const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase();
  const label = normalize(alias);
  if (
    table.fields.some(
      (other) =>
        other.id !== f.id &&
        visibleValue(current, data.tables, table, other) &&
        !other.protected &&
        [other.name, data.fieldAliases?.[other.id]].some(
          (v) => v && normalize(v) === label,
        ),
    )
  )
    throw new CrmError('conflict', 409);
  const match = compareFieldNames(
    { id: table.id, fields: [f] },
    [{ ...f, name: alias }],
    data.fieldAliases,
  )[0];
  if (!match?.matches[0]?.compatible) throw new CrmError('conflict', 409);
  if (label === normalize(f.name)) {
    if (data.fieldAliases) delete data.fieldAliases[f.id];
  } else (data.fieldAliases ??= {})[f.id] = alias;
}

function preservesSelectionText(
  original: z.infer<typeof field>,
  nextType: string,
  next: Options | undefined,
  reviewedCatalog: boolean,
) {
  const prior = original.options;
  if (!prior || !next) return false;
  function compare(value: Options) {
    const { choices, ...rest } = comparableSelectionSettings(value);
    return reviewedCatalog ? rest : { ...rest, choices };
  }
  const fromSelection = selectionType(original.type);
  return (
    (fromSelection
      ? nextType === 'Text' && Boolean(prior.selection) && !next.selection
      : original.type === 'Text' &&
        selectionType(nextType) &&
        !prior.selection &&
        Boolean(next.selection)) &&
    isDeepStrictEqual(compare(prior), compare(next)) &&
    validOptions(original) &&
    validOptions({ type: nextType, options: next })
  );
}

type RevisedColumn = Extract<
  z.infer<typeof profileChange>['change'],
  { action: 'reviseColumn' }
>;

export type ReviewedColumnChange = { change: RevisedColumn; alias?: string };

function comparablePresentationSettings(value: Options) {
  const {
    fieldEN: _englishName,
    initial: _initial,
    measure,
    selection,
    ...rest
  } = value;
  return {
    ...rest,
    measure: measure?.original,
    selection: selection && { ...selection, initialIds: [] },
  };
}

export async function updateProfile(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: z.infer<typeof profileChange>,
  options?: {
    protectBusinessRecords?: boolean;
    previewColumn?: boolean;
    businessMigration?: boolean;
    businessCurrencyMigration?: boolean;
    businessCalendarMigration?: boolean;
    businessSelectionMigration?: boolean;
    businessSelectionTextMigration?: boolean;
    businessTextSelectionMigration?: boolean;
    businessRelationMigration?: boolean;
    reviewedFieldAlias?: string;
    reviewedColumnBatch?: ReviewedColumnChange[];
    reviewedFieldAddition?: boolean;
    reviewedFieldArchives?: FieldLifecycleTarget[];
    reviewedTableFields?: string[];
    reviewedTableLinks?: FieldLifecycleTarget[];
    expectedLifecycle?: {
      fingerprint: string;
      retained: number;
      writable?: boolean;
      fields?: number;
      retainedLinked?: number;
    };
  },
) {
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const { profileId, revision, change } = input;
  const businessMigration = options?.businessMigration === true;
  const currencyMigration = options?.businessCurrencyMigration === true;
  const calendarMigration = options?.businessCalendarMigration === true;
  const selectionMigration = options?.businessSelectionMigration === true;
  const selectionTextMigration =
    options?.businessSelectionTextMigration === true;
  const textSelectionMigration =
    options?.businessTextSelectionMigration === true;
  const relationMigration = options?.businessRelationMigration === true;
  const reviewedAlias = options?.reviewedFieldAlias;
  const columnBatch = options?.reviewedColumnBatch;
  const mixedColumnChange =
    columnBatch &&
    ((change.action === 'schema' && options?.reviewedFieldAddition) ||
      (change.action === 'fieldLifecycle' &&
        change.state === 'archived' &&
        !input.lifecycleReview));
  const batchAliases = new Set(
    columnBatch?.flatMap(({ change, alias }) =>
      alias === undefined ? [] : [change.field],
    ),
  );
  const fieldArchives = options?.reviewedFieldArchives;
  const tableFields = options?.reviewedTableFields;
  const tableLinks = options?.reviewedTableLinks ?? [];
  const specialMigrations = [
    currencyMigration,
    calendarMigration,
    selectionMigration,
    selectionTextMigration,
    textSelectionMigration,
    relationMigration,
  ].filter(Boolean).length;
  if (
    specialMigrations > 1 ||
    (columnBatch &&
      (businessMigration ||
        reviewedAlias !== undefined ||
        columnBatch.length < (mixedColumnChange ? 1 : 2) ||
        columnBatch.length > 32 ||
        (!mixedColumnChange &&
          (change.action !== 'reviseColumn' ||
            !isDeepStrictEqual(columnBatch[0].change, change))) ||
        new Set(columnBatch.map(({ change }) => change.field)).size !==
          columnBatch.length ||
        columnBatch.some(
          ({ change, alias }) =>
            change.newType !== undefined ||
            (alias !== undefined && !label.safeParse(alias).success),
        ))) ||
    (tableLinks.length > 0 && !tableFields) ||
    (tableFields &&
      (change.action !== 'archiveTable' ||
        fieldArchives ||
        !tableFields.length ||
        tableFields.length + tableLinks.length > 32 ||
        tableLinks.some(({ tableId }) => tableId === change.table) ||
        new Set([...tableFields, ...tableLinks.map(({ fieldId }) => fieldId)])
          .size !==
          tableFields.length + tableLinks.length ||
        input.lifecycleReview !== undefined)) ||
    (fieldArchives &&
      (change.action !== 'fieldLifecycle' ||
        change.state !== 'archived' ||
        fieldArchives[0]?.fieldId !== change.field ||
        fieldArchives[0]?.tableId !== change.table ||
        fieldArchives.length < 2 ||
        fieldArchives.length > 32 ||
        new Set(fieldArchives.map(({ fieldId }) => fieldId)).size !==
          fieldArchives.length ||
        input.lifecycleReview !== undefined)) ||
    (options?.reviewedFieldAddition && change.action !== 'schema') ||
    (reviewedAlias !== undefined &&
      (businessMigration ||
        change.action !== 'reviseColumn' ||
        !label.safeParse(reviewedAlias).success)) ||
    (specialMigrations > 0 &&
      (!businessMigration || change.action !== 'reviseColumn'))
  )
    throw new CrmError('invalidInput');
  if (
    !businessMigration &&
    change.action === 'reviseColumn' &&
    change.newType === 'Ja / Nein'
  )
    throw new CrmError('invalidInput');
  if (
    (businessMigration && change.action !== 'reviseColumn') ||
    (options?.previewColumn &&
      !mixedColumnChange &&
      change.action !== 'reviseColumn' &&
      change.action !== 'fieldAlias' &&
      change.action !== 'fieldLifecycle' &&
      change.action !== 'archiveTable' &&
      change.action !== 'restoreTable')
  )
    throw new CrmError('invalidInput');
  const isLifecycle =
    change.action === 'fieldLifecycle' ||
    change.action === 'archiveTable' ||
    change.action === 'restoreTable';
  const scopedWrite =
    isLifecycle ||
    reviewedAlias !== undefined ||
    options?.reviewedFieldAddition ||
    !!columnBatch;
  const originalGrant = scopedWrite
    ? ((await tableGrant(db, actor, profileId))?.value ?? null)
    : undefined;
  const current = await readProfile(db, actor, profileId);
  if (current.revision !== revision) throw new CrmError('conflict', 409);
  if (
    scopedWrite &&
    originalGrant !== ((await tableGrant(db, actor, profileId))?.value ?? null)
  )
    throw new CrmError('forbidden', 403);
  const data = current.model;
  const priorInputs = tableInputs(data.tables);
  const originalBusinessTables = options?.protectBusinessRecords
    ? data.tables
        .filter(({ kind }) => kind === 'Eigene Tabelle')
        .map(({ id, fields }) => ({
          id,
          fieldIds: fields
            .filter(({ archived }) => !archived)
            .map(({ id }) => id),
        }))
    : [];
  const previous = new Map(
    [...data.tables, ...(data.archivedTables ?? [])].flatMap((t) =>
      t.fields.map((f) => [f.id, structuredClone(f)] as const),
    ),
  );
  let lifecycle:
    | Awaited<
        ReturnType<typeof reviseFieldLifecycle | typeof reviseTableLifecycle>
      >
    | undefined;
  let confirmedGrant: string | undefined;
  let formulaHistory:
    { stream: string; previous: z.infer<typeof priorFormula> } | undefined;
  if (change.action === 'fieldLifecycle') {
    lifecycle = await reviseFieldLifecycle(
      db,
      actor,
      profileId,
      current,
      change,
      fieldArchives ?? [{ tableId: change.table, fieldId: change.field }],
    );
    data.tables = lifecycle.tables;
  } else if (
    change.action === 'archiveTable' ||
    change.action === 'restoreTable'
  ) {
    let archivedFields;
    if (tableFields) {
      const { table, active } = lifecycleTable(actor, current, change.table);
      if (
        !active ||
        table.fields.length !== tableFields.length ||
        table.fields.some(
          ({ id, archived }) => archived || !tableFields.includes(id),
        )
      )
        throw new CrmError('conflict', 409);
      for (const { tableId, fieldId } of tableLinks) {
        const { column } = lifecycleField(actor, current, tableId, fieldId);
        if (
          column.type !== 'Beziehung' ||
          column.options?.relationTableId !== change.table
        )
          throw new CrmError('conflict', 409);
      }
      archivedFields = await reviseFieldLifecycle(
        db,
        actor,
        profileId,
        current,
        {
          action: 'fieldLifecycle',
          table: change.table,
          field: tableFields[0],
          state: 'archived',
          confirm: true,
        },
        [
          ...tableFields.map((fieldId) => ({ tableId: change.table, fieldId })),
          ...tableLinks,
        ],
        true,
      );
      data.tables = archivedFields.tables;
    }
    const revised = await reviseTableLifecycle(
      db,
      actor,
      profileId,
      current,
      change,
      [...(tableFields ?? []), ...tableLinks.map(({ fieldId }) => fieldId)],
    );
    lifecycle = archivedFields
      ? {
          ...revised,
          retainedLinked: archivedFields.retainedLinked,
          entries: [...archivedFields.entries, ...revised.entries],
          fingerprint: createHash('sha256')
            .update(
              JSON.stringify([archivedFields.fingerprint, revised.fingerprint]),
            )
            .digest('hex'),
        }
      : revised;
    data.tables = revised.tables;
    data.archivedTables = revised.archivedTables;
    (data.tableRevisions ??= {})[change.table] = revision + 1;
  } else if (change.action === 'fieldAlias') {
    const table = data.tables.find(
      (t) => t.id === change.table && t.kind === 'Eigene Tabelle',
    );
    const f = table?.fields.find((c) => c.id === change.field);
    if (
      !current.canChangeTables ||
      !table ||
      !f ||
      f.protected ||
      !visibleValue(current, data.tables, table, f)
    )
      throw new CrmError('forbidden', 403);
    applyFieldAlias(data, current, table, f, change.label);
  } else if (change.action === 'rules') {
    data.rules = profileRules.parse(change.rules);
  } else if (change.action === 'preview') {
    if (!data.sample || !revision) throw new CrmError('forbidden', 403);
    data.preview = change.preview;
  } else if (change.action === 'schema') {
    if (!revision && change.sample) data.sample = change.sample;
    const permitted = await preservePriceValues(
      current,
      db,
      actor,
      profileId,
      data.tables,
      restoreHiddenValues(current, data.tables, change.tables),
    );
    if (
      !current.canChangeTables &&
      (change.sample ||
        change.purposes ||
        !isDeepStrictEqual(data.tables, permitted))
    )
      throw new CrmError('forbidden', 403);
    const tables = prepareNewFieldBindings(current, data, permitted);
    verifyTableRevision(data, tables);
    reviewNewFields(current, tables, change.purposes);
    await guardFieldArchive(db, actor, profileId, data, tables);
    if (
      tables.length > data.tables.length ||
      tables.some(
        (t) =>
          t.fields.length >
          (data.tables.find((old) => old.id === t.id)?.fields.length ?? 0),
      )
    )
      await guardCapacity(
        db.query(),
        actor.id,
        profileId,
        { ...data, tables },
        { probe: options?.previewColumn },
      );
    data.tables = tables;
  } else if (change.action !== 'confirm') {
    await reviseColumns(columnBatch ?? [{ change, alias: reviewedAlias }]);
  } else {
    const proof = orderProof(profileId, data, current.role);
    if (
      proof?.kind !== 'proposal' ||
      proof.target.rowId !== change.row ||
      proof.target.value !== change.value ||
      proof.target.fieldId !== change.field ||
      proof.original.messageId !== change.message ||
      data.receipts.some((r) => r.message === change.message)
    )
      throw new CrmError('conflict', 409);
    const grant = await orderConfirmationGrant(
      db,
      actor,
      profileId,
      current.role,
    );
    if (!grant) throw new CrmError('forbidden', 403);
    confirmedGrant = grant.value;
    const table = data.tables.find((t) => t.id === proof.target.tableId);
    const scope = {
      tenantId: proof.original.tenantId,
      profileId,
      userId: actor.id,
      relationshipId: proof.relationshipId,
    };
    const identity = {
      ...scope,
      tableId: proof.target.tableId,
      rowId: change.row,
      parents: [proof.orderId],
      revision,
    };
    // The sample's first wish has no previous value. The receipt is the
    // immutable value change, saved with the profile's revision check.
    const patched =
      table &&
      patchRow(
        scope,
        {
          ...identity,
          read: true,
          write: true,
          values: { [change.field]: null },
        },
        table,
        {
          ...identity,
          fieldId: change.field,
          type: 'Datum',
          before: null,
          value: change.value,
        },
      );
    if (!patched) throw new CrmError('conflict', 409);
    data.receipts.push({
      change: {
        tableId: patched.tableId,
        relationshipId: patched.relationshipId,
        orderId: proof.orderId,
        before: null,
        revision: patched.revision,
      },
      id: randomUUID(),
      at: new Date().toISOString(),
      message: change.message,
      row: change.row,
      field: change.field,
      value: change.value,
      original: proof.original.documentId,
      authorization: {
        actorId: actor.id,
        capability: 'crm/settings:manage',
        profileId,
        profileRevision: revision,
        testRole: grant.role,
      },
    });
  }
  if (mixedColumnChange) await reviseColumns(columnBatch);

  async function reviseColumns(
    operations: {
      change:
        | RevisedColumn
        | Extract<
            z.infer<typeof profileChange>['change'],
            { action: 'reviseTable' }
          >;
      alias?: string;
    }[],
  ) {
    const versions = (await listOfficeFlows(db, actor)).filter(
      (v) => v.definition.profileId === profileId,
    );
    for (const { change, alias: reviewedAlias } of operations) {
      const t = data.tables.find((row) => row.id === change.table);
      if (!t) throw new CrmError('conflict', 409);
      if (t.kind !== 'Eigene Tabelle') {
        if (
          change.action === 'reviseColumn' &&
          (change.newType || change.options)
        )
          fieldConflict(
            change.field,
            'The underlying table has no verified profile-owned conversion path.',
          );
        throw new CrmError('conflict', 409);
      }
      if (unsafe(change.name)) throw new CrmError('conflict', 409);
      if (change.action === 'reviseTable') {
        if (!current.canChangeTables) throw new CrmError('forbidden', 403);
        if (t.name !== change.name) {
          if (
            ['Unternehmen', 'Kontakte', 'Verkaufschancen'].includes(t.name) ||
            ['Unternehmen', 'Kontakte', 'Verkaufschancen'].includes(change.name)
          )
            throw new CrmError('conflict', 409);
          if (
            versions.some((v) => tableUse(v.definition, data.tables, t, 'name'))
          )
            fieldConflict(
              t.id,
              'A saved flow revision uses the table name as its binding.',
            );
          for (const other of data.tables)
            for (const f of other.fields)
              if (
                f.type === 'Beziehung' &&
                f.options &&
                (f.options.relationTableId
                  ? f.options.relationTableId === t.id
                  : f.options.relation === t.name)
              )
                f.options.relation = change.name;
          t.name = change.name;
        }
        t.restricted = change.restricted;
      } else {
        const f = t.fields.find((f) => f.id === change.field);
        if (
          !f ||
          f.archived ||
          f.protected ||
          systemField(f.name) ||
          systemField(change.name) ||
          data.receipts.some((r) => r.field === f.id) ||
          (f.options && !change.options)
        )
          throw new CrmError('conflict', 409);
        if (
          (isCaseFinanceBinding(f.options?.fieldEN) ||
            isCaseFinanceBinding(change.options?.fieldEN)) &&
          !(await archiveAccess(db, actor, profileId))?.prices
        )
          throw new CrmError('forbidden', 403);
        let options = change.options;
        if (f.options && !visibleValue(current, data.tables, t, f)) {
          if (!options || carriesValue(options))
            throw new CrmError('forbidden', 403);
          options = valueOptions(options, f.options);
        }
        if (
          !selectionMigration &&
          !selectionTextMigration &&
          !textSelectionMigration
        )
          options = prepareSelectionChange(
            f.id,
            selectionType(f.type) ? f.options : undefined,
            options,
          );
        if (
          !current.canChangeTables &&
          ((change.newType && change.newType !== f.type) ||
            !isDeepStrictEqual(f.options, options))
        )
          throw new CrmError('forbidden', 403);
        if (f.options?.relationTableId && !options?.relationTableId)
          fieldConflict(
            f.id,
            'A stable relationship target cannot be removed.',
          );
        const relationTarget =
          options?.relationTableId &&
          data.tables.find(({ id }) => id === options.relationTableId);
        if (
          options?.relationTableId &&
          options.relationTableId !== f.options?.relationTableId &&
          (!current.canReadTables ||
            !relationTarget ||
            !readableChain(relationTarget, data.tables, current.role))
        )
          throw new CrmError('forbidden', 403);
        if (f.options?.formula && !options?.formula)
          throw new CrmError('conflict', 409);
        if (
          options?.formula &&
          !isDeepStrictEqual(f.options?.formula, options.formula)
        ) {
          if (!visibleValue(current, data.tables, t, f))
            throw new CrmError('forbidden', 403);
          checkFormulaAccess(current, data.tables, t, options.formula);
          await requireNativeFormulaAccess(
            db,
            actor,
            profileId,
            nativeDependencies(
              t.fields.map((candidate) =>
                candidate.id === f.id ? { ...candidate, options } : candidate,
              ),
              [f.id],
            ),
          );
        }
        const nextType = change.newType ?? f.type;
        const changingType = nextType !== f.type;
        const optionsChanged = !isDeepStrictEqual(
          profileFieldSemantics(options),
          profileFieldSemantics(f.options),
        );
        if (
          f.options?.measure?.original !== options?.measure?.original &&
          (f.options?.initial.trim() ||
            f.options?.recordValue.trim() ||
            f.options?.measure)
        )
          fieldConflict(
            f.id,
            'Changing an original unit requires a separate data migration.',
          );
        const changingName = change.name !== f.name;
        if (columnBatch) {
          if (
            !current.canChangeTables ||
            !visibleValue(current, data.tables, t, f)
          )
            throw new CrmError('forbidden', 403);
          if (
            !previous.has(f.id) ||
            changingName ||
            changingType ||
            !f.options ||
            !options ||
            /^case\./iu.test(f.options.fieldEN) ||
            /^case\./iu.test(options.fieldEN) ||
            !isDeepStrictEqual(
              comparablePresentationSettings(f.options),
              comparablePresentationSettings(options),
            )
          )
            fieldConflict(
              f.id,
              'The reviewed batch may only change compatible field presentation and defaults.',
            );
        }
        if (
          currencyMigration &&
          (f.type !== 'Währung' ||
            changingType ||
            changingName ||
            !f.options ||
            !options ||
            !f.write ||
            !visibleValue(current, data.tables, t, f) ||
            f.options.fieldEN.toLowerCase().startsWith('case.') ||
            f.options.currency === options.currency ||
            Boolean(f.options.initial.trim()) !==
              Boolean(options.initial.trim()) ||
            Boolean(f.options.recordValue.trim()) !==
              Boolean(options.recordValue.trim()) ||
            !isDeepStrictEqual(
              comparableCurrencySettings(f.options),
              comparableCurrencySettings(options),
            ) ||
            !validOptions(f) ||
            !validOptions({ ...f, options }))
        )
          fieldConflict(
            f.id,
            'The reviewed currency change may only replace currency and its confirmed values.',
          );
        if (
          calendarMigration &&
          (!changingType ||
            ![f.type, nextType].every(
              (type) => type === 'Datum' || type === 'Datum und Uhrzeit',
            ) ||
            changingName ||
            !f.write ||
            !visibleValue(current, data.tables, t, f) ||
            f.options?.fieldEN.toLowerCase().startsWith('case.') ||
            Boolean(f.options?.initial.trim()) !==
              Boolean(options?.initial.trim()) ||
            Boolean(f.options?.recordValue.trim()) !==
              Boolean(options?.recordValue.trim()) ||
            !isDeepStrictEqual(
              comparableCalendarSettings(f.options),
              comparableCalendarSettings(options),
            ) ||
            !validOptions(f) ||
            !validOptions({ ...f, type: nextType, options }))
        )
          fieldConflict(
            f.id,
            'The reviewed calendar change may only replace the date type and its confirmed values.',
          );
        if (
          selectionMigration &&
          (changingName ||
            changingType ||
            !f.write ||
            !visibleValue(current, data.tables, t, f) ||
            f.options?.fieldEN.toLowerCase().startsWith('case.') ||
            !preservesLegacySelection(f, options))
        )
          fieldConflict(
            f.id,
            'The reviewed selection migration must preserve its names and stored defaults.',
          );
        if (
          (selectionTextMigration || textSelectionMigration) &&
          (changingName ||
            !f.write ||
            !visibleValue(current, data.tables, t, f) ||
            f.options?.fieldEN.toLowerCase().startsWith('case.') ||
            !preservesSelectionText(
              f,
              nextType,
              options,
              textSelectionMigration,
            ))
        )
          fieldConflict(
            f.id,
            'The reviewed text migration must preserve its names and stored defaults.',
          );
        if (
          relationMigration &&
          (f.type !== 'Beziehung' ||
            changingType ||
            changingName ||
            !f.write ||
            !visibleValue(current, data.tables, t, f) ||
            f.options?.fieldEN.toLowerCase().startsWith('case.') ||
            !preservesRelationDefaults(f.options, options))
        )
          fieldConflict(
            f.id,
            'The reviewed relationship migration must preserve its names and default value scope.',
          );
        if (reviewedAlias !== undefined) {
          if (
            !current.canChangeTables ||
            !visibleValue(current, data.tables, t, f)
          )
            throw new CrmError('forbidden', 403);
          if (changingName || changingType || !f.options || !options)
            throw new CrmError('conflict', 409);
          applyFieldAlias(data, current, t, f, reviewedAlias);
        }
        const semanticEdit = changingType || optionsChanged;
        const activeDependency = versions.some((v) => {
          const use = fieldUse(v.definition, profileId, t, f);
          if (!v.active) return changingName && use === 'name';
          if (use === 'name') return changingName || semanticEdit;
          return (
            semanticEdit &&
            (blocksFieldEdit(use, changingType, optionsChanged) ||
              tableUse(v.definition, data.tables, t, 'indirect'))
          );
        });
        if (activeDependency)
          fieldConflict(f.id, 'A saved flow revision depends on the field.');
        if (semanticEdit) {
          if (
            linkedFields(
              [...data.tables, ...(data.archivedTables ?? [])],
              t,
              f.id,
            ).length
          )
            fieldConflict(
              f.id,
              'The field participates in a key or relationship.',
            );
          const impact = typeImpact(
            data.tables,
            t,
            f,
            nextType,
            optionsChanged,
          );
          // The reviewed business path independently checks exact row and
          // profile values. The general column editor keeps its own safeguards.
          const preservesBusinessValues =
            businessMigration &&
            !optionsChanged &&
            canMigrateBusinessType(
              f.type,
              nextType,
              Boolean(f.options?.measure),
              true,
            ) &&
            validOptions(f) &&
            validOptions({ type: nextType, options: f.options });
          if (
            impact.blocked &&
            !preservesBusinessValues &&
            !calendarMigration &&
            !selectionTextMigration &&
            !textSelectionMigration
          )
            fieldConflict(
              f.id,
              'The type change would alter stored values or their binding.',
            );
          if (changingType && f.options?.fieldEN.startsWith('case.'))
            fieldConflict(f.id, 'The field is read by the case projection.');
          const old = f.options;
          const proposed = options;
          if (!changingType && old && proposed) {
            const populated = Boolean(
              old.initial.trim() || old.recordValue.trim(),
            );
            if (
              (populated &&
                ((f.type === 'Währung' &&
                  !currencyMigration &&
                  old.currency !== proposed.currency) ||
                  (f.type === 'Beziehung' &&
                    !relationMigration &&
                    (old.relationTableId
                      ? old.relationTableId !== proposed.relationTableId
                      : old.relation !== proposed.relation)))) ||
              (!old.selection &&
                (old.choices !== proposed.choices ||
                  old.mandatory !== proposed.mandatory ||
                  old.legacy !== proposed.legacy) &&
                !validOptions({
                  ...f,
                  options: {
                    ...proposed,
                    initial: old.initial,
                    recordValue: old.recordValue,
                  },
                }))
            )
              fieldConflict(
                f.id,
                'Existing profile values do not satisfy the proposed options.',
              );
          }
          await guardEvidence(db, actor, profileId, [
            { tableId: t.id, fieldId: f.id, from: f.type, to: nextType },
          ]);
        }
        if (
          f.options?.formula &&
          options?.formula &&
          !isDeepStrictEqual(f.options.formula, options.formula)
        ) {
          formulaHistory = {
            stream: formulaStream(actor.id, profileId, t.id, f.id),
            previous: {
              revision: data.fieldRevisions?.[f.id]?.type ?? 0,
              rule: f.options.formula,
            },
          };
        }
        f.type = nextType;
        f.name = change.name;
        f.options = options;
      }
    }
    if (!validStoredStructure.safeParse(data.tables).success)
      throw new CrmError('conflict', 409);
  }

  for (const oldTable of lifecycle ? [] : originalBusinessTables) {
    const currentTable = data.tables.find(
      ({ id, kind }) => id === oldTable.id && kind === 'Eigene Tabelle',
    );
    const structuralChange =
      !currentTable ||
      oldTable.fieldIds.some(
        (id) =>
          !isDeepStrictEqual(
            businessStorageSemantics(previous.get(id)),
            businessStorageSemantics(
              currentTable.fields.find((field) => field.id === id),
            ),
          ),
      ) ||
      currentTable.fields.some(
        (field) =>
          !field.archived &&
          field.options?.mandatory &&
          !oldTable.fieldIds.includes(field.id),
      );
    if (
      structuralChange &&
      (await db
        .query()
        .selectFrom('officeBusinessRecords')
        .select('id')
        .where('ownerId', '=', actor.id)
        .where('profileId', '=', profileId)
        .where('tableId', '=', oldTable.id)
        .executeTakeFirst())
    )
      throw new CrmError(
        'conflict',
        409,
        undefined,
        'Existing business records require a confirmed schema change.',
      );
  }
  for (const [id, inputs] of tableInputs(data.tables)) {
    if (!isDeepStrictEqual(priorInputs.get(id), inputs))
      (data.tableRevisions ??= {})[id] = revision + 1;
  }
  // Combined table archival moves fields out of the active set in this same revision.
  const justArchived =
    tableFields && change.action === 'archiveTable'
      ? (data.archivedTables ?? []).filter(({ id }) => id === change.table)
      : [];
  // Revision zero marks pre-existing fields with unknown change dates.
  for (const table of [...data.tables, ...justArchived])
    for (const f of table.fields) {
      const old = previous.get(f.id);
      const stamps = ((data.fieldRevisions ??= {})[f.id] ??= {
        display: 0,
        type: 0,
        value: 0,
      });
      if (
        !old ||
        old.name !== f.name ||
        ((change.action === 'fieldAlias' ||
          (change.action === 'reviseColumn' && reviewedAlias !== undefined)) &&
          change.field === f.id) ||
        batchAliases.has(f.id) ||
        !isDeepStrictEqual(old.options?.measure, f.options?.measure) ||
        !isDeepStrictEqual(
          old.options?.selection?.items,
          f.options?.selection?.items,
        ) ||
        old.options?.relation !== f.options?.relation
      )
        stamps.display = revision + 1;
      if (
        !old ||
        old.type !== f.type ||
        Boolean(old.archived) !== Boolean(f.archived) ||
        old.options?.relationTableId !== f.options?.relationTableId ||
        !isDeepStrictEqual(old.options?.formula, f.options?.formula)
      )
        stamps.type = revision + 1;
      if (
        !old ||
        (old.options?.selection && f.options?.selection
          ? !isDeepStrictEqual(
              old.options.selection.recordIds,
              f.options.selection.recordIds,
            ) ||
            !isDeepStrictEqual(
              old.options.selection.initialIds,
              f.options.selection.initialIds,
            )
          : old.options?.recordValue !== f.options?.recordValue ||
            old.options?.initial !== f.options?.initial)
      )
        stamps.value = revision + 1;
    }
  const lifecycleView = lifecycle && {
    retained: lifecycle.retained,
    retainedLinked: lifecycle.retainedLinked,
    writable: lifecycle.write,
    mandatory: lifecycle.mandatory,
    fields: lifecycle.fields,
    fingerprint: createHmac('sha256', lifecycleReviewKey)
      .update(
        JSON.stringify([
          lifecycle.fingerprint,
          originalGrant,
          lifecycle.mandatory,
          lifecycle.fields,
        ]),
      )
      .digest('hex'),
  };
  const expectedLifecycle = options?.expectedLifecycle;
  if (
    expectedLifecycle &&
    (!lifecycleView ||
      expectedLifecycle.fingerprint !== lifecycleView.fingerprint ||
      expectedLifecycle.retained !== lifecycleView.retained ||
      (expectedLifecycle.retainedLinked !== undefined &&
        expectedLifecycle.retainedLinked !== lifecycleView.retainedLinked) ||
      (expectedLifecycle.writable !== undefined &&
        expectedLifecycle.writable !== lifecycleView.writable) ||
      (expectedLifecycle.fields !== undefined &&
        expectedLifecycle.fields !== lifecycleView.fields))
  )
    throw new CrmError('conflict', 409);
  if (input.lifecycleReview) {
    const target = lifecyclePreviewInput.safeParse({
      profileId,
      revision,
      change,
    });
    if (
      !target.success ||
      !lifecycleView ||
      input.lifecycleReview !==
        signLifecycleReview(
          actor,
          target.data,
          lifecycleView.fingerprint,
          lifecycleView.writable,
        )
    )
      throw new CrmError('conflict', 409);
  }
  if (options?.previewColumn)
    return {
      profileId,
      revision: revision + 1,
      model: data,
      formulaHistory,
      lifecycle: lifecycleView,
    };
  const next = { revision: revision + 1, model: JSON.stringify(data) };
  if (!revision) {
    try {
      await db
        .query()
        .insertInto('officeProfileData')
        .values({ ...next, profileId, ownerId: actor.id })
        .execute();
    } catch (e) {
      if ((await readProfile(db, actor, profileId)).revision)
        throw new CrmError('conflict', 409);
      throw e;
    }
  } else {
    const update = db
      .query()
      .updateTable('officeProfileData')
      .set(next)
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', profileId)
      .where('revision', '=', revision);
    const grantValue = scopedWrite ? originalGrant : confirmedGrant;
    const result = await (
      grantValue === undefined
        ? update
        : update.where((eb) => {
            const preference = eb
              .selectFrom('userPreferences')
              .select('id')
              .where('userId', '=', actor.id)
              .where('key', '=', profileRightsKey(profileId));
            return grantValue === null
              ? eb.not(eb.exists(preference))
              : eb.exists(preference.where('value', '=', grantValue));
          })
    ).execute();
    if (!result.updatedCount) {
      if (
        (scopedWrite &&
          grantValue !==
            ((await tableGrant(db, actor, profileId))?.value ?? null)) ||
        (confirmedGrant !== undefined &&
          !(await orderConfirmationGrant(db, actor, profileId, current.role)))
      )
        throw new CrmError('forbidden', 403);
      throw new CrmError('conflict', 409);
    }
  }
  if (lifecycle) {
    const query = db.query();
    if (lifecycle.binding) {
      const binding = await query
        .updateTable('officeProfileBindings')
        .set({
          revision: next.revision,
          config: JSON.stringify(lifecycle.binding),
        })
        .where('id', '=', profileId)
        .where('ownerId', '=', actor.id)
        .execute();
      if (!binding.updatedCount) throw new CrmError('conflict', 409);
    }
    for (const { stream, kind, entry } of lifecycle.entries)
      await appendLedger(query, stream, next.revision, kind, entry);
  }
  return {
    profileId,
    revision: next.revision,
    model: data,
    formulaHistory,
    lifecycle: lifecycleView,
  };
}

export async function previewProfileLifecycle(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: z.infer<typeof lifecyclePreviewInput>,
): Promise<z.infer<typeof lifecyclePreviewView>> {
  const grant = await grantSnapshot(db.query(), actor.id);
  const preference =
    (await tableGrant(db, actor, input.profileId))?.value ?? null;
  async function authorizeReview() {
    const current = await readProfile(db, actor, input.profileId);
    if (
      !current.canReadTables ||
      !current.canChangeTables ||
      grant !== (await grantSnapshot(db.query(), actor.id)) ||
      preference !==
        ((await tableGrant(db, actor, input.profileId))?.value ?? null)
    )
      throw new CrmError('forbidden', 403);
    return current;
  }
  const changed = await updateProfile(db, actor, input, {
    previewColumn: true,
    protectBusinessRecords: true,
  }).catch(async (error: unknown) => {
    if (error instanceof ProfileLifecycleConflict) await authorizeReview();
    throw error;
  });
  const result = changed.lifecycle;
  const current = await authorizeReview();
  if (!result || current.revision !== input.revision)
    throw new CrmError('conflict', 409);
  const target = input.change;
  if (target.action === 'fieldLifecycle')
    lifecycleField(actor, current, target.table, target.field);
  else lifecycleTable(actor, current, target.table);
  return {
    ...input,
    proof: signLifecycleReview(
      actor,
      input,
      result.fingerprint,
      result.writable,
    ),
    retained: result.retained,
    writable: result.writable,
    ...(result.mandatory !== undefined && { mandatory: result.mandatory }),
    ...(result.fields !== undefined && { fields: result.fields }),
  };
}

// Store only a revision locator. A replay must never return the original
// unmasked prices or an older model after the profile has moved on.
export async function submitProfile(
  service: CrmService,
  actor: Actor,
  input: z.infer<typeof profileChange>,
  key: string,
  onReplay: () => void,
) {
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const db = service.database;
  const grants = await grantSnapshot(db.query(), actor.id);
  const authorize = async () => {
    await requireCapability(actor, 'manage', 'settings');
    const change = input.change;
    if (change.action === 'fieldLifecycle')
      await inspectFieldLifecycle(
        db,
        actor,
        input.profileId,
        change.table,
        change.field,
      );
    if (change.action === 'archiveTable' || change.action === 'restoreTable')
      await inspectTableLifecycle(db, actor, input.profileId, change.table);
  };
  // The private profile never chooses a CRM owner. Do not query the sales
  // directory (which requires lead access) for a settings-only operator.
  const receipt = await service.mutate(
    { ...actor, users: [] },
    async (prepared, query) => {
      if (grants !== (await grantSnapshot(query, actor.id)))
        throw new CrmError('conflict', 409);
      if (
        [
          'schema',
          'fieldAlias',
          'fieldLifecycle',
          'reviseTable',
          'reviseColumn',
          'archiveTable',
          'restoreTable',
        ].includes(input.change.action)
      ) {
        // Acquire the same profile fence as flow activation before reading bindings.
        try {
          await fenceFlow(query, actor.id, 'profile:' + input.profileId);
        } catch (error) {
          if (
            error instanceof Error &&
            isUniqueConstraintViolation(error.cause)
          )
            throw new CrmError('conflict', 409);
          throw error;
        }
      }
      const { profileId, revision, formulaHistory } = await updateProfile(
        { query: () => query },
        prepared,
        input,
        {
          protectBusinessRecords: [
            'schema',
            'reviseColumn',
            'archiveTable',
          ].includes(input.change.action),
        },
      );
      if (formulaHistory)
        await appendLedger(
          query,
          formulaHistory.stream,
          revision,
          'formula',
          formulaHistory.previous,
        );
      return { profileId, revision };
    },
    {
      key,
      operation: 'officeProfile.update',
      input,
      authorize,
      authorizeReplay: authorize,
      onReplay,
    },
  );
  const profile = await readProfile(db, actor, receipt.profileId);
  if (
    input.change.action === 'fieldAlias' &&
    (!profile.canChangeTables || !profile.canReadTables)
  )
    throw new CrmError('forbidden', 403);
  if (profile.revision !== receipt.revision)
    throw new CrmError('conflict', 409);
  const prices =
    (await archiveAccess(db, actor, profile.profileId))?.prices === true;
  if (grants !== (await grantSnapshot(db.query(), actor.id)))
    throw new CrmError('forbidden', 403);
  return {
    profileId: profile.profileId,
    revision: profile.revision,
    model: profileModelForReader(profile.model, prices, profile),
  };
}

// Resolve the relationship on the server from the authorized target of the
// manual operation. Never use a request's customer ID or a display name.
// Re-resolve with expectedStamp in the write transaction before applying.
export async function resolveOfficeProfileRules(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  profileId: string,
  authorizedCustomer: (
    actor: Actor,
    profileId: string,
  ) => Promise<string | null>,
  expectedStamp?: string,
) {
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const profile = await readProfile(db, actor, z.uuid().parse(profileId));
  const customerId = await authorizedCustomer(actor, profileId);
  if (customerId !== null && !customerKey.safeParse(customerId).success)
    throw new CrmError('forbidden', 403);
  const rightsKey = profileRightsKey(profileId);
  const knowledgeKey = 'office.r14.' + profileId + '.knowledge';
  const grants = await db
    .query()
    .selectFrom('userPreferences')
    .select(['key', 'value', 'updatedAt'])
    .where('userId', '=', actor.id)
    .where('key', 'in', [rightsKey, knowledgeKey])
    .orderBy('key', 'asc')
    .execute();
  const rights = grants.find((g) => g.key === rightsKey);
  const lock = grants.find((g) => g.key === knowledgeKey);
  const actions = z
    .object({ 'Aktionen je Profil': z.string() })
    .safeParse(jsonValue(rights?.value)).data?.['Aktionen je Profil'];
  const knowledge = Boolean(
    actions?.split(/,\s*/).includes('Wissen') &&
    (!lock ||
      z
        .object({ blocked: z.literal('no').optional() })
        .safeParse(jsonValue(lock.value)).success),
  );
  const rules = previewRules(
    profile.model.rules ?? [],
    customerId,
    new Date().toISOString().slice(0, 10),
    knowledge,
  );
  const revision = profile.revision;
  const stamp = createHash('sha256')
    .update(
      JSON.stringify([
        actor.id,
        profileId,
        revision,
        customerId,
        grants,
        rules,
      ]),
    )
    .digest('hex');
  if (expectedStamp !== undefined && stamp !== expectedStamp)
    throw new CrmError('conflict', 409);
  return { profileId, revision, customerId, stamp, rules };
}
