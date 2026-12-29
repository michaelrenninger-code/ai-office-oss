import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { columnInput, nativeField, fieldType } from './c-profile-columns.js';
import {
  fieldDisplayName,
  writableProfileArea,
} from './c-profile-amendment-field.js';
import {
  conflict,
  deny,
  digest,
  type Context,
  type profile,
} from './c-profile.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { fenceBusinessProfile } from './office-business-records.js';
import { measure } from './office-measure.js';
import {
  officeProfileField,
  type profileModel,
  profileChange,
  profileTables,
  updateProfile,
} from './office-profile.js';

export const requestedFieldOptions = z
  .strictObject({
    alias: z.string().trim().min(1).max(64).optional(),
    fieldEN: z
      .union([z.literal(''), columnInput.shape.fieldEN.unwrap()])
      .optional(),
    initial: z.string().trim().max(500).optional(),
    initialLabels: z
      .array(z.string().trim().min(1).max(500))
      .max(120)
      .optional(),
    display: measure.shape.display.optional(),
    precision: measure.shape.precision.optional(),
  })
  .refine((value) =>
    value.alias === undefined
      ? Object.keys(value).length > 0
      : Object.keys(value).length > 1,
  );

const optionKey = z.enum([
  'fieldEN',
  'initial',
  'display',
  'precision',
  'alias',
]);
export const fieldOptionsReview = z.strictObject({
  request: requestedFieldOptions,
  restoring: z.literal(true).optional(),
  differences: z
    .array(
      z.strictObject({
        key: optionKey,
        before: z.string(),
        after: z.string(),
      }),
    )
    .min(1)
    .max(5),
});
type Profile = z.infer<typeof profile>;
type OptionsRequest = z.infer<typeof requestedFieldOptions>;
type SettingsReview = z.infer<typeof fieldOptionsReview>;
type Target = {
  tableId: string;
  fieldId: string;
  table: string;
  field: string;
};
const normalize = (value: string) =>
  value.normalize('NFKC').trim().toLowerCase();
const optionHistory = z.strictObject({
  inverse: requestedFieldOptions,
  initialIds: z.array(z.uuid()).max(120).optional(),
  after: z.string().regex(/^[0-9a-f]{64}$/u),
  presentation: z
    .strictObject({
      nativeName: z.string(),
      afterAlias: z.string().nullable(),
    })
    .optional(),
});

function optionsStream(ctx: Context, profileId: string, target: Target) {
  return digest(
    'profile-field-options/v1',
    ctx.actor.id,
    profileId,
    target.tableId,
    target.fieldId,
  );
}

export async function writableProfileField(
  ctx: Context,
  profileId: string,
  target: Target,
  matchName = true,
) {
  const { state, table } = await writableProfileArea(
    ctx,
    profileId,
    target.tableId,
  );
  if (table.name !== target.table) conflict();
  const field = table.fields.find(({ id }) => id === target.fieldId);
  const visible = profileTables(state.model, undefined, state.role).find(
    ({ id }) => id === 'profile:' + table.id,
  );
  if (
    !field ||
    (matchName &&
      fieldDisplayName(field, state.model.fieldAliases) !== target.field) ||
    field.protected ||
    field.archived ||
    !visible?.readable.some(({ id }) => id === field.id) ||
    /^case\./iu.test(field.options?.fieldEN ?? '')
  )
    deny();
  return { state, table, field };
}

