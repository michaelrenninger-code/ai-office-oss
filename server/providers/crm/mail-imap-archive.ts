import { checksum } from './mail-eml.js';
import type {
  MailService,
  MailStartSyncInput,
  MailSyncRunView,
  MailAttachmentContent,
  MailFolder,
} from '@nocobase/app-plugin-mail/server';
import { z } from 'zod';
import {
  stageMailBatch,
  reconcileMail,
  type MailManifest,
  type ArchivePort,
  type MailOrigin,
} from './mail-import-manifest.js';

// No scheduler, endpoint or credentials here. The caller must bind the actor,
// grant and archive to one approved destination. Sync and original downloads
// require independent permissions. Mail owns its opaque synchronization cursor.
type Native = Pick<
  MailService,
  | 'listAccounts'
  | 'listProviders'
  | 'listFolders'
  | 'listFolderChoices'
  | 'getSyncRun'
  | 'listMessages'
  | 'getOriginalMessage'
>;
export type ImapScope = {
  readonly actorId: string;
  readonly profileId: string;
  readonly accountId: string;
  readonly folderIds: readonly string[];
  readonly receivedAfter: string;
};
type Approval = (
  scope: Readonly<ImapScope>,
  operation: 'inventory' | 'initial' | 'incremental' | 'originals',
  runId?: string,
) => Promise<void>;
function sameFolders(
  actual: readonly string[] | undefined,
  allowed: readonly string[],
) {
  return (
    actual &&
    actual.length === allowed.length &&
    allowed.every((id) => actual.includes(id))
  );
}
function scopedFolders(folders: readonly MailFolder[], scope: ImapScope) {
  const selected = folders.filter(
    (folder) =>
      folder.accountId === scope.accountId &&
      scope.folderIds.includes(folder.providerFolderId),
  );
  return (
    sameFolders(
      selected.map((folder) => folder.providerFolderId),
      scope.folderIds,
    ) &&
    selected.every(
      (folder) =>
        folder.kind === 'folder' &&
        (folder.type === 'inbox' || folder.type === 'sent'),
    )
  );
}
function instant(value: string | undefined) {
  if (!z.iso.datetime({ offset: true }).safeParse(value).success)
    throw Error('imap-boundary');
  return Date.parse(value!);
}
function checkRun(run: MailSyncRunView | undefined, scope: ImapScope) {
  if (
    !run?.id ||
    run.accountId !== scope.accountId ||
    !sameFolders(run.policy.syncFolderIds, scope.folderIds) ||
    !run.policy.receivedAfter ||
    instant(run.policy.receivedAfter) !== instant(scope.receivedAfter)
  )
    throw Error('imap-run');
  return run;
}
function ready(run: MailSyncRunView) {
  return (
    run.status === 'completed' &&
    run.phase === 'completed' &&
    !run.recovering &&
    !run.pendingMessages &&
    run.historyComplete !== false
  );
}
async function authorize(
  mail: Native,
  scope: ImapScope,
  verify: Approval,
  runId: string | undefined,
  signal?: AbortSignal,
) {
  const { actorId, accountId, profileId, folderIds } = scope;
  if (
    !actorId ||
    !accountId ||
    !profileId ||
    !folderIds.length ||
    folderIds.some((id) => !id.trim()) ||
    new Set(folderIds).size !== folderIds.length
  )
    throw Error('imap-scope');
  instant(scope.receivedAfter);
  signal?.throwIfAborted();
  await verify(scope, 'inventory', runId);
  signal?.throwIfAborted();
  const context = { actorId, signal };
  const account = (await mail.listAccounts(context)).find(
    (a) => a.id === accountId && a.userId === actorId,
  );
  signal?.throwIfAborted();
  if (
    !account ||
    account.status !== 'active' ||
    account.provider.type !== 'imap-smtp' ||
    !sameFolders(account.syncFolderIds, folderIds)
  )
    throw Error('imap-account');
  const provider = (await mail.listProviders()).find(
    (p) => p.type === account.provider.type && p.name === account.provider.name,
  );
  signal?.throwIfAborted();
  if (
    !provider ||
    provider.configured === false ||
    !provider.capabilities.incrementalSync ||
    !provider.capabilities.downloadOriginal
  )
    throw Error('imap-capability');
  return context;
}

