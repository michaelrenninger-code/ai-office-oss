import { createHash } from 'node:crypto';
import type {
  MailOperationContext,
  MailService,
} from '@nocobase/app-plugin-mail/server';
import { mailAddress } from '../mail-target.js';
import { CrmError, object } from '../schema.js';

export interface DraftSourceCheck {
  kind: 'reply' | 'forward';
  messageId: string;
  subject: string;
  stamp: string;
}

export interface BoundDraftSource {
  check: DraftSourceCheck;
  replyRecipients: string[];
  inReplyTo?: string;
  references: string[];
  original: {
    updatedAt?: string;
    text?: string;
    html?: string;
    attachmentCount: number;
  };
}

export async function readDraftSource(
  mail: Pick<MailService, 'getMessage'>,
  context: MailOperationContext,
  accountId: string,
  input: unknown,
): Promise<BoundDraftSource> {
  const { kind, messageId } = object(input);
  if (
    (kind !== 'reply' && kind !== 'forward') ||
    typeof messageId !== 'string' ||
    !messageId.trim()
  )
    throw new CrmError('invalidInput', 400, 'source');
  const message = await mail.getMessage(context, accountId, messageId);
  if (
    !message ||
    message.accountId !== accountId ||
    message.id !== messageId ||
    message.draft ||
    message.scheduledSend ||
    (message.contentStatus && message.contentStatus !== 'complete') ||
    !message.providerMessageId
  )
    throw new CrmError('notFound', 404, 'source');
  const replyRecipients =
    kind === 'reply'
      ? [
          ...new Set(
            (message.replyTo.length ? message.replyTo : [message.from]).map(
              (address) => mailAddress(address?.address),
            ),
          ),
        ]
      : [];
  const inReplyTo = kind === 'reply' ? message.internetMessageId : undefined;
  const references =
    kind === 'reply'
      ? [...new Set([...message.references, ...(inReplyTo ? [inReplyTo] : [])])]
      : [];
  return {
    check: {
      kind,
      messageId,
      subject: message.subject,
      stamp: createHash('sha256')
        .update(
          JSON.stringify([
            context.actorId,
            accountId,
            kind,
            messageId,
            message.providerMessageId,
            message.internetMessageId,
            message.inReplyTo,
            message.references,
            message.from,
            message.to,
            message.cc,
            message.bcc,
            message.replyTo,
            message.subject,
            message.text,
            message.html,
            message.attachments,
          ]),
        )
        .digest('hex'),
    },
    replyRecipients,
    inReplyTo,
    references,
    original: {
      updatedAt: message.updatedAt,
      text: message.text,
      html: message.html,
      attachmentCount: message.attachments.length,
    },
  };
}

export function assertReplyRecipients(source: BoundDraftSource, to: string[]) {
  if (
    source.check.kind === 'reply' &&
    (source.replyRecipients.length !== to.length ||
      to.some(
        (address) => !source.replyRecipients.includes(mailAddress(address)),
      ))
  )
    throw new CrmError('invalidInput', 400, 'to');
}
