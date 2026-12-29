import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { catalog, conflict, deny, digest, type Context } from './c-profile.js';
import { grantSnapshot } from './grant-snapshot.js';
import { captureMailInventory } from './mail-archive-audit.js';
import { mailboxScopes } from './mail-context.js';
import { checksum, inspectEml } from './mail-eml.js';
import { openLocalMailArchive } from './mail-local-archive.js';

const ref = z.string().trim().min(1).max(256);
export const selection = z.strictObject({
  profileId: z.uuid(),
  revision: z.int().positive(),
  accountId: ref,
  source: z.literal('local'),
  folder: ref,
  direction: z.enum(['inbound', 'sent']),
  year: z.int().min(1900).max(2100),
  purpose: z.literal('private-archive'),
  processing: z.literal('inventory-and-isolated-dry-run'),
  confirm: z.literal(true),
});
type Item = {
  folder: string;
  locator: string;
  raw: Uint8Array;
  direction: 'inbound' | 'sent';
  source: 'local';
};
type Session = Context & { sessionId: string };
// Local composition only. Neither filesystem paths nor an authorization callback
// are accepted from an HTTP client. Each flow owns a single immutable selection.
export async function planPrivateTransfer(
  session: () => Promise<Session>,
  root: string,
  input: z.input<typeof selection>,
  supplied: readonly Item[],
) {
  const request = selection.parse(input);
  const { accountId, profileId, revision, year, direction, folder } = request;
  const scope = { accountId, profileId };
  const current = await session();
  const owner = current.actor.id,
    key = current.sessionId;
  if (!key || !owner || !supplied.length || supplied.length > 500) deny();
  const grants = await grantSnapshot(current.q, owner);
  const box = (
    await mailboxScopes(current.mail, { actorId: owner }, accountId)
  ).get(accountId);
  if (!box) deny();
  const verify = async () => {
    const ctx = await session();
    if (
      ctx.sessionId !== key ||
      ctx.actor.id !== owner ||
      ctx.actor.via ||
      ctx.actor.origin ||
      (await grantSnapshot(ctx.q, owner)) !== grants
    )
      deny();
    const live = (
      await mailboxScopes(ctx.mail, { actorId: owner }, accountId)
    ).get(accountId);
    if (!live || live.key !== box.key) deny();
    const { result: view } = await catalog(ctx);
    const p = view.profiles.find((p) => p.id === profileId);
    if (
      !p?.personalOnly ||
      p.draft ||
      p.revision !== revision ||
      !p.accounts.includes(accountId) ||
      !view.writeScopes?.includes(p.scope)
    )
      deny();
    return p;
  };
  const profile = await verify();
  let bytes = 0;
  const names = new Set<string>();
  const items = supplied.map((item) => {
    const locator = ref.parse(item.locator);
    if (
      item.source !== 'local' ||
      item.direction !== direction ||
      item.folder !== folder ||
      names.has(locator) ||
      !(item.raw instanceof Uint8Array) ||
      !item.raw.length ||
      (bytes += item.raw.length) > 32 * 1024 * 1024
    )
      deny();
    names.add(locator);
    return {
      source: 'local' as const,
      direction,
      locator: JSON.stringify([folder, locator]),
      raw: Uint8Array.from(item.raw),
    };
  });
  const inventory = await captureMailInventory(scope, items, {
    verify: async () => {
      await verify();
    },
  });
  if (inventory.entries.some((e) => e.year !== String(year))) deny();
  for (const { raw } of items) {
    const header = Buffer.from(raw.subarray(0, 65536));
    const end = header.toString('latin1').search(/\r?\n\r?\n/u);
    if (end < 0) deny();
    const { metadata: m } = await inspectEml(
      Buffer.concat([header.subarray(0, end), Buffer.from('\r\n\r\n')]),
    );
    if (
      direction === 'sent'
        ? !box.own.has(m.from)
        : box.own.has(m.from) ||
          ![...m.to, ...m.cc, ...m.bcc].some((a) => box.own.has(a))
    )
      deny();
  }
  await verify();
  const targetId = digest(
    'private-mail',
    owner,
    profileId,
    accountId,
    folder,
    direction,
    year,
  );
  const runId = randomUUID();
  const preview = {
    request,
    owner,
    profile: profile.name,
    labels: profile.labels,
    model: 'original-eml-with-origins',
    views: ['year', 'direction'],
    help: 'review-before-transfer',
    targetId,
    readers: [owner],
    storage: 'local-only',
    filter: 'none',
    providerChanges: false,
    count: items.length,
    bytes,
    distinct: new Set(inventory.entries.map((e) => e.hash)).size,
    coverage: 'unverified',
    sourceDigest: digest(inventory),
    runId,
  };
  const b = digest('B', preview, root);
  let state: 'preview' | 'checking' | 'ready' | 'activating' | 'closed' =
    'preview';
  let proof = '',
    c = '',
    backupDigest = '';
  const open = () =>
    openLocalMailArchive(root, targetId, scope, async (access) => {
      if (
        access.runId !== runId ||
        access.targetId !== targetId ||
        access.scope.profileId !== profileId ||
        access.scope.accountId !== accountId
      )
        deny();
      if (
        access.action === 'activate'
          ? state !== 'activating' || !proof || access.proof !== proof
          : state !== 'checking' || !['stage', 'audit'].includes(access.action)
      )
        deny();
      await verify();
    });
  return {
    preview: structuredClone(preview),
    recheck: verify,
    b,
    async approveB(token: string, confirm: true) {
      if (token !== b || confirm !== true || state !== 'preview') conflict();
      state = 'checking';
      try {
        await verify();
        const archive = open();
        try {
          await archive.stage(runId, items);
          const result = await archive.audit(runId, inventory);
          await verify();
          if (!result.proof || !result.assessment.reconciled) conflict();
          proof = result.proof;
          const recovery = await rehearseArchive(
            root,
            targetId,
            runId,
            scope,
            inventory,
            verify,
          );
          backupDigest = recovery.checksum;
          await verify();
          c = digest('C', b, proof, recovery);
          state = 'ready';
          return { c, recovery, assessment: result.assessment };
        } finally {
          archive.close();
        }
      } catch (error) {
        state = 'closed';
        throw error;
      }
    },
    async approveC(token: string, confirm: true) {
      if (!c || token !== c || confirm !== true || state !== 'ready')
        conflict();
      state = 'activating';
      try {
        await verify();
        const archive = open();
        try {
          if ((await fileDigest(backupFile(root, runId))) !== backupDigest)
            conflict();
          return await archive.activate(runId, { proof, confirm: true });
        } finally {
          archive.close();
        }
      } finally {
        state = 'closed';
      }
    },
  };
}