// A fresh initial run and a continuation are deliberately distinct operations.
// Observe a returned run ID after interruption, never start another implicitly.
export async function beginImapSync(
  mail: Native & Pick<MailService, 'startSync'>,
  scope: ImapScope,
  verify: Approval,
  previousRunId?: string,
  signal?: AbortSignal,
) {
  const context = await authorize(mail, scope, verify, previousRunId, signal);
  const { accountId, receivedAfter } = scope;
  const mode = previousRunId === undefined ? 'initial' : 'incremental';
  const choices = await mail.listFolderChoices(context, accountId);
  signal?.throwIfAborted();
  if (
    !choices.complete ||
    choices.failed ||
    choices.initialSyncCompleted !== (mode === 'incremental') ||
    !scopedFolders(choices.folders, scope)
  )
    throw Error('imap-baseline');
  if (previousRunId !== undefined) {
    const previous = checkRun(
      await mail.getSyncRun(context, previousRunId),
      scope,
    );
    signal?.throwIfAborted();
    if (previous.id !== previousRunId || !ready(previous))
      throw Error('imap-incomplete');
  }
  // Mail uses the run's date when an invalid cursor forces a history rescan.
  const input: MailStartSyncInput = { mode, accountId, receivedAfter };
  await verify(scope, mode, previousRunId);
  signal?.throwIfAborted();
  // Return an acknowledged native ID even when cancellation arrives after submission.
  const started = checkRun(await mail.startSync(context, input), scope);
  if (started.mode !== mode) throw Error('imap-mode');
  return started.id;
}

async function bytes(content: MailAttachmentContent, signal?: AbortSignal) {
  const reader = content.stream.getReader();
  // An idle stream cannot observe a signal until its pending read settles.
  const interrupt = () => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener('abort', interrupt, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const part = await reader.read();
      signal?.throwIfAborted();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 32 * 1024 * 1024) throw Error('imap-limit');
      chunks.push(part.value);
    }
    if (!size || (content.size !== undefined && content.size !== size))
      throw Error('imap-size');
    return Buffer.concat(chunks, size);
  } finally {
    signal?.removeEventListener('abort', interrupt);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function archiveImapRun(
  mail: Native,
  scope: ImapScope,
  verify: Approval,
  runId: string,
  previous: MailManifest,
  port: ArchivePort,
  signal?: AbortSignal,
) {
  const { accountId, profileId } = scope;
  if (
    previous.accountId !== accountId ||
    previous.profileId !== profileId ||
    previous.version !== 1
  )
    throw Error('imap-scope');
  const context = await authorize(mail, scope, verify, runId, signal);
  const run = checkRun(await mail.getSyncRun(context, runId), scope);
  signal?.throwIfAborted();
  if (run.id !== runId) throw Error('imap-run');
  if (!ready(run))
    return { state: 'incomplete' as const, status: run.status, runId };
  const folders = await mail.listFolders(context, accountId);
  signal?.throwIfAborted();
  if (!scopedFolders(folders, scope)) throw Error('imap-folders');
  const stored = new Map(
    previous.entries
      .filter((e) => e.source === 'imap' && e.metadata)
      .map((e) => [JSON.stringify([e.locator, e.direction]), e.hash] as const),
  );
  const current = new Set<string>();
  const seen = new Set<string>();
  const gaps: {
    id: string;
    reason: 'date' | 'direction' | 'original' | 'deferred' | 'storage';
  }[] = [];
  const counts = { outside: 0, drafts: 0, reused: 0, fetched: 0 };
  const cursors = new Set<string>();
  const since = instant(scope.receivedAfter);
  let expected: number | undefined;
  async function* originals() {
    let cursor: string | undefined;
    do {
      signal?.throwIfAborted();
      await verify(scope, 'inventory', runId);
      signal?.throwIfAborted();
      const page = await mail.listMessages(context, {
        accountIds: [accountId],
        folderIds: scope.folderIds,
        cursor,
        limit: 100,
        withTotal: true,
      });
      signal?.throwIfAborted();
      await port.verify({ profileId, accountId });
      signal?.throwIfAborted();
      expected ??= page.total;
      if (page.total !== expected) throw Error('imap-changed');
      for (const m of page.items) {
        signal?.throwIfAborted();
        if (m.accountId !== accountId || !m.id || seen.has(m.id))
          throw Error('imap-page');
        seen.add(m.id);
        if (m.draft || m.scheduledSend) {
          counts.drafts++;
          continue;
        }
        const folder = folders.find(
          (f) =>
            f.accountId === accountId &&
            scope.folderIds.includes(f.providerFolderId) &&
            m.folderIds.includes(f.providerFolderId),
        );
        if (!folder || m.folderIds.length !== 1 || !m.providerMessageId) {
          gaps.push({ id: m.id, reason: 'direction' });
          continue;
        }
        const direction = folder.type === 'sent' ? 'sent' : 'inbound';
        const date = direction === 'sent' ? m.sentAt : m.receivedAt;
        if (
          !date ||
          !z.iso.datetime({ offset: true }).safeParse(date).success
        ) {
          gaps.push({ id: m.id, reason: 'date' });
          continue;
        }
        if (Date.parse(date) < since) {
          counts.outside++;
          continue;
        }
        const locator = JSON.stringify([
          folder.providerFolderId,
          m.id,
          m.providerMessageId,
        ]);
        current.add(JSON.stringify([locator, direction]));
        const previousHash = stored.get(JSON.stringify([locator, direction]));
        if (previousHash) {
          // A stale local reference is a recovery issue, never authority to
          // silently fetch another provider copy.
          if (port.read) {
            await port.verify({ profileId, accountId });
            signal?.throwIfAborted();
            const copy = await port.read(previousHash);
            signal?.throwIfAborted();
            await port.verify({ profileId, accountId });
            signal?.throwIfAborted();
            if (!copy || checksum(copy) !== previousHash) {
              gaps.push({ id: m.id, reason: 'storage' });
              continue;
            }
          }
          counts.reused++;
          continue;
        }
        if (m.contentStatus && m.contentStatus !== 'complete') {
          gaps.push({ id: m.id, reason: 'deferred' });
          continue;
        }
        await verify(scope, 'originals', runId);
        signal?.throwIfAborted();
        await port.verify({ profileId, accountId });
        signal?.throwIfAborted();
        let raw: Uint8Array;
        try {
          raw = await bytes(
            await mail.getOriginalMessage(context, accountId, m.id),
            signal,
          );
        } catch {
          signal?.throwIfAborted();
          gaps.push({ id: m.id, reason: 'original' });
          continue;
        }
        await verify(scope, 'originals', runId);
        const origin: MailOrigin = { source: 'imap', direction, locator };
        counts.fetched++;
        yield { ...origin, raw };
      }
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || !page.items.length))
        throw Error('imap-cursor');
      if (cursor) cursors.add(cursor);
    } while (cursor);
  }
  const manifest = await stageMailBatch(
    { profileId, accountId },
    previous,
    originals(),
    port,
    signal,
  );
  await verify(scope, 'inventory', runId);
  signal?.throwIfAborted();
  await port.verify({ profileId, accountId });
  signal?.throwIfAborted();
  const { totals, queue } = reconcileMail(manifest);
  const coverage = compareWindow(manifest, current, since, scope.folderIds);
  const balanced =
    expected === seen.size &&
    Object.values(counts).reduce((a, b) => a + b, 0) + gaps.length ===
      seen.size;
  return {
    state:
      !balanced ||
      gaps.length ||
      queue.length ||
      coverage.unmatched.length ||
      coverage.absentNativeOrigins
        ? ('review' as const)
        : ('balanced' as const),
    runId,
    manifest,
    coverage,
    totals,
    gaps,
    expected,
    found: seen.size,
    counts,
    pending: queue.length,
  };
}

