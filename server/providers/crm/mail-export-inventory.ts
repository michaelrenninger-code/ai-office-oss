import { randomUUID } from 'node:crypto';
import type { MailService } from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { QueryAdapter } from '@nocobase/db';
import type { Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { mailboxScopes } from './mail-context.js';
import { reviewResult, senderPreview } from './mail-review.js';
import { CrmError } from './schema.js';
import { checksum, inspectEml } from './mail-eml.js';
import {
  reviewMailHistory,
  type HistoryMessage,
} from './mail-history-review.js';
import { mailAddress } from './mail-target.js';

// One authorized export snapshot per call. Folder tokens are supplied by the
// caller. No filesystem, provider, manifest writer or persistent cache.
export type ExportItem = {
  source: 'local' | 'drive';
  folder: string;
  direction: HistoryMessage['direction'] | 'unknown';
  raw: Uint8Array;
};
async function scan(
  items: AsyncIterable<ExportItem> | Iterable<ExportItem>,
  ownAddresses: readonly string[],
  signal?: AbortSignal,
) {
  const own = new Set(ownAddresses.map(mailAddress).filter(Boolean));
  if (!own.size) throw Error('mail-identity');
  const uncertain = new Set<string>();
  const groups = new Map<
    string,
    {
      source: ExportItem['source'];
      folder: string;
      direction: ExportItem['direction'];
      found: number;
      bytes: number;
      first: string | null;
      last: string | null;
      unreadable: number;
      undated: number;
      years: Map<string, { year: string; found: number; bytes: number }>;
    }
  >();
  const copies = new Map<
    string,
    {
      sources: Set<ExportItem['source']>;
      directions: Set<ExportItem['direction']>;
      message?: HistoryMessage;
      messageId?: string;
    }
  >();
  signal?.throwIfAborted();
  for await (const { source, folder, direction, raw } of items) {
    signal?.throwIfAborted();
    if (
      !['local', 'drive'].includes(source) ||
      !folder.trim() ||
      !['sent', 'inbound', 'unknown'].includes(direction)
    )
      throw Error('mail-origin');
    const key = JSON.stringify([source, folder, direction]);
    const group = groups.get(key) ?? {
      source,
      folder,
      direction,
      found: 0,
      bytes: 0,
      first: null,
      last: null,
      unreadable: 0,
      undated: 0,
      years: new Map<string, { year: string; found: number; bytes: number }>(),
    };
    groups.set(key, group);
    group.found++;
    group.bytes += raw.length;
    function countYear(year: string) {
      const bucket = group.years.get(year) ?? { year, found: 0, bytes: 0 };
      bucket.found++;
      bucket.bytes += raw.length;
      group.years.set(year, bucket);
    }
    const id = checksum(raw);
    const copy = copies.get(id) ?? {
      sources: new Set<ExportItem['source']>(),
      directions: new Set<ExportItem['direction']>(),
      message: undefined,
    };
    copies.set(id, copy);
    copy.sources.add(source);
    copy.directions.add(direction);
    // Hash complete bytes for overlap only. Never pass the body to the parser.
    const head = Buffer.from(raw.subarray(0, 65536));
    const boundary = head.toString('latin1').search(/\r?\n\r?\n/u);
    if (boundary < 0) {
      group.unreadable++;
      countYear('unknown');
      continue;
    }
    let year = 'unknown';
    try {
      const { metadata: m } = await inspectEml(
        Buffer.concat([head.subarray(0, boundary), Buffer.from('\r\n\r\n')]),
      );
      signal?.throwIfAborted();
      if (!m.date) group.undated++;
      else {
        year = m.date.slice(0, 4);
        if (!group.first || m.date < group.first) group.first = m.date;
        if (!group.last || m.date > group.last) group.last = m.date;
      }
      const recipients = [...m.to, ...m.cc, ...m.bcc];
      const outgoing = own.has(m.from);
      if (m.messageId) copy.messageId = m.messageId;
      if (
        direction === 'unknown' ||
        !m.from ||
        outgoing !== (direction === 'sent') ||
        !m.date ||
        (direction === 'inbound' && !recipients.some((a) => own.has(a)))
      ) {
        // An omitted reply or bill must not make an address appear safe
        // to propose. Do not expose a new row for an unverified participant.
        if (outgoing || direction === 'sent') {
          for (const recipient of recipients)
            if (!own.has(recipient)) uncertain.add(recipient);
        }
        if (!outgoing && m.from && recipients.some((a) => own.has(a)))
          uncertain.add(m.from);
        continue;
      }
      const to = recipients.filter((a) => !own.has(a));
      if (direction === 'sent' && !to.length) continue;
      copy.message = {
        id,
        direction,
        from: m.from,
        to,
        date: m.date,
        subject: m.subject,
        inReplyTo: m.inReplyTo,
        listUnsubscribe: m.listUnsubscribe,
        spamFlag: m.spamFlag,
        // Treat possible attachments conservatively without inspecting parts.
        hasAttachments:
          m.mimeType.startsWith('multipart/') ||
          /^content-disposition:\s*attachment/im.test(
            head.subarray(0, boundary).toString('latin1'),
          ),
      };
    } catch {
      signal?.throwIfAborted();
      group.unreadable++;
    } finally {
      countYear(year);
    }
    signal?.throwIfAborted();
  }
  signal?.throwIfAborted();
  const all = [...copies.values()];
  // The byte map already collapsed exact duplicates. One Message-ID on
  // multiple remaining copies cannot establish an independent repeat.
  const identities = new Map<string, number>();
  for (const { messageId } of all) {
    if (messageId)
      identities.set(messageId, (identities.get(messageId) ?? 0) + 1);
  }
  const messages: HistoryMessage[] = [];
  for (const { directions, message, messageId } of all) {
    if (!message) continue;
    if (
      directions.size !== 1 ||
      (messageId && (identities.get(messageId) ?? 0) > 1)
    ) {
      const addresses =
        message.direction === 'sent' ? message.to : [message.from];
      for (const address of addresses) uncertain.add(address);
      continue;
    }
    messages.push(message);
  }
  // Withholding an ambiguous receipt must not make its sender look safer to block.
  for (const message of messages) {
    if (message.direction === 'inbound' && uncertain.has(message.from))
      message.addressConflict = true;
  }
  return { groups, all, messages };
}

export async function inspectExportInventory(
  items: AsyncIterable<ExportItem> | Iterable<ExportItem>,
  ownAddresses: readonly string[],
  exceptions: readonly string[] = [],
  signal?: AbortSignal,
) {
  const { groups, all, messages } = await scan(items, ownAddresses, signal);
  const review = reviewMailHistory(messages, exceptions);
  return {
    folders: [...groups.values()].map(({ years, ...group }) => ({
      ...group,
      years: [...years.values()].sort((a, b) => a.year.localeCompare(b.year)),
    })),
    absentSources: (['local', 'drive'] as const).filter(
      (source) => !all.some((copy) => copy.sources.has(source)),
    ),
    distinct: all.length,
    overlap: all.filter((copy) => copy.sources.size > 1).length,
    unresolved: all.length - messages.length,
    review,
    classes: Object.fromEntries(
      (
        ['spam', 'advertising', 'protected', 'legitimate', 'unclear'] as const
      ).map((category) => [
        category,
        review.filter((row) => row.category === category).length,
      ]),
    ),
  };
}

// Internal read-only boundary. The caller must supply a live personal session
// and an explicitly authorized batch, never paths, provider handles or URLs.
export async function inspectExportPreview(
  context: {
    session: () => Promise<Actor>;
    query: () => QueryAdapter;
    mail: MailService;
    accountId: string;
    signal?: AbortSignal;
  },
  items: readonly ExportItem[],
  exceptions: readonly string[] = [],
) {
  const { session, query, mail, accountId, signal } = context;
  async function authorize() {
    signal?.throwIfAborted();
    const actor = await session();
    if (
      !accountId ||
      !actor.id ||
      actor.origin ||
      actor.via ||
      !(await actor.scope.can(MAIL_ACCESS.workspace))
    )
      throw new CrmError('forbidden', 403);
    signal?.throwIfAborted();
    return actor.id;
  }
  if (!Array.isArray(items)) throw new CrmError('forbidden', 403);
  const actorId = await authorize();
  const verify = await bindGrants(query(), actorId);
  const ctx = { actorId, signal };
  const scope = (await mailboxScopes(mail, ctx, accountId)).get(accountId);
  signal?.throwIfAborted();
  if (!scope) throw new CrmError('forbidden', 403);
  const revision = scope.key;
  async function recheck() {
    if ((await authorize()) !== actorId) throw new CrmError('forbidden', 403);
    const current = (await mailboxScopes(mail, ctx, accountId)).get(accountId);
    signal?.throwIfAborted();
    if (
      current?.key !== revision ||
      !current.address ||
      (await authorize()) !== actorId
    )
      throw new CrmError('forbidden', 403);
    await verify(query());
    signal?.throwIfAborted();
    return { id: current.id, address: current.address };
  }
  async function* authorizedBatch() {
    for (let i = 0; i < items.length; i++) {
      if (i) await recheck();
      signal?.throwIfAborted();
      const { raw, source, folder, direction } = items[i];
      signal?.throwIfAborted();
      if (
        !(Buffer.isBuffer(raw) || raw instanceof Uint8Array) ||
        !['local', 'drive'].includes(source) ||
        !['inbound', 'sent', 'unknown'].includes(direction)
      )
        throw new CrmError('forbidden', 403);
      yield { raw, source, folder, direction };
    }
  }
  const { messages, all } = await scan(
    authorizedBatch(),
    [...scope.own],
    signal,
  );
  const account = await recheck();
  // A disposable identifier cannot address a saved mailbox preference.
  return reviewResult.parse(
    senderPreview(
      messages,
      account,
      'export-preview.' + randomUUID(),
      all.length - messages.length,
      exceptions,
    ),
  );
}
