import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  type FieldAdditionInput,
  newProfileField,
  previewNewProfileFields,
  saveFencedProfileFields,
  writableProfileArea,
} from './c-profile-amendment-field.js';
import {
  type RequestedBatchField,
  captureFieldSettings,
  fieldSettingsHistory,
  fieldSettingsOperations,
  prepareFieldSettings,
  recoverFieldSettings,
  reviewedFieldSettings,
  reviewedSettings,
  verifyReviewedSettings,
} from './c-profile-amendment-options.js';
import {
  conflict,
  digest,
  type Context,
  type profile,
  type Scope,
} from './c-profile.js';
import { fenceBusinessProfile } from './office-business-records.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { setLifecycleLabels } from './office-profile-lifecycle.js';
import { type profileModel, updateProfile } from './office-profile.js';

type Profile = z.infer<typeof profile>;
const name = z.string().trim().min(1).max(64);
const fieldTarget = z.strictObject({
  table: name,
  tableId: z.uuid(),
  field: name,
  fieldId: z.uuid(),
});
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/u);
const additions = z
  .array(fieldTarget.extend({ addition: newProfileField }))
  .min(1)
  .max(31);
const edits = z.array(reviewedFieldSettings).min(1).max(31);
export const mixedFieldReview = z.strictObject({ additions, edits });
export const mixedFieldUndoReview = z.strictObject({
  archives: z.array(fieldTarget).min(1).max(31),
  edits,
  originalRevision: z.int().positive(),
  retained: z.int().nonnegative(),
  fingerprint,
});
type Review = z.infer<typeof mixedFieldReview>;
type Undo = z.infer<typeof mixedFieldUndoReview>;
type Model = z.infer<typeof profileModel>;
type NativeField = Model['tables'][number]['fields'][number];
const history = z.strictObject({
  additions: z.array(fieldTarget.extend({ fingerprint })).min(1).max(31),
  edits: z.array(fieldSettingsHistory).min(1).max(31),
});
const streamFor = (ctx: Context, profileId: string) =>
  digest('profile-mixed-field-changes/v1', ctx.actor.id, profileId);

function addedDefinition(
  { write: _write, ...column }: NativeField,
  model: Model,
) {
  return digest(column, model.fieldAliases?.[column.id] ?? null);
}

export async function planMixedFields(
  ctx: Context,
  scope: Scope,
  profile: Profile,
  additions: FieldAdditionInput[],
  edits: RequestedBatchField[],
) {
  const planned = await prepareFieldSettings(ctx, profile, edits);
  const preview = await previewNewProfileFields(
    ctx,
    scope,
    profile,
    additions,
    undefined,
    fieldSettingsOperations(planned),
  );
  if (!preview) return;
  return {
    profile: preview.profile,
    mixedFields: {
      additions: preview.additions,
      edits: reviewedSettings(planned),
    },
  };
}

export async function saveMixedFields(
  ctx: Context,
  profile: Profile,
  review: Review,
) {
  const { q, actor } = ctx;
  await fenceBusinessProfile(q, actor.id, profile.id);
  const planned = await verifyReviewedSettings(ctx, profile, review.edits);
  const updated = await saveFencedProfileFields(
    ctx,
    profile,
    review.additions,
    undefined,
    fieldSettingsOperations(planned),
  );
  await appendLedger(
    q,
    streamFor(ctx, profile.id),
    updated.revision,
    'profileMixedFieldsChanged',
    history.parse({
      additions: review.additions.map(({ addition: _addition, ...target }) => {
        const field = updated.model.tables
          .find(({ id }) => id === target.tableId)
          ?.fields.find(({ id }) => id === target.fieldId);
        if (!field) conflict();
        return {
          ...target,
          fingerprint: addedDefinition(field, updated.model),
        };
      }),
      edits: captureFieldSettings(planned, updated.model),
    }),
  );
  return { id: updated.profileId, revision: updated.revision };
}

