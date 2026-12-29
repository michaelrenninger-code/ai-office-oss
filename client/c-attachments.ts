import type {
  ArchiveAttachment,
  ArchiveClient,
  ArchiveDownload,
  ArchiveEntry,
  ArchiveRequest,
  AssignedMail,
  AssignedMailSource,
} from './c-contract.js';

export type { ArchiveAttachment, ArchiveDownload } from './c-contract.js';
export type AttachmentRequest = ArchiveRequest & {
  account?: string;
  attachmentIds?: string[];
};

export type AttachmentArchiveEntry = ArchiveEntry & {
  attachments?: ArchiveAttachment[];
};

export type AttachmentArchiveClient = ArchiveClient & {
  inspect(request: AttachmentRequest): Promise<{
    token: string;
    body: string;
    attachments?: ArchiveAttachment[];
  }>;
  attachment?(
    profileId: string,
    id: string,
    attachmentId: string,
  ): Promise<ArchiveDownload>;
};

// Client failures can arrive as either an API error or a status-bearing response.
export function originalStatus(reason: unknown) {
  return typeof reason === 'object' &&
    reason &&
    'status' in reason &&
    (typeof reason.status === 'number' || typeof reason.status === 'string')
    ? Number(reason.status)
    : undefined;
}

export function retryOriginalRead(reason: unknown) {
  const status = originalStatus(reason);
  return !status || status === 408 || status === 429 || status >= 500;
}

export function matchesAssignedMailSource(
  mail: AssignedMail | null | undefined,
  source: AssignedMailSource,
) {
  return (
    mail?.id === source.id &&
    mail.account === source.account &&
    mail.revision === source.revision &&
    mail.profile?.id === source.profileId
  );
}

function attachmentBytes(file: ArchiveDownload, expectedSize?: number) {
  if (
    expectedSize !== undefined &&
    (!Number.isSafeInteger(expectedSize) ||
      expectedSize < 0 ||
      file.base64.length !== Math.ceil(expectedSize / 3) * 4)
  )
    throw Error('Attachment size changed');
  const decoded = atob(file.base64);
  if (expectedSize !== undefined && decoded.length !== expectedSize)
    throw Error('Attachment size changed');
  return Uint8Array.from(decoded, (char) => char.charCodeAt(0));
}

export function canPreviewText(file: ArchiveAttachment) {
  return (
    /\.(txt|csv|tsv|md)$/iu.test(file.name) &&
    Number.isSafeInteger(file.size) &&
    file.size > 0 &&
    file.size <= 128 * 1024
  );
}

export function previewAttachmentText(
  file: ArchiveDownload,
  expected: ArchiveAttachment,
) {
  if (!canPreviewText(expected) || file.name !== expected.name)
    throw Error('Unsupported attachment');
  const content = new TextDecoder('utf-8', { fatal: true }).decode(
    attachmentBytes(file, expected.size),
  );
  if (content.includes(String.fromCharCode(0)))
    throw Error('Binary attachment');
  return content;
}

export function downloadArchiveAttachment(
  file: ArchiveDownload,
  expectedSize?: number,
) {
  const bytes = attachmentBytes(file, expectedSize);
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = file.name;
  try {
    link.click();
  } catch (error) {
    URL.revokeObjectURL(href);
    throw error;
  }
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}
