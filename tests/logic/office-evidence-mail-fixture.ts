import type { QueryAdapter } from '@nocobase/db';
export async function insertEvidenceMail(
  q: QueryAdapter,
  accountId: string,
  id: string,
  at: number,
) {
  const date = new Date(at).toISOString();
  await q
    .insertInto('mailMessages')
    .values({
      id,
      accountId,
      providerMessageId: id,
      references: '[]',
      sender: '{}',
      recipients: '{}',
      replyTo: '[]',
      attachments: '[]',
      subject: 'Fixture',
      sortAt: date,
      receivedAt: date,
      createdAt: date,
      updatedAt: date,
    })
    .execute();
  await q
    .insertInto('mailMessageFolders')
    .values({ accountId, messageId: id, providerFolderId: 'INBOX' })
    .execute();
}
