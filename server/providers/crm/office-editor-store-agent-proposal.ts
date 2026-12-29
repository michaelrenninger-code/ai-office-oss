import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import {
  agentDevelopmentScope,
  developAgent,
} from './office-agent-development.js';
import { mutationDigest } from '@nocobase/app-server/router';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { nativeAgentCatalog } from './office-editor-provider-native.js';
import { directory } from './office-directory.js';
import {
  agentDraftView,
  agentFieldValues,
  agentTableAccess,
  officeAgentDraftView,
  officeAgentFields,
  officeAgentOptionValues,
  officeAgentProposalChanges,
  type OfficeAgentDraftView,
} from './office-editor-store-agent-definition.js';
import {
  inspectOfficeAgentDrafts,
  officeAgentSaveCommand,
  validateOfficeAgentDraft,
} from './office-editor-store-agents.js';
import { CrmError } from './schema.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const officeAgentProposalSubject = officeAgentSaveCommand.pick({
  expectedUserId: true,
  profileId: true,
  slot: true,
  expected: true,
  modelStamp: true,
});
const subjectDraft = {
  subject: officeAgentProposalSubject,
  draft: officeAgentDraftView,
};
export const officeAgentProposalInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('develop'),
    ...subjectDraft,
    goal: z.string().trim().min(1).max(4000),
    fixed: officeAgentProposalChanges.optional(),
    operationId: z.uuid(),
  }),
  z.strictObject({ action: z.literal('describe'), ...subjectDraft }),
  z.strictObject({
    action: z.literal('preview'),
    ...subjectDraft,
    changes: officeAgentProposalChanges,
  }),
  z.strictObject({
    action: z.literal('accept'),
    ...subjectDraft,
    changes: officeAgentProposalChanges,
    reviewId: digest,
    confirm: z.literal(true),
    context: digest.optional(),
  }),
]);

const fieldOption = z.strictObject({ id: z.string(), label: z.string() });
const description = z.strictObject({
  id: z.string(),
  field: z.string(),
  kind: z.enum(['text', 'select', 'multiple']),
  purpose: z.string(),
  required: z.boolean(),
  limit: z.number().optional(),
  options: z.array(fieldOption).optional(),
  defaultValue: z.union([z.string(), z.array(z.string()), z.null()]),
  currentValue: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
  access: z.enum(['edit', 'reduce']),
  dependsOn: z.array(z.string()),
});
const diffRow = z.strictObject({
  field: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});
const review = {
  reviewId: digest,
  diff: z.array(diffRow),
};
export const officeAgentProposalResult = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('description'),
    object: z.literal('agent'),
    operation: z.enum(['create', 'update']),
    expected: digest.nullable(),
    fields: z.array(description),
    modelStamp: digest.optional(),
    manualOnly: z.array(z.string()),
  }),
  z.strictObject({ status: z.literal('review'), ...review }),
  z.strictObject({ status: z.literal('blocked') }),
  z.strictObject({
    status: z.literal('developed'),
    context: digest,
    question: z.string().optional(),
    reason: z.string().optional(),
    recommended: z.int().optional(),
    choices: z
      .array(
        z.strictObject({
          label: z.string(),
          consequence: z.string(),
          changes: officeAgentProposalChanges,
          review: z.strictObject({ status: z.literal('review'), ...review }),
        }),
      )
      .min(1)
      .max(3),
  }),
  z.strictObject({
    status: z.literal('accepted'),
    ...review,
    patch: officeAgentDraftView,
  }),
  z.strictObject({
    status: z.literal('conflict'),
    diff: z.array(diffRow),
    revision: z.number().int().positive().nullable(),
  }),
]);

export type OfficeAgentProposalInput = z.infer<typeof officeAgentProposalInput>;
export type OfficeAgentProposalResult = z.infer<
  typeof officeAgentProposalResult
>;
type AgentChange = z.infer<typeof officeAgentProposalChanges>;

type AgentField = (typeof officeAgentFields)[number];
function selectable(
  field: AgentField & {
    options: readonly { id: string; value: string; label: string }[];
  },
  draft: OfficeAgentDraftView,
  current: Record<string, string>,
) {
  if (!('restrict' in field)) return field.options;
  const manual = agentFieldValues(field, draft);
  const stored = agentFieldValues(field, current);
  return field.options.filter(
    ({ id, value }) =>
      id === 'none' || (manual.includes(value) && stored.includes(value)),
  );
}

function describe(
  field: AgentField,
  draft: OfficeAgentDraftView,
  current: Record<string, string>,
  models?: readonly string[],
): z.infer<typeof description> {
  const options =
    'options' in field
      ? selectable(field, draft, current).filter(
          ({ value }) =>
            field.id !== 'model' || !models || models.includes(value),
        )
      : undefined;
  const selected = options
    ?.filter(({ value }) => agentFieldValues(field, draft).includes(value))
    .map(({ id }) => id);
  return {
    id: field.id,
    field: field.field,
    purpose: field.purpose,
    kind: field.kind,
    required: field.required,
    access: 'restrict' in field ? 'reduce' : 'edit',
    defaultValue:
      field.id === 'knowledge' ? 'none' : field.kind === 'multiple' ? [] : null,
    dependsOn: field.id === 'knowledge' ? ['tools', 'actions'] : [],
    ...('limit' in field ? { limit: field.limit } : {}),
    ...(options && {
      options: options.map(({ id, label }) => ({ id, label })),
      currentValue:
        field.kind === 'multiple' ? (selected ?? []) : (selected?.[0] ?? null),
    }),
  };
}

