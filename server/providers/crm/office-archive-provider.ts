import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ReviewedArchiveProvider } from './office-beleg-adapter.js';
import { safePart } from './office-file-rule.js';

type Scope = Parameters<ReviewedArchiveProvider['resolveWithinRoot']>[0];
const archiveApplicationId = 0x414f4152;
const digestOf = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

function scopeIds(scope: Scope) {
  return [scope.tenantId, scope.profileId, scope.relationshipId] as const;
}

function sourceDigest(scope: Scope, folder: string, key: string) {
  try {
    const parts: unknown = JSON.parse(key);
    if (!Array.isArray(parts) || parts.length !== 6) return;
    const order: unknown = parts[4];
    const digest: unknown = parts[5];
    if (
      typeof order === 'string' &&
      order.trim() &&
      typeof digest === 'string' &&
      /^[a-f0-9]{64}$/u.test(digest) &&
      key === JSON.stringify([...scopeIds(scope), folder, order, digest])
    )
      return digest;
  } catch {
    return;
  }
}

// The application composition supplies a dedicated, service-owned directory on
// local storage. Neither provider IDs nor document names become filesystem paths.
export function openLocalReviewedArchive(directory: string) {
  const owns = (stat: Stats) =>
    stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0;
  if (!isAbsolute(directory) || realpathSync(directory) !== resolve(directory))
    throw new Error('Archive directory must be an absolute local path');
  const root = lstatSync(directory);
  if (!root.isDirectory() || !owns(root))
    throw new Error('Archive directory must be private to the application');

  const path = join(directory, 'archive.sqlite');
  if (!lstatSync(path, { throwIfNoEntry: false })) {
    try {
      closeSync(openSync(path, 'wx', 0o600));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || !owns(file))
    throw new Error('Archive database must be a private regular file');

  const db = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  function write<T>(operation: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  try {
    db.exec('PRAGMA busy_timeout = 1000; PRAGMA synchronous = FULL;');
    const id = write(() => {
      const applicationId = db
        .prepare('PRAGMA application_id')
        .get()?.application_id;
      if (applicationId !== archiveApplicationId) {
        if (
          applicationId !== 0 ||
          db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()
        )
          throw new Error('Unexpected database in archive directory');
        db.exec(`
          PRAGMA application_id = ${archiveApplicationId};
          CREATE TABLE archive_identity (id TEXT NOT NULL);
          CREATE TABLE folders (
            id INTEGER PRIMARY KEY,
            tenant TEXT NOT NULL,
            profile TEXT NOT NULL,
            relationship TEXT NOT NULL,
            folder TEXT NOT NULL,
            root TEXT NOT NULL,
            UNIQUE (tenant, profile, relationship, folder)
          );
          CREATE TABLE folder_grants (
            folder_id INTEGER NOT NULL REFERENCES folders(id),
            user TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            PRIMARY KEY (folder_id, user)
          );
          CREATE TABLE files (
            id TEXT PRIMARY KEY NOT NULL,
            folder_id INTEGER NOT NULL REFERENCES folders(id),
            key TEXT NOT NULL,
            name TEXT NOT NULL,
            normalized_name TEXT NOT NULL,
            digest TEXT NOT NULL,
            bytes BLOB NOT NULL,
            UNIQUE (folder_id, key),
            UNIQUE (folder_id, normalized_name),
            UNIQUE (folder_id, digest)
          );
        `);
        db.prepare('INSERT INTO archive_identity VALUES (?)').run(randomUUID());
      }
      const identity = db.prepare('SELECT id FROM archive_identity').get()?.id;
      if (typeof identity !== 'string' || !identity)
        throw new Error('Archive identity is missing');
      return 'local-archive:' + identity;
    });
    const allowedFolder = `
      SELECT folders.id FROM folders JOIN folder_grants ON folder_grants.folder_id = folders.id
      WHERE tenant = ? AND profile = ? AND relationship = ? AND folder = ? AND root = ?
        AND user = ? AND expires_at > ?
    `;
    const target = db.prepare(allowedFolder);
    const lookupFile = db.prepare(`
      SELECT files.id, files.name, files.bytes FROM (${allowedFolder}) AS target
      LEFT JOIN files ON files.folder_id = target.id AND files.key = ?
    `);
    const getFile = db.prepare(
      'SELECT id, name, bytes FROM files WHERE folder_id = ? AND key = ?',
    );
    const receipt = (row: NonNullable<ReturnType<typeof getFile.get>>) => {
      if (
        typeof row.id !== 'string' ||
        typeof row.name !== 'string' ||
        !(row.bytes instanceof Uint8Array)
      )
        throw new Error('Invalid archive record');
      return { id: row.id, name: row.name, digest: digestOf(row.bytes) };
    };
    const targetParams = (scope: Scope, rootId: string, folder: string) =>
      [...scopeIds(scope), folder, rootId, scope.userId, Date.now()] as const;

    const provider: ReviewedArchiveProvider = {
      id,
      async resolveWithinRoot(scope, rootId, folder) {
        try {
          return (
            target.get(...targetParams(scope, rootId, folder)) !== undefined
          );
        } catch {
          return false;
        }
      },
      async lookup(scope, rootId, folder, key) {
        try {
          const digest = sourceDigest(scope, folder, key);
          if (!digest) return { status: 'unknown' };
          const row = lookupFile.get(
            ...targetParams(scope, rootId, folder),
            key,
          );
          if (!row) return { status: 'unknown' };
          if (row.id === null) return { status: 'missing' };
          const child = receipt(row);
          return child.digest === digest
            ? { status: 'found', child }
            : { status: 'unknown' };
        } catch {
          return { status: 'unknown' };
        }
      },
      async createIfAbsent(scope, rootId, folder, key, name, bytes) {
        const original = Buffer.from(bytes);
        const digest = digestOf(original);
        if (
          !safePart(name) ||
          !original.length ||
          digest !== sourceDigest(scope, folder, key)
        )
          throw new Error('Archive original does not match the reviewed key');
        return write(() => {
          const folderId = target.get(
            ...targetParams(scope, rootId, folder),
          )?.id;
          if (typeof folderId !== 'number')
            throw new Error('Archive target is unavailable');
          const existing = getFile.get(folderId, key);
          if (existing) {
            const child = receipt(existing);
            if (child.name !== name || child.digest !== digest)
              throw new Error('Archive key has a different original');
            return child;
          }
          const id = randomUUID();
          db.prepare('INSERT INTO files VALUES (?, ?, ?, ?, ?, ?, ?)').run(
            id,
            folderId,
            key,
            name,
            name.normalize('NFKC').toLowerCase(),
            digest,
            original,
          );
          return { id, name, digest };
        });
      },
    };
    return {
      provider,
      // Trusted server provisioning only. A folder retains its original root
      // after revocation, including when a later approval tries to reuse its ID.
      grantFolder(
        scope: Scope,
        rootId: string,
        folder: string,
        expiresAt: number,
      ) {
        if (
          ![...scopeIds(scope), scope.userId, rootId, folder].every(safePart) ||
          !Number.isSafeInteger(expiresAt)
        )
          throw new Error('Invalid archive grant');
        const binding = [...scopeIds(scope), folder] as const;
        write(() => {
          db.prepare(
            'INSERT INTO folders (tenant, profile, relationship, folder, root) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
          ).run(...binding, rootId);
          const target = db
            .prepare(
              'SELECT id, root FROM folders WHERE tenant = ? AND profile = ? AND relationship = ? AND folder = ?',
            )
            .get(...binding);
          if (typeof target?.id !== 'number' || target.root !== rootId)
            throw new Error('Archive folder belongs to a different root');
          db.prepare(
            'INSERT INTO folder_grants VALUES (?, ?, ?) ON CONFLICT (folder_id, user) DO UPDATE SET expires_at = excluded.expires_at',
          ).run(target.id, scope.userId, expiresAt);
        });
      },
      revokeFolder(scope: Scope, rootId: string, folder: string) {
        db.prepare(
          `
          DELETE FROM folder_grants WHERE user = ? AND folder_id = (
            SELECT id FROM folders WHERE tenant = ? AND profile = ? AND relationship = ? AND folder = ? AND root = ?
          )
        `,
        ).run(scope.userId, ...scopeIds(scope), folder, rootId);
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
