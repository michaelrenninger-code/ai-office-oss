import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  bindSettings,
  columnSettings,
  fieldType,
  nativeField,
  type columnInput,
} from './c-profile-columns.js';
import {
  conflict,
  deny,
  profile,
  saveProfile,
  type Context,
  type Scope,
} from './c-profile.js';
import {
  allowedBusinessTables,
  fenceBusinessProfile,
} from './office-business-records.js';
import { archiveAccess } from './office-grants.js';
import { jsonValue } from './values.js';
import {
  type officeProfileField,
  type ReviewedColumnChange,
  probeTables,
  profileModelForReader,
  readProfile,
  schemaProbe,
  updateProfile,
} from './office-profile.js';

export const newProfileField = z.strictObject({
  type: fieldType,
  settings: columnSettings.optional(),
  relationName: z.string().trim().min(1).max(64).optional(),
});

type Profile = z.infer<typeof profile>;
export type TableAddition = { tableId: string; table: string };
export type FieldAddition = {
  fieldId: string;
  tableId: string;
  table: string;
  field: string;
  addition: z.infer<typeof newProfileField>;
};
export type FieldAdditionInput = Omit<FieldAddition, 'fieldId' | 'addition'> & {
  add: z.infer<typeof fieldType>;
  settings?: z.infer<typeof columnInput>;
};
const normalize = (value: string) =>
  value.normalize('NFKC').trim().toLowerCase();

export function fieldDisplayName(
  field: { id: string; name: string },
  aliases?: Record<string, string>,
) {
  return aliases?.[field.id] ?? field.name;
}

export function matchesFieldName(
  field: { id: string; name: string },
  name: string,
  aliases?: Record<string, string>,
) {
  const match = normalize(name);
  return (
    normalize(field.name) === match ||
    normalize(fieldDisplayName(field, aliases)) === match
  );
}

export function appendFieldLabels(
  current: Profile,
  additions: FieldAddition[],
  newTable?: TableAddition,
) {
  const ids = new Set(current.labels.map(({ id }) => id));
  const labels = [...current.labels];
  if (newTable) {
    if (
      ids.has(newTable.tableId) ||
      labels.some(
        ({ kind, name }) =>
          kind === 'area' && normalize(name) === normalize(newTable.table),
      )
    )
      return;
    ids.add(newTable.tableId);
    labels.push({
      id: newTable.tableId,
      name: newTable.table,
      kind: 'area',
      active: true,
      related: [],
      icon: 'neutral',
      color: 'copper',
    });
  }
  for (const review of additions) {
    const area = labels.find(
      (label) =>
        label.id === review.tableId &&
        label.active &&
        label.kind === 'area' &&
        label.name === review.table,
    );
    if (!area || ids.has(review.fieldId)) return;
    ids.add(review.fieldId);
    labels.push({
      id: review.fieldId,
      name: review.field,
      kind: 'field',
      active: true,
      icon: 'neutral',
      color: 'copper',
      related: [area.id],
    });
  }
  return profile.safeParse({ ...current, labels }).data;
}

export async function writableProfileSchema(ctx: Context, profileId: string) {
  if (ctx.actor.origin || ctx.actor.via || ctx.actor.scope.identity.keyScope)
    deny();
  const state = await readProfile({ query: () => ctx.q }, ctx.actor, profileId);
  if (!state.canChangeTables || !state.canReadTables) deny();
  return state;
}

export async function writableProfileArea(
  ctx: Context,
  profileId: string,
  tableId: string,
) {
  const state = await writableProfileSchema(ctx, profileId);
  const table = allowedBusinessTables(state).find(({ id }) => id === tableId);
  if (!table) deny();
  return { state, table };
}

