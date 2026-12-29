import type { MailMessage } from '@nocobase/app-plugin-mail/server';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';

const copySchema = z.strictObject({
  id: z.string(),
  uidValidity: z.string(),
  uid: z.string(),
  updatedAt: z.number(),
});
const folderSchema = z.strictObject({ id: z.string(), path: z.string() });
export const moveEvidenceSchema = z.strictObject({
  account: z.string(),
  content: z.string(),
  direction: z.enum(['quarantine', 'restore']),
  from: folderSchema,
  to: folderSchema,
  session: z.string(),
  source: copySchema.optional(),
});
export type MoveEvidence = z.infer<typeof moveEvidenceSchema>;

type Target = { accountId: string; messageId: string };
type Location = {
  accountId: string;
  messageId: string;
  id: string;
  uidValidity: string;
  uid: number | string;
  providerFolderId: string;
  status: string;
  invalidationReason: string | null;
  updatedAt: Date | string;
};

function locations(query: QueryAdapter, target: Target) {
  return query
    .selectFrom<Location>('mailMessageImapLocations')
    .select([
      'id',
      'uidValidity',
      'uid',
      'providerFolderId',
      'status',
      'invalidationReason',
      'updatedAt',
    ])
    .where('accountId', '=', target.accountId)
    .where('messageId', '=', target.messageId);
}

export async function quarantineSource(
  query: QueryAdapter,
  target: Target,
  path: string,
) {
  const copies = await locations(query, target)
    .where('status', 'in', ['valid', 'pending'])
    .execute<Location>();
  const [copy] = copies;
  if (
    copies.length !== 1 ||
    !copy ||
    copy.status !== 'valid' ||
    copy.providerFolderId !== path
  )
    return;
  const updatedAt = new Date(copy.updatedAt).getTime();
  if (!Number.isFinite(updatedAt)) return;
  return {
    id: copy.id,
    uidValidity: String(copy.uidValidity),
    uid: String(copy.uid),
    updatedAt,
  };
}

// Read the plugin's committed IMAP mapping. A synced folder badge, a new copy,
// or a native pending mapping cannot certify that the original copy was moved.
export async function committedQuarantineMove(
  query: QueryAdapter,
  target: Target,
  evidence: MoveEvidence,
  message: MailMessage,
): Promise<boolean> {
  const bound = evidence.source;
  if (!bound) return false;
  const copies = await locations(query, target)
    .where((where) =>
      where.or([
        where('id', '=', bound.id),
        where('status', 'in', ['valid', 'pending']),
      ]),
    )
    .execute<Location>();
  const source = copies.find(({ id }) => id === bound.id);
  const destination = copies.find(({ status }) => status === 'valid');
  if (
    copies.length !== 2 ||
    !source ||
    !destination ||
    source.status !== 'invalid' ||
    source.invalidationReason !== 'moved' ||
    source.providerFolderId !== evidence.from.path ||
    String(source.uidValidity) !== bound.uidValidity ||
    String(source.uid) !== bound.uid ||
    destination.providerFolderId !== evidence.to.path ||
    destination.invalidationReason != null
  )
    return false;
  const committedAt = new Date(source.updatedAt).getTime();
  if (
    !(committedAt > bound.updatedAt) ||
    new Date(destination.updatedAt).getTime() !== committedAt
  )
    return false;

  const stored = await query
    .selectFrom<{
      accountId: string;
      id: string;
      updatedAt: string | Date;
      providerMessageId: string;
    }>('mailMessages')
    .select(['updatedAt', 'providerMessageId'])
    .where('accountId', '=', target.accountId)
    .where('id', '=', target.messageId)
    .executeTakeFirst<{
      updatedAt: string | Date;
      providerMessageId: string;
    }>();
  return (
    !!stored &&
    !!message.updatedAt &&
    stored.providerMessageId === message.providerMessageId &&
    new Date(stored.updatedAt).getTime() ===
      new Date(message.updatedAt).getTime()
  );
}
