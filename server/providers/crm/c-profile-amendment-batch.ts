import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  allowedBusinessTables,
  fenceBusinessProfile,
} from './office-business-records.js';
import {
  type FieldAddition,
  fieldDisplayName,
} from './c-profile-amendment-field.js';
import {
  conflict,
  deny,
  digest,
  type Context,
  type profile,
} from './c-profile.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { setLifecycleLabels } from './office-profile-lifecycle.js';
import {
  type profileModel,
  readProfile,
  updateProfile,
} from './office-profile.js';

type Profile = z.infer<typeof profile>;
type Model = z.infer<typeof profileModel>;
type Column = Model['tables'][number]['fields'][number];
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/u);
const reviewedField = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(64),
});
const area = { tableId: z.uuid(), table: z.string().trim().min(1).max(64) };
const reviewedAcrossField = reviewedField.extend(area);
const fieldSnapshot = reviewedField.extend({
  fingerprint,
  tableId: z.uuid().optional(),
});
const batchLedger = z.strictObject({
  fields: z.array(fieldSnapshot).min(2).max(32),
});
const reviewBasis = z.strictObject({
  addedRevision: z.int().positive(),
  retained: z.int().nonnegative(),
  fingerprint,
});
export const undoFieldBatchReview = reviewBasis.extend({
  fields: z.array(reviewedField).min(2).max(32),
});
export const undoAcrossTablesReview = reviewBasis.extend({
  fields: z.array(reviewedAcrossField).min(2).max(32),
});
type Review = z.infer<typeof undoFieldBatchReview>;
type CrossReview = z.infer<typeof undoAcrossTablesReview>;
type Target = { table: string; tableId: string };

function streamFor(ctx: Context, profileId: string, tableId?: string) {
  return tableId
    ? digest('profile-field-batch/v1', ctx.actor.id, profileId, tableId)
    : digest('profile-cross-table-field-batch/v1', ctx.actor.id, profileId);
}

function snapshot(field: Column, aliases?: Model['fieldAliases']) {
  // New record values are reviewed at archive time. Later changes to the
  // field definition or its authorized display identity need a new operation.
  const { write: _write, ...definition } = field;
  return {
    id: field.id,
    name: fieldDisplayName(field, aliases),
    fingerprint: digest(definition, aliases?.[field.id] ?? null),
  };
}

export async function recordProfileFieldBatch(
  ctx: Context,
  additions: FieldAddition[],
  saved: { profileId: string; revision: number; model: Model },
) {
  const acrossTables =
    new Set(additions.map(({ tableId }) => tableId)).size > 1;
  const tables = new Map(saved.model.tables.map((table) => [table.id, table]));
  const fields = additions.map(({ tableId, fieldId }) => {
    const field = tables.get(tableId)?.fields.find(({ id }) => id === fieldId);
    if (!field) conflict();
    return {
      ...snapshot(field, saved.model.fieldAliases),
      ...(acrossTables && { tableId }),
    };
  });
  await appendLedger(
    ctx.q,
    streamFor(
      ctx,
      saved.profileId,
      acrossTables ? undefined : additions[0].tableId,
    ),
    saved.revision,
    'profileFieldsAdded',
    batchLedger.parse({ fields }),
  );
}

async function currentBatch(ctx: Context, profile: Profile, target?: Target) {
  const state = await readProfile(
    { query: () => ctx.q },
    ctx.actor,
    profile.id,
  );
  if (!state.canChangeTables) deny();
  if (state.revision !== profile.revision) conflict();
  const allowed = new Map(
    allowedBusinessTables(state).map((table) => [table.id, table]),
  );
  const head = await ledgerHead(
    ctx.q,
    streamFor(ctx, profile.id, target?.tableId),
  );
  const entry = batchLedger.safeParse(head?.entry);
  if (
    head?.kind !== 'profileFieldsAdded' ||
    head.revision > state.revision ||
    !entry.success
  )
    conflict();
  const fields = entry.data.fields.map(({ tableId, ...original }) => {
    const destinationId = tableId ?? target?.tableId;
    if (!destinationId || (tableId && target)) conflict();
    const table = allowed.get(destinationId);
    if (!table) deny();
    if (target && table.name !== target.table) conflict();
    const field = table.fields.find(({ id }) => id === original.id);
    if (
      !field ||
      field.archived ||
      (state.model.fieldRevisions?.[field.id]?.type ?? 0) > head.revision ||
      !isDeepStrictEqual(snapshot(field, state.model.fieldAliases), original)
    )
      conflict();
    return {
      id: original.id,
      name: original.name,
      tableId: table.id,
      table: table.name,
    };
  });
  return { fields, addedRevision: head.revision };
}

export function projectUndoFieldBatch(
  current: Profile,
  review: Review | CrossReview,
) {
  return {
    ...current,
    labels: setLifecycleLabels(
      current.labels,
      review.fields.map(({ id }) => ({ id, kind: 'field', active: false })),
    ),
  };
}

function archiveFields(profile: Profile, fields: CrossReview['fields']) {
  return {
    profileId: profile.id,
    revision: profile.revision,
    change: {
      action: 'fieldLifecycle' as const,
      table: fields[0].tableId,
      field: fields[0].id,
      state: 'archived' as const,
      confirm: true as const,
    },
  };
}

function archiveTargets(fields: CrossReview['fields']) {
  return fields.map(({ id, tableId }) => ({ tableId, fieldId: id }));
}

export async function previewUndoAcrossTables(
  ctx: Context,
  profile: Profile,
  target?: Target,
): Promise<CrossReview> {
  const current = await currentBatch(ctx, profile, target);
  const { lifecycle } = await updateProfile(
    { query: () => ctx.q },
    ctx.actor,
    archiveFields(profile, current.fields),
    {
      previewColumn: true,
      protectBusinessRecords: true,
      reviewedFieldArchives: archiveTargets(current.fields),
    },
  );
  if (!lifecycle) conflict();
  return {
    ...current,
    retained: lifecycle.retained,
    fingerprint: lifecycle.fingerprint,
  };
}

export async function previewUndoFieldBatch(
  ctx: Context,
  profile: Profile,
  target: Target,
): Promise<Review> {
  const review = await previewUndoAcrossTables(ctx, profile, target);
  return {
    ...review,
    fields: review.fields.map(({ id, name }) => ({ id, name })),
  };
}

export async function saveUndoFieldBatch(
  ctx: Context,
  draft: Profile,
  target: Target | undefined,
  review: Review | CrossReview,
) {
  const { q, actor } = ctx;
  await fenceBusinessProfile(q, actor.id, draft.id);
  const current = await currentBatch(ctx, draft, target);
  const fields = target
    ? current.fields.map(({ id, name }) => ({ id, name }))
    : current.fields;
  if (
    current.addedRevision !== review.addedRevision ||
    !isDeepStrictEqual(fields, review.fields)
  )
    conflict();
  const updated = await updateProfile(
    { query: () => q },
    actor,
    archiveFields(draft, current.fields),
    {
      protectBusinessRecords: true,
      reviewedFieldArchives: archiveTargets(current.fields),
      expectedLifecycle: {
        retained: review.retained,
        fingerprint: review.fingerprint,
      },
    },
  );
  await appendLedger(
    q,
    streamFor(ctx, draft.id, target?.tableId),
    updated.revision,
    'profileFieldsArchivedTogether',
    {},
  );
  return { id: updated.profileId, revision: updated.revision };
}
