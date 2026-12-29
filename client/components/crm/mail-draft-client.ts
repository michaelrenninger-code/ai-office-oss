import type {
  MailClient,
  MailComposeInput,
  MailMessage,
} from '@nocobase/app-plugin-mail/client';

import {
  activeMailAccount,
  mailAccountScope,
  unambiguousMailEntries,
} from './mail-correspondence.js';

const addressOf = (value: string | undefined) => value?.trim().toLowerCase();

function recipients(message: Pick<MailComposeInput, 'to' | 'cc' | 'bcc'>) {
  return JSON.stringify(
    [message.to, message.cc, message.bcc].map((group) =>
      (group ?? []).map(({ address, name }) => [address, name || '']),
    ),
  );
}

function draftChanged(): never {
  throw new Error('Mail draft changed.');
}

async function saveBoundDraft(
  mail: MailClient,
  input: MailComposeInput,
): Promise<MailMessage> {
  const { accountId, identityId, draftMessageId } = input;
  const account = activeMailAccount(accountId, await mail.listAccounts());
  if (!account) draftChanged();
  const accountScope = mailAccountScope([account]);
  const checkAccount = async () => {
    const current = activeMailAccount(accountId, await mail.listAccounts());
    if (!current || mailAccountScope([current]) !== accountScope)
      draftChanged();
  };
  const existing = draftMessageId
    ? await mail.getMessage(accountId, draftMessageId)
    : undefined;
  if (
    draftMessageId &&
    (!existing?.draft ||
      existing.scheduledSend ||
      existing.accountId !== accountId ||
      existing.id !== draftMessageId ||
      (existing.draftRevision !== undefined &&
        input.draftRevision === undefined))
  )
    draftChanged();

  // Read the sender choices after checking the exact draft, so a
  // mailbox switch during that read cannot send a superseded identity to save.
  const identities = await mail.listIdentities(accountId);
  const senders = unambiguousMailEntries(
    identities.filter((identity) => identity.accountId === accountId),
    ({ id }) => id,
  ).filter(({ canSend }) => canSend);
  const selection = senders.find(({ id }) => id === identityId);
  const sender = addressOf(selection?.address);
  const senderName = selection?.displayName || undefined;
  const previousSender = addressOf(existing?.from?.address);
  // A reopened draft can display a different available alias when its original
  // alias has been withdrawn. Autosave must preserve the original draft.
  if (
    !sender ||
    (previousSender &&
      !senders.some(({ address }) => addressOf(address) === previousSender))
  )
    throw new Error('Mail draft sender is unavailable.');

  const existingAttachments = new Map(
    existing?.attachments.map((file) => [file.id, file]),
  );
  const retained = input.retainedAttachmentIds ?? [
    ...existingAttachments.keys(),
  ];
  if (retained.some((id) => !existingAttachments.has(id))) draftChanged();
  const source =
    input.inReplyToMessageId || input.forwardOfMessageId
      ? {
          replyToMessageId: input.inReplyToMessageId,
          forwardOfMessageId: input.forwardOfMessageId,
        }
      : existing?.draftSource;

  await checkAccount();
  const saved = await mail.saveDraft(input);
  const uploaded = new Set(input.attachmentIds);
  const retainedIds = new Set(retained);
  const savedIds = new Map(saved?.attachments.map((file) => [file.id, file]));
  const savedUploads = new Set(
    saved?.attachments.map(({ outboundAttachmentId }) => outboundAttachmentId),
  );
  if (
    !saved?.draft ||
    saved.accountId !== accountId ||
    !saved.id ||
    (draftMessageId
      ? saved.id !== draftMessageId
      : saved.providerMessageId !==
        'local-draft:' + (input.draftKey ?? input.idempotencyKey)) ||
    addressOf(saved.from?.address) !== sender ||
    (saved.from?.name || undefined) !== senderName ||
    saved.subject !== input.subject ||
    (saved.text ?? '') !== input.text ||
    (saved.html || '') !== (input.html || '') ||
    recipients(saved) !== recipients(input) ||
    (input.draftRevision !== undefined &&
      saved.draftRevision !== input.draftRevision) ||
    saved.draftSource?.replyToMessageId !== source?.replyToMessageId ||
    saved.draftSource?.forwardOfMessageId !== source?.forwardOfMessageId ||
    saved.attachments.length !== savedIds.size ||
    retained.some((id) => {
      const current = savedIds.get(id);
      const prior = existingAttachments.get(id);
      return (
        !current ||
        !prior ||
        current.fileName !== prior.fileName ||
        current.size !== prior.size ||
        current.contentType !== prior.contentType ||
        current.contentId !== prior.contentId ||
        current.outboundAttachmentId !== prior.outboundAttachmentId
      );
    }) ||
    [...uploaded].some((id) => !savedUploads.has(id)) ||
    saved.attachments.some(
      ({ id, outboundAttachmentId }) =>
        !retainedIds.has(id) &&
        !(outboundAttachmentId && uploaded.has(outboundAttachmentId)),
    )
  )
    draftChanged();

  // An accepted write can outlive its sender grant. Keep its late response out
  // of the current composer, and let native versioned recovery use the same key.
  const currentIdentities = unambiguousMailEntries(
    (await mail.listIdentities(accountId)).filter(
      (identity) => identity.accountId === accountId,
    ),
    ({ id }) => id,
  );
  if (
    !currentIdentities.some(
      (identity) =>
        identity.accountId === accountId &&
        identity.id === identityId &&
        identity.canSend &&
        addressOf(identity.address) === sender &&
        (identity.displayName || undefined) === senderName,
    )
  )
    throw new Error('Mail draft sender is unavailable.');
  await checkAccount();
  return saved;
}

export function guardMailDrafts(mail: MailClient): MailClient {
  return new Proxy(mail, {
    get(target, key, receiver) {
      if (key === 'saveDraft')
        return (input: MailComposeInput) =>
          saveBoundDraft(target, structuredClone(input));
      if (key === 'getMessage')
        return async (accountId: string, messageId: string) => {
          const message = await target.getMessage(accountId, messageId);
          if (
            message?.draft &&
            (message.accountId !== accountId || message.id !== messageId)
          )
            draftChanged();
          return message;
        };
      const member: unknown = Reflect.get(target, key, receiver);
      return member;
    },
  });
}
