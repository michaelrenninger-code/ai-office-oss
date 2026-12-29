import { allowedNativeOperands } from './office-native-records.js';
import { businessScopeId } from './office-profile-mandate.js';
import {
  formula,
  nativeOperand,
  nativeDependencies,
  compatibleOperandUnits,
  formulaInputUnit,
  type Formula,
} from './office-formula.js';
import { fieldVisible, readableChain } from './office-modul-fields.js';
import { isCaseFinanceBinding } from './office-case-finance.js';
import {
  mutationDigest,
  executeIdempotentMutation,
} from '@nocobase/app-server/router';
import {
  isUniqueConstraintViolation,
  type QueryAdapter,
  type DatabaseManager,
} from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { nativeAgentCatalog } from './office-editor-provider-native.js';
import { inspectOfficeAgentDrafts } from './office-editor-store-agents.js';
import { archiveAccess, profileRightsKey } from './office-grants.js';
import { jsonValue } from './values.js';
import { bindGrants, grantSnapshot } from './grant-snapshot.js';
import {
  officeAgentDraftView,
  officeAgentFields,
} from './office-editor-store-agent-definition.js';
import {
  officeAgentProposalResult,
  reviewOfficeAgentProposal,
} from './office-editor-store-agent-proposal.js';
import type { developerScope } from './office-flow-proposal.js';
import {
  officeProfileField,
  probeTables,
  readProfile,
  schemaProbe,
  profileModelForReader,
} from './office-profile.js';
import { measure } from './office-measure.js';
import { CrmError } from './schema.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const kind = z.enum(['field', 'agent']);
const type = z.enum([
  'Text',
  'Datum',
  'Datum und Uhrzeit',
  'Ganzzahl',
  'Dezimalzahl',
  'Ja / Nein',
  'Auswahlliste',
  'Mehrfachauswahl',
  'Währung',
  'Beziehung',
  'Zahl',
  'E-Mail',
  'Betrag',
  'Formel',
]);
const name = z.string().trim().min(1).max(140);
const criteria = z.string().trim().min(1).max(2000);
const optionLabels = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(500)
      .regex(/^[^,\p{Cc}]+$/u),
  )
  .min(1)
  .max(120);
