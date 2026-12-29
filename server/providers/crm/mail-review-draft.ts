import type { UserPreferencesService } from '@nocobase/app-plugin-users/server';
import type { DatabaseConnection, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { reviewSelection } from './mail-review-selection.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

// A preference is limited to 4096 bytes. Each vote has a fixed 32-character
// sender key and at most seven ASCII characters of value. Keep old flat drafts
// readable and publish all parts in the same submission transaction.
const pageSize = 80;
const manifest = z.strictObject({
  senderVotes: z
    .int()
    .min(pageSize + 1)
    .max(5000),
});
export const senderDraftKey = /^office\.mail\.review\.[a-f0-9]{64}$/u;
const parts = (key: string, count: number) =>
  Array.from(
    { length: Math.ceil(count / pageSize) },
    (_, index) => key + '.part.' + index,
  );

export async function readSenderDraft(
  q: QueryAdapter,
  userId: string,
  key: string,
) {
  // A single statement reads one consistent revision, including during a save.
  const rows = await q
    .selectFrom('userPreferences')
    .select(['key', 'value'])
    .where('userId', '=', userId)
    .where('key', 'in', [key, ...parts(key, 5000)])
    .execute();
  const values = new Map(rows.map((row) => [row.key, jsonValue(row.value)]));
  if (!values.has(key)) return undefined;
  const root = values.get(key);
  const marker = manifest.safeParse(root);
  if (!marker.success) return reviewSelection.parse(root);
  const count = marker.data.senderVotes;
  const votes: Record<string, string> = {};
  for (const [index, part] of parts(key, count).entries()) {
    const group = reviewSelection.safeParse(values.get(part));
    if (
      !group.success ||
      Object.keys(group.data).length !==
        Math.min(pageSize, count - index * pageSize)
    )
      throw new CrmError('conflict', 409);
    Object.assign(votes, group.data);
  }
  if (Object.keys(votes).length !== count) throw new CrmError('conflict', 409);
  return reviewSelection.parse(votes);
}

export async function saveSenderDraft(
  connection: DatabaseConnection,
  preferences: UserPreferencesService,
  userId: string,
  key: string,
  value: Record<string, string>,
  previous: unknown,
) {
  const entries = Object.entries(reviewSelection.parse(value));
  const old = manifest.safeParse(previous);
  const keys = entries.length > pageSize ? parts(key, entries.length) : [];
  for (const [i, part] of keys.entries()) {
    await preferences.set(
      userId,
      part,
      Object.fromEntries(entries.slice(i * pageSize, (i + 1) * pageSize)),
      connection,
    );
  }
  await preferences.set(
    userId,
    key,
    keys.length ? { senderVotes: entries.length } : value,
    connection,
  );
  // The service's remove() cannot join this transaction. Delete only the
  // obsolete parts of this user's own previously recorded draft.
  const obsolete = old.success
    ? parts(key, old.data.senderVotes).slice(keys.length)
    : [];
  if (obsolete.length)
    await connection.query
      .deleteFrom('userPreferences')
      .where('userId', '=', userId)
      .where('key', 'in', obsolete)
      .execute();
}
