import { createHash, randomUUID } from 'node:crypto';
import type { MailMessage } from '@nocobase/app-plugin-mail/server';
import type { Row } from '@nocobase/db';
import { z } from 'zod';
import { conflict, deny, digest, type Context } from './c-profile.js';
import { jsonValue } from './values.js';

const fileLimit = 1024 * 1024;
const transferLimit = 2 * fileLimit;
export const attachmentChoice = z
  .array(z.hash('sha256'))
  .max(10)
  .refine((ids) => new Set(ids).size === ids.length);
export type AttachmentContext = Context & { signal?: AbortSignal };

export async function assertPersonalAccount(
  ctx: AttachmentContext,
  account: string,
) {
  const accounts = await ctx.mail.listAccounts({
    actorId: ctx.actor.id,
    signal: ctx.signal,
  });
  if (
    !accounts.some(
      (a) =>
        a.id === account && a.userId === ctx.actor.id && a.status === 'active',
    )
  )
    deny();
}

function fileName(value: string) {
  return (
    value
      .replace(/[\p{C}<>:"/\\|?*]/gu, '_')
      .trim()
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 240) || 'attachment'
  );
}

type Option = {
  id: string;
  name: string;
  size: number;
  nativeId: string;
  nativeName: string;
  contentType: string;
  version: string;
};
type FileSource = { account: string; messageId: string };

export function attachmentOptions(
  message: Pick<MailMessage, 'id' | 'accountId' | 'attachments'>,
) {
  const out = new Map<string, Option>();
  const names = new Map<string, number>();
  for (const a of message.attachments) {
    names.set(a.id, (names.get(a.id) ?? 0) + 1);
    if (a.id !== a.providerAttachmentId)
      names.set(
        a.providerAttachmentId,
        (names.get(a.providerAttachmentId) ?? 0) + 1,
      );
  }
  for (const a of message.attachments) {
    if (
      a.messageId !== message.id ||
      names.get(a.id) !== 1 ||
      a.inline ||
      !Number.isSafeInteger(a.size) ||
      a.size < 0 ||
      a.size > fileLimit
    )
      continue;
    const id = digest(message.accountId, message.id, a.id);
    out.set(id, {
      id,
      name: fileName(a.fileName),
      size: a.size,
      nativeId: a.id,
      nativeName: a.fileName,
      contentType: a.contentType,
      version: digest(a),
    });
  }
  return out;
}

export function selectedOptions(options: Map<string, Option>, ids: string[]) {
  const selected = ids.map((id) => {
    const file = options.get(id);
    if (!file) deny();
    return file;
  });
  if (selected.reduce((sum, file) => sum + file.size, 0) > transferLimit)
    conflict();
  return selected;
}

function checksum(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function openProfileAttachment(
  ctx: AttachmentContext,
  source: FileSource,
  file: Option,
  limit = fileLimit,
) {
  const signal = ctx.signal
    ? AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)])
    : AbortSignal.timeout(20_000);
  signal.throwIfAborted();
  if (file.size > limit) conflict();
  const content = await ctx.mail.getAttachment(
    { actorId: ctx.actor.id, signal },
    source.account,
    source.messageId,
    file.nativeId,
  );
  const reader = content.stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let completed = false;
  let cancelling = false;
  const abort = () => {
    if (cancelling) return;
    cancelling = true;
    void reader.cancel(signal.reason).catch(() => undefined);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    if (content.size !== undefined && content.size !== file.size) conflict();
    if (
      content.fileName !== file.nativeName ||
      content.contentType !== file.contentType
    )
      conflict();
    while (true) {
      const part = await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > file.size) conflict();
      if (part.value.byteLength) chunks.push(part.value);
    }
    if (size !== file.size) conflict();
    completed = true;
    const bytes = Buffer.concat(chunks, size);
    return { base64: bytes.toString('base64'), sha256: checksum(bytes), size };
  } finally {
    signal.removeEventListener('abort', abort);
    if (!completed) abort();
    reader.releaseLock();
  }
}

export async function prepareProfileAttachments(
  ctx: AttachmentContext,
  source: FileSource,
  files: Option[],
  mode: 'copy' | 'share',
) {
  const attachments = [];
  let remaining = transferLimit;
  for (const file of files) {
    const payload =
      mode === 'copy'
        ? await openProfileAttachment(
            ctx,
            source,
            file,
            Math.min(remaining, fileLimit),
          )
        : undefined;
    if (payload) remaining -= payload.size;
    attachments.push({
      id: randomUUID(),
      source: file.id,
      version: file.version,
      name: payload ? file.name : null,
      size: payload?.size ?? null,
      payload: payload
        ? JSON.stringify({
            base64: payload.base64,
            sha256: payload.sha256,
          })
        : null,
    });
  }
  return attachments;
}

const savedPayload = z.strictObject({
  base64: z.base64().max(Math.ceil(fileLimit / 3) * 4),
  sha256: z.hash('sha256'),
});
export function copiedProfileAttachment(row: Row) {
  const data = savedPayload.safeParse(jsonValue(row.payload));
  if (!data.success || typeof row.name !== 'string') conflict();
  const bytes = Buffer.from(data.data.base64, 'base64');
  if (
    bytes.length > fileLimit ||
    bytes.length !== Number(row.size) ||
    checksum(bytes) !== data.data.sha256
  )
    conflict();
  return { name: row.name, base64: data.data.base64 };
}
