import { flowModuleKeys } from '../../../shared/office-flow-modules.js';
import { checkBinding, fitsCheck } from './office-check-contract.js';
import {
  profileVisibility,
  requireProfileMandate,
} from './office-profile-mandate.js';
import { validStoredGraph } from './office-routing.js';
import { sameCompanyCountrySelection } from './office-editor-country.js';
import { verifyNativeBindings } from './office-native-bindings.js';
import { trialRules } from './office-flow-rules.js';
import type { QueryAdapter } from '@nocobase/db';
import type { GrantCheck } from './grant-snapshot.js';
import { executeIdempotentMutation } from '@nocobase/app-server/router';
import { fenceFlow } from './office-editor-ledger.js';
import { activationCurrent } from './office-modul-activation.js';
import { profilePermits } from './office-grants.js';
import {
  agentInventory,
  agentSteps,
  editorRevision,
  refreshAgentBindings,
  syncAgentMirror,
  transferAgent,
  transferAgentField,
} from './office-editor-check.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { sourceSettings } from './office-source.js';
import { officeAgentSlot, officeSteps, validSequence } from './office-steps.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { CrmError } from './schema.js';
import { type Actor, requireCapability } from './authorization.js';
import { jsonValue } from './values.js';

const label = z.string().trim().min(1).max(140);
const goal = z.enum(['O1', 'O2', 'O3', 'O4', 'O5', 'O6']);
const field = z.string().trim().max(140);
export const outputSettings = z.strictObject({
  format: z
    .enum(['Kurz mit Belegen', 'Detailansicht', 'Bericht'])
    .describe('Presentation of the visible result.'),
  write: z
    .enum(['Ergänzen', 'Änderung vorschlagen'])
    .describe('Requested table effect, subject to mapping and review.'),
  file: z.enum(['Original', 'Arbeitsfassung', 'Bericht', 'Abschnitt ergänzen']),
  folder: field.describe(
    'Relative target folder pattern for the document draft.',
  ),
  communication: z.enum([
    'Textvorschlag',
    'Postfachentwurf',
    'Einzelmail · Probe',
    'Serie · Probe',
  ]),
  recipient: field.describe(
    'Recipient text for the communication draft or simulation.',
  ),
  task: field.describe('Title of the proposed task.'),
  owner: z.enum(['Ich', 'Team', 'Prüfdienst']),
  transfer: field.describe('Target profile agent for the simulated handoff.'),
  transferSlot: officeAgentSlot.optional(),
  subset: z.enum(['Nur Abweichung', 'Auswahl']),
  payload: z
    .array(z.enum(['Schlüssel', 'Wert', 'Beleg']))
    .max(3)
    .refine((a) => a.length === new Set(a).size),
  review: z.enum(['Einzeln', 'Zusammen']),
});
export const flowDefinition = z
  .strictObject({
    isTemplate: z.boolean().optional(),
    moduleKey: z.enum(flowModuleKeys).optional(),
    businessCheck: checkBinding.optional(),
    name: label.describe('Displayed title of the private flow draft.'),
    profileId: z.uuid(),
    profileName: label,
    agentStamp: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    knowledgeStamp: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    documentSkill: z.enum(['invoice', 'order']).optional(),
    agent: z
      .string()
      .trim()
      .max(140)
      .optional()
      .describe(
        'Legacy profile agent binding where no explicit agent step exists.',
      ),
    agentSlot: officeAgentSlot.optional(),
    kind: z.enum(['automation', 'workflow', 'chat']),
    start: z
      .enum(['manual', 'event', 'both', 'dialog'])
      .describe('Start modes that can be simulated for the draft.'),
    event: z
      .string()
      .trim()
      .max(250)
      .describe(
        'Exact event name for event-based starts. Custom labels are supported for simulation.',
      ),
    ruleIds: z
      .array(z.uuid())
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    ruleStamp: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    instructions: z
      .string()
      .trim()
      .max(8000)
      .describe(
        'Human-readable flow task. It does not grant tool or data access.',
      ),
    steps: officeSteps.optional(),
    recipe: z
      .strictObject({
        id: z.string().regex(/^[a-z0-9-]{1,60}$/),
        groups: z
          .array(
            z.strictObject({
              name: label,
              members: z
                .array(
                  z
                    .string()
                    .max(180)
                    .regex(/^[^@\s]*@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i),
                )
                .min(1)
                .max(50)
                .refine((a) => new Set(a).size === a.length),
              shared: z.boolean(),
            }),
          )
          .max(30)
          .refine(
            (a) =>
              new Set(a.map((g) => g.name.toLowerCase())).size === a.length,
          )
          .optional(),
        prompts: z.array(z.string().max(2000)).max(20).optional(),
        sources: z
          .array(
            z.strictObject({
              id: z.uuid(),
              name: label,
              text: z
                .string()
                .trim()
                .min(1)
                .refine((text) => Buffer.byteLength(text, 'utf8') <= 65536),
              read: z.boolean(),
              version: z.number().int().positive(),
            }),
          )
          .max(20)
          .refine(
            (s) =>
              new Set(s.map((x) => x.id)).size === s.length &&
              new Set(s.map((x) => x.name.toLowerCase())).size === s.length,
          )
          .optional(),
        values: z
          .record(
            z.string().regex(/^[A-Za-z]{1,40}$/),
            z.union([
              z.string().max(2000),
              z.array(z.string().max(180)).max(50),
            ]),
          )
          .refine((v) => Object.keys(v).length <= 90),
      })
      .optional(),
    sourceSettings: sourceSettings.optional(),
    outputSettings: outputSettings.optional(),
    goals: z
      .array(goal)
      .min(1)
      .max(6)
      .describe(
        'Requested result channels. Each channel is checked against the profile grant.',
      ),
    mapping: z
      .array(
        z.strictObject({
          source: label,
          table: label,
          field: label,
          sourceBinding: z
            .strictObject({ table: z.uuid(), field: z.uuid(), type: label })
            .optional(),
          binding: z
            .strictObject({ table: z.uuid(), field: z.uuid(), type: label })
            .optional(),
        }),
      )
      .max(100),
  })
  .refine(fitsCheck)
  .refine(validStoredGraph)
  .refine((value) => validSequence(value.kind, value.steps))
  .refine((value) => (value.kind === 'chat') === (value.start === 'dialog'))
  .refine((value) => new Set(value.goals).size === value.goals.length)
  .refine(
    (value) => value.goals.includes('O2') === Boolean(value.mapping.length),
  )
  .refine(
    (value) => ['event', 'both'].includes(value.start) === Boolean(value.event),
  )
  .refine(
    ({
      sourceSettings,
      kind,
      start,
      event,
      goals,
      outputSettings,
      agent,
      agentSlot,
      steps,
    }) =>
      sourceSettings?.offerMinimumCents === undefined ||
      (kind === 'automation' &&
        start === 'event' &&
        event === 'Antwort fehlt' &&
        goals.length === 1 &&
        goals[0] === 'O5' &&
        outputSettings?.owner === 'Ich' &&
        !!outputSettings.task &&
        !sourceSettings.trigger &&
        !steps?.length &&
        !agent &&
        !agentSlot),
    {
      path: ['sourceSettings', 'offerMinimumCents'],
      message: 'offerReminderSettings',
    },
  )
  .refine(
    (d) => {
      const source = d.sourceSettings;
      if (!source?.formulaFields?.length) return true;
      const recordBound = source.formulaFields.every(
        ({ recordId }) => !!recordId,
      );
      const reviewedProposal =
        (d.kind === 'automation' && d.start === 'manual') ||
        (recordBound &&
          d.kind === 'chat' &&
          d.start === 'dialog' &&
          source.akChat);
      const isolatedReadSteps =
        recordBound &&
        ((d.kind === 'workflow' && d.start === 'manual') ||
          (d.kind === 'chat' && d.start === 'dialog')) &&
        d.steps?.some(
          (step) =>
            step.type === 'Agent' &&
            step.action === 'Lesen' &&
            step.scope.includes('Wert'),
        );
      if (isolatedReadSteps) {
        return (
          !d.event &&
          d.goals.length === 1 &&
          d.goals[0] === 'O1' &&
          !d.mapping.length &&
          !d.businessCheck
        );
      }
      return (
        reviewedProposal &&
        !d.event &&
        d.goals.length === 1 &&
        d.goals[0] === 'O1' &&
        !d.mapping.length &&
        !d.steps &&
        !d.agent &&
        !d.agentSlot &&
        !d.agentStamp &&
        !d.recipe &&
        !d.ruleIds?.length &&
        !d.ruleStamp &&
        !d.documentSkill &&
        !d.knowledgeStamp &&
        source.akView === '9' &&
        source.view === 'Auswahl' &&
        ['Kunde', 'Tabelle', 'Bericht'].includes(source.origin) &&
        source.readTables.includes('crm:crmCompanies') &&
        source.readTables.every(
          (table) =>
            table === 'crm:crmCompanies' || table === 'crm:crmContacts',
        ) &&
        !source.fileSource &&
        !source.trigger &&
        !source.filter &&
        !source.except &&
        !source.parts.length &&
        !source.secondary &&
        source.depth === 1 &&
        source.conditions.every((condition) => condition === 'Profil passt')
      );
    },
    {
      path: ['sourceSettings', 'formulaFields'],
      message:
        'A formula source requires a reviewed company proposal or a read-only agent trial with record references.',
    },
  )
  // Only the manual CRM company context can resolve this field with row
  // permissions. Other launch paths cannot apply a country allowlist.
  .refine(
    ({ sourceSettings: source, start, goals }) =>
      !source?.companyCountries ||
      ((start === 'manual' || start === 'dialog') &&
        goals.length === 1 &&
        goals[0] === 'O1' &&
        source.readTables.length === 1 &&
        source.readTables[0] === 'crm:crmCompanies' &&
        ['Kunde', 'Tabelle', 'Bericht'].includes(source.origin) &&
        source.view !== 'Aktueller Verlauf' &&
        !source.filter &&
        !source.except &&
        source.conditions.every((condition) => condition === 'Profil passt')),
  );