async function nativeOptions(
  ctx: Context,
  current: Profile,
  target: Target,
  request: OptionsRequest,
) {
  const { state, table, field } = await writableProfileField(
    ctx,
    current.id,
    target,
  );
  if (state.revision !== current.revision) conflict();
  const type = fieldType.safeParse(field.type);
  if (!type.success) conflict();
  const original =
    field.options ?? nativeField(type.data, {}, [], new Set())?.options;
  if (!original) conflict();
  const next = structuredClone(original);
  const differences: SettingsReview['differences'] = [];
  const inverse: OptionsRequest = {};
  function record(
    key: z.infer<typeof optionKey>,
    before: string,
    after: string,
  ) {
    if (before !== after) differences.push({ key, before, after });
  }
  if (request.fieldEN !== undefined) {
    record('fieldEN', original.fieldEN, request.fieldEN);
    if (original.fieldEN !== request.fieldEN)
      inverse.fieldEN = original.fieldEN;
    next.fieldEN = request.fieldEN;
  }
  if (request.initialLabels) {
    if (!next.selection || request.initial !== undefined) conflict();
    const available = next.selection.items;
    const picked = request.initialLabels.map((label) => {
      const options = available.filter(
        (item) => normalize(item.label) === normalize(label),
      );
      if (options.length !== 1) conflict();
      return options[0];
    });
    const ids = picked.map(({ id }) => id);
    if (
      new Set(ids).size !== ids.length ||
      (field.type === 'Auswahlliste' && ids.length > 1)
    )
      conflict();
    const previousIds = next.selection.initialIds;
    next.selection.initialIds = ids;
    next.initial = picked.map(({ label }) => label).join(', ');
    record('initial', original.initial, next.initial);
    if (original.initial !== next.initial) {
      inverse.initialLabels = previousIds.map((id) => {
        const item = available.find((candidate) => candidate.id === id);
        if (!item) conflict();
        return item.label;
      });
    }
  } else if (request.initial !== undefined) {
    if (
      next.selection ||
      field.type === 'Beziehung' ||
      field.type === 'Auswahlliste' ||
      field.type === 'Mehrfachauswahl'
    )
      conflict();
    next.initial = request.initial;
    record('initial', original.initial, next.initial);
    if (original.initial !== next.initial) inverse.initial = original.initial;
  }
  if (request.display !== undefined || request.precision !== undefined) {
    if (!next.measure) conflict();
    if (request.display !== undefined) {
      record('display', next.measure.display, request.display);
      if (next.measure.display !== request.display)
        inverse.display = next.measure.display;
      next.measure.display = request.display;
    }
    if (request.precision !== undefined) {
      record(
        'precision',
        String(next.measure.precision),
        String(request.precision),
      );
      if (next.measure.precision !== request.precision)
        inverse.precision = next.measure.precision;
      next.measure.precision = request.precision;
    }
    if (!measure.safeParse(next.measure).success) conflict();
  }
  if (!differences.length) conflict();
  if (request.alias !== undefined) {
    if (!field.options || normalize(request.alias) === normalize(target.field))
      conflict();
    record('alias', target.field, request.alias);
    inverse.alias = target.field;
  }
  return {
    differences,
    inverse,
    initialIds: inverse.initialLabels
      ? original.selection?.initialIds
      : undefined,
    profileChange: {
      profileId: current.id,
      revision: current.revision,
      change: {
        action: 'reviseColumn' as const,
        table: table.id,
        field: field.id,
        name: field.name,
        options: next,
      },
    },
  };
}

async function previousOptions(ctx: Context, current: Profile, target: Target) {
  const { state, field } = await writableProfileField(ctx, current.id, target);
  if (state.revision !== current.revision) conflict();
  const head = await ledgerHead(ctx.q, optionsStream(ctx, current.id, target));
  const entry = optionHistory.safeParse(head?.entry);
  if (
    head?.kind !== 'profileFieldOptions' ||
    !entry.success ||
    (entry.data.presentation
      ? head.revision > current.revision ||
        entry.data.presentation.nativeName !== field.name ||
        entry.data.presentation.afterAlias !==
          (state.model.fieldAliases?.[target.fieldId] ?? null) ||
        (state.model.fieldRevisions?.[target.fieldId]?.type ?? 0) >
          head.revision
      : head.revision !== current.revision) ||
    entry.data.after !==
      digest(officeProfileField.shape.options.parse(field.options))
  )
    conflict();
  return entry.data;
}

export async function planFieldOptions(
  ctx: Context,
  current: Profile,
  target: Target,
  change: OptionsRequest | 'restore',
) {
  const restoring = change === 'restore';
  const request = restoring
    ? (await previousOptions(ctx, current, target)).inverse
    : change;
  const { differences, profileChange } = await nativeOptions(
    ctx,
    current,
    target,
    request,
  );
  await updateProfile({ query: () => ctx.q }, ctx.actor, profileChange, {
    previewColumn: true,
    protectBusinessRecords: true,
    reviewedFieldAlias: request.alias,
  });
  return {
    request,
    differences,
    ...(restoring && { restoring: true as const }),
  };
}

export async function saveFieldOptions(
  ctx: Context,
  current: Profile,
  target: Target,
  review: SettingsReview,
) {
  const { actor, q } = ctx;
  await fenceBusinessProfile(q, actor.id, current.id);
  const previous = review.restoring
    ? await previousOptions(ctx, current, target)
    : undefined;
  const { differences, profileChange, inverse, initialIds } =
    await nativeOptions(ctx, current, target, review.request);
  if (
    !isDeepStrictEqual(differences, review.differences) ||
    (previous &&
      (!isDeepStrictEqual(previous.inverse, review.request) ||
        (previous.initialIds &&
          !isDeepStrictEqual(
            previous.initialIds,
            profileChange.change.options.selection?.initialIds,
          ))))
  )
    conflict();
  const next = await updateProfile({ query: () => q }, actor, profileChange, {
    protectBusinessRecords: true,
    reviewedFieldAlias: review.request.alias,
  });
  const field = next.model.tables
    .find(({ id }) => id === target.tableId)
    ?.fields.find(({ id }) => id === target.fieldId);
  if (!field) conflict();
  await appendLedger(
    q,
    optionsStream(ctx, current.id, target),
    next.revision,
    review.restoring ? 'profileFieldOptionsRestored' : 'profileFieldOptions',
    review.restoring
      ? {}
      : optionHistory.parse({
          inverse,
          initialIds,
          after: digest(officeProfileField.shape.options.parse(field.options)),
          ...(review.request.alias !== undefined && {
            presentation: {
              nativeName: field.name,
              afterAlias: next.model.fieldAliases?.[field.id] ?? null,
            },
          }),
        }),
  );
  return { id: next.profileId, revision: next.revision };
}