async function nativeSchema(
  ctx: Context,
  current: Profile,
  additions: FieldAddition[],
  newTable?: TableAddition,
) {
  const state = await writableProfileSchema(ctx, current.id);
  if (state.revision !== current.revision) conflict();
  const allowed = allowedBusinessTables(state);
  const stored = [...state.model.tables, ...(state.model.archivedTables ?? [])];
  const ids = new Set(
    stored.flatMap(({ id, fields }) => [
      id,
      ...fields.flatMap((field) => [
        field.id,
        ...(field.options?.selection?.items.map(({ id }) => id) ?? []),
        ...(field.options?.selection?.retiredIds ?? []),
      ]),
    ]),
  );
  const created = newTable && {
    id: newTable.tableId,
    name: newTable.table,
    kind: 'Eigene Tabelle',
    fields: [],
  };
  if (created) {
    if (
      ids.has(created.id) ||
      stored.some(({ name }) => normalize(name) === normalize(created.name))
    )
      conflict();
    ids.add(created.id);
  }
  const definitions = [...allowed, ...(created ? [created] : [])].map(
    ({ id, name }) => ({ id, name }),
  );
  const destinations = new Map(allowed.map((table) => [table.id, table]));
  if (created) destinations.set(created.id, created);
  const appended = new Map<string, z.infer<typeof officeProfileField>[]>();
  const namesByTable = new Map<string, Set<string>>();
  for (const addition of additions) {
    const table = destinations.get(addition.tableId);
    if (!table) deny();
    if (
      addition.table !== table.name ||
      (created &&
        addition.tableId !== created.id &&
        (addition.addition.type !== 'Beziehung' ||
          addition.addition.settings?.relationId !== created.id)) ||
      (created &&
        addition.tableId === created.id &&
        addition.addition.settings?.relationId === created.id)
    )
      conflict();
    let names = namesByTable.get(table.id);
    if (!names) {
      names = new Set(
        table.fields
          .flatMap((field) => [
            field.name,
            state.model.fieldAliases?.[field.id],
          ])
          .filter((name) => name !== undefined)
          .map(normalize),
      );
      namesByTable.set(table.id, names);
    }
    const name = normalize(addition.field);
    if (names.has(name) || ids.has(addition.fieldId)) conflict();
    names.add(name);
    ids.add(addition.fieldId);
    const { type, settings, relationName } = addition.addition;
    const target = definitions.find(({ id }) => id === settings?.relationId);
    if (settings?.relationId && (!target || target.name !== relationName))
      deny();
    const field = nativeField(type, settings, definitions, ids);
    if (!field) conflict();
    const fields = appended.get(table.id) ?? [];
    fields.push({
      ...field,
      id: addition.fieldId,
      name: addition.field,
      type,
      read: true,
      write: false,
    });
    appended.set(table.id, fields);
  }
  const prices =
    (await archiveAccess({ query: () => ctx.q }, ctx.actor, current.id))
      ?.prices === true;
  const { tables } = profileModelForReader(state.model, prices, state);
  const schema = schemaProbe.safeParse({
    profileId: current.id,
    revision: current.revision,
    tables: [...tables, ...(created ? [created] : [])].map((candidate) => {
      const fields = appended.get(candidate.id);
      return fields
        ? { ...candidate, fields: [...candidate.fields, ...fields] }
        : candidate;
    }),
  });
  if (!schema.success) conflict();
  return schema.data;
}

export async function previewNewProfileFields(
  ctx: Context,
  scope: Scope,
  current: Profile,
  requirements: FieldAdditionInput[],
  newTable?: TableAddition,
  columnBatch?: ReviewedColumnChange[],
) {
  const state = await writableProfileSchema(ctx, current.id);
  const tables = [
    ...allowedBusinessTables(state),
    ...(newTable ? [{ id: newTable.tableId, name: newTable.table }] : []),
  ];
  const additions: FieldAddition[] = [];
  for (const { add, settings: input, ...requirement } of requirements) {
    const settings = input && bindSettings(input, tables);
    if (input && !settings) return;
    additions.push({
      ...requirement,
      fieldId: randomUUID(),
      addition: {
        type: add,
        settings,
        ...(settings?.relationId && {
          relationName: tables.find(({ id }) => id === settings.relationId)
            ?.name,
        }),
      },
    });
  }
  const draft = appendFieldLabels(current, additions, newTable);
  if (!draft) return;
  const schema = await nativeSchema(ctx, current, additions, newTable);
  if (columnBatch) {
    const { profileId, revision, tables } = schema;
    await updateProfile(
      { query: () => ctx.q },
      ctx.actor,
      { profileId, revision, change: { action: 'schema', tables } },
      {
        previewColumn: true,
        protectBusinessRecords: true,
        reviewedFieldAddition: true,
        reviewedColumnBatch: columnBatch,
      },
    );
  } else {
    await probeTables({ query: () => ctx.q }, ctx.actor, schema);
  }
  const { preview } = await saveProfile(
    ctx,
    scope,
    { action: 'save', profile: draft },
    true,
  );
  if (preview) return { additions, profile: profile.parse(preview) };
}

export async function saveNewProfileFields(
  ctx: Context,
  draft: Profile,
  additions: FieldAddition[],
  newTable?: TableAddition,
) {
  await fenceBusinessProfile(ctx.q, ctx.actor.id, draft.id);
  return saveFencedProfileFields(ctx, draft, additions, newTable);
}

export async function saveFencedProfileFields(
  ctx: Context,
  draft: Profile,
  additions: FieldAddition[],
  newTable?: TableAddition,
  columnBatch?: ReviewedColumnChange[],
) {
  const { q, actor } = ctx;
  const { profileId, revision, tables } = await nativeSchema(
    ctx,
    draft,
    additions,
    newTable,
  );
  const binding = await q
    .selectFrom('officeProfileBindings')
    .select(['revision', 'config'])
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .where('scope', '=', draft.scope)
    .executeTakeFirst();
  if (!binding) conflict();
  const original = profile.parse(jsonValue(binding.config));
  const projected = appendFieldLabels(original, additions, newTable);
  if (!projected) conflict();
  const updated = await updateProfile(
    { query: () => q },
    actor,
    { profileId, revision, change: { action: 'schema', tables } },
    {
      protectBusinessRecords: true,
      reviewedFieldAddition: true,
      reviewedColumnBatch: columnBatch,
    },
  );
  // Retain every stored source and untouched binding while writing the reviewed labels.
  const saved = await q
    .updateTable('officeProfileBindings')
    .set({
      revision: updated.revision,
      config: JSON.stringify({ ...projected, revision: updated.revision }),
    })
    .where('id', '=', profileId)
    .where('ownerId', '=', actor.id)
    .where('scope', '=', draft.scope)
    .where('revision', '=', binding.revision)
    .execute();
  if (!saved.updatedCount) conflict();
  return updated;
}