// Read retained revisions unchanged. Validate the final event on every new write.
export function triggerMatches(definition: z.infer<typeof flowDefinition>) {
  const trigger = definition.sourceSettings?.trigger;
  return !trigger || trigger.event === definition.event;
}

export const saveFlow = z.strictObject({
  flowId: z.uuid(),
  expectedRevision: z.number().int().min(0).max(2147483646),
  definition: flowDefinition.refine(triggerMatches, {
    path: ['sourceSettings', 'trigger', 'event'],
    message: 'triggerEvent',
  }),
});
export const flowVersion = z.object({
  flowId: z.uuid(),
  revision: z.number().int().positive(),
  savedAt: z.string(),
  archived: z.boolean().optional(),
  active: z.boolean().optional(),
  launchBlocked: z.boolean().optional(),
  knowledgeReview: z.boolean().optional(),
  sequence: z.number().int().optional(),
  definition: flowDefinition,
});
export async function listOfficeFlows(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
) {
  await requireCapability(actor, 'manage', 'settings');
  const rows = await db
    .query()
    .selectFrom('officeFlowVersions')
    .select(['flowId', 'revision', 'savedAt', 'definition'])
    .where('ownerId', '=', actor.id)
    .orderBy('savedAt', 'desc')
    .orderBy('revision', 'desc')
    .execute();
  const states = await db
    .query()
    .selectFrom('officeFlowStates')
    .select(['flowId', 'state', 'revision', 'sequence'])
    .where('ownerId', '=', actor.id)
    .orderBy('sequence', 'desc')
    .execute();
  const byId = new Map<string, (typeof states)[number]>();
  for (const state of states)
    if (!byId.has(String(state.flowId))) byId.set(String(state.flowId), state);
  const visible = await profileVisibility(db.query(), actor);
  const grants = new Map<string, ReturnType<typeof sheet>>();
  return Promise.all(
    rows
      .map((row) =>
        flowVersion.parse({ ...row, definition: jsonValue(row.definition) }),
      )
      .filter((v) => visible(v.definition.profileId))
      .map(async (v) => {
        const d = v.definition;
        let knowledgeReview = false;
        if (usesKnowledge(d)) {
          const cacheKey = JSON.stringify([
            d.profileId,
            d.steps
              ?.filter((s) => s.type === 'Agent' && s.pdf)
              .map((s) => [s.agentSlot, s.agent, s.action]),
          ]);
          if (!grants.has(cacheKey))
            grants.set(cacheKey, sheet(db, actor, d, false));
          const source = await grants.get(cacheKey);
          knowledgeReview = !source || source.stamp !== d.knowledgeStamp;
        }
        const status = byId.get(String(v.flowId));
        const active =
          status?.state === 'active' && Number(status.revision) === v.revision;
        const launchBlocked =
          active &&
          (knowledgeReview ||
            !!actor.origin ||
            !!actor.via ||
            !(await activationCurrent(db.query(), actor.id, {
              profileId: d.profileId,
              flowId: v.flowId,
              revision: v.revision,
              sequence: Number(status.sequence),
            })) ||
            !(await profilePermits(db, actor, d)) ||
            !!(await editorRevision(db, actor, d, true)).issue);
        return {
          ...v,
          launchBlocked,
          knowledgeReview,
          sequence: Number(status?.sequence ?? 0),
          archived:
            status?.state === 'archived' &&
            Number(status.revision) === v.revision,
          active,
        };
      }),
  );
}

