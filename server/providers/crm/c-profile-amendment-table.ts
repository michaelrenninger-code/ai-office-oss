import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  type FieldAddition,
  type TableAddition,
  writableProfileArea,
} from './c-profile-amendment-field.js';
import {
  conflict,
  deny,
  digest,
  type Context,
  type profile,
} from './c-profile.js';
import {
  allowedBusinessTables,
  fenceBusinessProfile,
} from './office-business-records.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { setLifecycleLabels } from './office-profile-lifecycle.js';
import { type profileModel, updateProfile } from './office-profile.js';

type Profile = z.infer<typeof profile>;
type Model = z.infer<typeof profileModel>;
type Table = Model['tables'][number];
const field = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(64),
});
const fields = z.array(field).min(1).max(32);
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/u);
const linkedField = field.extend({
  table: z.string().trim().min(1).max(64),
  tableId: z.uuid(),
});
const linkedSnapshot = linkedField.extend({ fingerprint });
const history = z.strictObject({
  fields,
  fingerprint,
  links: z.array(linkedSnapshot).min(1).max(31).optional(),
});
export const undoTableCreationReview = z.strictObject({
  addedRevision: z.int().positive(),
  fields,
  retained: z.int().nonnegative(),
  links: z.array(linkedField).min(1).max(31).optional(),
  retainedLinked: z.int().nonnegative().optional(),
  fingerprint,
});
type Review = z.infer<typeof undoTableCreationReview>;

function streamFor(ctx: Context, profileId: string, tableId: string) {
  return digest('profile-created-table/v1', ctx.actor.id, profileId, tableId);
}

function retainedDefinition(
  { write: _write, ...column }: Table['fields'][number],
  aliases?: Model['fieldAliases'],
) {
  return { ...column, alias: aliases?.[column.id] ?? null };
}

function tableSnapshot(table: Table, aliases?: Model['fieldAliases']) {
  return digest({
    ...table,
    fields: table.fields.map((column) => retainedDefinition(column, aliases)),
  });
}

export async function recordTableCreation(
  ctx: Context,
  target: TableAddition,
  saved: { profileId: string; revision: number; model: Model },
  links: FieldAddition[] = [],
) {
  const table = saved.model.tables.find(({ id }) => id === target.tableId);
  if (!table || table.name !== target.table) conflict();
  await appendLedger(
    ctx.q,
    streamFor(ctx, saved.profileId, table.id),
    saved.revision,
    'profileTableCreated',
    history.parse({
      fields: table.fields.map(({ id, name }) => ({ id, name })),
      fingerprint: tableSnapshot(table, saved.model.fieldAliases),
      ...(links.length && {
        links: links.map(({ table, tableId, fieldId }) => {
          const source = saved.model.tables.find(({ id }) => id === tableId);
          const column = source?.fields.find(({ id }) => id === fieldId);
          if (
            !column ||
            source?.name !== table ||
            column.type !== 'Beziehung' ||
            column.options?.relationTableId !== target.tableId
          )
            conflict();
          return {
            table,
            tableId,
            id: column.id,
            name: column.name,
            fingerprint: digest(
              retainedDefinition(column, saved.model.fieldAliases),
            ),
          };
        }),
      }),
    }),
  );
}

async function currentCreation(
  ctx: Context,
  profile: Profile,
  target: TableAddition,
) {
  const { state, table } = await writableProfileArea(
    ctx,
    profile.id,
    target.tableId,
  );
  if (state.revision !== profile.revision || table.name !== target.table)
    conflict();
  const head = await ledgerHead(ctx.q, streamFor(ctx, profile.id, table.id));
  const entry = history.safeParse(head?.entry);
  if (
    head?.kind !== 'profileTableCreated' ||
    head.revision > state.revision ||
    !entry.success ||
    entry.data.fingerprint !== tableSnapshot(table, state.model.fieldAliases) ||
    table.fields.some(
      ({ id, archived }) =>
        archived ||
        (state.model.fieldRevisions?.[id]?.type ?? 0) > head.revision,
    )
  )
    conflict();
  const allowed = new Map(
    allowedBusinessTables(state).map((table) => [table.id, table]),
  );
  const links = entry.data.links?.map(({ fingerprint, ...origin }) => {
    const source = allowed.get(origin.tableId);
    if (!source) deny();
    const column = source.fields.find(({ id }) => id === origin.id);
    if (
      !column ||
      column.archived ||
      source.name !== origin.table ||
      column.name !== origin.name ||
      column.type !== 'Beziehung' ||
      column.options?.relationTableId !== target.tableId ||
      (state.model.fieldRevisions?.[origin.id]?.type ?? 0) > head.revision ||
      fingerprint !==
        digest(retainedDefinition(column, state.model.fieldAliases))
    )
      conflict();
    return origin;
  });
  return {
    addedRevision: head.revision,
    fields: entry.data.fields,
    ...(links && { links }),
  };
}

export function projectUndoTableCreation(
  current: Profile,
  target: TableAddition,
  review: Review,
) {
  return {
    ...current,
    labels: setLifecycleLabels(current.labels, [
      { id: target.tableId, kind: 'area', active: false },
      ...[...review.fields, ...(review.links ?? [])].map(({ id }) => ({
        id,
        kind: 'field' as const,
        active: false,
      })),
    ]),
  };
}

function archiveCreatedTable(profile: Profile, target: TableAddition) {
  return {
    profileId: profile.id,
    revision: profile.revision,
    change: {
      action: 'archiveTable' as const,
      table: target.tableId,
      confirm: true as const,
    },
  };
}

export async function previewUndoTableCreation(
  ctx: Context,
  profile: Profile,
  target: TableAddition,
): Promise<Review> {
  const current = await currentCreation(ctx, profile, target);
  const { lifecycle } = await updateProfile(
    { query: () => ctx.q },
    ctx.actor,
    archiveCreatedTable(profile, target),
    {
      previewColumn: true,
      protectBusinessRecords: true,
      reviewedTableFields: current.fields.map(({ id }) => id),
      reviewedTableLinks: current.links?.map(({ id, tableId }) => ({
        tableId,
        fieldId: id,
      })),
    },
  );
  if (!lifecycle) conflict();
  return {
    ...current,
    retained: lifecycle.retained,
    ...(current.links && { retainedLinked: lifecycle.retainedLinked }),
    fingerprint: lifecycle.fingerprint,
  };
}

export async function saveUndoTableCreation(
  ctx: Context,
  draft: Profile,
  target: TableAddition,
  review: Review,
) {
  const { q, actor } = ctx;
  await fenceBusinessProfile(q, actor.id, draft.id);
  const current = await currentCreation(ctx, draft, target);
  if (
    current.addedRevision !== review.addedRevision ||
    !isDeepStrictEqual(current.fields, review.fields) ||
    !isDeepStrictEqual(current.links, review.links)
  )
    conflict();
  const updated = await updateProfile(
    { query: () => q },
    actor,
    archiveCreatedTable(draft, target),
    {
      protectBusinessRecords: true,
      reviewedTableFields: current.fields.map(({ id }) => id),
      reviewedTableLinks: current.links?.map(({ id, tableId }) => ({
        tableId,
        fieldId: id,
      })),
      expectedLifecycle: {
        retained: review.retained,
        fingerprint: review.fingerprint,
      },
    },
  );
  await appendLedger(
    q,
    streamFor(ctx, draft.id, target.tableId),
    updated.revision,
    'profileTableCreationArchived',
    {},
  );
  return { id: updated.profileId, revision: updated.revision };
}