export async function reviseReviewedFieldAlias(
  ctx: Context,
  current: Profile,
  target: Target,
  alias: string,
  preview: boolean,
) {
  const { actor, q } = ctx;
  if (!preview) await fenceBusinessProfile(q, actor.id, current.id);
  const { state } = await writableProfileField(ctx, current.id, target);
  if (
    state.revision !== current.revision ||
    normalize(alias) === normalize(target.field)
  )
    conflict();
  const input = profileChange.safeParse({
    profileId: current.id,
    revision: current.revision,
    change: {
      action: 'fieldAlias',
      table: target.tableId,
      field: target.fieldId,
      label: alias,
    },
  });
  if (!input.success) conflict();
  const result = await updateProfile({ query: () => q }, actor, input.data, {
    previewColumn: preview,
  });
  return { id: result.profileId, revision: result.revision };
}

// A confirmed rollback retains the original spelling, including whitespace.
const batchSettingsRequest = requestedFieldOptions.safeExtend({
  initial: z.string().max(500).optional(),
});
const batchFieldOptionsReview = fieldOptionsReview.extend({
  request: batchSettingsRequest,
});

const batchTarget = z.strictObject({
  tableId: z.uuid(),
  fieldId: z.uuid(),
  table: z.string().trim().min(1).max(64),
  field: z.string().trim().min(1).max(64),
});
export const reviewedFieldSettings = batchTarget.extend({
  settings: batchFieldOptionsReview,
});
export const fieldSettingsBatchReview = z.strictObject({
  fields: z.array(reviewedFieldSettings).min(2).max(32),
  restoredRevision: z.int().positive().optional(),
});
type BatchReview = z.infer<typeof fieldSettingsBatchReview>;
type BatchOptions = Awaited<ReturnType<typeof nativeOptions>>;
export const fieldSettingsHistory = z.strictObject({
  target: batchTarget,
  nativeName: z.string(),
  inverse: batchSettingsRequest,
  initialIds: z.array(z.uuid()).max(120).optional(),
  keys: z.array(optionKey).min(1).max(5),
  after: z.string().regex(/^[0-9a-f]{64}$/u),
});
const batchLedger = z.strictObject({
  fields: z.array(fieldSettingsHistory).min(2).max(32),
});
const batchStream = (ctx: Context, profileId: string) =>
  digest('profile-field-settings-batch/v1', ctx.actor.id, profileId);

type Column = z.infer<typeof officeProfileField>;
function settingEvidence(
  field: Column,
  alias: string | undefined,
  keys: z.infer<typeof optionKey>[],
) {
  const options = field.options;
  if (!options) conflict();
  const values = {
    alias: alias ?? null,
    fieldEN: options.fieldEN,
    initial: options.selection ? options.selection.initialIds : options.initial,
    display: [options.measure?.original, options.measure?.display],
    precision: [options.measure?.original, options.measure?.precision],
  };
  return digest(keys.map((key) => [key, values[key]]));
}

async function previousBatch(ctx: Context, current: Profile) {
  const head = await ledgerHead(ctx.q, batchStream(ctx, current.id));
  const entry = batchLedger.safeParse(head?.entry);
  if (
    head?.kind !== 'profileFieldSettingsChanged' ||
    head.revision > current.revision ||
    !entry.success
  )
    conflict();
  const fields = await recoverFieldSettings(
    ctx,
    current,
    head.revision,
    entry.data.fields,
  );
  return { fields, revision: head.revision };
}

export async function recoverFieldSettings(
  ctx: Context,
  current: Profile,
  revision: number,
  stored: z.infer<typeof fieldSettingsHistory>[],
) {
  const fields = [];
  for (const original of stored) {
    const { state, field } = await writableProfileField(
      ctx,
      current.id,
      original.target,
      false,
    );
    const alias = state.model.fieldAliases?.[field.id];
    if (
      state.revision !== current.revision ||
      field.name !== original.nativeName ||
      (state.model.fieldRevisions?.[field.id]?.type ?? 0) > revision ||
      settingEvidence(field, alias, original.keys) !== original.after
    )
      conflict();
    const request = { ...original.inverse };
    if (original.initialIds) {
      request.initialLabels = original.initialIds.map((id) => {
        const option = field.options?.selection?.items.find(
          (item) => item.id === id,
        );
        if (!option) conflict();
        return option.label;
      });
    }
    fields.push({
      target: {
        ...original.target,
        field: fieldDisplayName(field, state.model.fieldAliases),
      },
      request,
    });
  }
  return fields;
}