type FlowDefinition = z.infer<typeof flowDefinition>;
export type AgentSelections = ReadonlyMap<string, string>;

// Older forms may omit slot fields. A stable selection only changes through
// an explicit selector resolved and reviewed by the proposal service.
export function retainAgentBindings(
  definition: FlowDefinition,
  prior: FlowDefinition | undefined,
  selections: AgentSelections = new Map(),
): FlowDefinition {
  function retain(
    field: string,
    next: { agent?: string; agentSlot?: string },
    previous?: { agent?: string; agentSlot?: string },
  ) {
    const selected = selections.get(field);
    if (selected !== undefined && next.agentSlot === selected) return selected;
    if (next.agentSlot && next.agentSlot !== previous?.agentSlot)
      throw new CrmError('conflict', 409);
    if (previous?.agentSlot && !next.agentSlot && previous.agent !== next.agent)
      throw new CrmError('conflict', 409);
    return previous?.agentSlot;
  }
  const target = definition.outputSettings;
  if (target) {
    const previous = prior?.outputSettings;
    const transferSlot = retain(
      transferAgentField,
      { agent: target.transfer, agentSlot: target.transferSlot },
      previous && {
        agent: previous.transfer,
        agentSlot: previous.transferSlot,
      },
    );
    definition = { ...definition, outputSettings: { ...target, transferSlot } };
  }
  const priorSteps = new Map(prior?.steps?.map((step) => [step.id, step]));
  const priorBoundNames = new Set(
    prior &&
      agentSteps(prior).flatMap((step) => (step.agentSlot ? [step.agent] : [])),
  );
  const steps = definition.steps?.map((step) => {
    const previous = priorSteps.get(step.id);
    if (
      step.type === 'Agent' &&
      previous?.type !== 'Agent' &&
      !selections.has(step.id) &&
      priorBoundNames.has(step.agent)
    )
      throw new CrmError('conflict', 409);
    return {
      ...step,
      agentSlot:
        step.type === 'Agent'
          ? retain(
              step.id,
              step,
              previous?.type === 'Agent' ? previous : undefined,
            )
          : undefined,
    };
  });

  if (steps?.some((step) => step.type === 'Agent'))
    return syncAgentMirror({ ...definition, steps });
  const priorFirst = prior?.steps?.find((step) => step.type === 'Agent');
  if (
    priorFirst &&
    !selections.has('agent') &&
    ((priorFirst.agentSlot === definition.agentSlot &&
      !!definition.agentSlot) ||
      priorFirst.agent === definition.agent)
  )
    return { ...definition, steps, agent: undefined, agentSlot: undefined };
  return {
    ...definition,
    steps,
    agentSlot: retain('agent', definition, priorFirst ? undefined : prior),
  };
}

