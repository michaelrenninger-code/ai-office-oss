import type { CrmService } from './service.js';
import {
  resolveConsumerProject,
  projectDefinitions,
} from './office-campaign-project.js';
import { selectedOriginals } from './office-original-scope.js';
import { anchorFields, originalView } from './office-original-contract.js';
import { collectOriginals, originalChoices } from './office-originals.js';
import { profileRightsKey, profilePermits } from './office-grants.js';
import { excluded } from './office-source.js';
import { policyStamp } from './office-modul-activation.js';
import { readProfile } from './office-profile.js';
import { randomUUID } from 'node:crypto';
import { fitsCheck } from './office-check-contract.js';
import { reviewResult } from './office-business-review.js';
import { drawingLookup } from './office-steps.js';
import { registeredAction, registeredEvent } from './office-action-registry.js';
import { prepareOfficeAuditor } from './office-auditor-proof.js';
import type { GrantCheck } from './grant-snapshot.js';
import { executeIdempotentMutation } from '@nocobase/app-server/router';
import type { DatabaseConnection } from '@nocobase/db';
import { officeTables } from './office-audit.js';
import { recordActivation } from './office-modul-activation.js';
import { activationOverlaps } from './office-editor-overlap.js';
import { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';
import { fenceFlow } from './office-editor-ledger.js';
import { z } from 'zod';
import type { DatabaseManager } from '@nocobase/db';
import { type Actor, requireCapability } from './authorization.js';
import { CrmError } from './schema.js';
import { listOfficeFlows } from './office-flows.js';
import { previewDraft } from './office-preview.js';
import { runTrial, trialInput } from './office-trials.js';
export const stateChange = z.strictObject({
  flowId: z.uuid(),
  profileId: z.uuid(),
  revision: z.number().int().positive(),
  sequence: z.number().int().nonnegative().max(2147483646),
  state: z.enum(['active', 'paused', 'archived']),
  confirm: z.literal(true),
  proofId: z.uuid().optional(),
  acknowledged: z.array(z.string().max(80)).max(500).optional(),
});
export const stateRequest = stateChange.refine((input) =>
  input.state === 'active' ? !!input.proofId : !input.proofId,
);
export const stateResult = z.object({
  state: z.enum(['active', 'paused', 'archived']),
  sequence: z.number().int().positive(),
  revision: z.number().int().positive(),
});
async function latest(
  db: DatabaseManager,
  actor: Actor,
  input: { flowId: string; profileId: string; revision: number },
  useActive = false,
) {
  await requireCapability(actor, 'manage', 'settings');
  if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  const v = (await listOfficeFlows(db, actor))
    .filter((t) => t.flowId === input.flowId && (!useActive || t.active))
    .sort((a, b) => b.revision - a.revision)[0];
  if (
    !v ||
    v.revision !== input.revision ||
    v.definition.profileId !== input.profileId
  )
    throw new CrmError('conflict', 409);
  return v;
}
export async function changeOfficeState(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof stateChange>,
  key?: string,
  checkGrants?: GrantCheck,
) {
  // Resolve permission checks outside the receipt transaction (SQLite).
  const authorize = async () => {
    await requireCapability(actor, 'manage', 'settings');
    if (actor.origin || actor.via) throw new CrmError('forbidden', 403);
  };
  await authorize();
  const versions = (await listOfficeFlows(db, actor)).filter(
    (t) => t.flowId === input.flowId,
  );
  const v = versions.find(
    (t) =>
      t.revision === input.revision &&
      t.definition.profileId === input.profileId,
  );
  if (!v) throw new CrmError('conflict', 409);
  if (
    input.state === 'active' &&
    v.definition.sourceSettings?.formulaFields?.length &&
    v.definition.steps?.some((step) => step.type === 'Agent')
  )
    throw new CrmError(
      'forbidden',
      403,
      undefined,
      'Record-bound agent steps run only in isolated draft trials.',
    );
  if (input.state === 'active' && checkGrants && !input.proofId)
    throw new CrmError('conflict', 409);
  const auditor =
    input.state === 'active' && checkGrants
      ? await prepareOfficeAuditor(actor, checkGrants)
      : undefined;
  if (input.proofId && !auditor) throw new CrmError('conflict', 409);
  const nativeTables =
    input.state === 'active' ? await officeTables(actor) : undefined;
  const apply = async ({ query }: DatabaseConnection) => {
    await checkGrants?.(query);
    if (
      v.sequence !== input.sequence ||
      v.archived ||
      (input.state === 'active' && v.active) ||
      (input.state === 'paused' && !v.active)
    )
      throw new CrmError('conflict', 409);
    const result = {
      revision: v.revision,
      sequence: v.sequence + 1,
      state: input.state,
    };
    await fenceFlow(query, actor.id, 'profile:' + input.profileId);
    await fenceFlow(query, actor.id, v.flowId);
    if (input.state === 'active') {
      if (auditor && input.proofId) {
        const { flowId, profileId, revision, sequence, confirm, proofId } =
          input;
        await auditor.consume(query, {
          flowId,
          profileId,
          revision,
          sequence,
          confirm,
          proofId,
        });
      }
      const reader = { query: () => query };
      const checks = await previewDraft(
        reader,
        {
          ...actor,
          capabilities: { ...actor.capabilities, 'settings.manage': true },
        },
        v.definition,
        true,
        nativeTables,
      );
      if (!checks.ok) throw new CrmError('conflict', 409);
      if (
        v.definition.recipe?.values.startKind === 'E-Mail' &&
        v.definition.goals.includes('O3')
      ) {
        const states = await query
          .selectFrom('officeFlowStates')
          .select(['flowId', 'state', 'revision', 'sequence'])
          .where('ownerId', '=', actor.id)
          .orderBy('sequence', 'desc')
          .execute();
        const seen = new Set<string>();
        const others = [];
        for (const row of states) {
          const flowId = String(row.flowId);
          if (seen.has(flowId)) continue;
          seen.add(flowId);
          if (row.state !== 'active' || flowId === v.flowId) continue;
          const revision = Number(row.revision);
          const version = await query
            .selectFrom('officeFlowVersions')
            .select('definition')
            .where('flowId', '=', flowId)
            .where('ownerId', '=', actor.id)
            .where('revision', '=', revision)
            .executeTakeFirst();
          others.push({
            flowId,
            revision,
            sequence: Number(row.sequence),
            active: true,
            definition: flowDefinition.parse(jsonValue(version?.definition)),
          });
        }
        const conflicts = activationOverlaps(v, others);
        if (
          conflicts.some((x) => x.same) ||
          JSON.stringify(conflicts.map((x) => x.id)) !==
            JSON.stringify(input.acknowledged ?? [])
        )
          throw new CrmError('conflict', 409);
      }
      if (
        v.definition.steps?.some((step) => step.routes || step.resultRules) &&
        !drawingLookup(v.definition)
      )
        throw new CrmError('forbidden', 403);
      await recordActivation(
        query,
        actor.id,
        { ...input, sequence: result.sequence },
        checks,
        input.acknowledged ?? [],
        v.definition,
      );
    }
    const current = await query
      .selectFrom('officeFlowStates')
      .select(['sequence', 'revision', 'state'])
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', v.flowId)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (Number(current?.sequence ?? 0) !== input.sequence)
      throw new CrmError('conflict', 409);
    if (input.state !== 'paused') {
      const newest = await query
        .selectFrom('officeFlowVersions')
        .select('revision')
        .where('ownerId', '=', actor.id)
        .where('flowId', '=', v.flowId)
        .orderBy('revision', 'desc')
        .executeTakeFirst();
      if (Number(newest?.revision) !== input.revision)
        throw new CrmError('conflict', 409);
    }
    await query
      .insertInto('officeFlowStates')
      .values({
        ...result,
        ownerId: actor.id,
        flowId: v.flowId,
        changedAt: new Date().toISOString(),
      })
      .execute();
    return result;
  };
  if (key === undefined) return db.transaction(apply);
  return (
    await executeIdempotentMutation({
      key,
      principal: actor.id,
      operation: 'officeFlows.state',
      input,
      connection: db.connection(),
      authorize,
      authorizeReplay: authorize,
      execute: apply,
    })
  ).data;
}
export const dispatchInput = trialInput.extend({
  sequence: z.number().int().positive(),
  startView: z.number().int().min(1).max(20).optional(),
});
export async function dispatchOfficeTest(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof dispatchInput>,
  checkGrants?: GrantCheck,
  key?: string,
) {
  const v = await latest(db, actor, input, true);
  if (!v.active) throw new CrmError('conflict', 409);
  const { startView, sequence, ...trial } = input;
  if (!sequence || sequence !== v.sequence) throw new CrmError('conflict', 409);
  if (v.launchBlocked) throw new CrmError('forbidden', 403);
  const trigger =
    startView === undefined
      ? registeredEvent(v)
      : registeredAction(v, startView)?.trigger;
  if (!trigger || input.trigger !== trigger)
    throw new CrmError('conflict', 409);
  return runTrial(
    db,
    actor,
    trial,
    v.sequence,
    checkGrants,
    undefined,
    undefined,
    key,
  );
}

// Only the approved definition determines the source view and trigger.
// The caller supplies evidence, never workflow actions or simulated replies.
const manualInput = dispatchInput.pick({
  flowId: true,
  profileId: true,
  revision: true,
  sequence: true,
  source: true,
});
export const originalsInput = manualInput
  .omit({ source: true })
  .extend(anchorFields)
  .refine((v) => [v.mail, v.context, v.calendar].filter(Boolean).length <= 1);
export const originalsResult = originalView.array();
export const calculationInput = z.union([
  manualInput,
  originalsInput.safeExtend({ original: originalView.shape.token }),
]);

export async function listBusinessOriginals(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof originalsInput>,
  checkGrants: GrantCheck,
  service?: CrmService,
) {
  const {
    flowId,
    profileId,
    revision,
    sequence,
    mail,
    context,
    calendar,
    projectId,
  } = input;
  const authorize = async () => {
    const v = await latest(db, actor, input, true);
    const d = v.definition;
    if (
      v.sequence !== sequence ||
      !d.businessCheck ||
      !fitsCheck(d) ||
      d.sourceSettings?.companyCountries ||
      d.sourceSettings?.formulaFields?.length ||
      v.knowledgeReview
    )
      throw new CrmError('conflict', 409);
    if (
      actor.scope.identity.keyScope ||
      v.launchBlocked ||
      !registeredAction(v, Number(d.sourceSettings?.akView)) ||
      !(await profilePermits(db, actor, d, undefined, true))
    )
      throw new CrmError('forbidden', 403);
    const profile = await readProfile(db, actor, profileId);
    const binding = await db
      .query()
      .selectFrom('officeProfileBindings')
      .select(['config', 'revision'])
      .where('id', '=', profileId)
      .where('ownerId', '=', actor.id)
      .executeTakeFirst();
    const selection = z
      .object({
        draft: z.literal(false),
        personalOnly: z.never().optional(),
        companies: z.array(z.string()),
        contacts: z.array(z.string()),
      })
      .safeParse(jsonValue(binding?.config)).data;
    if (profile.model.info?.private !== false || !selection)
      throw new CrmError('forbidden', 403);
    const query = db.query();
    const campaign = d.businessCheck.id === 'akquise-ruecklauf';
    if (projectId && !campaign) throw new CrmError('forbidden', 403);
    if (
      !projectId &&
      campaign &&
      (await projectDefinitions(query, actor.id)).some(
        (row) => row.profileId === profileId,
      )
    )
      throw new CrmError('forbidden', 403);
    const project =
      projectId &&
      (await resolveConsumerProject(query, actor, projectId, profileId));
    const policy = await policyStamp(db.query(), actor.id, profileId);
    const scope = JSON.stringify([
      binding,
      actor.id,
      profileId,
      profile.revision,
      policy,
      flowId,
      revision,
      sequence,
      d.businessCheck,
      mail,
      context,
      calendar,
      ...(project ? [project] : []),
    ]);
    return {
      scope,
      selection,
      check: d.businessCheck.id,
      settings: d.sourceSettings!,
    };
  };
  const { scope, check, settings, selection } = await authorize();
  if (context && !selection[context.entity].includes(context.id)) return [];
  // A history-bound definition must never fall back to a profile-wide picker.
  if (calendar && check !== 'np-visit-change') return [];
  if (settings.view === 'Aktueller Verlauf' && !mail && !context && !calendar)
    return [];
  if (settings.origin === 'E-Mail' && !settings.parts.includes('Mailtext'))
    return [];
  const rights = await db
    .query()
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', profileRightsKey(profileId))
    .executeTakeFirst();
  const actions =
    z
      .object({ 'Aktionen je Profil': z.string() })
      .safeParse(jsonValue(rights?.value))
      .data?.['Aktionen je Profil'].split(/,\s*/u) ?? [];
  const attachments =
    (settings.origin !== 'E-Mail' || settings.parts.includes('Anhänge')) &&
    actions.includes('Anhänge');
  const mailText = actions.includes('Mailtext');
  const rows = await collectOriginals({
    db,
    actor,
    profileId,
    check,
    projectId,
    service,
    attachments,
    mailText,
    calendar,
    mail,
    context,
  });
  if ((await authorize()).scope !== scope) throw new CrmError('conflict', 409);
  await checkGrants(db.query());
  const visible = selectedOriginals(rows, selection, input);
  return originalChoices(visible, scope).filter(
    ({ source }) => !excluded(settings, 'manual', { source }),
  );
}
export const calculationResult = z.strictObject({
  review: reviewResult.omit({ source: true }),
  text: z.string(),
});
export async function calculateBusinessEvidence(
  db: DatabaseManager,
  actor: Actor,
  input: z.infer<typeof calculationInput>,
  checkGrants: GrantCheck,
  service?: CrmService,
) {
  const v = await latest(db, actor, input, true);
  const d = v.definition;
  if (
    !d.businessCheck ||
    !fitsCheck(d) ||
    v.sequence !== input.sequence ||
    d.sourceSettings?.companyCountries ||
    v.knowledgeReview
  )
    throw new CrmError('conflict', 409);
  const action = registeredAction(v, Number(d.sourceSettings?.akView));
  if (!action) throw new CrmError('forbidden', 403);
  const { sequence, profileId, revision, flowId } = input;
  const resolve = async () => {
    if ('source' in input) return input.source;
    const rows = await listBusinessOriginals(
      db,
      actor,
      input,
      checkGrants,
      service,
    );
    const match = rows.find((row) => row.token === input.original);
    if (!match) throw new CrmError('conflict', 409);
    return match.source;
  };
  const source = await resolve();
  const report = await runTrial(
    db,
    actor,
    {
      profileId,
      revision,
      flowId,
      source,
      trigger: action.trigger,
      eventId: randomUUID(),
    },
    sequence,
    checkGrants,
    undefined,
    undefined,
    { mode: 'evaluate', fromOriginal: 'original' in input },
  );
  const output = report.outputs.find((o) => o.goal === 'O1');
  if (!report.businessReview || report.status !== 'completed' || !output)
    throw new CrmError('validation', 400, 'source');
  if ('original' in input && (await resolve()) !== source)
    throw new CrmError('conflict', 409);
  return calculationResult.parse({
    review: report.businessReview,
    text: output.text,
  });
}
