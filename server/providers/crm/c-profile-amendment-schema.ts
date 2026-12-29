import {
  mixedFieldReview,
  mixedFieldUndoReview,
  previewMixedUndo,
  projectMixedUndo,
  saveMixedFields,
  saveMixedUndo,
} from './c-profile-amendment-mixed.js';
import {
  previewUndoTableCreation,
  projectUndoTableCreation,
  recordTableCreation,
  saveUndoTableCreation,
  undoTableCreationReview,
} from './c-profile-amendment-table.js';
import {
  previewUndoAcrossTables,
  previewUndoFieldBatch,
  projectUndoFieldBatch,
  recordProfileFieldBatch,
  saveUndoFieldBatch,
  undoAcrossTablesReview,
  undoFieldBatchReview,
} from './c-profile-amendment-batch.js';
import {
  type RequestedBatchField,
  fieldOptionsReview,
  fieldSettingsBatchReview,
  planFieldSettingsBatch,
  planFieldOptions,
  requestedFieldOptions,
  reviseReviewedFieldAlias,
  saveFieldOptions,
  saveFieldSettingsBatch,
  writableProfileField,
} from './c-profile-amendment-options.js';
import { z } from 'zod';
import { businessMigrationTypes } from '../../../shared/office-business-types.js';
import {
  fieldDisplayName,
  matchesFieldName,
  newProfileField,
  saveNewProfileFields,
  writableProfileArea,
  writableProfileSchema,
} from './c-profile-amendment-field.js';
import { fenceBusinessProfile } from './office-business-records.js';
import { setLifecycleLabel } from './office-profile-lifecycle.js';
import { columnInput, fieldType } from './c-profile-columns.js';
import { conflict, deny, type Context, type profile } from './c-profile.js';
import {
  applyBusinessSchema,
  type businessSchemaInput,
  readRelationOptions,
  requireBusinessSchemaAccess,
  reviseBusinessSchema,
} from './office-business-schema.js';
import {
  inspectFieldLifecycle,
  inspectTableLifecycle,
  type profileModel,
  updateProfile,
} from './office-profile.js';
import { CrmError } from './schema.js';

const migrationType = z.enum(businessMigrationTypes);
const name = z.string().trim().min(1).max(140);
const target = z.strictObject({ id: z.uuid(), name });
const profileField = z.strictObject({ table: name, field: name });
const lifecycleState = z.enum(['archived', 'active']);
const requestedAddition = z.strictObject({
  field: name,
  add: fieldType,
  settings: columnInput.optional(),
});
const fieldBatch = z.array(requestedAddition).min(2).max(32);
const reviewedAddition = z.strictObject({
  field: name,
  fieldId: z.uuid(),
  addition: newProfileField,
});
export const requestedSchemaChange = z.union([
  z.strictObject({ table: name, tableLifecycle: lifecycleState }),
  profileField.extend({ type: migrationType }),
  profileField.extend({ lifecycle: lifecycleState }),
  profileField.extend({ alias: name.max(64) }),
  profileField.extend({ edit: requestedFieldOptions }),
  z.strictObject({
    editFields: z
      .array(profileField.extend({ edit: requestedFieldOptions }))
      .min(2)
      .max(32),
  }),
  z.strictObject({ undoFieldSettingsBatch: z.literal(true) }),
  z.strictObject({
    mixedFields: z.strictObject({
      additions: z
        .array(requestedAddition.extend({ table: name }))
        .min(1)
        .max(31),
      edits: z
        .array(profileField.extend({ edit: requestedFieldOptions }))
        .min(1)
        .max(31),
    }),
  }),
  z.strictObject({ undoMixedFields: z.literal(true) }),
  profileField.extend({ restoreOptions: z.literal(true) }),
  requestedAddition.extend({ table: name }),
  z.strictObject({ table: name, addFields: fieldBatch }),
  z.strictObject({
    table: name.max(64),
    createTable: z.array(requestedAddition).min(1).max(32),
    linkFrom: z.array(profileField).min(1).max(31).optional(),
  }),
  z.strictObject({ table: name.max(64), undoTableCreation: z.literal(true) }),
  z.strictObject({
    addAcrossTables: z
      .array(requestedAddition.extend({ table: name }))
      .min(2)
      .max(32),
  }),
  z.strictObject({ undoAcrossTables: z.literal(true) }),
  z.strictObject({ table: name, undoFieldBatch: z.literal(true) }),
  profileField.extend({
    target: name,
    mapping: z.array(z.strictObject({ from: name, to: name })).max(24),
  }),
]);
const baseReview = profileField.extend({
  tableId: z.uuid(),
  fieldId: z.uuid(),
  affected: z.int().nonnegative(),
  proof: z.string().regex(/^[0-9a-f]{64}$/u),
});
const relationReview = z.strictObject({
  from: target,
  to: target,
  mapping: z.array(z.strictObject({ from: target, to: target })).max(24),
});
export const schemaAmendmentReview = z.union([
  z.strictObject({ fieldSettingsBatch: fieldSettingsBatchReview }),
  z.strictObject({ mixedFields: mixedFieldReview }),
  z.strictObject({ undoMixedFields: mixedFieldUndoReview }),
  z.strictObject({
    table: name.max(64),
    tableId: z.uuid(),
    tableCreation: z.array(reviewedAddition).min(1).max(32),
    linkedFields: z
      .array(reviewedAddition.extend({ table: name, tableId: z.uuid() }))
      .min(1)
      .max(31)
      .optional(),
  }),
  z.strictObject({
    table: name.max(64),
    tableId: z.uuid(),
    undoTableCreation: undoTableCreationReview,
  }),
  z.strictObject({
    table: name,
    tableId: z.uuid(),
    additions: z.array(reviewedAddition).min(2).max(32),
  }),
  z.strictObject({
    table: name,
    tableId: z.uuid(),
    undoFieldBatch: undoFieldBatchReview,
  }),
  z.strictObject({
    crossTableAdditions: z
      .array(reviewedAddition.extend({ table: name, tableId: z.uuid() }))
      .min(2)
      .max(32),
  }),
  z.strictObject({ undoAcrossTables: undoAcrossTablesReview }),
  z.strictObject({
    table: name,
    tableId: z.uuid(),
    tableLifecycle: z.strictObject({
      state: lifecycleState,
      retained: z.int().nonnegative(),
      fields: z.int().nonnegative(),
      fingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
    }),
  }),
  baseReview.extend({ from: migrationType, to: migrationType }),
  baseReview.extend({ relation: relationReview }),
  baseReview.omit({ proof: true, affected: true }).extend({
    lifecycle: z.strictObject({
      state: z.enum(['archived', 'active']),
      retained: z.int().nonnegative(),
      writable: z.boolean(),
      mandatory: z.boolean().optional(),
      fingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
    }),
  }),
  baseReview.omit({ proof: true, affected: true }).extend({
    aliasChange: z.strictObject({ to: name.max(64) }),
  }),
  baseReview.omit({ proof: true, affected: true }).extend({
    settingsChange: fieldOptionsReview,
  }),
  baseReview.omit({ proof: true, affected: true }).extend({
    addition: newProfileField,
  }),
]);

