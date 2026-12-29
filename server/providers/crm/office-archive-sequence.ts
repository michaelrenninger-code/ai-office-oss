import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { grantSnapshot } from './grant-snapshot.js';
import type { OfficeRun } from './office-b-contract.js';
import { readOfficeBEvent } from './office-b-events.js';
import { assignedOfficeMessage } from './office-b-profile.js';
import {
  sequenceItem,
  type OfficeSequence,
  type OfficeTestPort,
} from './office-b-runtime.js';
import {
  editorTransaction,
  recordEditorRevision,
} from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { profileRightsKey, readDocumentGrant } from './office-grants.js';
import { policyStamp } from './office-modul-activation.js';
import { requireProfileMandate } from './office-profile-mandate.js';
import { CrmError } from './schema.js';

const sequenceSchema = z.array(sequenceItem).min(2).max(50);
const approved = z.strictObject({
  stamp: z.string(),
  sequence: sequenceSchema,
});
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
function deny(): never {
  throw new CrmError('forbidden', 403);
}
// Only the isolated server provisions the archive and passes reviewed local
// plans. No user-controlled target adapter, clock or grant crosses an API.
export function isolatedArchiveSequence(
  db: DatabaseManager,
  actor: Actor,
  now: () => number,
  startAt: number,
  approvedUntil: number,
  archiveId: string,
): OfficeTestPort & { approve: (items: OfficeSequence) => Promise<void> } {
  const stream = (run: OfficeRun) =>
    hash(['archive-sequence', actor.id, run.binding.mandateId, run.runId]);
  async function check(q: QueryAdapter, run: OfficeRun) {
    const { binding: b, event } = run;
    if (
      process.env.NODE_ENV !== 'test' ||
      actor.origin ||
      actor.via ||
      b.actorId !== actor.id ||
      b.kind !== 'automation' ||
      b.dependencyId !== archiveId ||
      b.rightsId !== profileRightsKey(b.profileId) ||
      event.source !== 'mail' ||
      run.effect.actionId !== 'archive' ||
      now() < startAt ||
      now() >= approvedUntil
    )
      deny();
    await requireProfileMandate(q, actor, b.profileId);
    const rights = await readDocumentGrant(
      { query: () => q },
      actor,
      b.profileId,
    );
    const actions = rights?.access.actions.split(',').map((a) => a.trim());
    if (
      !rights ||
      rights.access.role === 'Leser' ||
      !actions?.includes('Datei ablegen') ||
      !actions.includes('Freigeben') ||
      !actions.includes('Anhänge')
    )
      deny();
    const source = await readOfficeBEvent(q, b.mandateId, event);
    if (
      source?.origin !== 'synthetic' ||
      source.occurredAt < startAt ||
      source.occurredAt > now()
    )
      deny();
    const assignment = await assignedOfficeMessage(q, run);
    if (!assignment || assignment.at > source.occurredAt) deny();
    const account = await q
      .selectFrom('mailAccounts')
      .select('id')
      .where('id', '=', event.accountId)
      .where('userId', '=', actor.id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    const state = await q
      .selectFrom('officeFlowStates')
      .select(['state', 'revision', 'sequence'])
      .where('flowId', '=', b.definitionId)
      .where('ownerId', '=', actor.id)
      .orderBy('sequence', 'desc')
      .executeTakeFirst();
    if (
      !account ||
      state?.state !== 'active' ||
      Number(state.revision) !== b.revision
    )
      deny();
    return {
      assignment,
      stamp: hash([
        b,
        event,
        state.sequence,
        assignment,
        startAt,
        approvedUntil,
        await policyStamp(q, actor.id, b.profileId),
        await grantSnapshot(q, actor.id),
      ]),
    };
  }
  return {
    now,
    async approve(items) {
      const sequence = sequenceSchema.parse(items);
      const first = sequence[0].run;
      if (
        new Set(sequence.map((s) => s.stepId)).size !== sequence.length ||
        new Set(sequence.map((s) => s.run.effect.targetId)).size !==
          sequence.length ||
        sequence.some(
          ({ run }) =>
            run.runId !== first.runId ||
            run.effect.actionId !== 'archive' ||
            !isDeepStrictEqual(run.binding, first.binding) ||
            !isDeepStrictEqual(run.event, first.event),
        )
      )
        deny();
      await editorTransaction(db, actor, first.binding.mandateId, async (q) => {
        const { stamp } = await check(q, first);
        const key = stream(first);
        const head = await ledgerHead(q, key);
        if (
          head?.kind === 'archive-sequence' &&
          isDeepStrictEqual(head.entry, { stamp, sequence })
        )
          return;
        await recordEditorRevision(
          q,
          key,
          (head?.revision ?? 0) + 1,
          'archive-sequence',
          { stamp, sequence },
        );
      });
    },
    async current(q, run) {
      const head = await ledgerHead(q, stream(run));
      if (head?.kind !== 'archive-sequence') return;
      const { stamp, sequence } = approved.parse(head.entry);
      const match = sequence.find((s) => isDeepStrictEqual(s.run, run));
      if (!match) return;
      const live = await check(q, run);
      if (stamp !== live.stamp) return;
      return {
        run: match.run,
        sequence,
        approvedRequestId: match.requestId,
        approvedUntil,
        approved: true,
        stopped: false,
        targetVersion: archiveId,
        budget: { kind: 'free' },
        resolved: true,
        startAt,
        manuallyCompleted: false,
        allowedEntries: [{ via: 'event', event: run.event }],
        stops: {
          global: false,
          mandate: false,
          account: false,
          definition: false,
        },
        assignment: live.assignment,
      };
    },
  };
}