const changes = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('field'),
    name: name.max(64),
    table: z.string().max(80),
    // This is a display label. Protected case bindings are never proposed.
    fieldEN: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^(?!case\.)[^\p{Cc}]+$/iu)
      .optional(),
    labels: optionLabels.optional(),
    initialLabels: optionLabels.optional(),
    relation: z.string().min(1).max(80).optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/u)
      .optional(),
    measure: measure.optional(),
    formula: formula.optional(),
    type,
    criteria,
  }),
  z.strictObject({
    kind: z.literal('agent'),
    name,
    model: z.string().min(1).max(80),
    skill: z.string().min(1).max(80),
    additionalSkills: z.array(z.string().min(1).max(80)).max(3).optional(),
    criteria,
  }),
]);
const origin = z.strictObject({ revision: z.int().positive(), proof: digest });
const agentFields = officeAgentProposalResult.options[0].shape.fields;
const checkStep = z.strictObject({
  field: origin.optional(),
  agent: origin.optional(),
  optionId: z.uuid().optional(),
});
export const preparationCommand = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('check'),
    ...checkStep.shape,
    additional: z.array(checkStep).min(1).max(7).optional(),
  }),
  z.strictObject({
    action: z.literal('ask'),
    kind,
    beforeRevision: z.int().positive().optional(),
  }),
  z.strictObject({
    action: z.literal('open'),
    kind,
    revision: z.int().positive(),
  }),
  z.strictObject({ action: z.literal('resume'), kind, origin }),
  z.strictObject({
    action: z.literal('later'),
    kind,
    questionId: digest,
    origin: origin.optional(),
  }),
  z.strictObject({
    action: z.literal('preview'),
    questionId: digest,
    changes,
    origin: origin.optional(),
  }),
  z.strictObject({
    action: z.literal('accept'),
    origin: origin.optional(),
    questionId: digest,
    changes,
    proof: digest,
    confirm: z.literal(true),
  }),
]);
const option = z.strictObject({ id: z.string(), label: z.string() });
const options = z.array(option);
const draft = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('field'),
    table: option,
    field: z.strictObject({
      id: z.uuid(),
      name: z.string(),
      type,
      read: z.literal(true),
      write: z.literal(false),
      options: officeProfileField.shape.options,
    }),
  }),
  z.strictObject({
    kind: z.literal('agent'),
    slot: z.string(),
    value: officeAgentDraftView,
  }),
]);
// These limits describe the proposed steps only. They are never grants.
const limits = z.strictObject({
  configure: z.literal(true),
  readRecords: z.literal(false),
  writeRecords: z.literal(false),
  activate: z.literal(false),
});
const checkedStep = z.strictObject({
  source: z
    .strictObject({
      origin,
      table: option,
      fieldId: z.uuid(),
      name,
      type,
      criteria,
      example: option.optional(),
      limits,
    })
    .optional(),
  specialist: z
    .strictObject({
      origin,
      name,
      skills: z.string(),
      criteria,
      proposedInput: z.uuid().optional(),
      limits,
    })
    .optional(),
});
export const preparationResult = z.discriminatedUnion('phase', [
  z.strictObject({
    phase: z.literal('checked'),
    profileId: z.uuid(),
    flowRevision: z.int().nonnegative(),
    goal: z.string(),
    active: z.literal(false),
    ...checkedStep.shape,
    additional: z.array(checkedStep).min(1).max(7).optional(),
    destination: z.literal('preview'),
  }),
  z.strictObject({
    phase: z.literal('question'),
    kind,
    questionId: digest,
    existing: z.array(
      z.strictObject({ choice: z.string(), label: z.string() }),
    ),
    seed: z
      .strictObject({ origin, changes, fields: agentFields.optional() })
      .optional(),
    nextBefore: z.int().positive().optional(),
    saved: z.array(z.strictObject({ revision: z.int().positive(), name })),
    formulaTables: z
      .array(
        z.strictObject({
          id: z.string(),
          fields: z.array(officeProfileField),
          native: z.array(nativeOperand).optional(),
        }),
      )
      .optional(),
    targets: options,
    choices: options,
  }),
  z.strictObject({ phase: z.literal('deferred') }),
  z.strictObject({
    phase: z.enum(['preview', 'accepted']),
    questionId: digest,
    proof: digest,
    profileId: z.uuid(),
    revision: z.int(),
    receipt: z
      .strictObject({
        revision: z.int().positive(),
        originalFlow: z.boolean(),
        flowRevision: z.int().nonnegative(),
      })
      .optional(),
    parent: origin.optional(),
    active: z.literal(false),
    criteria,
    goal: z.string(),
    draft,
  }),
]);
export type PreparationResult = z.infer<typeof preparationResult>;
export type PreparationCommand = z.infer<typeof preparationCommand>;
type Scope = Awaited<ReturnType<typeof developerScope>>;

