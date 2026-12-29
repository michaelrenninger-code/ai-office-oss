import { test } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { create } from 'tar';

const sha256 = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');

test('Rehearses archive restore offline and matches preserved bytes and CRM state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-archive-'));
  const source = join(dir, 'source');
  const backup = join(dir, 'backup');
  const archive = join(backup, 'data.tar.gz');
  const database = join(source, 'storage/crm.sqlite');
  mkdirSync(dirname(database), { recursive: true });
  mkdirSync(backup);
  const db = new DatabaseSync(database);
  const verify = () =>
    spawnSync('python3', ['scripts/railway/backup/verify.py', backup], {
      encoding: 'utf8',
    });

  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      CREATE TABLE crm_companies (id INTEGER PRIMARY KEY);
      CREATE TABLE crm_contacts (id INTEGER PRIMARY KEY);
      CREATE TABLE crm_files (disk TEXT, "key" TEXT, size INTEGER);
      INSERT INTO crm_files VALUES ('local', 'uploads/anhänge.bin', 4);
      INSERT INTO crm_files VALUES ('remote', 'remote.bin', 4);
      CREATE TABLE authorization_permission_set_assignments (role TEXT);
      CREATE TABLE crm_tasks (state TEXT);
      CREATE TABLE mutation_receipts (id TEXT);
      CREATE TABLE schedule_occurrences (state TEXT);
      INSERT INTO crm_companies VALUES (1);
      INSERT INTO authorization_permission_set_assignments VALUES ('reviewer');
      INSERT INTO crm_tasks VALUES ('pending');
      INSERT INTO mutation_receipts VALUES ('receipt1');
      INSERT INTO schedule_occurrences VALUES ('pending');
    `);
    const fixture = {
      'config.yml': 'mail: {providers: {synthetic: {host: invalid.test}}}\n',
      'storage/jobs/pending.json': '{"recipient":"test@invalid.test"}',
      'storage/uploads/anhänge.bin': Buffer.from([0, 1, 2, 255]),
      'utc.txt': '2000-01-01T00:00:00Z\n',
    };
    for (const [name, data] of Object.entries(fixture)) {
      const file = join(source, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
    const names = [
      ...Object.keys(fixture),
      'storage/crm.sqlite',
      'storage/crm.sqlite-wal',
    ].sort();
    const expected = {
      utc: fixture['utc.txt'].trim(),
      tables: 7,
      files: names.length,
      integrity: 'ok',
      crm_companies: 1,
      crm_contacts: 0,
      authorization_permission_set_assignments: 1,
      crm_tasks: 1,
      mutation_receipts: 1,
      schedule_occurrences: 1,
      local_crm_files: 1,
      unverified_external_crm_files: 1,
      file_inventory_sha256: sha256(
        names
          .map((name) =>
            JSON.stringify([name, sha256(readFileSync(join(source, name)))]),
          )
          .join('\n') + '\n',
      ),
    };
    const pack = async () => {
      await create({ cwd: source, file: archive, gzip: true }, names);
      writeFileSync(
        join(backup, 'verification.json'),
        JSON.stringify({ ...expected, sha256: sha256(readFileSync(archive)) }),
      );
    };

    await pack();
    const result = verify();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), expected);

    writeFileSync(join(source, 'storage/uploads/anhänge.bin'), 'diff');
    await pack();
    const mismatch = verify();
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /Restore mismatch in file_inventory_sha256/);

    names.splice(names.indexOf('storage/uploads/anhänge.bin'), 1);
    await pack();
    const missing = verify();
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /Missing or incomplete local CRM file/);
    assert.deepEqual(readdirSync(backup), ['data.tar.gz', 'verification.json']);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('boots and restarts the isolated application from a verified archive', async () => {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const dir = mkdtempSync(join(tmpdir(), 'office-boot-archive-'));
  const source = join(dir, 'source');
  const backup = join(dir, 'backup');
  const archive = join(backup, 'data.tar.gz');
  mkdirSync(source);
  mkdirSync(backup);

  function run(
    phase: 'seed' | 'restore',
    directory: string,
    rejection?: RegExp,
  ) {
    const result = spawnSync(
      'python3',
      [
        'tests/fixtures/railway-isolation.py',
        process.execPath,
        join(process.cwd(), 'tests/fixtures/railway-restore-app.ts'),
        phase,
        directory,
        revision,
      ],
      { encoding: 'utf8', timeout: 95_000 },
    );
    if (rejection) {
      assert(
        result.status !== null && result.status !== 0,
        'Expected rejected archive',
      );
      assert.match(result.stderr, rejection);
      assert.doesNotMatch(
        result.stdout,
        /Railway rehearsal verified restore|\[main\/request\]/,
      );
      return;
    }
    assert.equal(
      result.status,
      0,
      [result.error, result.stdout, result.stderr].filter(Boolean).join('\n'),
    );
    const boots = result.stdout.match(
      new RegExp('Railway rehearsal verified ' + phase, 'g'),
    );
    assert.equal(boots?.length, phase === 'restore' ? 2 : 1);
  }

  try {
    run('seed', source);
    writeFileSync(
      join(source, 'config.yml'),
      'database: {connections: {main: {dialect: postgres, host: invalid.test}}}\n',
    );
    writeFileSync(join(source, 'utc.txt'), '2000-01-01T00:00:00Z\n');
    const storage = join(source, 'storage');
    const db = new DatabaseSync(join(storage, 'crm.sqlite'), {
      readOnly: true,
    });
    const tableCount = db
      .prepare("SELECT count(*) AS total FROM sqlite_master WHERE type='table'")
      .get()?.total;
    const receipts = db
      .prepare('SELECT count(*) AS total FROM mutation_receipts')
      .get()?.total;
    const attachment = db
      .prepare('SELECT "key" FROM crm_files WHERE disk = ?')
      .get('local')?.key;
    db.close();
    assert(Number(receipts) >= 3);
    assert(typeof attachment === 'string');
    const files = [
      'config.yml',
      'fixture.json',
      'utc.txt',
      'storage/crm.sqlite',
      'storage/' + attachment,
    ].sort();
    async function pack() {
      await create({ cwd: source, file: archive, gzip: true }, files);
      const digest = sha256(readFileSync(archive));
      writeFileSync(
        join(backup, 'verification.json'),
        JSON.stringify({
          sha256: digest,
          utc: '2000-01-01T00:00:00Z',
          tables: tableCount,
          files: files.length,
          integrity: 'ok',
          crm_companies: 2,
          crm_tasks: 1,
          schedule_occurrences: 1,
          mutation_receipts: receipts,
          local_crm_files: 1,
        }),
      );
      return digest;
    }

    const fixture = join(source, 'fixture.json');
    const originalMetadata = readFileSync(fixture, 'utf8');
    const wrongRelease = JSON.parse(originalMetadata);
    wrongRelease.compatibility.release.version = '0.0.0-incompatible';
    writeFileSync(fixture, JSON.stringify(wrongRelease));
    await pack();
    run('restore', backup, /Incompatible synthetic archive release/);

    const wrongSchema = JSON.parse(originalMetadata);
    wrongSchema.compatibility.schema = '0'.repeat(64);
    writeFileSync(fixture, JSON.stringify(wrongSchema));
    await pack();
    run('restore', backup, /Incompatible synthetic archive schema/);

    writeFileSync(fixture, originalMetadata);
    const original = await pack();
    rmSync(source, { recursive: true });
    run('restore', backup);
    assert.deepEqual(readdirSync(backup), ['data.tar.gz', 'verification.json']);
    assert.equal(sha256(readFileSync(archive)), original);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