type Profile = z.infer<typeof profile>;
type Confirmed = z.infer<typeof schemaAmendmentReview>;
type StructuralLifecycle = Extract<
  Confirmed,
  | { lifecycle: unknown }
  | { tableLifecycle: unknown }
  | { undoFieldBatch: unknown }
  | { undoAcrossTables: unknown }
  | { undoMixedFields: unknown }
  | { undoTableCreation: unknown }
>;

export function projectSchemaLifecycle(
  current: Profile,
  review: StructuralLifecycle,
) {
  if ('undoFieldBatch' in review)
    return projectUndoFieldBatch(current, review.undoFieldBatch);
  if ('undoAcrossTables' in review)
    return projectUndoFieldBatch(current, review.undoAcrossTables);
  if ('undoMixedFields' in review)
    return projectMixedUndo(current, review.undoMixedFields);
  if ('undoTableCreation' in review)
    return projectUndoTableCreation(current, review, review.undoTableCreation);
  const target =
    'tableLifecycle' in review
      ? {
          id: review.tableId,
          kind: 'area' as const,
          state: review.tableLifecycle.state,
        }
      : {
          id: review.fieldId,
          kind: 'field' as const,
          state: review.lifecycle.state,
        };
  return {
    ...current,
    labels: setLifecycleLabel(
      current.labels,
      target.id,
      target.kind,
      target.state === 'active',
    ),
  };
}

const normalize = (value: string) =>
  value.normalize('NFKC').trim().toLowerCase();
