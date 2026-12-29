import type {
  MailClient,
  MailComposeInput,
  MailMessage,
} from '@nocobase/app-plugin-mail/client';
import { expect, it, vi } from 'vitest';
import { guardMailSession } from '../../client/components/crm/mail-session-client.js';

const input: MailComposeInput = {
  accountId: 'personal',
  identityId: 'alias',
  draftKey: 'draft-key',
  idempotencyKey: 'draft-key',
  to: [],
  subject: 'Synthetic subject',
  text: 'Synthetic text',
};

const listAccounts = async () => [{ id: 'personal', status: 'active' }];
const identity = {
  accountId: 'personal',
  id: 'alias',
  address: 'alias@example.test',
  canSend: true,
};
const original: MailMessage = {
  accountId: 'personal',
  draft: true,
  id: 'local-id',
  providerMessageId: 'local-draft:draft-key',
  from: { address: identity.address },
  to: [],
  cc: [],
  bcc: [],
  read: true,
  starred: false,
  todo: false,
  hasAttachments: false,
  folderIds: ['drafts'],
  labelIds: [],
  replyTo: [],
  references: [],
  subject: input.subject,
  text: input.text,
  attachments: [],
};

it('R22 draft transport · rejects a late draft receipt from another mailbox or operation', async () => {
  const saveDraft = vi
    .fn()
    .mockResolvedValueOnce({ ...original, accountId: 'shared' })
    .mockResolvedValueOnce({
      ...original,
      providerMessageId: 'local-draft:other',
    })
    .mockResolvedValueOnce(original);
  const mail = guardMailSession(
    {
      saveDraft,
      listAccounts,
      listIdentities: async () => [identity],
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.saveDraft(input)).rejects.toThrow();
  await expect(mail.saveDraft(input)).rejects.toThrow();
  await expect(mail.saveDraft(input)).resolves.toEqual(original);
});

it('R22 draft transport · discards a late acknowledgement after sender loss and rejects reopened drafts with a foreign identity', async () => {
  let available = [identity];
  const pending = Promise.withResolvers<MailMessage>();
  const started = Promise.withResolvers<void>();
  const saveDraft = vi.fn(() => {
    started.resolve();
    return pending.promise;
  });
  const primary = {
    ...identity,
    id: 'primary',
    address: 'primary@example.test',
  };
  const getMessage = vi.fn().mockResolvedValue(original);
  const mail = guardMailSession(
    {
      saveDraft,
      listAccounts,
      getMessage,
      listIdentities: async () => available,
    } as unknown as MailClient,
    () => true,
  );

  const save = mail.saveDraft(input);
  await started.promise;
  available = [primary];
  pending.resolve(original);
  await expect(save).rejects.toThrow('sender is unavailable');
  await expect(
    mail.saveDraft({
      ...input,
      draftMessageId: original.id,
      identityId: primary.id,
    }),
  ).rejects.toThrow('sender is unavailable');
  expect(saveDraft).toHaveBeenCalledTimes(1);

  getMessage.mockResolvedValueOnce({ ...original, accountId: 'shared' });
  await expect(mail.getMessage('personal', original.id)).rejects.toThrow(
    'draft changed',
  );
  getMessage.mockResolvedValueOnce({ ...original, id: 'other-draft' });
  await expect(mail.getMessage('personal', original.id)).rejects.toThrow(
    'draft changed',
  );
});

it('R22 draft transport · refuses a receipt that loses attachments or changes the referenced original', async () => {
  const attachmentId = 'outbound-attachment';
  const saveDraft = vi
    .fn()
    .mockResolvedValueOnce({
      ...original,
      draftRevision: 1,
      draftSource: { forwardOfMessageId: 'original' },
    })
    .mockResolvedValueOnce({
      ...original,
      draftRevision: 1,
      draftSource: { forwardOfMessageId: 'different-original' },
      attachments: [{ id: 'retained', outboundAttachmentId: attachmentId }],
    });
  const mail = guardMailSession(
    {
      saveDraft,
      listAccounts,
      listIdentities: async () => [identity],
    } as unknown as MailClient,
    () => true,
  );
  const forwardedMail = {
    ...input,
    draftRevision: 1,
    forwardOfMessageId: 'original',
    attachmentIds: [attachmentId],
  };
  await expect(mail.saveDraft(forwardedMail)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(forwardedMail)).rejects.toThrow('draft changed');
});

it('rechecks the selected replacement alias after obtaining the exact draft', async () => {
  const alternate = {
    ...identity,
    id: 'alternate',
    address: 'alternate@example.test',
  };
  const draft = { ...original, draftRevision: 7 };
  let available = [identity, alternate];
  const pending = Promise.withResolvers<MailMessage>();
  const saveDraft = vi.fn().mockResolvedValue({
    ...draft,
    from: { address: alternate.address },
    draftRevision: 8,
  });
  const getMessage = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(draft);
  const listIdentities = vi.fn(async () => available);
  const mail = guardMailSession(
    {
      saveDraft,
      getMessage,
      listIdentities,
      listAccounts,
    } as unknown as MailClient,
    () => true,
  );
  const change = {
    ...input,
    draftMessageId: draft.id,
    draftRevision: 8,
    identityId: alternate.id,
  };
  const operation = mail.saveDraft(change);
  expect(listIdentities).not.toHaveBeenCalled();
  available = [identity];
  pending.resolve(draft);
  await expect(operation).rejects.toThrow('sender is unavailable');
  expect(saveDraft).not.toHaveBeenCalled();

  available = [identity, alternate];
  getMessage.mockResolvedValueOnce({
    ...draft,
    scheduledSend: { id: 'scheduled' },
  });
  await expect(mail.saveDraft(change)).rejects.toThrow('draft changed');
  expect(saveDraft).not.toHaveBeenCalled();
  await expect(mail.saveDraft(change)).resolves.toMatchObject({
    from: { address: alternate.address },
  });
  expect(saveDraft).toHaveBeenCalledExactlyOnceWith(change);
  getMessage.mockResolvedValueOnce({ ...draft, draftRevision: 8 });
  await expect(mail.saveDraft(change)).resolves.toMatchObject({
    draftRevision: 8,
  });
  expect(saveDraft).toHaveBeenCalledTimes(2);
});

it('accepts a lost draft reply only when the exact edited envelope reappears under its original operation key', async () => {
  const change = {
    ...input,
    to: [{ address: 'unfinished recipient field' }],
    cc: [{ address: 'reviewer@example.test', name: 'Local reviewer' }],
    bcc: [{ address: 'private@example.test' }],
  };
  const expected = {
    ...original,
    to: change.to,
    cc: change.cc,
    bcc: change.bcc,
  };
  const saveDraft = vi
    .fn()
    .mockRejectedValueOnce(Error('lost after local save'))
    .mockResolvedValueOnce({ ...expected, bcc: [] })
    .mockResolvedValueOnce({ ...expected, text: 'older content' })
    .mockResolvedValueOnce(expected);
  const mail = guardMailSession(
    {
      saveDraft,
      listAccounts,
      listIdentities: async () => [identity],
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.saveDraft(change)).rejects.toThrow('lost after local save');
  await expect(mail.saveDraft(change)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(change)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(change)).resolves.toEqual(expected);
  expect(saveDraft.mock.calls).toEqual([
    [change],
    [change],
    [change],
    [change],
  ]);
});

it('accepts a rich draft receipt only with the same HTML and unchanged retained attachment metadata', async () => {
  const file = {
    id: 'existing-photo',
    providerAttachmentId: 'original-asset',
    fileName: 'Synthetic photo.png',
    contentType: 'image/png',
    contentId: 'synthetic-photo',
    size: 12,
  };
  const existing = { ...original, attachments: [file], draftRevision: 7 };
  const edit = {
    ...input,
    draftMessageId: existing.id,
    draftRevision: 8,
    html: '<p>Draft text <img src="cid:synthetic-photo"></p>',
    retainedAttachmentIds: [file.id],
  };
  const receipt = { ...existing, draftRevision: 8, html: edit.html };
  const saveDraft = vi
    .fn()
    .mockResolvedValueOnce({ ...receipt, html: '<p>Different HTML</p>' })
    .mockResolvedValueOnce({
      ...receipt,
      attachments: [{ ...file, contentId: 'different' }],
    })
    .mockResolvedValueOnce({ ...receipt, attachments: [file, file] })
    .mockResolvedValueOnce(receipt);
  const mail = guardMailSession(
    {
      getMessage: async () => existing,
      listIdentities: async () => [identity],
      saveDraft,
      listAccounts,
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.saveDraft(edit)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(edit)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(edit)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(edit)).resolves.toEqual(receipt);
});

it('withholds a correct draft receipt when the mailbox is suspended before acknowledgement', async () => {
  let active = true;
  const write = vi.fn(async () => {
    active = false;
    return original;
  });
  const mail = guardMailSession(
    {
      saveDraft: write,
      listIdentities: async () => [identity],
      listAccounts: async () =>
        active ? listAccounts() : [{ id: 'personal', status: 'suspended' }],
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.saveDraft(input)).rejects.toThrow('draft changed');
  write.mockResolvedValueOnce(original);
  active = true;
  await expect(mail.saveDraft(input)).resolves.toEqual(original);
  expect(write.mock.calls).toEqual([[input], [input]]);
});

it('binds a draft command before the first asynchronous sender lookup', async () => {
  const identities = Promise.withResolvers<(typeof identity)[]>();
  const address = { address: 'original-person@example.test' };
  const draft = { ...input, to: [address] };
  const saveDraft = vi.fn(async (_input: MailComposeInput) => ({
    ...original,
    to: [{ address: 'original-person@example.test' }],
  }));
  const guarded = guardMailSession(
    {
      saveDraft,
      listAccounts,
      listIdentities: () => identities.promise,
    } as unknown as MailClient,
    () => true,
  );
  const pending = guarded.saveDraft(draft);
  address.address = 'another-person@example.test';
  identities.resolve([identity]);
  await expect(pending).resolves.toMatchObject({
    to: [{ address: 'original-person@example.test' }],
  });
  expect(saveDraft.mock.calls[0]?.[0]).toMatchObject({
    to: [{ address: 'original-person@example.test' }],
  });
});

it('requires a revision before editing a versioned draft but still reads older unversioned drafts', async () => {
  const existing = vi
    .fn()
    .mockResolvedValueOnce({ ...original, draftRevision: 8 })
    .mockResolvedValueOnce(original);
  const saveDraft = vi.fn().mockResolvedValue(original);
  const scoped = guardMailSession(
    {
      getMessage: existing,
      saveDraft,
      listAccounts,
      listIdentities: async () => [identity],
    } as unknown as MailClient,
    () => true,
  );
  const edit = { ...input, draftMessageId: original.id };
  await expect(scoped.saveDraft(edit)).rejects.toThrow('draft changed');
  expect(saveDraft).not.toHaveBeenCalled();
  await expect(scoped.saveDraft(edit)).resolves.toEqual(original);
  expect(saveDraft).toHaveBeenCalledExactlyOnceWith(edit);
});

it('ignores a late receipt after the active native account changes provider without changing ID', async () => {
  let provider = 'before';
  const saveDraft = vi.fn(async (_input: MailComposeInput) => {
    provider = 'after';
    return original;
  });
  const mail = guardMailSession(
    {
      saveDraft,
      listAccounts: async () => [
        {
          id: input.accountId,
          status: 'active',
          provider: { type: 'imap-smtp', name: provider },
        },
      ],
      listIdentities: async () => [identity],
    } as unknown as MailClient,
    () => true,
  );
  await expect(mail.saveDraft(input)).rejects.toThrow('draft changed');
  await expect(mail.saveDraft(input)).resolves.toEqual(original);
  expect(saveDraft.mock.calls).toEqual([[input], [input]]);
});