const backupFile = (root: string, run: string) =>
  join(root, 'restore-' + run, 'snapshot.sqlite');
async function fileDigest(file: string) {
  const stat = await lstat(file);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o077
  )
    deny();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file))
    hash.update(chunk as Buffer);
  return hash.digest('hex');
}
async function rehearseArchive(
  root: string,
  targetId: string,
  runId: string,
  scope: { accountId: string; profileId: string },
  inventory: Awaited<ReturnType<typeof captureMailInventory>>,
  verify: () => Promise<unknown>,
) {
  const name = 'mail-' + checksum(Buffer.from(targetId)) + '.sqlite';
  const file = backupFile(root, runId);
  await mkdir(join(root, 'restore-' + runId), { mode: 0o700 });
  const restore = await mkdtemp(join(root, 'rehearsal-'));
  async function copy(from: string, to: string) {
    const db = new DatabaseSync(from, { readOnly: true });
    try {
      if (
        db.prepare('pragma integrity_check').get()?.integrity_check !== 'ok' ||
        db.prepare('pragma foreign_key_check').all().length
      )
        conflict();
      await backup(db, to);
      await chmod(to, 0o600);
    } finally {
      db.close();
    }
  }
  try {
    await copy(join(root, name), file);
    await copy(file, join(restore, name));
    const recovered = openLocalMailArchive(
      restore,
      targetId,
      scope,
      async (op) => {
        if (
          op.action !== 'read' &&
          !(op.action === 'audit' && op.runId === runId)
        )
          deny();
        await verify();
      },
    );
    try {
      const previous = await recovered.active();
      for (const e of previous?.manifest.entries ?? []) {
        if (!(await recovered.readActive(e.hash))) conflict();
        if (
          !inventory.entries.some(
            (item) =>
              item.hash === e.hash &&
              item.locator === e.locator &&
              item.source === e.source &&
              item.direction === e.direction,
          )
        )
          conflict();
      }
      if (!(await recovered.audit(runId, inventory)).assessment.reconciled)
        conflict();
      return {
        checksum: await fileDigest(file),
        previous: previous?.runId ?? null,
        restored: true,
      };
    } finally {
      recovered.close();
    }
  } finally {
    await rm(restore, { recursive: true, force: true });
  }
}
