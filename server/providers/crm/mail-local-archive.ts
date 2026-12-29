import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, openSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { auditMailArchive } from './mail-archive-audit.js';
import { checksum } from './mail-eml.js';
import {
  stageMailBatch,
  type ArchivePort,
  type MailManifest,
} from './mail-import-manifest.js';

type Scope = Readonly<Pick<MailManifest, 'accountId' | 'profileId'>>;
type Inventory = Parameters<typeof auditMailArchive>[0];
type Items = Parameters<typeof stageMailBatch>[2];
type AccessContext = { targetId: string; scope: Scope };
type Operation =
  | { action: 'stage' | 'audit' | 'rollback'; runId: string }
  | { action: 'read'; runId?: string }
  | { action: 'activate'; runId: string; proof: string };
export type LocalMailArchiveAccess = AccessContext & Operation;
type Run = {
  status: 'staging' | 'published' | 'rolled-back';
  baseRevision: string;
  previous: string | null;
  manifest: string;
  proof: string | null;
  balanceDigest: string | null;
  inventory: string | null;
};
type Active = { revision: string; runId: string | null };

const applicationId = 0x414f4d41;
const freshRevision = () => randomBytes(32).toString('hex');
const digest = (value: string) => checksum(Buffer.from(value));
const isHash = (value: string) => /^[0-9a-f]{64}$/u.test(value);

function validId(id: string) {
  return typeof id === 'string' && id.trim() === id && !!id && id.length <= 160;
}

function privateMode(stat: { uid: number; mode: number }) {
  return stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0;
}

function privateFile(path: string, create: boolean) {
  if (create && !lstatSync(path, { throwIfNoEntry: false })) {
    try {
      closeSync(openSync(path, 'wx', 0o600));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1 || !privateMode(stat)))
    throw Error('mail-archive-private-file');
}