// A local EML absent from this native listing is a comparison candidate.
// It does not establish a provider retention rule or justify another fetch.
function compareWindow(
  manifest: MailManifest,
  current: Set<string>,
  since: number,
  folderIds: readonly string[],
) {
  const absent = new Set<string>();
  const native = new Set<string>();
  const candidates = new Map<
    string,
    { month: string; direction: MailOrigin['direction'] }
  >();
  const dates: string[] = [];
  for (const entry of manifest.entries) {
    const date = entry.metadata?.date;
    if (!date || Date.parse(date) < since) continue;
    const key = JSON.stringify([entry.hash, entry.direction]);
    if (entry.source === 'imap') {
      if (current.has(JSON.stringify([entry.locator, entry.direction]))) {
        native.add(key);
        dates.push(date);
      } else {
        // A previous IMAP original may have no local export counterpart.
        // Count absent references only inside the approved folder window.
        let locator: unknown;
        try {
          locator = JSON.parse(entry.locator);
        } catch {
          throw Error('imap-locator');
        }
        const parsed = z
          .tuple([z.string().min(1), z.string().min(1), z.string().min(1)])
          .safeParse(locator);
        if (!parsed.success) throw Error('imap-locator');
        if (folderIds.includes(parsed.data[0]))
          absent.add(JSON.stringify([entry.locator, entry.direction]));
      }
    } else
      candidates.set(key, {
        month: date.slice(0, 7),
        direction: entry.direction,
      });
  }
  const buckets = new Map<
    string,
    { month: string; direction: MailOrigin['direction']; count: number }
  >();
  let matched = 0;
  for (const [key, candidate] of candidates) {
    if (native.has(key)) {
      matched++;
      continue;
    }
    const name = JSON.stringify(candidate);
    const bucket = buckets.get(name) ?? { ...candidate, count: 0 };
    bucket.count++;
    buckets.set(name, bucket);
  }
  dates.sort();
  return {
    first: dates.at(0) ?? null,
    last: dates.at(-1) ?? null,
    matched,
    absentNativeOrigins: absent.size,
    unmatched: [...buckets.values()],
  };
}