export async function legacyAgentReviewRequired(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  draft: FlowDefinition,
  prior: FlowDefinition | undefined,
) {
  if (!prior) return false;
  const priorSteps = new Map(prior.steps?.map((step) => [step.id, step]));
  const steps = draft.steps?.filter((step) => step.type === 'Agent') ?? [];
  const target = transferAgent(draft);
  const oldTarget = transferAgent(prior);
  const retainsLegacy =
    !!(
      target?.agent &&
      !target.agentSlot &&
      oldTarget &&
      !oldTarget.agentSlot &&
      oldTarget.agent === target.agent
    ) ||
    (steps.length
      ? steps.some((step) => {
          const previous = priorSteps.get(step.id);
          return (
            !step.agentSlot &&
            previous?.type === 'Agent' &&
            !previous.agentSlot &&
            previous.agent === step.agent
          );
        })
      : !!draft.agent &&
        !draft.agentSlot &&
        !prior.steps?.some((step) => step.type === 'Agent') &&
        !prior.agentSlot &&
        draft.agent === prior.agent);
  return (
    retainsLegacy && !!(await editorRevision(db, actor, prior, true)).issue
  );
}

// The unique constraint serializes competing edits. No update or deletion of history.
export async function saveOfficeFlow(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof saveFlow>,
  key?: string,
  checkGrants?: GrantCheck,
  proposalChecks?: {
    beforeSave: (query: QueryAdapter) => Promise<void>;
    beforeReplay: () => Promise<void>;
    agentSelections?: AgentSelections;
  },
) {
  const authorize = async () => {
    await requireCapability(actor, 'manage', 'settings');
    if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  };
  // The HTTP entry point binds native grants. Check profile permissions on
  // the same connection, including when reading back a prior receipt.
  const checkAccess = async (
    query: QueryAdapter,
    definition = input.definition,
  ) => {
    await requireProfileMandate(query, actor, definition.profileId);
    if (!checkGrants) return;
    await checkGrants(query);
    const current = { query: () => query };
    const { readProfile } = await import('./office-profile.js');
    const profile = await readProfile(current, actor, definition.profileId);
    if (
      !(await profilePermits(
        current,
        actor,
        definition,
        profile.model.sample,
        false,
        true,
      ))
    )
      throw new CrmError('forbidden', 403);
  };
  const save = async (query: QueryAdapter) => {
    await checkAccess(query);
    const { definition } = input;
    if (!triggerMatches(definition)) throw new CrmError('invalidInput');
    if (agentSteps(definition).length || definition.goals.includes('O6'))
      await fenceFlow(query, actor.id, 'profile:' + definition.profileId);
    await proposalChecks?.beforeSave(query);
    return persistFlow(
      { query: () => query },
      actor,
      input,
      proposalChecks?.agentSelections,
    );
  };
  if (key === undefined) {
    await authorize();
    return db.transaction(({ query }) => save(query));
  }
  // Keep the definition out of the platform receipt. Only the owner can
  // reload the immutable revision, including on a retry after a lost response.
  const receipt = await executeIdempotentMutation({
    key,
    principal: actor.id,
    operation: 'officeFlows.save',
    input,
    connection: db.connection(),
    authorize,
    authorizeReplay: async () => {
      await authorize();
      await proposalChecks?.beforeReplay();
    },
    execute: async ({ query }) => {
      const saved = await save(query);
      return { flowId: saved.flowId, revision: saved.revision };
    },
  });
  const row = await db
    .query()
    .selectFrom('officeFlowVersions')
    .select(['flowId', 'revision', 'definition', 'savedAt'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', receipt.data.flowId)
    .where('revision', '=', receipt.data.revision)
    .executeTakeFirst();
  if (!row) throw new CrmError('conflict', 409);
  const saved = flowVersion.parse({
    ...row,
    definition: jsonValue(row.definition),
  });
  // An initial selection in the request may lack the stored approval stamp.
  await checkAccess(db.query(), saved.definition);
  return saved;
}
// Both the manual save and its read-only developer review resolve the same
// (ID, caption) pairs in the current user's authorized inventory.
export async function formAgentSelections(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  definition: FlowDefinition,
  prior?: FlowDefinition,
) {
  const target = transferAgent(definition, true);
  const oldTarget = prior && transferAgent(prior, true);
  const verifyTarget =
    target?.agentSlot &&
    (definition.goals.includes('O6') ||
      target.agentSlot !== oldTarget?.agentSlot);
  if (verifyTarget || agentSteps(definition).some((step) => step.agentSlot)) {
    // The form sends the chosen slot and caption. A changed binding must
    // still identify that exact active entry in this profile at commit time.
    const inventory = await agentInventory(db, actor, definition);
    const chosen = new Map<string, string>();
    const verify = (
      id: string,
      ref: { agent?: string; agentSlot?: string },
      before?: { agent?: string; agentSlot?: string },
    ) => {
      if (!ref.agentSlot) return;
      const live = inventory?.agents.find((row) => row.slot === ref.agentSlot);
      if (
        !live ||
        (live.a.Name !== ref.agent &&
          !(before?.agentSlot === ref.agentSlot && before.agent === ref.agent))
      )
        throw new CrmError('conflict', 409);
      chosen.set(id, ref.agentSlot);
    };
    const steps = definition.steps?.filter((s) => s.type === 'Agent') ?? [];
    if (!steps.length) verify('agent', definition, prior);
    for (const step of steps)
      verify(
        step.id,
        step,
        prior?.steps?.find((s) => s.id === step.id),
      );
    if (verifyTarget) verify(transferAgentField, target, oldTarget);
    return chosen;
  }
  return new Map<string, string>();
}
async function persistFlow(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  input: z.infer<typeof saveFlow>,
  selections?: AgentSelections,
) {
  const { flowId, expectedRevision } = input;
  let definition = structuredClone(input.definition);
  // Only a new, explicit save may upgrade legacy labels. Existing bindings
  // are authoritative, including invalid ones that must fail the audit.
  if (definition.mapping.some((m) => !m.binding || !m.sourceBinding)) {
    const { readProfile, profileTables } = await import('./office-profile.js');
    const profile = await readProfile(db, actor, definition.profileId);
    const tables = profileTables(
      profile.model,
      profile.profileId,
      profile.role,
    ).filter((t) => t.id.startsWith('profile:'));
    for (const m of definition.mapping) {
      const origins = tables.flatMap((t) =>
        t.readable
          .filter((f) => t.name + '.' + f.name === m.source)
          .map((f) => ({ table: t.id.slice(8), field: f.id, type: f.type })),
      );
      const targets = tables.flatMap((t) =>
        t.bindings
          .filter((f) => t.name === m.table && f.name === m.field)
          .map((f) => ({ table: t.id.slice(8), field: f.id, type: f.type })),
      );
      if (origins.length === 1) m.sourceBinding ??= origins[0];
      if (targets.length === 1) m.binding ??= targets[0];
    }
  }
  const latest = async () =>
    await db
      .query()
      .selectFrom('officeFlowVersions')
      .select(['revision', 'definition'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', flowId)
      .orderBy('revision', 'desc')
      .executeTakeFirst();
  const previous = await latest();
  const prior = previous
    ? flowDefinition.parse(jsonValue(previous.definition))
    : undefined;
  if (
    Number(previous?.revision ?? 0) !== expectedRevision ||
    (prior && prior.profileId !== definition.profileId) ||
    // Only the reviewed editor may change the set, even to a smaller one.
    !sameCompanyCountrySelection(
      prior?.sourceSettings?.companyCountries,
      definition.sourceSettings?.companyCountries,
    )
  )
    throw new CrmError('conflict', 409);
  if (
    definition.documentSkill &&
    (definition.documentSkill !== prior?.documentSkill ||
      definition.kind !== prior?.kind ||
      definition.goals.includes('O3') !== prior?.goals.includes('O3'))
  ) {
    const { readProfile } = await import('./office-profile.js');
    const { profileRightsKey } = await import('./office-grants.js');
    const { flowDocumentSkillChoices } =
      await import('./office-flow-contract.js');
    const profile = await readProfile(db, actor, definition.profileId);
    const row = await db
      .query()
      .selectFrom('userPreferences')
      .select('value')
      .where('userId', '=', actor.id)
      .where('key', '=', profileRightsKey(definition.profileId))
      .executeTakeFirst();
    if (
      !flowDocumentSkillChoices(
        definition,
        row && { value: jsonValue(row.value) },
        profile.model.sample,
      ).includes(definition.documentSkill)
    )
      throw new CrmError('forbidden', 403);
  }
  await verifyNativeBindings(
    db.query(),
    actor.id,
    flowId,
    prior,
    definition,
    false,
  );
  selections ??= await formAgentSelections(db, actor, definition, prior);
  definition = retainAgentBindings(definition, prior, selections);
  const staleLegacy = await legacyAgentReviewRequired(
    db,
    actor,
    definition,
    prior,
  );
  definition = await refreshAgentBindings(db, actor, definition, !staleLegacy);
  definition.ruleStamp = (await trialRules(db, actor, definition, true))?.stamp;
  const agent = await editorRevision(db, actor, definition, false);
  const knowledge = await sheet(db, actor, definition, false);
  const entry = {
    flowId,
    revision: expectedRevision + 1,
    savedAt: new Date().toISOString(),
    definition: {
      ...definition,
      agentStamp: staleLegacy ? undefined : agent.stamp,
      knowledgeStamp: knowledge?.stamp,
    },
  };
  try {
    await db
      .query()
      .insertInto('officeFlowVersions')
      .values({
        ...entry,
        id: randomUUID(),
        ownerId: actor.id,
        definition: JSON.stringify(entry.definition),
      })
      .execute();
  } catch (error) {
    if (Number((await latest())?.revision ?? 0) !== expectedRevision)
      throw new CrmError('conflict', 409);
    throw error;
  }
  return entry;
}