function openDatabase(path: string) {
  privateFile(path, true);
  for (const suffix of ['-journal', '-wal', '-shm'])
    privateFile(path + suffix, false);
  return new DatabaseSync(path, { enableForeignKeyConstraints: true });
}

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = run();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// root and authorize come from trusted application composition. The caller
// captures an independent source inventory and grants activation for its proof.
export function openLocalMailArchive(
  root: string,
  targetId: string,
  scope: Scope,
  authorize: (request: LocalMailArchiveAccess) => Promise<void>,
) {
  if (![targetId, scope.accountId, scope.profileId].every(validId))
    throw Error('mail-scope');
  if (!isAbsolute(root) || realpathSync(root) !== resolve(root))
    throw Error('mail-archive-directory');
  const rootStat = lstatSync(root);
  if (!rootStat.isDirectory() || !privateMode(rootStat))
    throw Error('mail-archive-private-directory');

  const binding: AccessContext = {
    targetId,
    scope: Object.freeze({
      accountId: scope.accountId,
      profileId: scope.profileId,
    }),
  };
  const path = join(root, 'mail-' + digest(targetId));
  const db = openDatabase(path + '.sqlite');
  let closed = false;
  let writing = false;

  try {
    db.exec('PRAGMA synchronous = FULL');
    const readApplication = () =>
      db.prepare('PRAGMA application_id').get()?.application_id;
    if (readApplication() === 0)
      transaction(db, () => {
        if (readApplication() === applicationId) return;
        if (
          readApplication() !== 0 ||
          db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
        )
          throw Error('mail-archive-database');
        db.exec(`
        PRAGMA application_id = ${applicationId};
        CREATE TABLE runs (
          id TEXT PRIMARY KEY NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('staging', 'published', 'rolled-back')),
          base_revision TEXT NOT NULL,
          previous TEXT REFERENCES runs(id),
          manifest TEXT NOT NULL,
          proof TEXT,
          balance_digest TEXT,
          inventory TEXT
        );
        CREATE TABLE state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          target TEXT NOT NULL,
          account TEXT NOT NULL,
          profile TEXT NOT NULL,
          revision TEXT NOT NULL,
          run_id TEXT REFERENCES runs(id)
        );
        CREATE TABLE originals (
          run_id TEXT NOT NULL REFERENCES runs(id),
          hash TEXT NOT NULL,
          bytes BLOB NOT NULL,
          PRIMARY KEY (run_id, hash)
        );
      `);
        db.prepare('INSERT INTO state VALUES (1, ?, ?, ?, ?, NULL)').run(
          targetId,
          binding.scope.accountId,
          binding.scope.profileId,
          freshRevision(),
        );
      });
    if (readApplication() !== applicationId)
      throw Error('mail-archive-database');
    const savedScope = db
      .prepare('SELECT target, account, profile FROM state WHERE singleton = 1')
      .get();
    if (
      savedScope?.target !== targetId ||
      savedScope.account !== binding.scope.accountId ||
      savedScope.profile !== binding.scope.profileId
    )
      throw Error('mail-scope');

    const current = () =>
      db
        .prepare(
          'SELECT revision, run_id AS runId FROM state WHERE singleton = 1',
        )
        .get() as Active;
    const runRecord = (runId: string) =>
      db
        .prepare(
          `
      SELECT status, base_revision AS baseRevision, previous, manifest, proof,
        balance_digest AS balanceDigest, inventory
      FROM runs WHERE id = ?
    `,
        )
        .get(runId) as Run | undefined;
    const manifestOf = (run: Run) => JSON.parse(run.manifest) as MailManifest;
    const empty = (): MailManifest => ({
      ...binding.scope,
      version: 1,
      entries: [],
    });

    async function check(operation: Operation, signal?: AbortSignal) {
      if (closed) throw Error('mail-archive-closed');
      signal?.throwIfAborted();
      await authorize({ ...binding, ...operation });
      signal?.throwIfAborted();
      if (closed) throw Error('mail-archive-closed');
    }

    async function write<T>(
      operation: Operation & { runId: string },
      signal: AbortSignal | undefined,
      callback: () => Promise<T>,
    ) {
      if (!validId(operation.runId)) throw Error('mail-archive-run');
      await check(operation, signal);
      if (writing) throw Error('mail-archive-busy');

      // SQLite owns the process lock. A crash releases it while the separately
      // committed checkpoints remain available to the next authorized writer.
      const lock = openDatabase(path + '.lock.sqlite');
      let locked = false;
      try {
        try {
          lock.exec('BEGIN IMMEDIATE');
          locked = true;
        } catch (error) {
          if ((error as { errcode?: number }).errcode === 5)
            throw Error('mail-archive-busy', { cause: error });
          throw error;
        }
        writing = true;
        return await callback();
      } finally {
        if (locked) writing = false;
        lock.close();
      }
    }

    function original(runId: string, hash: string): Uint8Array | undefined {
      if (!isHash(hash)) throw Error('mail-archive-hash');
      const value = db
        .prepare('SELECT bytes FROM originals WHERE run_id = ? AND hash = ?')
        .get(runId, hash)?.bytes;
      if (value === undefined || value instanceof Uint8Array) return value;
      throw Error('mail-archive-bytes');
    }

    function reader(
      operation: Operation & { runId: string },
      signal?: AbortSignal,
    ) {
      return {
        async verify(requested: Scope) {
          if (
            requested.accountId !== binding.scope.accountId ||
            requested.profileId !== binding.scope.profileId
          )
            throw Error('mail-scope');
          await check(operation, signal);
        },
        async read(hash: string) {
          await check(operation, signal);
          return original(operation.runId, hash);
        },
      };
    }

    async function audited(
      run: Run,
      operation: Operation & { runId: string },
      signal?: AbortSignal,
    ) {
      if (
        !run.inventory ||
        !run.proof ||
        run.balanceDigest !==
          digest(JSON.stringify([run.manifest, run.inventory]))
      )
        throw Error('mail-archive-proof');
      const assessment = await auditMailArchive(
        JSON.parse(run.inventory) as Inventory,
        manifestOf(run),
        reader(operation, signal),
        signal,
      );
      if (!assessment.reconciled) throw Error('mail-archive-unreconciled');
    }

    async function activeSnapshot() {
      await check({ action: 'read' });
      const { runId, revision } = current();
      if (!runId) return undefined;
      await check({ action: 'read', runId });
      if (revision !== current().revision) throw Error('mail-archive-changed');
      const run = runRecord(runId);
      if (run?.status !== 'published') throw Error('mail-archive-recovery');
      return { runId, revision, manifest: manifestOf(run) };
    }

    return {
      async stage(runId: string, items: Items, signal?: AbortSignal) {
        const operation = { action: 'stage', runId } as const;
        return write(operation, signal, async () => {
          let run = runRecord(runId);
          if (!run) {
            const active = current();
            db.prepare(
              'INSERT INTO runs (id, status, base_revision, previous, manifest) VALUES (?, ?, ?, ?, ?)',
            ).run(
              runId,
              'staging',
              active.revision,
              active.runId,
              JSON.stringify(empty()),
            );
            run = runRecord(runId);
          }
          if (run?.status !== 'staging') throw Error('mail-archive-run');
          db.prepare(
            'UPDATE runs SET proof = NULL, inventory = NULL, balance_digest = NULL WHERE id = ?',
          ).run(runId);
          const port: ArchivePort = {
            ...reader(operation, signal),
            async preserve(hash, bytes) {
              await check(operation, signal);
              if (!isHash(hash) || checksum(bytes) !== hash)
                throw Error('mail-archive-bytes');
              db.prepare(
                `
                INSERT INTO originals VALUES (?, ?, ?)
                ON CONFLICT (run_id, hash) DO UPDATE SET bytes = excluded.bytes
              `,
              ).run(runId, hash, bytes);
            },
            async checkpoint(manifest) {
              await check(operation, signal);
              db.prepare('UPDATE runs SET manifest = ? WHERE id = ?').run(
                JSON.stringify(manifest),
                runId,
              );
            },
          };
          return stageMailBatch(
            binding.scope,
            manifestOf(run),
            items,
            port,
            signal,
          );
        });
      },

      async audit(
        runId: string,
        independentInventory: Inventory,
        signal?: AbortSignal,
      ) {
        const operation = { action: 'audit', runId } as const;
        const inventory = structuredClone(independentInventory);
        return write(operation, signal, async () => {
          const run = runRecord(runId);
          if (run?.status !== 'staging') throw Error('mail-archive-run');
          db.prepare(
            'UPDATE runs SET proof = NULL, inventory = NULL, balance_digest = NULL WHERE id = ?',
          ).run(runId);
          const assessment = await auditMailArchive(
            inventory,
            manifestOf(run),
            reader(operation, signal),
            signal,
          );
          if (!assessment.reconciled) return { assessment };
          await check(operation, signal);
          const proof = freshRevision();
          const inventoryJson = JSON.stringify(inventory);
          db.prepare(
            'UPDATE runs SET proof = ?, inventory = ?, balance_digest = ? WHERE id = ?',
          ).run(
            proof,
            inventoryJson,
            digest(JSON.stringify([run.manifest, inventoryJson])),
            runId,
          );
          return { proof, assessment };
        });
      },

      async activate(
        runId: string,
        approval: { proof: string; confirm: true },
        signal?: AbortSignal,
      ) {
        const { proof, confirm } = approval;
        if (confirm !== true || !isHash(proof))
          throw Error('mail-archive-approval');
        const operation = { action: 'activate', runId, proof } as const;
        return write(operation, signal, async () => {
          const run = runRecord(runId);
          if (!run || run.proof !== proof) throw Error('mail-archive-proof');
          const active = current();
          if (run.status === 'published' && active.runId === runId) {
            await audited(run, operation, signal);
            return { runId, previous: run.previous };
          }
          if (run.status !== 'staging' || run.baseRevision !== active.revision)
            throw Error('mail-archive-changed');
          await audited(run, operation, signal);
          await check(operation, signal);
          return transaction(db, () => {
            db.prepare("UPDATE runs SET status = 'published' WHERE id = ?").run(
              runId,
            );
            db.prepare(
              'UPDATE state SET run_id = ?, revision = ? WHERE singleton = 1',
            ).run(runId, freshRevision());
            return { runId, previous: run.previous };
          });
        });
      },

      async rollback(
        runId: string,
        approval: { confirm: true },
        signal?: AbortSignal,
      ) {
        if (approval.confirm !== true) throw Error('mail-archive-approval');
        const operation = { action: 'rollback', runId } as const;
        return write(operation, signal, async () => {
          const run = runRecord(runId);
          if (run?.status !== 'published' || current().runId !== runId)
            throw Error('mail-archive-changed');
          if (run.previous) {
            const prior = runRecord(run.previous);
            if (prior?.status !== 'published')
              throw Error('mail-archive-recovery');
            const priorRead = { action: 'read', runId: run.previous } as const;
            await audited(prior, priorRead, signal);
          }
          await check(operation, signal);
          return transaction(db, () => {
            db.prepare(
              "UPDATE runs SET status = 'rolled-back' WHERE id = ?",
            ).run(runId);
            db.prepare(
              'UPDATE state SET run_id = ?, revision = ? WHERE singleton = 1',
            ).run(run.previous, freshRevision());
            return { runId: run.previous };
          });
        });
      },

      async active() {
        const selected = await activeSnapshot();
        if (selected)
          return { runId: selected.runId, manifest: selected.manifest };
      },

      async readActive(hash: string) {
        const active = await activeSnapshot();
        if (
          !active ||
          !active.manifest.entries.some((entry) => entry.hash === hash)
        )
          return undefined;
        if (active.revision !== current().revision)
          throw Error('mail-archive-changed');
        const bytes = original(active.runId, hash);
        if (!bytes || checksum(bytes) !== hash)
          throw Error('mail-archive-bytes');
        return bytes;
      },

      close() {
        if (writing) throw Error('mail-archive-busy');
        if (!closed) db.close();
        closed = true;
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