function unique<T extends { name: string }>(candidates: T[], name: string) {
  const matches = candidates.filter(
    (candidate) => normalize(candidate.name) === normalize(name),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

type Preview = Extract<
  z.infer<typeof businessSchemaInput>,
  { action: 'preview' }
>;
type SchemaScope = Omit<Preview, 'action' | 'change' | 'page'>;

async function resolveRelation(
  ctx: Context,
  model: z.infer<typeof profileModel>,
  scope: SchemaScope,
  fromId: string | undefined,
  request: Extract<z.infer<typeof requestedSchemaChange>, { target: string }>,
) {
  const from = model.tables.find(({ id }) => id === fromId);
  const to = unique(model.tables, request.target);
  if (!from || !to || from.id === to.id) return;
  const mapping = [];
  if (request.mapping.length) {
    const choices = await readRelationOptions(ctx.service, ctx.actor, {
      ...scope,
      targetTableId: to.id,
    });
    if (choices.sources.length !== request.mapping.length) return;
    for (const pair of request.mapping) {
      const old = unique(choices.sources, pair.from);
      const next = unique(choices.targets, pair.to);
      if (!old || !next) return;
      mapping.push({
        from: { id: old.id, name: old.name },
        to: { id: next.id, name: next.name },
      });
    }
  }
  return {
    from: { id: from.id, name: from.name },
    to: { id: to.id, name: to.name },
    mapping,
  };
}

function changeFor(
  outcome:
    | { to: z.infer<typeof migrationType> }
    | { relation: z.infer<typeof relationReview> },
): Preview['change'] {
  if ('relation' in outcome)
    return {
      kind: 'relation',
      targetTableId: outcome.relation.to.id,
      mapping: outcome.relation.mapping.map(({ from, to }) => ({
        from: from.id,
        to: to.id,
      })),
    };
  return { kind: 'type', type: outcome.to };
}

const batchTypes = fieldType.options
  .slice()
  .sort((a, b) => b.length - a.length)
  .join('|');
const typeAfterName = new RegExp(
  String.raw`^[\s"“”„'’‘»«]*(?:(?:als|as|vom typ|类型为)\s*|[:=]\s*)["“”„'’‘»«]*(${batchTypes})(?![\p{L}\p{N}])`,
  'iu',
);

function relationNamedIn(text: string, relation: string) {
  const connect =
    /^[\s"“”„'’‘»«]*(?:zur|zum|zu|auf|to(?: the)?)\s+(?:(?:neuen|new)\s+)?(?:(?:tabelle|table)\s+)?["“”„'’‘»«]*/iu.exec(
      text,
    );
  if (!connect) return false;
  const target = text.slice(connect[0].length);
  const name = normalize(relation);
  return (
    target.startsWith(name) &&
    /^\s*(?:$|["“”„'’‘»«,.;:!?]|(?:und|sowie|mit|an|and|with)\b)/iu.test(
      target.slice(name.length),
    )
  );
}

function explicitBatchType(
  goal: string,
  field: string,
  type: string,
  table?: string,
  relation?: string,
) {
  const name = normalize(field);
  let start = goal.indexOf(name);
  while (start >= 0) {
    const before = goal[start - 1];
    const after = goal.slice(start + name.length);
    const match = typeAfterName.exec(after);
    if (
      (!before || !/[\p{L}\p{N}]/u.test(before)) &&
      match &&
      normalize(match[1]) === normalize(type)
    ) {
      const tail = after.slice(match[0].length);
      if (!table) return !relation || relationNamedIn(tail, relation);
      const target = tail.replace(
        /^[\s"“”„'’‘»«]*(?:im|in(?: der Tabelle| table)?|在)\s*["“”„'’‘»«]*/iu,
        '',
      );
      const wanted = normalize(table);
      if (
        target.length < tail.length &&
        target.startsWith(wanted) &&
        (relation
          ? relationNamedIn(target.slice(wanted.length), relation)
          : /^\s*($|["“”„'’‘»«,.;:!?]|(?:und|sowie|mit|an|and|with)\b)/iu.test(
              target.slice(wanted.length),
            ))
      )
        return true;
      const prefix = goal.slice(0, start);
      const destination = prefix.lastIndexOf(wanted);
      if (
        destination >= 0 &&
        /(?:^|\s)(?:im|in(?: der Tabelle| table)?|在)\s*["“”„'’‘»«]*$/iu.test(
          prefix.slice(0, destination),
        ) &&
        /^["“”„'’‘»«\s:]+(?:(?:das|the|ein)\s+)?(?:(?:feld|field)\s+)?["“”„'’‘»«\s]*$/iu.test(
          prefix.slice(destination + wanted.length),
        ) &&
        (!relation || relationNamedIn(tail, relation))
      )
        return true;
    }
    start = goal.indexOf(name, start + name.length);
  }
  return false;
}

function explicitTableMention(
  goal: string,
  table: string,
  createsTable: boolean,
) {
  const name = normalize(table);
  for (const match of goal.matchAll(
    /(?:^|[^\p{L}\p{N}])(?:tabelle|table|表)\s*["“”„'’‘»«]*/giu,
  )) {
    const prefix = goal.slice(0, match.index).trimEnd();
    if (
      createsTable &&
      /(?:^|\s)(?:zur|zum|zu|auf|im|in|to(?: the)?)(?:\s+(?:neuen|new))?$/iu.test(
        prefix,
      )
    )
      continue;
    const remainder = goal.slice(match.index + match[0].length);
    if (
      remainder.startsWith(name) &&
      /^\s*(?:$|["“”„'’‘»«,.;:!?]|(?:mit|und|an|zurück|rückgängig|with|and)\b)/iu.test(
        remainder.slice(name.length),
      )
    )
      return true;
  }
  return false;
}

const escapePattern = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function explicitSettingsLocation(
  clause: string,
  field: string,
  table: string,
) {
  const [fieldName, tableName] = [field, table].map((value) =>
    escapePattern(normalize(value)),
  );
  const fieldMention = new RegExp(
    String.raw`(?:^|\s)(?:feld|field|für|for)\s*["“”„'’‘»«]*${fieldName}(?=$|["“”„'’‘»«:.,!?]|\s+(?:den|die|das|der|auf|zu|mit|alias|in|to|with|the)\b)`,
    'iu',
  );
  const tableMention = new RegExp(
    String.raw`(?:^|\s)(?:im|in(?: der Tabelle| table)?|tabelle|table)\s*["“”„'’‘»«]*${tableName}(?=$|["“”„'’‘»«]|\s+(?:das|den|die|für|feld|field|for|the|auf|to)\b|\s*[:.,!?])`,
    'iu',
  );
  return (
    fieldMention.test(clause) &&
    tableMention.test(clause) &&
    /(?:änder|setz|stell|wechsel|update|change|修改|设为)/iu.test(clause) &&
    !/(?:nicht|never|do not|不要)\s+(?:änder|setz|stell|change|update|修改)/iu.test(
      clause,
    )
  );
}

export function schemaRequestInGoal(
  request: z.infer<typeof requestedSchemaChange>,
  goal: string,
) {
  if ('undoMixedFields' in request)
    return (
      /(letzt|zuletzt|last|latest|上次|最近)/iu.test(goal) &&
      /(rückgängig|zurücknehm|(?:nehm(?:e|en)?|nimm)[^.!?]*zurück|undo|revert|撤销|撤回)/iu.test(
        goal,
      ) &&
      /(feld|field|字段)/iu.test(goal)
    );
  if ('mixedFields' in request) {
    const { additions, edits } = request.mixedFields;
    if (
      additions.length + edits.length > 32 ||
      !schemaRequestInGoal({ editFields: edits }, goal)
    )
      return false;
    const clauses = goal
      .split(/[;\n]|[.!?](?=\s|$)/u)
      .map(normalize)
      .filter(Boolean);
    const matched = new Set<number>();
    for (const field of additions) {
      const candidates = clauses.flatMap((clause, index) =>
        /(anleg|\bleg(?:e|en)\b[^.!?]*\ban\b|hinzufüg|ergänz|create|add|新增|添加)/iu.test(
          clause,
        ) &&
        explicitBatchType(clause, field.field, field.add, field.table) &&
        schemaRequestInGoal(field, clause)
          ? [index]
          : [],
      );
      if (candidates.length !== 1 || matched.has(candidates[0])) return false;
      matched.add(candidates[0]);
    }
    return true;
  }
  if ('undoFieldSettingsBatch' in request)
    return (
      /(letzt|zuletzt|last|latest|上次|最近)/iu.test(goal) &&
      /(rückgängig|zurücknehm|(?:nehm(?:e|en)?|nimm)[^.!?]*zurück|undo|revert|撤销|撤回)/iu.test(
        goal,
      ) &&
      /(feldeinstellungen|feldoptionen|feldsatz|field (?:settings|options|batch)|字段)/iu.test(
        goal,
      )
    );
  if ('editFields' in request) {
    const clauses = goal
      .split(/[;\n]|[.!?](?=\s|$)/u)
      .map(normalize)
      .filter(Boolean);
    const matched = new Set<number>();
    for (const edit of request.editFields) {
      const candidates = clauses.flatMap((clause, index) =>
        explicitSettingsLocation(clause, edit.field, edit.table) &&
        schemaRequestInGoal(edit, clause)
          ? [index]
          : [],
      );
      if (candidates.length !== 1 || matched.has(candidates[0])) return false;
      matched.add(candidates[0]);
    }
    return true;
  }
  const names =
    'field' in request
      ? [request.table, request.field]
      : 'table' in request
        ? [request.table]
        : [];
  if (
    ('undoFieldBatch' in request || 'undoAcrossTables' in request) &&
    (!/(letzt|zuletzt|last|latest|上次|最近)/iu.test(goal) ||
      !/(rückgängig|zurücknehm|zurücksetz|undo|revert|撤销|撤回)/iu.test(
        goal,
      ) ||
      !/(felder|feldanlage|feldsatz|fields|field batch|字段)/iu.test(goal))
  )
    return false;
  if ('lifecycle' in request || 'tableLifecycle' in request) {
    const state =
      'lifecycle' in request ? request.lifecycle : request.tableLifecycle;
    const reactivation =
      /(reaktivier|wiederherstell|reactivat|unarchiv|restor|恢复)/iu.test(goal);
    const archiving = /(archivier|archive|归档)/iu.test(goal);
    const negated =
      /(?:nicht|never|do not|don't|不要)\s+(?:das\s+Feld\s+)?(?:archivier|archive|reaktivier|reactivat|归档|恢复)/iu.test(
        goal,
      );
    if (
      negated ||
      (state === 'active' ? !reactivation : !archiving || reactivation)
    )
      return false;
  }
  const alias =
    'alias' in request
      ? request.alias
      : 'edit' in request
        ? request.edit.alias
        : undefined;
  if (alias !== undefined) {
    if (
      !/(alias|anzeigena(?:me|men)|anzeigenam|display name|显示名|别名)/iu.test(
        goal,
      )
    )
      return false;
    names.push(alias);
  }
  if ('target' in request) {
    names.push(request.target);
    for (const pair of request.mapping) names.push(pair.from, pair.to);
  }
  const normalized = normalize(goal);
  const createsTable = 'createTable' in request;
  if (
    createsTable &&
    request.linkFrom &&
    (request.createTable.length + request.linkFrom.length > 32 ||
      request.linkFrom.some(
        ({ table, field }) =>
          normalize(table) === normalize(request.table) ||
          !explicitBatchType(
            normalized,
            field,
            'Beziehung',
            table,
            request.table,
          ),
      ))
  )
    return false;
  if (
    (createsTable || 'undoTableCreation' in request) &&
    !explicitTableMention(normalized, request.table, createsTable)
  )
    return false;
  if (
    createsTable &&
    /(?:nicht\s+(?:an|neu|anlegen)\b|never\s+create|do not\s+create|不要创建)/iu.test(
      goal,
    )
  )
    return false;
  if (
    'undoTableCreation' in request &&
    (!/(anlag|angelegt|erstellt|erstell|creation|created|创建)/iu.test(goal) ||
      !/(rückgängig|zurücknehm|(?:nehm(?:e|en)?|nimm)[^.!?]*zurück|undo|revert|撤销|撤回)/iu.test(
        goal,
      ))
  )
    return false;
  const across = 'addAcrossTables' in request;
  if (
    across &&
    new Set(request.addAcrossTables.map(({ table }) => normalize(table))).size <
      2
  )
    return false;
  if (
    'undoAcrossTables' in request &&
    !/(tabellenübergreifend|mehrere tabellen|across tables|multiple tables|跨表)/iu.test(
      goal,
    )
  )
    return false;
  const additions = across
    ? request.addAcrossTables
    : 'addFields' in request
      ? request.addFields
      : createsTable
        ? request.createTable
        : 'add' in request
          ? [request]
          : [];
  if (
    (across || createsTable || 'addFields' in request) &&
    !/(anleg|\bleg(?:e|en)\b[^.!?]*\ban\b|hinzufüg|ergänz|create|add|新增|添加)/iu.test(
      goal,
    )
  )
    return false;
  for (const item of additions) {
    const { field, add, settings } = item;
    if (
      (across || createsTable || 'addFields' in request) &&
      !explicitBatchType(
        normalized,
        field,
        add,
        across && 'table' in item && typeof item.table === 'string'
          ? item.table
          : undefined,
        createsTable && add === 'Beziehung' ? settings?.relation : undefined,
      )
    )
      return false;
    if (!settings) continue;
    const {
      fieldEN,
      currency,
      initial,
      relation,
      measure,
      labels,
      initialLabels,
    } = settings;
    for (const value of [
      fieldEN,
      currency,
      initial,
      relation,
      measure?.original,
      measure?.display,
      measure && String(measure.precision),
      ...(labels ?? []),
      ...(initialLabels ?? []),
    ]) {
      if (value) names.push(value);
    }
  }
  if ('edit' in request) {
    const { fieldEN, initial, initialLabels, display, precision } =
      request.edit;
    if (
      (fieldEN === '' || initial === '' || initialLabels?.length === 0) &&
      !/(entfern|leer|lösch|ohne|clear|remove|blank|delete|清空|删除|移除)/iu.test(
        goal,
      )
    )
      return false;
    for (const value of [
      fieldEN,
      initial,
      ...(initialLabels ?? []),
      display,
      precision !== undefined ? String(precision) : undefined,
    ]) {
      if (value) names.push(value);
    }
  }
  if (
    'restoreOptions' in request &&
    !/(vorherig|rückgängig|zurücksetz|wiederherstell|undo|restore|revert|上次|恢复|撤销)/iu.test(
      goal,
    )
  )
    return false;
  return names.every((name) => normalized.includes(normalize(name)));
}

export function resolveRequestedFieldSettings(
  model: z.infer<typeof profileModel>,
  requested: {
    table: string;
    field: string;
    edit: z.infer<typeof requestedFieldOptions>;
  }[],
) {
  const fields: RequestedBatchField[] = [];
  for (const item of requested) {
    const table = unique(model.tables, item.table);
    if (!table || table.kind !== 'Eigene Tabelle') return;
    const matches = table.fields.filter((field) =>
      matchesFieldName(field, item.field, model.fieldAliases),
    );
    if (matches.length !== 1) return;
    const field = matches[0];
    fields.push({
      target: {
        table: table.name,
        tableId: table.id,
        field: fieldDisplayName(field, model.fieldAliases),
        fieldId: field.id,
      },
      request: item.edit,
    });
  }
  return fields;
}

export async function planSchemaAmendment(
  ctx: Context,
  current: Profile,
  model: z.infer<typeof profileModel>,
  request: Exclude<
    z.infer<typeof requestedSchemaChange>,
    | { add: string }
    | { addFields: unknown }
    | { addAcrossTables: unknown }
    | { createTable: unknown }
    | { mixedFields: unknown }
  >,
) {
  if (!current.id || !current.revision || current.draft || current.personalOnly)
    return;
  if ('undoMixedFields' in request) {
    try {
      return schemaAmendmentReview.parse({
        undoMixedFields: await previewMixedUndo(ctx, current),
      });
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return;
    }
  }
  if ('editFields' in request || 'undoFieldSettingsBatch' in request) {
    try {
      if ('undoFieldSettingsBatch' in request)
        return schemaAmendmentReview.parse({
          fieldSettingsBatch: await planFieldSettingsBatch(
            ctx,
            current,
            'restore',
          ),
        });
      const fields = resolveRequestedFieldSettings(model, request.editFields);
      if (!fields) return;
      return schemaAmendmentReview.parse({
        fieldSettingsBatch: await planFieldSettingsBatch(ctx, current, fields),
      });
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return;
    }
  }
  if ('undoTableCreation' in request) {
    const table = unique(model.tables, request.table);
    if (!table || table.kind !== 'Eigene Tabelle') return;
    try {
      const target = { table: table.name, tableId: table.id };
      return schemaAmendmentReview.parse({
        ...target,
        undoTableCreation: await previewUndoTableCreation(ctx, current, target),
      });
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return;
    }
  }
  if ('undoAcrossTables' in request) {
    try {
      return schemaAmendmentReview.parse({
        undoAcrossTables: await previewUndoAcrossTables(ctx, current),
      });
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return;
    }
  }
  if ('undoFieldBatch' in request) {
    const table = unique(model.tables, request.table);
    if (!table || table.kind !== 'Eigene Tabelle') return;
    try {
      const target = { table: table.name, tableId: table.id };
      return schemaAmendmentReview.parse({
        ...target,
        undoFieldBatch: await previewUndoFieldBatch(ctx, current, target),
      });
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return;
    }
  }
  if ('tableLifecycle' in request) {
    const state = request.tableLifecycle;
    const table = unique(
      state === 'active' ? (model.archivedTables ?? []) : model.tables,
      request.table,
    );
    if (!table) return;
    try {
      const result = await updateProfile(
        { query: () => ctx.q },
        ctx.actor,
        {
          profileId: current.id,
          revision: current.revision,
          change: {
            action: state === 'active' ? 'restoreTable' : 'archiveTable',
            table: table.id,
            confirm: true,
          },
        },
        { previewColumn: true, protectBusinessRecords: true },
      );
      if (!result.lifecycle || result.lifecycle.fields === undefined) return;
      return schemaAmendmentReview.parse({
        table: table.name,
        tableId: table.id,
        tableLifecycle: {
          state,
          retained: result.lifecycle.retained,
          fingerprint: result.lifecycle.fingerprint,
          fields: result.lifecycle.fields,
        },
      });
    } catch (error) {
      if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
        throw error;
      return;
    }
  }
  const table = unique(model.tables, request.table);
  if (table?.kind !== 'Eigene Tabelle') return;
  const fields = table.fields.filter((field) =>
    matchesFieldName(field, request.field, model.fieldAliases),
  );
  if (fields.length !== 1) return;
  const field = fields[0];
  const fieldName = fieldDisplayName(field, model.fieldAliases);
  const scope = {
    profileId: current.id,
    schemaRevision: current.revision,
    tableId: table.id,
    fieldId: field.id,
  };

  // Return only an authorized, lossless migration. Conflicting row details
  // remain available in the table editor under its existing access rules.
  try {
    const fieldRef = {
      tableId: table.id,
      fieldId: field.id,
      table: table.name,
      field: fieldName,
    };
    if ('lifecycle' in request) {
      const result = await updateProfile(
        { query: () => ctx.q },
        ctx.actor,
        {
          profileId: current.id,
          revision: current.revision,
          change: {
            action: 'fieldLifecycle',
            table: table.id,
            field: field.id,
            state: request.lifecycle,
            confirm: true,
          },
        },
        { previewColumn: true, protectBusinessRecords: true },
      );
      if (!result.lifecycle) return;
      return schemaAmendmentReview.parse({
        ...fieldRef,
        lifecycle: {
          state: request.lifecycle,
          retained: result.lifecycle.retained,
          writable: result.lifecycle.writable,
          mandatory: result.lifecycle.mandatory,
          fingerprint: result.lifecycle.fingerprint,
        },
      });
    }
    if ('alias' in request) {
      await reviseReviewedFieldAlias(
        ctx,
        current,
        fieldRef,
        request.alias,
        true,
      );
      return schemaAmendmentReview.parse({
        ...fieldRef,
        aliasChange: { to: request.alias },
      });
    }
    if ('edit' in request || 'restoreOptions' in request) {
      return schemaAmendmentReview.parse({
        ...fieldRef,
        settingsChange: await planFieldOptions(
          ctx,
          current,
          fieldRef,
          'restoreOptions' in request ? 'restore' : request.edit,
        ),
      });
    }
    let outcome:
      | {
          from: z.infer<typeof migrationType>;
          to: z.infer<typeof migrationType>;
        }
      | { relation: z.infer<typeof relationReview> };
    if ('type' in request) {
      const from = migrationType.safeParse(field.type);
      if (!from.success) return;
      outcome = { from: from.data, to: request.type };
    } else {
      if (field.type !== 'Beziehung') return;
      const relation = await resolveRelation(
        ctx,
        model,
        scope,
        field.options?.relationTableId,
        request,
      );
      if (!relation) return;
      outcome = { relation };
    }

    const preview = await reviseBusinessSchema(
      ctx.service,
      ctx.actor,
      { ...scope, action: 'preview', change: changeFor(outcome) },
      undefined,
      () => undefined,
    );
    if (
      !('proof' in preview) ||
      typeof preview.proof !== 'string' ||
      preview.conflicts
    )
      return;
    return schemaAmendmentReview.parse({
      tableId: table.id,
      fieldId: field.id,
      table: table.name,
      field: fieldName,
      ...outcome,
      affected: preview.affected,
      proof: preview.proof,
    });
  } catch (error) {
    if (!(error instanceof CrmError) || ![403, 409].includes(error.status))
      throw error;
  }
}

function schemaScope(
  profile: Profile,
  review: Exclude<
    Confirmed,
    | { tableLifecycle: unknown }
    | { additions: unknown }
    | { undoFieldBatch: unknown }
    | { undoAcrossTables: unknown }
    | { crossTableAdditions: unknown }
    | { fieldSettingsBatch: unknown }
    | { mixedFields: unknown }
    | { undoMixedFields: unknown }
    | { tableCreation: unknown }
    | { undoTableCreation: unknown }
  >,
) {
  if (!profile.id || !profile.revision || profile.draft || profile.personalOnly)
    deny();
  return {
    profileId: profile.id,
    schemaRevision: profile.revision,
    tableId: review.tableId,
    fieldId: review.fieldId,
  };
}

export async function authorizeSchemaAmendment(
  ctx: Context,
  profile: Profile,
  review: Confirmed,
) {
  if ('mixedFields' in review) {
    for (const { tableId, addition } of review.mixedFields.additions) {
      await writableProfileArea(ctx, profile.id, tableId);
      if (addition.settings?.relationId)
        await writableProfileArea(
          ctx,
          profile.id,
          addition.settings.relationId,
        );
    }
    for (const target of review.mixedFields.edits)
      await writableProfileField(ctx, profile.id, target, false);
    return;
  }
  if ('undoMixedFields' in review) {
    for (const { tableId, fieldId } of review.undoMixedFields.archives)
      await inspectFieldLifecycle(
        { query: () => ctx.q },
        ctx.actor,
        profile.id,
        tableId,
        fieldId,
      );
    for (const target of review.undoMixedFields.edits)
      await writableProfileField(ctx, profile.id, target, false);
    return;
  }
  if ('fieldSettingsBatch' in review) {
    for (const target of review.fieldSettingsBatch.fields)
      await writableProfileField(ctx, profile.id, target, false);
    return;
  }
  if ('tableCreation' in review) {
    const current = await writableProfileSchema(ctx, profile.id);
    const destinations = new Set([
      ...(review.linkedFields ?? []).map(({ tableId }) => tableId),
      ...review.tableCreation.flatMap(({ addition }) =>
        addition.settings?.relationId ? [addition.settings.relationId] : [],
      ),
    ]);
    for (const id of destinations)
      await writableProfileArea(ctx, profile.id, id);
    if (
      [...current.model.tables, ...(current.model.archivedTables ?? [])].some(
        ({ id }) => id === review.tableId,
      )
    )
      await inspectTableLifecycle(
        { query: () => ctx.q },
        ctx.actor,
        profile.id,
        review.tableId,
      );
    return;
  }
  if ('undoTableCreation' in review) {
    for (const { id, tableId } of review.undoTableCreation.links ?? [])
      await inspectFieldLifecycle(
        { query: () => ctx.q },
        ctx.actor,
        profile.id,
        tableId,
        id,
      );
    await inspectTableLifecycle(
      { query: () => ctx.q },
      ctx.actor,
      profile.id,
      review.tableId,
    );
    for (const { id } of review.undoTableCreation.fields)
      await inspectFieldLifecycle(
        { query: () => ctx.q },
        ctx.actor,
        profile.id,
        review.tableId,
        id,
        true,
      );
    return;
  }
  if ('undoAcrossTables' in review) {
    for (const { id, tableId } of review.undoAcrossTables.fields)
      await inspectFieldLifecycle(
        { query: () => ctx.q },
        ctx.actor,
        profile.id,
        tableId,
        id,
      );
    return;
  }
  if ('crossTableAdditions' in review) {
    for (const tableId of new Set(
      review.crossTableAdditions.map(({ tableId }) => tableId),
    ))
      await writableProfileArea(ctx, profile.id, tableId);
    return;
  }
  if ('undoFieldBatch' in review) {
    for (const { id } of review.undoFieldBatch.fields)
      await inspectFieldLifecycle(
        { query: () => ctx.q },
        ctx.actor,
        profile.id,
        review.tableId,
        id,
      );
    return;
  }
  if ('tableLifecycle' in review) {
    await inspectTableLifecycle(
      { query: () => ctx.q },
      ctx.actor,
      profile.id,
      review.tableId,
    );
    return;
  }
  if ('lifecycle' in review) {
    await inspectFieldLifecycle(
      { query: () => ctx.q },
      ctx.actor,
      profile.id,
      review.tableId,
      review.fieldId,
    );
    return;
  }
  if ('aliasChange' in review || 'settingsChange' in review) {
    await writableProfileField(ctx, profile.id, review, false);
    return;
  }
  if ('addition' in review || 'additions' in review) {
    await writableProfileArea(ctx, profile.id, review.tableId);
    return;
  }
  await requireBusinessSchemaAccess(
    ctx.q,
    ctx.actor,
    schemaScope(profile, review),
  );
}

export async function saveSchemaAmendment(
  ctx: Context,
  profile: Profile,
  review: Confirmed,
) {
  if ('mixedFields' in review)
    return saveMixedFields(ctx, profile, review.mixedFields);
  if ('undoMixedFields' in review)
    return saveMixedUndo(ctx, profile, review.undoMixedFields);
  if ('fieldSettingsBatch' in review)
    return saveFieldSettingsBatch(ctx, profile, review.fieldSettingsBatch);
  if ('tableCreation' in review) {
    const additions = review.tableCreation.map((field) => ({
      ...field,
      table: review.table,
      tableId: review.tableId,
    }));
    const links = review.linkedFields ?? [];
    const updated = await saveNewProfileFields(
      ctx,
      profile,
      [...additions, ...links],
      review,
    );
    await recordTableCreation(ctx, review, updated, links);
    return { id: updated.profileId, revision: updated.revision };
  }
  if ('undoTableCreation' in review)
    return saveUndoTableCreation(
      ctx,
      profile,
      review,
      review.undoTableCreation,
    );
  if ('undoFieldBatch' in review)
    return saveUndoFieldBatch(ctx, profile, review, review.undoFieldBatch);
  if ('undoAcrossTables' in review)
    return saveUndoFieldBatch(ctx, profile, undefined, review.undoAcrossTables);
  if ('tableLifecycle' in review) {
    if (
      !profile.id ||
      !profile.revision ||
      profile.draft ||
      profile.personalOnly
    )
      deny();
    const { state, fingerprint, retained, fields } = review.tableLifecycle;
    await fenceBusinessProfile(ctx.q, ctx.actor.id, profile.id);
    const result = await updateProfile(
      { query: () => ctx.q },
      ctx.actor,
      {
        profileId: profile.id,
        revision: profile.revision,
        change: {
          action: state === 'active' ? 'restoreTable' : 'archiveTable',
          table: review.tableId,
          confirm: true,
        },
      },
      {
        protectBusinessRecords: true,
        expectedLifecycle: { fingerprint, retained, fields },
      },
    );
    return { id: result.profileId, revision: result.revision };
  }
  if (
    'addition' in review ||
    'additions' in review ||
    'crossTableAdditions' in review
  ) {
    const additions =
      'addition' in review
        ? [review]
        : 'crossTableAdditions' in review
          ? review.crossTableAdditions
          : review.additions.map((field) => ({
              ...field,
              table: review.table,
              tableId: review.tableId,
            }));
    const updated = await saveNewProfileFields(ctx, profile, additions);
    if ('additions' in review || 'crossTableAdditions' in review)
      await recordProfileFieldBatch(ctx, additions, updated);
    return { id: updated.profileId, revision: updated.revision };
  }
  const scope = schemaScope(profile, review);
  if ('lifecycle' in review) {
    const { state, fingerprint, retained, writable } = review.lifecycle;
    await fenceBusinessProfile(ctx.q, ctx.actor.id, scope.profileId);
    const result = await updateProfile(
      { query: () => ctx.q },
      ctx.actor,
      {
        profileId: scope.profileId,
        revision: scope.schemaRevision,
        change: {
          action: 'fieldLifecycle',
          table: scope.tableId,
          field: scope.fieldId,
          state,
          confirm: true,
        },
      },
      {
        protectBusinessRecords: true,
        expectedLifecycle: { fingerprint, retained, writable },
      },
    );
    return { id: result.profileId, revision: result.revision };
  }
  if ('aliasChange' in review)
    return reviseReviewedFieldAlias(
      ctx,
      profile,
      review,
      review.aliasChange.to,
      false,
    );
  if ('settingsChange' in review)
    return saveFieldOptions(ctx, profile, review, review.settingsChange);
  const updated = await applyBusinessSchema(ctx.q, ctx.actor, {
    ...scope,
    action: 'apply',
    change: changeFor(review),
    proof: review.proof,
  });
  if (updated.affected !== review.affected) conflict();
  return { id: scope.profileId, revision: updated.schemaRevision };
}
