import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { railwayStartup } from './railway-release-fixture.js';
import { gunzipSync, gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { backup, DatabaseSync } from 'node:sqlite';

test('Restores the verified SQLite snapshot with newer addresses and pending work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-check-'));
  const anchor = join(dir, 'a'.repeat(40) + '.sqlite.gz');
  const delta = join(dir, 'changes.delta.gz');
  const live = join(dir, 'live.sqlite');
  const before = join(dir, 'before.sqlite');
  const source = join(dir, 'current.sqlite');
  const restored = join(dir, 'restored.sqlite');
  const database = new DatabaseSync(live);
  const run = (mode: string, ...args: string[]) =>
    spawnSync(process.execPath, [
      'scripts/railway/snapshot.mjs',
      mode,
      delta,
      ...args,
    ]).status;
  try {
    database.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE companies (id TEXT PRIMARY KEY, country TEXT, address TEXT);
      CREATE TABLE assignments (user_id TEXT PRIMARY KEY, role TEXT);
      CREATE TABLE work (id TEXT PRIMARY KEY, state TEXT, receipt TEXT);
      INSERT INTO companies VALUES ('c1', NULL, NULL);
      INSERT INTO assignments VALUES ('u1', 'reviewer');
      INSERT INTO work VALUES ('w1', 'pending', NULL), ('w2', 'completed', 'r2');
    `);
    await backup(database, before);
    writeFileSync(anchor, gzipSync(readFileSync(before)));
    database
      .prepare('UPDATE companies SET country = ?, address = ? WHERE id = ?')
      .run('DE', 'Testweg 3', 'c1');
    await backup(database, source);

    // An online create must include committed pages still in the live WAL.
    assert.equal(run('create', live, anchor), 0);
    assert.equal(run('verify'), 0);
    assert.equal(run('restore', restored), 0);
    assert.deepEqual(readFileSync(restored), readFileSync(source));
    const copy = new DatabaseSync(restored, { readOnly: true });
    try {
      assert.equal(copy.prepare('PRAGMA quick_check').get()?.quick_check, 'ok');
      for (const sql of [
        'SELECT * FROM companies ORDER BY id',
        'SELECT * FROM assignments ORDER BY user_id',
        'SELECT * FROM work ORDER BY id',
      ])
        assert.deepEqual(copy.prepare(sql).all(), database.prepare(sql).all());
    } finally {
      copy.close();
    }

    assert.notEqual(run('restore', restored), 0);
    writeFileSync(anchor, gzipSync('wrong base'));
    assert.notEqual(run('verify'), 0);
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const revision = 'b'.repeat(40);
const anchorFile = 'a'.repeat(40) + '.sqlite.gz';

function snapshot(args: string[], preload = '') {
  return spawnSync(
    process.execPath,
    [
      ...(preload
        ? ['--import', 'data:text/javascript,' + encodeURIComponent(preload)]
        : []),
      'scripts/railway/snapshot.mjs',
      ...args,
    ],
    { encoding: 'utf8' },
  );
}

function mockFreeSpace(mebibytes: number) {
  return `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    fs.statfsSync=()=>({bavail:${mebibytes}, bsize:1048576});
    syncBuiltinESMExports();`;
}

test('Captures changed WAL data under the same revision and retains previous copies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-capture-'));
  const storage = join(dir, 'backups');
  mkdirSync(storage);
  const live = join(dir, 'live.sqlite');
  const database = new DatabaseSync(live);
  const capture = () => {
    const run = snapshot(['capture', live, storage, revision]);
    assert.equal(run.status, 0, run.stderr);
    return readdirSync(storage).filter((name) =>
      name.startsWith(revision + '.'),
    );
  };
  try {
    database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE changes (value TEXT);
      INSERT INTO changes VALUES ('before');
    `);
    const first = capture()[0];
    assert.match(first, /^[a-f0-9]{40}\.[a-f0-9]{64}\.sqlite\.gz$/);
    assert.deepEqual(capture(), [first]);

    const liveBefore = readFileSync(live);
    database.exec("UPDATE changes SET value = 'after'");
    assert.deepEqual(readFileSync(live), liveBefore);
    const names = capture();
    assert.equal(names.length, 2);
    const second = names.find((name) => name !== first);
    assert(second);
    for (const [name, expected] of [
      [first, 'before'],
      [second, 'after'],
    ]) {
      const restored = join(dir, name + '.restored');
      const run = snapshot(['restore', join(storage, name), restored]);
      assert.equal(run.status, 0, run.stderr);
      const copy = new DatabaseSync(restored, { readOnly: true });
      try {
        assert.equal(
          copy.prepare('SELECT value FROM changes').get()?.value,
          expected,
        );
      } finally {
        copy.close();
      }
    }
    const tampered = join(storage, second);
    writeFileSync(tampered, readFileSync(join(storage, first)));
    assert.match(
      snapshot(['verify', tampered]).stderr,
      /Snapshot checksum mismatch/,
    );
    const retry = snapshot(['capture', live, storage, revision]);
    assert.notEqual(retry.status, 0);
    assert.deepEqual(readdirSync(storage), names);
    assert(!readdirSync(dir).some((name) => name.startsWith('.snapshot-')));
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Blocks low space and interrupted publication without deleting retained backups', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-interrupt-'));
  const live = join(dir, 'live.sqlite');
  const database = new DatabaseSync(live);
  const archive = join(dir, anchorFile);
  const capture = ['capture', live, dir, revision, archive];
  try {
    database.exec(
      "CREATE TABLE task (value TEXT); INSERT INTO task VALUES ('pending')",
    );
    writeFileSync(archive, gzipSync(readFileSync(live)));
    const interrupted = join(dir, '.snapshot-interrupted.tmp');
    writeFileSync(interrupted, 'partial output from a previous run');
    const before = readdirSync(dir);
    const lowSpace = snapshot(capture, mockFreeSpace(96));
    assert.notEqual(lowSpace.status, 0);
    assert.match(lowSpace.stderr, /Insufficient snapshot reserve/);
    assert.deepEqual(readdirSync(dir), before);
    // Fail after bytes have reached the staging file (e.g. a short write).
    const failWrite = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
      const original = fs.writeFileSync;
      fs.writeFileSync = (fd, bytes) => {
        if (typeof fd !== 'number') return original(fd, bytes);
        original(fd, bytes.subarray(0, 4));
        throw Error('simulated interrupted write');
      };
      syncBuiltinESMExports();`;
    const failure = snapshot(capture, failWrite);
    assert.match(failure.stderr, /simulated interrupted write/);
    assert.notEqual(failure.status, 0);
    assert.deepEqual(readdirSync(dir), before);
    const killed = snapshot(
      capture,
      failWrite.replace(
        "throw Error('simulated interrupted write');",
        "process.kill(process.pid, 'SIGKILL');",
      ),
    );
    assert.equal(killed.signal, 'SIGKILL');
    const leftover = readdirSync(dir).filter((name) => !before.includes(name));
    assert.equal(leftover.length, 1);
    assert.match(leftover[0], /^\.snapshot-.*\.tmp$/);
    const retry = snapshot(capture, mockFreeSpace(200));
    assert.equal(retry.status, 0, retry.stderr);
    assert.equal(
      readFileSync(interrupted, 'utf8'),
      'partial output from a previous run',
    );
    assert(existsSync(join(dir, leftover[0])));
    assert(existsSync(archive));
    assert.equal(
      readdirSync(dir).filter((name) => name.startsWith(revision)).length,
      1,
    );
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Rejects missing, replaced and symlinked legacy bases before capturing again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-bases-'));
  const live = join(dir, 'live.sqlite');
  const database = new DatabaseSync(live);
  const scratch = join(dir, 'scratch.sqlite');
  const oldBase = join(dir, anchorFile);
  const newAnchor = join(dir, 'c'.repeat(40) + '.sqlite.gz');
  const oldDelta = join(dir, 'd'.repeat(40) + '.delta.gz');
  const capture = ['capture', live, dir, revision, newAnchor];
  try {
    database.exec(
      "CREATE TABLE task (value TEXT); INSERT INTO task VALUES ('pending')",
    );
    await backup(database, scratch);
    const original = gzipSync(readFileSync(scratch));
    writeFileSync(oldBase, original);
    writeFileSync(newAnchor, original);
    const initial = snapshot(['create', oldDelta, scratch, oldBase]);
    assert.equal(initial.status, 0, initial.stderr);
    rmSync(oldBase);
    assert.match(snapshot(capture).stderr, /ENOENT/);
    writeFileSync(oldBase, gzipSync('wrong base'));
    assert.match(snapshot(capture).stderr, /Delta base checksum mismatch/);
    rmSync(oldBase);
    symlinkSync(newAnchor, oldBase);
    assert.match(snapshot(capture).stderr, /Invalid compressed snapshot/);
    assert(!readdirSync(dir).some((name) => name.startsWith(revision)));
    rmSync(oldBase);
    writeFileSync(oldBase, original);

    // Keep an incompressible page so a delta is genuinely smaller than a full snapshot.
    database.exec('INSERT INTO task VALUES (randomblob(65536))');
    await backup(database, scratch);
    writeFileSync(newAnchor, gzipSync(readFileSync(scratch)));
    database.exec("UPDATE task SET value='completed' WHERE value='pending'");
    const resumed = snapshot(capture);
    assert.equal(resumed.status, 0, resumed.stderr);
    const fresh = readdirSync(dir).find((name) => name.startsWith(revision));
    assert(fresh?.endsWith('.delta.gz'));
    assert.equal(snapshot(['verify', join(dir, fresh)]).status, 0);
    assert.equal(snapshot(['verify', oldDelta]).status, 0);

    const invalid = join(dir, 'invalid.sqlite.gz');
    writeFileSync(invalid, gzipSync('not SQLite'));
    const output = join(dir, 'invalid-output.sqlite');
    assert.notEqual(snapshot(['restore', invalid, output]).status, 0);
    assert(!existsSync(output));
    writeFileSync(output + '-wal', 'retained');
    assert.match(
      snapshot(['restore', oldDelta, output]).stderr,
      /Restore destination is occupied/,
    );
    assert.equal(readFileSync(output + '-wal', 'utf8'), 'retained');
    assert(!existsSync(output));
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Railway startup gates config checks and the application on a completed capture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-start-'));
  const startup = railwayStartup(dir);
  mkdirSync(startup.storage, { recursive: true });
  const db = new DatabaseSync(startup.database);
  try {
    db.exec(
      "CREATE TABLE task (value TEXT); INSERT INTO task VALUES ('pending')",
    );
    writeFileSync(startup.config, 'synthetic');
    const blocked = startup.run({
      revision,
      nodeOptions:
        '--import=data:text/javascript,' + encodeURIComponent(mockFreeSpace(0)),
    });
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /Insufficient snapshot reserve/);
    assert(!existsSync(startup.events));

    const allowed = startup.run({ revision });
    assert.equal(allowed.status, 0, allowed.stderr);
    assert.equal(readFileSync(startup.events, 'utf8'), 'check\nstart\n');
    const files = readdirSync(startup.snapshots);
    assert.equal(files.length, 1);
    assert(files[0].startsWith(revision + '.'));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Accepts concurrent publication only when the winning SQLite snapshot matches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-capture-race-'));
  const storage = join(dir, 'backups');
  mkdirSync(storage);
  const live = join(dir, 'live.sqlite');
  const db = new DatabaseSync(live);
  const capture = ['capture', live, storage, revision];
  const competingLink = (corrupt: boolean) => `import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    const link = fs.linkSync;
    fs.linkSync = (stage, final) => {
      ${corrupt ? "fs.writeFileSync(final, 'different');" : 'link(stage, final);'}
      link(stage, final);
    };
    syncBuiltinESMExports();`;
  try {
    db.exec(
      "CREATE TABLE task (value TEXT); INSERT INTO task VALUES ('before')",
    );
    const race = snapshot(capture, competingLink(false));
    assert.equal(race.status, 0, race.stderr);
    const first = readdirSync(storage);
    assert.equal(first.length, 1);
    assert.equal(snapshot(['verify', join(storage, first[0])]).status, 0);

    db.exec("UPDATE task SET value = 'after'");
    const collision = snapshot(capture, competingLink(true));
    assert.notEqual(collision.status, 0);
    const second = readdirSync(storage);
    assert.equal(second.length, 2);
    const conflicting = second.find((name) => name !== first[0]);
    assert(conflicting);
    assert.equal(readFileSync(join(storage, conflicting), 'utf8'), 'different');
    assert.equal(snapshot(['verify', join(storage, first[0])]).status, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Checks the full filesystem block before staging a new protected snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-capture-blocks-'));
  const live = join(dir, 'live.sqlite');
  const db = new DatabaseSync(live);
  try {
    db.exec('CREATE TABLE task (value TEXT)');
    // Capacity drops after the initial reserve and scratch checks.
    const space = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
      let calls = 0;
      fs.statfsSync = () => ({bavail: ++calls < 3 ? 200 : 97, bsize: 1048576});
      syncBuiltinESMExports();`;
    const before = readdirSync(dir);
    const result = snapshot(
      ['capture', live, dir, revision, join(dir, anchorFile)],
      space,
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Insufficient snapshot reserve/);
    assert.deepEqual(readdirSync(dir), before);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Verifies legacy SQLite formats and rejects incompatible or non-database payloads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-formats-'));
  const live = join(dir, 'live.sqlite');
  const db = new DatabaseSync(live);
  try {
    db.exec('CREATE TABLE task (value TEXT)');
    const base = join(dir, anchorFile);
    writeFileSync(base, gzipSync(readFileSync(live)));
    assert.equal(snapshot(['verify', base]).status, 0);

    const legacy = join(dir, 'd'.repeat(40) + '.delta.gz');
    const created = snapshot(['create', legacy, live, base]);
    assert.equal(created.status, 0, created.stderr);
    assert.equal(snapshot(['verify', legacy]).status, 0);

    const newer = join(dir, 'future.delta.gz');
    const bytes = gunzipSync(readFileSync(legacy));
    const end = bytes.indexOf(10);
    const header = JSON.parse(bytes.subarray(0, end).toString());
    writeFileSync(
      newer,
      gzipSync(
        Buffer.concat([
          Buffer.from(JSON.stringify({ ...header, version: 2 }) + '\n'),
          bytes.subarray(end + 1),
        ]),
      ),
    );
    assert.match(
      snapshot(['verify', newer]).stderr,
      /Unsupported snapshot delta version/,
    );
    const output = join(dir, 'future.sqlite');
    assert.notEqual(snapshot(['restore', newer, output]).status, 0);
    assert(!existsSync(output));

    const invalid = join(dir, 'invalid.sqlite.gz');
    writeFileSync(invalid, gzipSync(Buffer.alloc(1024, 42)));
    assert.notEqual(snapshot(['verify', invalid]).status, 0);
    assert.notEqual(
      snapshot(['create', output + '.delta.gz', invalid, base]).status,
      0,
    );
    assert(!existsSync(output + '.delta.gz'));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Reclaims space by verified conversion without losing the anchor, recent or manual recovery points', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-space-'));
  const live = join(dir, 'live.sqlite');
  const db = new DatabaseSync(live);
  try {
    db.exec(
      'CREATE TABLE fixture (bytes BLOB); INSERT INTO fixture VALUES(randomblob(150000))',
    );
    const original = readFileSync(live);
    const full = gzipSync(original);
    const archive = join(dir, anchorFile);
    writeFileSync(archive, full);
    const names = ['c', 'd', 'e', 'f'].map((c) => c.repeat(40) + '.sqlite.gz');
    for (const [index, name] of [...names, 'manual.sqlite.gz'].entries()) {
      writeFileSync(join(dir, name), full);
      utimesSync(join(dir, name), 1000 + index, 1000 + index);
    }
    const result = snapshot(
      ['capture', live, dir, revision, archive],
      mockFreeSpace(105),
    );
    assert.equal(result.status, 0, result.stderr);
    const delta = join(dir, 'c'.repeat(40) + '.delta.gz');
    assert(existsSync(delta));
    assert(!existsSync(join(dir, names[0])));
    for (const file of [anchorFile, ...names.slice(1), 'manual.sqlite.gz'])
      assert(readFileSync(join(dir, file)).equals(full));
    const restored = join(dir, 'verified.sqlite');
    const read = snapshot(['restore', delta, restored]);
    assert.equal(read.status, 0, read.stderr);
    assert(readFileSync(restored).equals(original));
    assert.match(result.stdout, /volumeFreeBytes/);
    assert.match(result.stdout, /snapshotSha256/);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Restores a bounded bridge under volume pressure without changing its two predecessors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-bridge-'));
  const dbFile = join(dir, 'live.sqlite'),
    anchor = join(dir, anchorFile);
  const db = new DatabaseSync(dbFile);
  try {
    db.exec(
      'CREATE TABLE proof(v); INSERT INTO proof VALUES(randomblob(1048576))',
    );
    await backup(db, join(dir, 'base'));
    writeFileSync(anchor, gzipSync(readFileSync(join(dir, 'base'))));
    db.exec('INSERT INTO proof VALUES(randomblob(1048576))');
    const first = snapshot(['capture', dbFile, dir, revision, anchor]);
    assert.equal(first.status, 0, first.stderr);
    const previous = join(
      dir,
      readdirSync(dir).find((n) => n.endsWith('.delta.gz'))!,
    );
    const bytes = readFileSync(previous);
    db.exec("INSERT INTO proof VALUES('after')");
    const tight = `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';fs.statfsSync=(p)=>({bavail:String(p).includes('office-bridge-')?24704:65536,bsize:4096});syncBuiltinESMExports();`;
    const args = ['capture', dbFile, dir, 'e'.repeat(40), anchor];
    const result = snapshot(args, tight);
    assert.equal(result.status, 0, result.stderr);
    const selected = join(
      dir,
      readdirSync(dir).find((n) => n.endsWith('.bridge.gz'))!,
    );
    const restored = join(dir, 'recovered');
    assert.equal(snapshot(['restore', selected, restored]).status, 0);
    await backup(db, join(dir, 'expected'));
    assert.deepEqual(
      readFileSync(restored),
      readFileSync(join(dir, 'expected')),
    );
    assert.deepEqual(readFileSync(previous), bytes);
    assert.equal(snapshot(args, tight).status, 0);
    assert.equal(
      readdirSync(dir).filter((n) => n.endsWith('.bridge.gz')).length,
      1,
    );
    db.exec('INSERT INTO proof VALUES(randomblob(1048576))');
    assert.match(snapshot(args, tight).stderr, /Insufficient snapshot reserve/);
    writeFileSync(previous, gzipSync('broken'));
    assert.notEqual(snapshot(['verify', selected]).status, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B4 Railway protects the three latest captures and refuses a damaged retained point before startup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-protected-'));
  const live = join(dir, 'live.sqlite');
  const anchor = join(dir, anchorFile);
  const db = new DatabaseSync(live);
  const args = ['capture', live, dir, revision, anchor, 'protected'];
  try {
    db.exec('CREATE TABLE proof(v)');
    await backup(db, join(dir, 'copy'));
    const bytes = gzipSync(readFileSync(join(dir, 'copy')));
    writeFileSync(anchor, bytes);
    assert.match(snapshot(args).stderr, /Missing retained/);
    const second = join(dir, '1'.repeat(40) + '.sqlite.gz');
    writeFileSync(second, bytes);
    writeFileSync(join(dir, '2'.repeat(40) + '.sqlite.gz'), bytes);
    assert.match(
      snapshot(args, mockFreeSpace(104)).stderr,
      /Insufficient snapshot reserve/,
    );
    writeFileSync(second, gzipSync('invalid'));
    assert.notEqual(snapshot(args).status, 0);
    writeFileSync(second, bytes);
    const old = readdirSync(dir).filter((n) => n.endsWith('.gz'));
    const ok = snapshot(args);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Verified retained/);
    for (const n of old) assert.deepEqual(readFileSync(join(dir, n)), bytes);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
