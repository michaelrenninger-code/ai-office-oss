import { createHash } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { trialRules } from './office-flow-rules.js';
import { flowDefinition } from './office-flows.js';
import { instructionIssue } from './office-instruction.js';
import { effectiveInstructionRules } from './office-instruction-rules.js';
import {
  manualReceipt,
  manualRequest,
  officeManualContext,
} from './office-manual-context.js';
import { readProfile, resolveOfficeProfileRules } from './office-profile.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

export const instructionReviewInput = z.strictObject({
  request: manualRequest,
  runId: manualReceipt.shape.runId,
  expectedRevision: manualReceipt.shape.revision,
  expectedStamp: manualReceipt.shape.stamp.optional(),
});
type Reason =
  | 'unavailable'
  | 'stale'
  | 'ruleConflict'
  | 'knowledgeUnavailable'
  | 'instructionConflict';
const blocked = (reason: Reason) => ({ status: 'blocked', reason }) as const;

// Needs the same fresh, personal session as a manual preview. The exact
// company comes from the checked run, never from a rule, name, or payload.
export async function reviewOfficeInstructions(
  db: DatabaseManager,
  freshActor: () => Promise<Actor | null | undefined>,
  input: unknown,
) {
  const { request, runId, expectedRevision, expectedStamp } =
    instructionReviewInput.parse(input);
  if (
    request.context.entity !== 'companies' ||
    request.goals.length !== 1 ||
    request.goals[0] !== 'O1' ||
    request.selection.mode !== 'marked' ||
    request.selection.ids.length !== 1 ||
    request.selection.ids[0] !== request.context.id
  )
    return blocked('unavailable');

  const resolve = async () => {
    const actor = await freshActor();
    if (!actor) return blocked('unavailable');
    const { profileId, flowId, revision, sequence } = request;
    try {
      const session = await officeManualContext(db, actor, {
        action: 'check',
        request,
        expectedRevision,
      });
      if (
        !('live' in session) ||
        session.receipt.runId !== runId ||
        session.live.targets.length !== 1 ||
        session.live.targets[0].id !== session.live.context.id
      )
        return blocked('unavailable');
      const companyId = session.live.context.id;
      const row = await db
        .query()
        .selectFrom('officeFlowVersions')
        .select('definition')
        .where('ownerId', '=', actor.id)
        .where('flowId', '=', flowId)
        .where('revision', '=', revision)
        .executeTakeFirst();
      const saved = flowDefinition.safeParse(jsonValue(row?.definition));
      if (!saved.success || saved.data.profileId !== profileId)
        return blocked('stale');
      if (
        saved.data.steps ||
        saved.data.agent ||
        saved.data.recipe ||
        saved.data.documentSkill ||
        saved.data.knowledgeStamp
      )
        return blocked('unavailable');
      if (instructionIssue({ ...saved.data, goals: request.goals }, [], true))
        return blocked('instructionConflict');

      const day = new Date().toISOString().slice(0, 10);
      const profile = await readProfile(db, actor, profileId);
      const visible = await resolveOfficeProfileRules(
        db,
        actor,
        profileId,
        async () => companyId,
      );
      const selected = await trialRules(db, actor, saved.data);
      if (
        profile.revision !== session.live.profileRevision ||
        visible.revision !== profile.revision ||
        (selected && selected.revision !== profile.revision)
      )
        return blocked('stale');
      const rules = effectiveInstructionRules(profile.model.rules ?? [], {
        companyId,
        day,
        knowledge: visible.rules.some((rule) => rule.kind === 'knowledge'),
        selected: selected?.rules,
      });
      if (rules.status !== 'ready') return rules;

      const stamp = createHash('sha256')
        .update(
          JSON.stringify([
            session.receipt.stamp,
            session.receipt.revision,
            runId,
            row?.definition,
            visible.stamp,
            rules.rules,
          ]),
        )
        .digest('hex');
      return {
        status: 'ready',
        stamp,
        flowId,
        profileId,
        revision,
        sequence,
        runId,
        runRevision: session.receipt.revision,
        companyId,
        profileRevision: profile.revision,
        instruction: saved.data.instructions,
        rules: rules.rules,
      } as const;
    } catch (error) {
      if (error instanceof CrmError) {
        if (error.status === 409) return blocked('stale');
        if (error.status === 401 || error.status === 403)
          return blocked('unavailable');
      }
      throw error;
    }
  };

  const before = await resolve();
  if (before.status !== 'ready') return before;
  if (expectedStamp !== undefined && before.stamp !== expectedStamp)
    return blocked('stale');
  const current = await resolve();
  if (current.status !== 'ready' || current.stamp !== before.stamp)
    return blocked('stale');
  return current;
}
