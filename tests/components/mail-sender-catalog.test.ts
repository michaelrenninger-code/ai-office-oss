import { preferredReplySender } from '../../client/components/crm/mail-correspondence.js';
import type {
  MailClient,
  MailComposeInput,
  MailIdentity,
  MailSignature,
  MailMessage,
} from '@nocobase/app-plugin-mail/client';
import { expect, it, vi } from 'vitest';
import { guardMailSession } from '../../client/components/crm/mail-session-client.js';

const identity = (
  accountId: string,
  id: string,
  displayName: string,
): MailIdentity => ({
  id,
  accountId,
  displayName,
  address: id + '@example.test',
  canSend: true,
  isPrimary: false,
});
const signature = (accountId: string, id: string): MailSignature => ({
  id,
  accountId,
  name: id,
  text: id,
  isDefault: true,
  createdAt: '2027-01-01T10:00:00.000Z',
  updatedAt: '2027-01-01T10:00:00.000Z',
});

it('R23 catalog · retains only identities and signatures belonging to the selected mailbox', async () => {
  const personal = identity('personal', 'personal-alias', 'Personal sender');
  const shared = identity('shared', 'shared-alias', 'Shared sender');
  const signatureA = signature('personal', 'personal-signature');
  const signatureB = signature('shared', 'shared-signature');
  const mail = guardMailSession(
    {
      listIdentities: async () => [shared, personal],
      listSignatures: async () => [signatureB, signatureA],
    } as unknown as MailClient,
    () => true,
  );

  await expect(mail.listIdentities('personal')).resolves.toEqual([personal]);
  await expect(mail.listSignatures('personal')).resolves.toEqual([signatureA]);
  await expect(mail.listIdentities('shared')).resolves.toEqual([shared]);
  await expect(mail.listSignatures('shared')).resolves.toEqual([signatureB]);
  await expect(mail.listIdentities('unknown')).resolves.toEqual([]);
  await expect(mail.listSignatures('unknown')).resolves.toEqual([]);
});

it('R23 catalog · does not choose between duplicate bindings or competing account defaults', async () => {
  const duplicate = identity('personal', 'same', 'First name');
  const signatureA = signature('personal', 'first-signature');
  const signatureB = signature('personal', 'second-signature');
  const mail = guardMailSession(
    {
      listIdentities: async () => [
        duplicate,
        { ...duplicate, displayName: 'Second name' },
      ],
      listSignatures: async () => [signatureA, signatureB],
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.listIdentities('personal')).resolves.toEqual([]);
  await expect(mail.listSignatures('personal')).resolves.toEqual([
    { ...signatureA, isDefault: false },
    { ...signatureB, isDefault: false },
  ]);
});

it('R23 draft · refuses a receipt from the right alias with the wrong display name', async () => {
  const alias = identity('personal', 'alias', 'Personal alias name');
  const draft: MailComposeInput = {
    accountId: alias.accountId,
    identityId: alias.id,
    idempotencyKey: 'key',
    to: [],
    subject: 'Subject',
    text: 'Manual text',
  };
  const ack: MailMessage = {
    accountId: alias.accountId,
    id: 'm',
    providerMessageId: 'local-draft:key',
    from: { address: alias.address, name: alias.displayName },
    subject: draft.subject,
    text: draft.text,
    draft: true,
    folderIds: ['drafts'],
    labelIds: [],
    to: [],
    cc: [],
    bcc: [],
    replyTo: [],
    references: [],
    read: true,
    starred: false,
    todo: false,
    hasAttachments: false,
    attachments: [],
  };
  const saveDraft = vi
    .fn()
    .mockResolvedValueOnce({
      ...ack,
      from: { ...ack.from!, name: 'Another sender' },
    })
    .mockResolvedValueOnce(ack);
  const mail = guardMailSession(
    {
      listIdentities: async () => [alias],
      listAccounts: async () => [{ id: 'personal', status: 'active' }],
      saveDraft,
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.saveDraft(draft)).rejects.toThrow();
  await expect(mail.saveDraft(draft)).resolves.toEqual(ack);
});

it('selects only the unambiguous delivery alias for a CRM reply', () => {
  const primary = identity('personal', 'main', 'Main');
  const alias = identity('personal', 'alias', 'Alias');
  const other = identity('shared', 'other', 'Other mailbox');
  const message = {
    accountId: 'personal',
    from: { address: 'peer@example.test' },
    to: [{ address: alias.address }, { address: other.address }],
  } as MailMessage;
  const identities = [primary, alias, other];
  expect(preferredReplySender(message, identities)).toBe(alias);
  expect(
    preferredReplySender(
      { ...message, to: [...message.to, { address: primary.address }] },
      identities,
    ),
  ).toBeUndefined();
  expect(
    preferredReplySender(message, [
      primary,
      { ...alias, canSend: false },
      other,
    ]),
  ).toBeUndefined();
});
