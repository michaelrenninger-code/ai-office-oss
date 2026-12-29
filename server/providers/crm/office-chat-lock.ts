import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { appendLedger, ledgerHead } from './office-editor-store.js';
import { CrmError } from './schema.js';

const lease = z.strictObject({
  token: z.uuid(),
  expires: z.int().nonnegative(),
});
const busy = () => new CrmError('conflict', 409);

// A durable, short-lived lease serializes independent sends to this room.
// Never keep the database transaction open while waiting for the model.
// A stalled process may expire, but it can no longer publish its answer.
export async function beginChatTurn(
  db: DatabaseManager,
  room: string,
  revision: number,
) {
  const stream = createHash('sha256')
    .update(JSON.stringify(['chatLease', room]))
    .digest('hex');
  const token = randomUUID();
  const expires = Date.now() + 150000;
  const acquire = async (q: QueryAdapter) => {
    const prior = await ledgerHead(q, stream);
    if (prior) {
      const value = lease.safeParse(prior.entry).data;
      if (prior.kind !== 'chatLease' || !value || value.expires > Date.now())
        throw busy();
    }
    if (((await ledgerHead(q, room))?.revision ?? 0) !== revision) throw busy();
    const next = (prior?.revision ?? 0) + 1;
    await appendLedger(q, stream, next, 'chatLease', { token, expires });
    return next;
  };
  const next = await db
    .transaction(({ query }) => acquire(query))
    .catch(() => {
      throw busy();
    });
  const owns = async (q: QueryAdapter) => {
    const row = await ledgerHead(q, stream);
    return (
      row?.kind === 'chatLease' &&
      row.revision === next &&
      lease.safeParse(row.entry).data?.token === token
    );
  };
  return {
    current: async (q: QueryAdapter) => (await owns(q)) && Date.now() < expires,
    release: async (q: QueryAdapter) => {
      if (await owns(q))
        await appendLedger(q, stream, next + 1, 'chatLease', {
          token,
          expires: 0,
        });
    },
  };
}
