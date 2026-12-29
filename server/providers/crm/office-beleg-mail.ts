import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import {
  permittedMessages,
  type EvidenceSource,
} from './office-beleg-target.js';
import { CrmError } from './schema.js';

// Mail owns its connections. Read originals before the write transaction,
// then compare their native revisions and folder membership on its connection.
export async function nativeEvidenceStamp(q: QueryAdapter, d: EvidenceSource) {
  const deny = (): never => {
    throw new CrmError('forbidden', 403);
  };
  const account = await q
    .selectFrom('mailAccounts')
    .select(['address', 'updatedAt'])
    .where('id', '=', d.accountId)
    .where('userId', '=', d.scope.userId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (
    !account ||
    String(account.address).toLowerCase() !== d.alias.toLowerCase()
  )
    return deny();
  const refs = permittedMessages(d);
  if (refs.length > 100) return deny();
  const ids = [...new Set(refs.map((m) => m.messageId))];
  const messages = ids.length
    ? await q
        .selectFrom('mailMessages')
        .select(['id', 'updatedAt', 'providerMessageId', 'draft'])
        .where('accountId', '=', d.accountId)
        .where('id', 'in', ids)
        .orderBy('id')
        .execute()
    : [];
  const folders = ids.length
    ? await q
        .selectFrom('mailMessageFolders')
        .select(['messageId', 'providerFolderId'])
        .where('accountId', '=', d.accountId)
        .where('messageId', 'in', ids)
        .orderBy('messageId')
        .orderBy('providerFolderId')
        .execute()
    : [];
  if (
    messages.length !== ids.length ||
    messages.some((m) => m.draft) ||
    refs.some(
      (m) =>
        !folders.some(
          (f) =>
            f.messageId === m.messageId && f.providerFolderId === m.folderId,
        ),
    )
  )
    return deny();
  return createHash('sha256')
    .update(JSON.stringify([d, account, messages, folders]))
    .digest('hex');
}