export type RequestedBatchField = { target: Target; request: OptionsRequest };
export async function prepareFieldSettings(
  ctx: Context,
  current: Profile,
  fields: RequestedBatchField[],
) {
  if (
    new Set(fields.map(({ target }) => target.fieldId)).size !== fields.length
  )
    conflict();
  const changes = [];
  for (const { target, request } of fields) {
    const native = await nativeOptions(ctx, current, target, request);
    changes.push({ native, target, request });
  }
  return changes;
}

type PreparedSettings = Awaited<ReturnType<typeof prepareFieldSettings>>;
export type FieldSettingsItem = z.infer<typeof reviewedFieldSettings>;

export function reviewedSettings(
  fields: PreparedSettings,
): FieldSettingsItem[] {
  return fields.map(({ target, request, native }) => ({
    ...target,
    settings: { request, differences: native.differences },
  }));
}

export async function verifyReviewedSettings(
  ctx: Context,
  current: Profile,
  reviewed: FieldSettingsItem[],
) {
  if (reviewed.some(({ settings }) => settings.restoring)) conflict();
  const planned = await prepareFieldSettings(
    ctx,
    current,
    reviewed.map(({ settings, ...target }) => ({
      target,
      request: settings.request,
    })),
  );
  if (!isDeepStrictEqual(reviewedSettings(planned), reviewed)) conflict();
  return planned;
}

export function fieldSettingsOperations(
  fields: { native: BatchOptions; request: OptionsRequest }[],
) {
  return fields.map(({ native, request }) => ({
    change: native.profileChange.change,
    alias: request.alias,
  }));
}

export function captureFieldSettings(
  fields: PreparedSettings,
  model: z.infer<typeof profileModel>,
) {
  return fields.map(({ native, target }) => {
    const field = model.tables
      .find(({ id }) => id === target.tableId)
      ?.fields.find(({ id }) => id === target.fieldId);
    if (!field) conflict();
    const keys = native.differences.map(({ key }) => key);
    return {
      target,
      nativeName: field.name,
      inverse: native.inverse,
      initialIds: native.initialIds,
      keys,
      after: settingEvidence(field, model.fieldAliases?.[field.id], keys),
    };
  });
}

function applyBatch(
  ctx: Context,
  fields: { native: BatchOptions; request: OptionsRequest }[],
  preview: boolean,
) {
  const operations = fieldSettingsOperations(fields);
  return updateProfile(
    { query: () => ctx.q },
    ctx.actor,
    fields[0].native.profileChange,
    {
      previewColumn: preview,
      protectBusinessRecords: true,
      reviewedColumnBatch: operations,
    },
  );
}

export async function planFieldSettingsBatch(
  ctx: Context,
  current: Profile,
  requested: RequestedBatchField[] | 'restore',
): Promise<BatchReview> {
  const previous =
    requested === 'restore' ? await previousBatch(ctx, current) : undefined;
  const fields =
    previous?.fields ?? (requested === 'restore' ? conflict() : requested);
  const planned = await prepareFieldSettings(ctx, current, fields);
  await applyBatch(ctx, planned, true);
  return {
    fields: reviewedSettings(planned),
    ...(previous && { restoredRevision: previous.revision }),
  };
}

export async function saveFieldSettingsBatch(
  ctx: Context,
  current: Profile,
  review: BatchReview,
) {
  const { actor, q } = ctx;
  await fenceBusinessProfile(q, actor.id, current.id);
  const requested = review.fields.map(({ settings, ...target }) => ({
    target,
    request: settings.request,
  }));
  if (review.fields.some(({ settings }) => settings.restoring)) conflict();
  if (review.restoredRevision !== undefined) {
    const previous = await previousBatch(ctx, current);
    if (
      previous.revision !== review.restoredRevision ||
      !isDeepStrictEqual(previous.fields, requested)
    )
      conflict();
  }
  const planned = await verifyReviewedSettings(ctx, current, review.fields);
  const updated = await applyBatch(ctx, planned, false);
  if (review.restoredRevision !== undefined) {
    await appendLedger(
      q,
      batchStream(ctx, current.id),
      updated.revision,
      'profileFieldSettingsRestored',
      {},
    );
  } else {
    const fields = captureFieldSettings(planned, updated.model);
    await appendLedger(
      q,
      batchStream(ctx, current.id),
      updated.revision,
      'profileFieldSettingsChanged',
      batchLedger.parse({ fields }),
    );
  }
  return { id: updated.profileId, revision: updated.revision };
}