type Review = Extract<PreparationResult, { phase: 'preview' | 'accepted' }>;
const stored = z.strictObject({
  stamp: digest,
  flowId: z.uuid(),
  flowRevision: z.int().nonnegative(),
  context: digest,
  result: preparationResult,
  inputs: changes.optional(),
});
// Derive the same identifiers when the server rechecks a pending proposal.
function resourceId(key: string) {
  return [
    key.slice(0, 8),
    key.slice(8, 12),
    '4' + key.slice(13, 16),
    '8' + key.slice(17, 20),
    key.slice(20, 32),
  ].join('-');
}
const recordKind = 'inactive-resource';
// Offer only a complete, readable dependency chain from the selected table.
// Keep display metadata separate from stored values, defaults and bindings.
function formulaSources(
  profile: Awaited<ReturnType<typeof readProfile>>,
  allowed: Set<string>,
  prices: boolean,
  permitted: z.infer<typeof nativeOperand>[],
) {
  if (!profile.canReadTables || !profile.canChangeTables) return [];
  return profile.model.tables.flatMap((table) => {
    const id = 'profile:' + table.id;
    if (
      !allowed.has(id) ||
      !readableChain(table, profile.model.tables, profile.role)
    )
      return [];
    const candidates = new Map(table.fields.map((f) => [f.id, f]));
    const native = table.kind === 'Eigene Tabelle' ? permitted : [];
    const units = new Map<string, Formula['unit'] | 'native'>(
      native.map((key) => [key, 'native']),
    );

    const seen = new Set<string>(native);
    function visit(key: string): boolean {
      if (seen.has(key)) return units.has(key);
      seen.add(key);
      const f = candidates.get(key);
      if (
        !f ||
        f.protected ||
        !fieldVisible(f, profile.role) ||
        (!prices && isCaseFinanceBinding(f.options?.fieldEN))
      )
        return false;
      const rule = f.options?.formula;
      if (rule) {
        if (
          !visit(rule.left) ||
          !visit(rule.right) ||
          !compatibleOperandUnits(
            rule,
            units.get(rule.left)!,
            units.get(rule.right)!,
          )
        )
          return false;
      }
      const unit = rule?.unit ?? formulaInputUnit(f);
      if (!unit) return false;
      units.set(key, unit);
      return true;
    }
    const fields = table.fields
      .filter((f) => visit(f.id))
      .map(({ id, name, type, options }) => ({
        id,
        name,
        type,
        read: true,
        write: false,
        ...(options && {
          options: {
            fieldEN: '',
            choices: '',
            currency: options.currency,
            relation: '',
            mandatory: false,
            initial: '',
            recordValue: '',
            visible: options.visible,
            legacy: false,
            measure: options.measure,
            formula: options.formula,
          },
        }),
      }));
    return fields.length || native.length
      ? [{ id, fields, ...(native.length && { native }) }]
      : [];
  });
}

