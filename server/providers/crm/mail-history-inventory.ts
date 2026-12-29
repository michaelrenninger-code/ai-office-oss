import { createHash } from 'node:crypto';
import type {
  MailService,
  MailOperationContext,
} from '@nocobase/app-plugin-mail/server';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { mailboxScopes } from './mail-context.js';
import { CrmError } from './schema.js';
const source = z.strictObject({
  accountId: z.string().min(1).max(160),
  folderId: z.string().min(1).max(1024),
  direction: z.enum(['inbound', 'sent']),
  binding: z.hash('sha256'),
});
const owner = z.string().min(1).max(160);
export const inventoryRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('sources'), expectedUserId: owner }),
  source.extend({
    action: z.literal('inventory'),
    expectedUserId: owner,
    year: z.int().min(1900).max(2100),
    purpose: z.literal('inventory'),
    confirm: z.literal(true),
  }),
]);
export const inventoryResult = z.union([
  z.strictObject({
    sources: z.array(
      source.extend({ address: z.string(), folder: z.string() }),
    ),
  }),
  z.strictObject({
    count: z.int().nonnegative(),
    overlaps: z.int().nonnegative(),
    bytes: z.int().nonnegative().nullable(),
    unknownDate: z.int().nonnegative(),
    coverage: z.literal('unverified'),
  }),
]);
type Input = z.infer<typeof inventoryRequest>;
export async function historyInventory(
  q: QueryAdapter,
  mail: MailService,
  ctx: MailOperationContext,
  session: string,
  authority: string,
  input: Input,
) {
  if (!session || ctx.actorId !== input.expectedUserId)
    throw new CrmError('forbidden', 403);
  const selected = input.action === 'inventory' ? input.accountId : undefined;
  async function sources() {
    const scopes = await mailboxScopes(mail, ctx, selected);
    const result = [];
    for (const {
      id,
      address,
      syncFolderIds,
      folders,
      key,
    } of scopes.values()) {
      if (!address || !folders) continue;
      const selectedFolders = syncFolderIds && new Set(syncFolderIds);
      const folderCounts = new Map<string, number>();
      for (const { providerFolderId } of folders) {
        folderCounts.set(
          providerFolderId,
          (folderCounts.get(providerFolderId) ?? 0) + 1,
        );
      }
      for (const f of folders) {
        if (
          f.kind !== 'folder' ||
          !f.providerFolderId ||
          f.synced === false ||
          (selectedFolders && !selectedFolders.has(f.providerFolderId)) ||
          !['inbox', 'sent'].includes(f.type) ||
          folderCounts.get(f.providerFolderId) !== 1
        )
          continue;
        const binding = createHash('sha256')
          .update(
            JSON.stringify([
              'inventory',
              ctx.actorId,
              session,
              authority,
              id,
              key,
              f.id,
              f.type,
              f.name,
              f.providerFolderId,
            ]),
          )
          .digest('hex');
        result.push({
          accountId: id,
          address,
          folderId: f.providerFolderId,
          folder: f.name,
          direction: f.type === 'sent' ? 'sent' : 'inbound',
          binding,
        });
      }
    }
    return result;
  }
  if (input.action === 'sources') return { sources: await sources() };
  const verify = async () => {
    if (
      !(await sources()).some(
        (s) =>
          s.accountId === input.accountId &&
          s.folderId === input.folderId &&
          s.direction === input.direction &&
          s.binding === input.binding,
      )
    )
      throw new CrmError('forbidden', 403);
  };
  await verify();
  // Only local synchronization metadata. No provider, message body or attachment read.
  const column =
    input.direction === 'sent'
      ? 'mailMessages.sentAt'
      : 'mailMessages.receivedAt';
  const start = new Date(Date.UTC(input.year, 0, 1)).toISOString(),
    end = new Date(Date.UTC(input.year + 1, 0, 1)).toISOString();
  const base = () =>
    q
      .selectFrom('mailMessages')
      .innerJoin(
        'mailMessageFolders',
        'mailMessageFolders.messageId',
        'mailMessages.id',
      )
      .innerJoin('mailAccounts', 'mailAccounts.id', 'mailMessages.accountId')
      .where('mailMessages.accountId', '=', input.accountId)
      .where('mailAccounts.userId', '=', ctx.actorId)
      .where('mailAccounts.status', '=', 'active')
      .where('mailMessageFolders.accountId', '=', input.accountId)
      .where('mailMessageFolders.providerFolderId', '=', input.folderId)
      .where('mailMessages.draft', '=', false);
  let count = 0,
    bytes: number | null = 0,
    overlaps = 0;
  const ids = new Set<string>();
  const unknown = await base()
    .where(column, 'is', null)
    .select((eb) => [eb.fn.count('mailMessages.id').as('n')])
    .executeTakeFirstOrThrow();
  let last: string | undefined;
  for (;;) {
    ctx.signal?.throwIfAborted();
    let query = base()
      .where(column, '>=', start)
      .where(column, '<', end)
      .select([
        'mailMessages.id as id',
        'mailMessages.internetMessageId as mid',
        'mailMessages.size as size',
      ])
      .orderBy('mailMessages.id')
      .limit(500);
    if (last) query = query.where('mailMessages.id', '>', last);
    const rows = await query.execute();
    for (const row of rows) {
      count++;
      const n = Number(row.size);
      if (bytes !== null)
        bytes =
          row.size == null ||
          !Number.isSafeInteger(n) ||
          n < 0 ||
          !Number.isSafeInteger(bytes + n)
            ? null
            : bytes + n;
      if (typeof row.mid === 'string' && row.mid.trim()) {
        const id = row.mid.trim();
        if (ids.has(id)) overlaps++;
        ids.add(id);
      }
    }
    if (rows.length < 500) break;
    await verify();
    const cursor = String(rows.at(-1)?.id);
    if (cursor === last) throw new CrmError('conflict', 409);
    last = cursor;
  }
  await verify();
  return {
    count,
    bytes,
    overlaps,
    unknownDate: Number(unknown.n),
    coverage: 'unverified' as const,
  };
}
