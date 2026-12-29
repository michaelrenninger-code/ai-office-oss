import type { QueryAdapter } from '@nocobase/db';
import { jsonValue } from './values.js';
export async function ledgerHead(q: QueryAdapter, stream: string) {
  const row = await q
    .selectFrom('officeEditorLedger')
    .select(['entry', 'revision', 'kind'])
    .where('stream', '=', stream)
    .orderBy('revision', 'desc')
    .executeTakeFirst();
  return row
    ? {
        revision: Number(row.revision),
        kind: String(row.kind),
        entry: jsonValue(row.entry),
      }
    : undefined;
}
export async function appendLedger(
  q: QueryAdapter,
  stream: string,
  revision: number,
  kind: string,
  entry: unknown,
) {
  await q
    .insertInto('officeEditorLedger')
    .values({
      stream,
      revision,
      kind,
      entry: JSON.stringify(entry),
      createdAt: new Date().toISOString(),
    })
    .execute();
}
