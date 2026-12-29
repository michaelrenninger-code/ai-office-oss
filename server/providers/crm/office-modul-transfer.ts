import { activationCurrent } from './office-modul-activation.js';
import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { flowDefinition } from './office-flows.js';
import { editorRevision } from './office-editor-check.js';
import { fenceFlow } from './office-editor-ledger.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { profilePermits } from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';
import type { orderAnswer } from './office-modul-chat.js';

export const transferSelection = z.strictObject({
  flowId: z.uuid(),
  revision: z.number().int().positive(),
  sequence: z.number().int().positive(),
  confirm: z.literal(true),
  agent: z.string().trim().min(1).max(140),
});
type Transfer = z.infer<typeof transferSelection>;
type Answer = ReturnType<typeof orderAnswer>;
export function answerStamp(version: string, answer: Answer) {
  return createHash('sha256')
    .update(JSON.stringify([version, answer]))
    .digest('hex');
}

// One terminal, read-only recipient task. No raw mail, model text or nested command.
export async function receiveOrder(
  query: QueryAdapter,
  actor: Actor,
  profileId: string,
  input: Transfer,
  answer: Answer,
  stamp: string,
  chatStream: string,
  turn: number,
) {
  const { flowId, revision, sequence, agent } = input;
  // Profile agent changes use the same fence as a confirmed handoff.
  await fenceFlow(query, actor.id, 'profile:' + profileId);
  const d = await activeDefinition(query, actor, profileId, input, true);
  const target = d.outputSettings;
  if (
    !d.goals.includes('O6') ||
    !target ||
    target.transfer !== agent ||
    !d.instructions.trim() ||
    !answer.length ||
    !d.agentStamp
  )
    throw new CrmError('forbidden', 403);
  const selected =
    target.subset === 'Auswahl'
      ? answer
      : answer.filter((item) => {
          const dates = answer.filter(
            (r) =>
              r.orderId === item.orderId &&
              r.lineId === item.lineId &&
              ['Wunsch', 'Bestätigung'].includes(r.kind),
          );
          return (
            dates.length === 2 &&
            dates[0].kind !== dates[1].kind &&
            dates[0].value !== dates[1].value
          );
        });
  if (!selected.length || selected.length > 100)
    throw new CrmError('conflict', 409);
  const stream = createHash('sha256')
    .update(JSON.stringify(['recipient', chatStream, turn]))
    .digest('hex');
  if (await ledgerHead(query, stream)) throw new CrmError('conflict', 409);
  const payload = selected.map((item) => {
    const fields = {
      Schlüssel: JSON.stringify([item.orderId, item.lineId, item.kind]),
      Wert: item.value,
      Beleg: item.location,
    };
    return Object.fromEntries(
      target.payload.map((field) => [field, fields[field]]),
    );
  });
  const job = {
    flowId,
    revision,
    sequence,
    agent,
    ...(target.transferSlot && { agentSlot: target.transferSlot }),
    agentStamp: d.agentStamp,
    profileId,
    stamp,
    purpose: 'Vollständigkeitsprüfung',
    fields: target.payload,
    subset: target.subset,
    turn,
  };
  await appendLedger(query, stream, 1, 'transfer-consent', job);
  // The deterministic recipient verifies completeness of the approved evidence fields.
  const complete = payload.filter((item) =>
    target.payload.every((field) => item[field]?.trim()),
  ).length;
  if (complete !== payload.length) throw new CrmError('conflict', 409);
  await appendLedger(query, stream, 2, 'transfer-received', {
    ...job,
    complete,
  });
  return { agent, complete, fields: target.payload };
}

export async function activeDefinition(
  query: QueryAdapter,
  actor: Actor,
  profileId: string,
  input: Pick<Transfer, 'flowId' | 'revision' | 'sequence'>,
  transfer = false,
) {
  const { flowId, revision, sequence } = input;
  await fenceFlow(query, actor.id, flowId);
  const state = await query
    .selectFrom('officeFlowStates')
    .select(['revision', 'state', 'sequence'])
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .orderBy('sequence', 'desc')
    .executeTakeFirst();
  if (
    state?.state !== 'active' ||
    Number(state.revision) !== revision ||
    Number(state.sequence) !== sequence
  )
    throw new CrmError('conflict', 409);
  const row = await query
    .selectFrom('officeFlowVersions')
    .select('definition')
    .where('ownerId', '=', actor.id)
    .where('flowId', '=', flowId)
    .where('revision', '=', revision)
    .executeTakeFirst();
  const d = flowDefinition.parse(jsonValue(row?.definition));
  const reader = { query: () => query };
  if (
    d.profileId !== profileId ||
    // These module launches lack the authorized CRM company context.
    d.sourceSettings?.companyCountries ||
    !(await activationCurrent(query, actor.id, {
      flowId,
      profileId,
      revision,
      sequence,
    })) ||
    !(await profilePermits(reader, actor, d, 'registered', transfer)) ||
    (await editorRevision(reader, actor, d, true, transfer)).issue ||
    (usesKnowledge(d) && !(await sheet(reader, actor, d)))
  )
    throw new CrmError('forbidden', 403);
  return d;
}