async function currentMixed(ctx: Context, profile: Profile) {
  const head = await ledgerHead(ctx.q, streamFor(ctx, profile.id));
  const entry = history.safeParse(head?.entry);
  if (
    head?.kind !== 'profileMixedFieldsChanged' ||
    head.revision > profile.revision ||
    !entry.success
  )
    conflict();
  const archives = [];
  for (const { fingerprint, ...target } of entry.data.additions) {
    const { state, table } = await writableProfileArea(
      ctx,
      profile.id,
      target.tableId,
    );
    const original = table.fields.find(({ id }) => id === target.fieldId);
    if (
      !original ||
      original.archived ||
      state.revision !== profile.revision ||
      table.name !== target.table ||
      (state.model.fieldRevisions?.[target.fieldId]?.type ?? 0) >
        head.revision ||
      addedDefinition(original, state.model) !== fingerprint
    )
      conflict();
    archives.push(target);
  }
  const edits = await recoverFieldSettings(
    ctx,
    profile,
    head.revision,
    entry.data.edits,
  );
  return { archives, edits, originalRevision: head.revision };
}

export function projectMixedUndo(profile: Profile, review: Undo) {
  return {
    ...profile,
    labels: setLifecycleLabels(
      profile.labels,
      review.archives.map(({ fieldId }) => ({
        id: fieldId,
        kind: 'field',
        active: false,
      })),
    ),
  };
}

function archiveAddedFields(profile: Profile, archives: Undo['archives']) {
  return {
    profileId: profile.id,
    revision: profile.revision,
    change: {
      action: 'fieldLifecycle' as const,
      table: archives[0].tableId,
      field: archives[0].fieldId,
      state: 'archived' as const,
      confirm: true as const,
    },
  };
}

function fieldArchives(archives: Undo['archives']) {
  return archives.length > 1
    ? archives.map(({ fieldId, tableId }) => ({ fieldId, tableId }))
    : undefined;
}

export async function previewMixedUndo(
  ctx: Context,
  profile: Profile,
): Promise<Undo> {
  const current = await currentMixed(ctx, profile);
  const planned = await prepareFieldSettings(ctx, profile, current.edits);
  const { lifecycle } = await updateProfile(
    { query: () => ctx.q },
    ctx.actor,
    archiveAddedFields(profile, current.archives),
    {
      previewColumn: true,
      protectBusinessRecords: true,
      reviewedFieldArchives: fieldArchives(current.archives),
      reviewedColumnBatch: fieldSettingsOperations(planned),
    },
  );
  if (!lifecycle) conflict();
  return {
    archives: current.archives,
    edits: reviewedSettings(planned),
    originalRevision: current.originalRevision,
    retained: lifecycle.retained,
    fingerprint: lifecycle.fingerprint,
  };
}

export async function saveMixedUndo(
  ctx: Context,
  profile: Profile,
  review: Undo,
) {
  const { q, actor } = ctx;
  await fenceBusinessProfile(q, actor.id, profile.id);
  const current = await currentMixed(ctx, profile);
  const requested = review.edits.map(({ settings, ...target }) => ({
    target,
    request: settings.request,
  }));
  if (
    current.originalRevision !== review.originalRevision ||
    !isDeepStrictEqual(current.edits, requested) ||
    !isDeepStrictEqual(current.archives, review.archives)
  )
    conflict();
  const planned = await verifyReviewedSettings(ctx, profile, review.edits);
  const updated = await updateProfile(
    { query: () => q },
    actor,
    archiveAddedFields(profile, current.archives),
    {
      protectBusinessRecords: true,
      reviewedFieldArchives: fieldArchives(current.archives),
      reviewedColumnBatch: fieldSettingsOperations(planned),
      expectedLifecycle: {
        retained: review.retained,
        fingerprint: review.fingerprint,
      },
    },
  );
  await appendLedger(
    q,
    streamFor(ctx, profile.id),
    updated.revision,
    'profileMixedFieldsRestored',
    {},
  );
  return { id: updated.profileId, revision: updated.revision };
}
