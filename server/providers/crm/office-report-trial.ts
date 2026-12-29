import { createHash } from 'node:crypto';
import {
  isUniqueConstraintViolation,
  type DatabaseManager,
} from '@nocobase/db';
import type {
  GraphIdentity,
  GraphPorts,
  GraphCheckpoint,
} from './office-b7-graph.js';
import type { IsolatedReviewer } from './office-b-trial-brief.js';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { matchReportSource } from './office-report-source.js';
import { CrmError } from './schema.js';

function stream({ ownerId, profileId, flowId, eventId }: GraphIdentity) {
  return createHash('sha256')
    .update(
      JSON.stringify(['isolated-graph', ownerId, profileId, flowId, eventId]),
    )
    .digest('hex');
}
// Isolated synthetic evidence only. A unique ledger revision owns each transition.
export function isolatedCheckpoints(
  db: DatabaseManager,
): Pick<GraphPorts, 'load' | 'save'> {
  if (process.env.NODE_ENV !== 'test') throw new CrmError('forbidden', 403);
  return {
    async load(identity) {
      const row = await ledgerHead(db.query(), stream(identity));
      if (!row) return;
      const entry = row.entry as GraphCheckpoint;
      if (
        row.kind !== 'trialGraph' ||
        entry.sequence !== row.revision ||
        entry.identity.revision !== identity.revision
      )
        throw new CrmError('conflict', 409);
      return entry;
    },
    async save(identity, previous, next) {
      if (
        next.sequence !== (previous ?? 0) + 1 ||
        stream(identity) !== stream(next.identity) ||
        identity.revision !== next.identity.revision
      )
        throw new CrmError('conflict', 409);
      try {
        return await db.transaction(async ({ query }) => {
          const key = stream(identity);
          if (((await ledgerHead(query, key))?.revision ?? null) !== previous)
            return false;
          await appendLedger(query, key, next.sequence, 'trialGraph', next);
          return true;
        });
      } catch (error) {
        if (isUniqueConstraintViolation(error)) return false;
        throw error;
      }
    },
  };
}
export const reviewReport: IsolatedReviewer = async (brief) => {
  if (
    process.env.NODE_ENV !== 'test' ||
    brief.source.kind !== 'Beleg' ||
    brief.action !== 'Lesen' ||
    !brief.skills.includes('Abgleich')
  )
    throw new CrmError('forbidden', 403);
  const result = matchReportSource(brief.source.content);
  if (!result) throw new CrmError('conflict', 409);
  return { stepId: brief.stepId, ...result };
};
