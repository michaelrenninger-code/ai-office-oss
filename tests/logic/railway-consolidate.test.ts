import { expect, test } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  renameSync,
} from 'node:fs';

test('An offline SQLite export restores independently and never replaces an existing backup', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-independent-'));
  const chain = join(root, 'chain'),
    out = join(root, 'out');
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/railway/snapshot.mjs', ...args], {
      encoding: 'utf8',
    });
  try {
    mkdirSync(chain);
    mkdirSync(out);
    const db = join(root, 'synthetic.sqlite');
    const anchor = join(chain, 'a'.repeat(40) + '.sqlite.gz');
    const delta = join(chain, 'copy.delta.gz');
    const original = new DatabaseSync(db);
    original.exec(
      "create table evidence(id text); insert into evidence values ('first')",
    );
    original.close();
    writeFileSync(anchor, gzipSync(readFileSync(db)));
    const changed = new DatabaseSync(db);
    changed.exec("insert into evidence values ('second')");
    changed.close();
    expect(run('create', delta, db, anchor).status).toBe(0);
    const bytes = readFileSync(delta);
    expect(run('consolidate', delta, out).status).toBe(0);
    expect(readFileSync(delta)).toEqual(bytes);
    expect(readdirSync(out)).toHaveLength(1);
    expect(run('consolidate', delta, out).status).not.toBe(0);
    renameSync(chain, join(root, 'unavailable'));
    const target = join(root, 'restored.sqlite');
    expect(run('restore', join(out, readdirSync(out)[0]!), target).status).toBe(
      0,
    );
    const restored = new DatabaseSync(target, { readOnly: true });
    try {
      expect(
        restored.prepare('select id from evidence order by id').all(),
      ).toEqual([{ id: 'first' }, { id: 'second' }]);
    } finally {
      restored.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