function proposalPatch(
  changes: AgentChange,
  draft: OfficeAgentDraftView,
  current: Record<string, string>,
) {
  const patch: OfficeAgentDraftView = {};
  for (const field of officeAgentFields) {
    const proposed = changes[field.id];
    if (proposed === undefined) continue;
    if (!('options' in field)) {
      if (typeof proposed !== 'string')
        throw new CrmError('invalidInput', 400, field.field);
      patch[field.field] = proposed;
      continue;
    }
    const ids = typeof proposed === 'string' ? [proposed] : proposed;
    const values = officeAgentOptionValues(
      selectable(field, draft, current),
      ids,
    );
    if (!values) throw new CrmError('invalidInput', 400, field.field);
    patch[field.field] = values.join(', ');
    if (field.id === 'actions') patch.Tabellen = agentTableAccess(values);
  }
  return patch;
}

function changedFields(
  before: OfficeAgentDraftView,
  after: OfficeAgentDraftView,
) {
  return Object.keys(officeAgentDraftView.shape).flatMap((key) => {
    const field = key as keyof OfficeAgentDraftView;
    const previous = before[field] ?? null;
    const next = after[field] ?? null;
    return previous === next ? [] : [{ field, before: previous, after: next }];
  });
}

// The caller binds a verified live browser session and its grant snapshot.
// Development uses the authorized model ledger. No branch saves the agent.
// Accept returns a patch for the manual form.
export async function reviewOfficeAgentProposal(
  db: DatabaseManager,
  actor: Actor,
  input: OfficeAgentProposalInput,
  verify: () => Promise<unknown>,
  model?: { agents: Agents | undefined; signal: AbortSignal },
  previewContext?: string,
): Promise<OfficeAgentProposalResult> {
  const { subject, draft } = input;
  if (
    subject.expectedUserId !== actor.id ||
    actor.origin ||
    actor.via ||
    actor.scope.identity.keyScope
  )
    throw new CrmError('forbidden', 403);
  await verify();
  const { agents, archive } = await inspectOfficeAgentDrafts(
    db,
    actor,
    subject.profileId,
  );
  if (
    subject.profileId !== 'personal' &&
    !(await directory(db, actor)).some(
      (entry) => entry.profileId === subject.profileId,
    )
  )
    throw new CrmError('forbidden', 403);
  const current = agents.find((agent) => agent.slot === subject.slot);
  const models = await nativeAgentCatalog(
    db.query(),
    actor.id,
    subject.profileId,
  );
  await verify();
  if (
    (input.action !== 'describe' && models?.stamp !== subject.modelStamp) ||
    (current?.stamp ?? null) !== subject.expected ||
    current?.archived ||
    archive[subject.slot] === '1'
  ) {
    return {
      status: 'conflict',
      revision: current?.revision ?? null,
      diff: changedFields(draft, current ? agentDraftView(current.value) : {}),
    };
  }
  if (input.action === 'describe' || input.action === 'develop') {
    const catalog: OfficeAgentProposalResult = {
      status: 'description',
      object: 'agent',
      operation: current ? 'update' : 'create',
      expected: subject.expected,
      ...(models && { modelStamp: models.stamp }),
      fields: officeAgentFields.map((field) =>
        describe(field, draft, current?.value ?? {}, models?.aliases),
      ),
      manualOnly: [
        'Rights increases',
        'Restore or copy a version',
        'Archive',
        'Save the draft',
        'Review dependent flow versions',
      ],
    };
    if (input.action === 'describe') return catalog;
    if (input.fixed) proposalPatch(input.fixed, draft, current?.value ?? {});
    return developAgent(
      db,
      actor,
      input,
      catalog,
      model?.agents,
      model?.signal,
      verify,
      (changes, context) =>
        reviewOfficeAgentProposal(
          db,
          actor,
          { action: 'preview', subject, draft, changes },
          verify,
          undefined,
          context,
        ),
    );
  }
  const context = input.action === 'accept' ? input.context : previewContext;
  const currentScope =
    context &&
    (
      await agentDevelopmentScope(
        db,
        actor,
        subject.profileId,
        subject.slot,
        'review',
      )
    ).context;
  const patch = proposalPatch(input.changes, draft, current?.value ?? {});
  const next = { ...draft, ...patch };
  validateOfficeAgentDraft(next, subject.slot, agents);
  if (
    context &&
    next.Wissen === 'Profilwissen' &&
    (!agentFieldValues(
      officeAgentFields.find((f) => f.id === 'tools')!,
      next,
    ).includes('PDF') ||
      !agentFieldValues(
        officeAgentFields.find((f) => f.id === 'actions')!,
        next,
      ).includes('lesen'))
  )
    throw new CrmError('invalidInput', 400, 'Wissen');
  if (models && !models.aliases.includes(next.Modell ?? ''))
    throw new CrmError('invalidInput', 400, 'Modell');
  const diff = changedFields(draft, next);
  if (!diff.length) throw new CrmError('invalidInput', 400);
  const reviewId = mutationDigest([
    subject,
    draft,
    describeOptionsVersion,
    ...(context ? [context, currentScope] : []),
    diff,
  ]);
  if (input.action === 'preview') return { status: 'review', reviewId, diff };
  if (input.reviewId !== reviewId) throw new CrmError('conflict', 409);
  return {
    status: 'accepted',
    reviewId,
    diff,
    patch: officeAgentDraftView.parse(
      Object.fromEntries(diff.map(({ field, after }) => [field, after])),
    ),
  };
}

const describeOptionsVersion = mutationDigest(officeAgentFields);
