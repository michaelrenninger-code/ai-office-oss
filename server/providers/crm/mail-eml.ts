import { createHash } from 'node:crypto';
import PostalMime, { type Address, addressParser } from 'postal-mime';
import { mailAddress } from './mail-target.js';

export const checksum = (data: Uint8Array) =>
  createHash('sha256').update(data).digest('hex');
const addresses = (items: Address[] = []) =>
  items
    .flatMap((item) => item.group ?? [item])
    .map((item) => mailAddress(item.address))
    .filter(Boolean);

export type EmlPart = {
  filename: string | null;
  mimeType: string;
  disposition: string | null;
  cid: string | null;
  bytes: number;
  hash: string;
  review: 'empty' | 'encrypted' | 'invalid' | 'nested' | null;
  enclosed?: EmlMetadata;
};
export type EmlMetadata = {
  messageId: string | null;
  date: string | null;
  originalDate: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  inReplyTo: string | null;
  references: string | null;
  listUnsubscribe: boolean;
  spamFlag: boolean;
  mimeType: string;
  hasHtml: boolean;
  hasText: boolean;
  parts: EmlPart[];
  missing: string[];
};

function attachmentStatus(data: Buffer, type: string): EmlPart['review'] {
  if (!data.length) return 'empty';
  if (
    type === 'application/pdf' ||
    data.subarray(0, 5).toString() === '%PDF-'
  ) {
    if (data.includes('/Encrypt')) return 'encrypted';
    if (!data.includes('%PDF-') || !data.includes('%%EOF')) return 'invalid';
  }
  return null;
}

// Extract metadata without rendering HTML or opening a linked resource. The
// immutable EML remains the authority for exact MIME boundaries and headers.
export async function inspectEml(raw: Uint8Array, depth = 0) {
  if (raw.length > 32 * 1024 * 1024 || depth > 4) throw Error('eml-limit');
  if (
    !/^[^\s:]+:/mu.test(
      Buffer.from(raw.subarray(0, 65536))
        .toString('latin1')
        .split(/\r?\n\r?\n/u)[0],
    )
  )
    throw Error('eml-header');
  const message = await PostalMime.parse(raw, {
    forceRfc822Attachments: true,
    maxNestingDepth: 32,
    maxHeadersSize: 256 * 1024,
  });
  const header = (key: string) =>
    message.headers.find((h) => h.key === key)?.value ?? '';
  const originalDate = header('date');
  const date =
    message.date &&
    /(?:[+-]\d{4}|\b(?:ut|utc|gmt))\s*(?:\([^)]*\))?$/iu.test(originalDate) &&
    Number.isFinite(Date.parse(message.date))
      ? new Date(message.date).toISOString()
      : null;
  const froms = message.headers
    .filter((h) => h.key === 'from')
    .flatMap((h) => addressParser(h.value));
  const from = froms.length === 1 ? mailAddress(froms[0].address) : '';
  const to = addresses(message.to);
  const cc = addresses(message.cc);
  const bcc = addresses(message.bcc);
  const parts: EmlPart[] = [];
  for (const item of message.attachments) {
    if (typeof item.content === 'string') throw Error('eml-encoding');
    const data = Buffer.from(new Uint8Array(item.content));
    const part: EmlPart = {
      filename: item.filename,
      mimeType: item.mimeType,
      disposition: item.disposition,
      cid: item.contentId ?? null,
      bytes: data.length,
      hash: checksum(data),
      review: attachmentStatus(data, item.mimeType),
    };
    if (item.mimeType === 'message/rfc822') {
      try {
        part.enclosed = (await inspectEml(data, depth + 1)).metadata;
      } catch {
        part.review = 'nested';
      }
    }
    parts.push(part);
  }
  const metadata: EmlMetadata = {
    messageId: message.messageId ?? null,
    date,
    originalDate,
    from,
    to,
    cc,
    bcc,
    subject: message.subject ?? '',
    inReplyTo: message.inReplyTo ?? null,
    references: message.references ?? null,
    listUnsubscribe: !!header('list-unsubscribe'),
    spamFlag: /^yes\b/iu.test(header('x-spam-flag')),
    mimeType:
      header('content-type').split(';')[0].trim().toLowerCase() || 'text/plain',
    hasHtml: !!message.html,
    hasText: !!message.text,
    parts,
    missing: Object.entries({
      from,
      recipient: to.length + cc.length + bcc.length,
      date,
      messageId: message.messageId,
    })
      .filter(([, v]) => !v)
      .map(([k]) => k),
  };
  return {
    metadata,
    text: message.text ?? '',
    untrustedHtml: message.html ?? '',
  };
}
