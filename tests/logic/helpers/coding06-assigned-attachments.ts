import type {
  MailAttachmentContent,
  NormalizedMailAttachment,
} from '@nocobase/app-plugin-mail/server';
import type { setup } from '../../playwright/c-access-backend.mts';

type Backend = Awaited<ReturnType<typeof setup>>;

export const syntheticAttachment = (
  providerAttachmentId: string,
  bytes: Uint8Array,
  overrides: Partial<NormalizedMailAttachment> = {},
): NormalizedMailAttachment => ({
  providerAttachmentId,
  fileName: 'Synthetische Anlage.txt',
  contentType: 'text/plain',
  size: bytes.byteLength,
  inline: false,
  ...overrides,
});

export function seedAssignedAttachments(
  backend: Backend,
  messageId: string,
  attachments: NormalizedMailAttachment[],
) {
  return backend.app.database
    .query()
    .updateTable('mailMessages')
    .set({ attachments: JSON.stringify(attachments) })
    .where('id', '=', messageId)
    .execute();
}

export function syntheticAttachmentContent(
  file: NormalizedMailAttachment,
  bytes: Uint8Array,
  headers: Partial<Omit<MailAttachmentContent, 'stream'>> = {},
): MailAttachmentContent {
  return {
    fileName: file.fileName,
    contentType: file.contentType,
    size: bytes.byteLength,
    ...headers,
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}