// Separate from live agents, table definitions and runnable flow versions.
// A receipt contains a revision number only. Every read resolves current rights.
export async function prepareMissingResource(
  db: DatabaseManager,
  actor: Actor,
  scope: Scope,
  subject: {
    profileId: string;
    flowId: string;
    goal: string;
    operationId: string;
    flowRevision: number;
  },
  command: PreparationCommand,
  verify: () => Promise<void>,
  submission?: { key: string; sessionId: string },
): Promise<PreparationResult> {
  const { profileId, goal } = subject;

  const check = await bindGrants(db.query(), actor.id);
  const recheck = async () => {
    await verify();
    await check(db.query());
  };
  const deny = (): never => {
    throw new CrmError('forbidden', 403);
  };
  const stale = (): never => {
    throw new CrmError('conflict', 409);
  };
  if (command.action === 'check') {
    const steps = [command, ...(command.additional ?? [])];
    const seen = new Set<string>();
    for (const step of steps) {
      if ((!step.field && !step.agent) || (step.optionId && !step.field))
        throw new CrmError('invalidInput', 400);
      for (const kind of ['field', 'agent'] as const) {
        const ref = step[kind];
        if (!ref) continue;
        const id = kind + ':' + ref.revision;
        if (seen.has(id)) throw new CrmError('invalidInput', 400);
        seen.add(id);
      }
    }
    // Resolve only the authenticated actor's immutable receipts. Neither
    // step accepts client-provided permissions, destinations or record data.
    const read = async (
      kind: 'agent' | 'field',
      ref: z.infer<typeof origin>,
    ) => {
      const item = await prepareMissingResource(
        db,
        actor,
        scope,
        subject,
        { action: 'open', kind, revision: ref.revision },
        verify,
      );
      if (
        item.phase !== 'accepted' ||
        !item.receipt?.originalFlow ||
        item.receipt.flowRevision !== subject.flowRevision ||
        item.goal !== goal ||
        item.proof !== ref.proof ||
        item.draft.kind !== kind
      )
        return stale();
      return item;
    };
    const limits = {
      configure: true,
      readRecords: false,
      writeRecords: false,
      activate: false,
    } as const;
    const results: z.infer<typeof checkedStep>[] = [];
    const names = new Set<string>();
    for (const step of steps) {
      const plan: z.infer<typeof checkedStep> = {};
      if (step.field) {
        const item = await read('field', step.field);
        if (item.draft.kind !== 'field') return stale();
        const { field, table } = item.draft;
        const nameKey = table.id + ':' + field.name.trim().toLowerCase();
        // Two independently valid drafts can conflict in one selection.
        // This is correctable input, not a loss of access to the other steps.
        if (names.has(nameKey)) throw new CrmError('invalidInput', 400);
        names.add(nameKey);
        const relation = field.options?.relationTableId;
        if (
          relation &&
          !scope.readable.some((t) => t.id === 'profile:' + relation)
        )
          return deny();
        const example = field.options?.selection?.items.find(
          (i) => i.id === step.optionId,
        );
        if (step.optionId && !example) return stale();
        plan.source = {
          origin: step.field,
          table,
          fieldId: field.id,
          name: field.name,
          type: field.type,
          criteria: item.criteria,
          limits,
          ...(example && { example: { id: example.id, label: example.label } }),
        };
      }
      if (step.agent) {
        const item = await read('agent', step.agent);
        if (item.draft.kind !== 'agent') return stale();
        const value = item.draft.value;
        if (
          !value.Name ||
          !value.Skills ||
          value.Aufgabe !== goal ||
          value.Werkzeuge ||
          value.Aktionen ||
          (value.Tabellen && value.Tabellen !== 'Kein Zugriff')
        )
          return deny();
        plan.specialist = {
          origin: step.agent,
          name: value.Name,
          skills: value.Skills,
          criteria: item.criteria,
          limits,
          ...(plan.source && { proposedInput: plan.source.fieldId }),
        };
      }
      results.push(plan);
    }
    await recheck();
    return {
      phase: 'checked',
      profileId,
      goal,
      flowRevision: subject.flowRevision,
      active: false,
      destination: 'preview',
      ...results[0],
      ...(results.length > 1 && { additional: results.slice(1) }),
    };
  }
  const resource = 'changes' in command ? command.changes.kind : command.kind;
  if (
    !scope.preparation[resource] ||
    actor.origin ||
    actor.via ||
    actor.scope.identity.keyScope
  )
    deny();
  const parent = 'origin' in command ? command.origin : undefined;
  const key = mutationDigest([
    'office-resource-v1',
    actor.id,
    subject,
    scope.context,
    resource,
    ...(parent ? [parent] : []),
  ]);
  const slot = key.slice(0, 12);
  const agent = { expectedUserId: actor.id, profileId, slot, expected: null };
  let fields: z.infer<typeof agentFields> | undefined;
  let targets: z.infer<typeof options>,
    choices: z.infer<typeof options>,
    modelStamp: string | undefined;
  if (resource === 'agent') {
    const description = await reviewOfficeAgentProposal(
      db,
      actor,
      { action: 'describe', subject: agent, draft: {} },
      recheck,
    );
    if (
      description.status !== 'description' ||
      description.operation !== 'create'
    )
      return stale();
    if (command.action === 'resume')
      fields = description.fields.filter(
        (f) =>
          ['name', 'model', 'instruction', 'skills'].includes(f.id) &&
          f.access === 'edit',
      );
    targets = description.fields.find((f) => f.id === 'model')?.options ?? [];
    choices = description.fields.find((f) => f.id === 'skills')?.options ?? [];
    modelStamp = description.modelStamp;
  } else {
    targets = scope.readable.filter((t) => t.id.startsWith('profile:'));
    choices = type.options.map((id) => ({ id, label: id }));
  }
  if (!targets.length || !choices.length) deny();
  const stream = mutationDigest([
    recordKind,
    actor.id,
    scope.mandateId,
    profileId,
    resource,
  ]);
  const stampAt = async (q: QueryAdapter) => {
    await check(q);
    const p = await readProfile({ query: () => q }, actor, profileId);
    if (
      p.revision !== scope.profileRevision ||
      !['Team', 'Eigentümer'].includes(p.role)
    )
      return stale();
    const rights = await q
      .selectFrom('userPreferences')
      .select(['value', 'updatedAt'])
      .where('userId', '=', actor.id)
      .where('key', '=', profileRightsKey(profileId))
      .executeTakeFirst();
    const binding = await q
      .selectFrom('officeProfileBindings')
      .select(['scope', 'config'])
      .where('ownerId', '=', actor.id)
      .where('id', '=', profileId)
      .executeTakeFirst();
    const inventory =
      resource === 'agent'
        ? await inspectOfficeAgentDrafts({ query: () => q }, actor, profileId)
        : undefined;
    const models =
      resource === 'agent'
        ? await nativeAgentCatalog(q, actor.id, profileId)
        : undefined;
    if (models?.stamp !== modelStamp) return stale();
    return mutationDigest([
      await grantSnapshot(q, actor.id),
      p.revision,
      p.role,
      rights,
      binding,
      models?.stamp,
      inventory?.agents.map((a) => [a.slot, a.stamp]).sort(),
    ]);
  };
  const stamp = await stampAt(db.query());
  const permittedNative = async (prices: boolean) =>
    prices && (await businessScopeId(db.query(), actor, profileId))
      ? allowedNativeOperands(actor)
      : [];

  const questionId = mutationDigest([key, targets, choices, modelStamp, stamp]);
  const flowCurrent = async (q: QueryAdapter, id: string, revision: number) => {
    const row = await q
      .selectFrom('officeFlowVersions')
      .select('revision')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', id)
      .orderBy('revision', 'desc')
      .executeTakeFirst();
    return Number(row?.revision ?? 0) === revision;
  };
  const eligible = async (q: QueryAdapter, raw: unknown) => {
    const row = stored.safeParse(jsonValue(raw)).data;
    if (
      !row ||
      row.stamp !== stamp ||
      row.result.phase !== 'accepted' ||
      row.result.profileId !== profileId ||
      row.result.revision !== scope.profileRevision ||
      row.result.draft.kind !== resource
    )
      return;
    const d = row.result.draft;
    if (d.kind === 'field' && !targets.some((t) => t.id === d.table.id)) return;
    if (row.flowId === subject.flowId && row.context !== scope.context) return;
    if (!(await flowCurrent(q, row.flowId, row.flowRevision))) return;
    return row;
  };
  function withReceipt(
    found: z.infer<typeof stored>,
    revision: number,
  ): PreparationResult {
    if (found.result.phase !== 'accepted') return stale();
    if (!found.inputs) return found.result;
    return {
      ...found.result,
      receipt: {
        revision,
        originalFlow: found.flowId === subject.flowId,
        flowRevision: found.flowRevision,
      },
    };
  }
  const rows = db
    .query()
    .selectFrom('officeEditorLedger')
    .select(['entry', 'revision'])
    .where('stream', '=', stream)
    .where('kind', '=', recordKind);
  await recheck();
  // A profile may list drafts from other flows. Only their original
  // request may use the persisted inputs for a new, inactive proposal.
  let seed: Extract<PreparationResult, { phase: 'question' }>['seed'];
  if (parent) {
    const row = await rows
      .where('revision', '=', parent.revision)
      .executeTakeFirst();
    const source = row && (await eligible(db.query(), row.entry));
    if (
      !source ||
      source.result.phase !== 'accepted' ||
      !source.inputs ||
      source.inputs.kind !== resource ||
      source.result.proof !== parent.proof ||
      source.flowId !== subject.flowId ||
      source.flowRevision !== subject.flowRevision ||
      source.result.goal !== goal ||
      source.context !== scope.context
    )
      return stale();
    const inputs = source.inputs;
    if (inputs.kind === 'agent' && fields) {
      for (const field of fields) {
        if (field.id === 'model') field.currentValue = inputs.model;
        if (field.id === 'skills')
          field.currentValue = [
            inputs.skill,
            ...(inputs.additionalSkills ?? []),
          ];
      }
    }
    seed = { origin: parent, changes: inputs, fields };
  }
  if (command.action === 'ask' || command.action === 'resume') {
    const saved = [];
    const prices =
      resource === 'field' &&
      (await archiveAccess(db, actor, profileId))?.prices === true;
    const formulaTables =
      resource === 'field'
        ? formulaSources(
            await readProfile(db, actor, profileId),
            new Set(targets.map((t) => t.id)),
            prices,
            await permittedNative(prices),
          )
        : undefined;
    let nextBefore: number | undefined;
    if (!seed) {
      // Only scan one bounded window per request. A cursor can narrow the
      // caller's stream but cannot change the user, profile or resource type.
      const before =
        command.action === 'ask' ? command.beforeRevision : undefined;
      const window = await (before ? rows.where('revision', '<', before) : rows)
        .orderBy('revision', 'desc')
        .limit(51)
        .execute();
      if (window.length > 50) nextBefore = Number(window[49].revision);
      for (const row of window.slice(0, 50)) {
        const found = await eligible(db.query(), row.entry);
        if (found?.result.phase === 'accepted') {
          const d = found.result.draft;
          saved.push({
            revision: Number(row.revision),
            name: d.kind === 'field' ? d.field.name : d.value.Name!,
          });
        }
      }
    }
    await recheck();
    if ((await stampAt(db.query())) !== stamp) return stale();
    return {
      phase: 'question',
      kind: resource,
      questionId,
      ...(formulaTables?.length && { formulaTables }),
      targets,
      choices,
      existing:
        resource === 'agent'
          ? choices.flatMap((option) =>
              scope.agents
                .filter((agent) =>
                  agent.skills?.some(
                    (skill) =>
                      skill ===
                      officeAgentFields
                        .find((f) => f.id === 'skills')
                        ?.options.find((o) => o.id === option.id)?.value,
                  ),
                )
                .map((agent) => ({ choice: option.id, label: agent.label })),
            )
          : [],
      saved,
      ...(nextBefore && { nextBefore }),
      ...(seed && { seed }),
    };
  }
  if (command.action === 'open') {
    const row = await rows
      .where('revision', '=', command.revision)
      .executeTakeFirst();
    const found = row && (await eligible(db.query(), row.entry));
    await recheck();
    if (!found || (await stampAt(db.query())) !== stamp) return stale();
    return withReceipt(found, command.revision);
  }
  if (command.questionId !== questionId) return stale();
  if (command.action === 'later') return { phase: 'deferred' };
  const c = command.changes;
  let prepared: z.infer<typeof draft>;
  let evidence: unknown;
  if (c.kind === 'field') {
    const table = targets.find((t) => t.id === c.table);
    if (!table) return deny();
    const profile = await readProfile(db, actor, profileId);
    if (profile.revision !== scope.profileRevision) return stale();
    const prices = (await archiveAccess(db, actor, profileId))?.prices === true;
    const visible = profileModelForReader(profile.model, prices, profile);
    const target = visible.tables.find((t) => 'profile:' + t.id === table.id);
    if (!target || !profile.canReadTables) return deny();
    const id = resourceId(key);
    const selection = c.type === 'Auswahlliste' || c.type === 'Mehrfachauswahl';
    if (
      selection !== !!c.labels ||
      (c.initialLabels &&
        (!selection ||
          (c.type === 'Auswahlliste' && c.initialLabels.length !== 1) ||
          new Set(c.initialLabels).size !== c.initialLabels.length ||
          c.initialLabels.some((label) => !c.labels?.includes(label)))) ||
      (c.labels &&
        new Set(c.labels.map((label) => label.toLowerCase())).size !==
          c.labels.length) ||
      (c.type === 'Beziehung') !== !!c.relation ||
      (c.type === 'Währung') !== !!c.currency ||
      (c.type === 'Formel') !== !!c.formula ||
      (c.measure && !['Zahl', 'Ganzzahl', 'Dezimalzahl'].includes(c.type))
    )
      throw new CrmError('invalidInput', 400);
    if (c.formula) {
      const sources = formulaSources(
        profile,
        new Set([table.id]),
        prices,
        await permittedNative(prices),
      )[0];
      if (!sources) return deny();
      const { fields, native } = sources;
      const dependencies = nativeDependencies(
        [...fields, { id, options: { formula: c.formula } }],
        [id],
      );
      if (dependencies.size > 1) return deny();
      const unit = (id: string) => {
        if (native?.some((key) => key === id)) return 'native' as const;
        const source = fields.find((f) => f.id === id);
        if (!source) return deny();
        return (
          source.options?.formula?.unit ?? formulaInputUnit(source) ?? deny()
        );
      };
      if (
        !compatibleOperandUnits(
          c.formula,
          unit(c.formula.left),
          unit(c.formula.right),
        )
      )
        throw new CrmError('invalidInput', 400);
    }
    const relation = targets.find((t) => t.id === c.relation);
    if (c.relation && !relation) return deny();
    const optionId = (label: string) =>
      resourceId(mutationDigest([key, 'choice', label]));
    const settings =
      c.fieldEN || c.labels || relation || c.currency || c.measure || c.formula
        ? {
            fieldEN: c.fieldEN ?? '',
            choices: c.labels?.join(', ') ?? '',
            currency: c.currency ?? '',
            relation: relation?.label ?? '',
            mandatory: false,
            initial: c.initialLabels?.join(', ') ?? '',
            recordValue: '',
            legacy: false,
            visible: [
              profile.role === 'Eigentümer'
                ? ('Leitung' as const)
                : ('Vertrieb' as const),
            ],
            ...(c.formula && { formula: c.formula }),
            ...(c.measure && { measure: c.measure }),
            ...(relation && {
              relationTableId: relation.id.slice('profile:'.length),
            }),
            ...(c.labels && {
              selection: {
                version: 1 as const,
                items: c.labels.map((label) => ({
                  label,
                  id: optionId(label),
                })),
                initialIds: c.initialLabels?.map(optionId) ?? [],
                recordIds: [],
              },
            }),
          }
        : undefined;
    const field = {
      id,
      name: c.name,
      type: c.type,
      ...(settings && { options: settings }),
      read: true,
      write: false,
    } as const;
    if (
      target.fields.some(
        (f) => f.name.trim().toLowerCase() === c.name.toLowerCase(),
      )
    )
      return stale();
    const tables = visible.tables.map((t) =>
      t === target ? { ...t, fields: [...t.fields, field] } : t,
    );
    const input = schemaProbe.safeParse({
      profileId,
      revision: profile.revision,
      tables,
    });
    if (!input.success) throw new CrmError('invalidInput', 400);
    evidence = await probeTables(db, actor, input.data);
    prepared = { kind: 'field', table, field };
  } else {
    const skills = [c.skill, ...(c.additionalSkills ?? [])];
    if (new Set(skills).size !== skills.length)
      throw new CrmError('invalidInput', 400, 'Skills');
    if (
      !targets.some((t) => t.id === c.model) ||
      skills.some((id) => !choices.some((t) => t.id === id))
    )
      return deny();
    if (goal.length > 2000) throw new CrmError('invalidInput', 400, 'Aufgabe');
    const args = {
      subject: { ...agent, modelStamp },
      draft: {},
      changes: {
        name: c.name,
        task: goal,
        instruction: c.criteria,
        model: c.model,
        skills,
        knowledge: 'none',
        tools: [],
        actions: [],
      },
    };
    const review = await reviewOfficeAgentProposal(
      db,
      actor,
      { ...args, action: 'preview' },
      recheck,
    );
    if (review.status !== 'review') return stale();
    evidence = review.reviewId;
    prepared = {
      kind: 'agent',
      slot,
      value: officeAgentDraftView.parse(
        Object.fromEntries(review.diff.map((row) => [row.field, row.after])),
      ),
    };
    if (command.action === 'accept') {
      if (command.proof !== mutationDigest([questionId, c, prepared, evidence]))
        return stale();
      const accepted = await reviewOfficeAgentProposal(
        db,
        actor,
        { ...args, action: 'accept', reviewId: review.reviewId, confirm: true },
        recheck,
      );
      if (
        accepted.status !== 'accepted' ||
        mutationDigest(accepted.patch) !== mutationDigest(prepared.value)
      )
        return stale();
    }
  }
  const proof = mutationDigest([questionId, c, prepared, evidence]);
  if (command.action === 'accept' && command.proof !== proof) return stale();
  await recheck();
  const result: Review = {
    phase: command.action === 'accept' ? 'accepted' : 'preview',
    questionId,
    proof,
    profileId,
    revision: scope.profileRevision,
    active: false,
    criteria: c.criteria,
    goal,
    draft: prepared,
    ...(parent && { parent }),
  };

  if (command.action === 'preview') return result;
  if (!submission?.key || !submission.sessionId) return deny();
  const guard = async (q: QueryAdapter) => {
    const session = await q
      .selectFrom('session')
      .select('id')
      .where('id', '=', submission.sessionId)
      .where('userId', '=', actor.id)
      .where('expiresAt', '>', new Date())
      .executeTakeFirst();
    if (!session) throw new CrmError('unauthorized', 401);
    if (
      (await stampAt(q)) !== stamp ||
      !(await flowCurrent(q, subject.flowId, subject.flowRevision))
    )
      return stale();
  };
  const authorize = async () => {
    await recheck();
    await guard(db.query());
  };
  const receipt = await executeIdempotentMutation({
    connection: db.connection(),
    principal: actor.id,
    operation: 'officeFlows.prepareInactive',
    key: submission.key,
    input: { stream, proof },
    authorize,
    authorizeReplay: authorize,
    execute: async ({ query }) => {
      await guard(query);
      // Bind the new server-issued identity once even if a different
      // submission key arrives after further drafts have been stored.
      const identity = mutationDigest([
        stream,
        'draft-id',
        prepared.kind === 'agent' ? prepared.slot : prepared.field.id,
      ]);
      const first = await ledgerHead(query, identity);
      if (first) {
        const prior = z
          .strictObject({ proof: digest, revision: z.int().positive() })
          .safeParse(first.entry).data;
        if (first.kind !== 'inactive-reference' || prior?.proof !== proof)
          return stale();
        return { revision: prior.revision };
      }
      const head = await ledgerHead(query, stream);
      const revision = (head?.revision ?? 0) + 1;
      try {
        await appendLedger(query, identity, 1, 'inactive-reference', {
          proof,
          revision,
        });
        await appendLedger(query, stream, revision, recordKind, {
          stamp,
          flowId: subject.flowId,
          flowRevision: subject.flowRevision,
          context: scope.context,
          result,
          inputs: c,
        });
      } catch (error) {
        if (isUniqueConstraintViolation(error)) return stale();
        throw error;
      }
      await guard(query);
      return { revision };
    },
  });
  await authorize();
  const row = await rows
    .where('revision', '=', receipt.data.revision)
    .executeTakeFirst();
  const found = row && (await eligible(db.query(), row.entry));
  if (found?.result.phase !== 'accepted' || found.result.proof !== proof)
    return stale();
  return withReceipt(found, receipt.data.revision);
}
