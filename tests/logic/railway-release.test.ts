import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'vitest';
import { railwayStartup } from './railway-release-fixture.js';

test('Railway entrypoint stops when the volume or a required retained snapshot is unusable', () => {
  const root = mkdtempSync(join(tmpdir(), 'railway-entrypoint-'));
  const startup = railwayStartup(root);
  try {
    const missing = startup.run();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Attach a writable Railway volume/);
    assert(!existsSync(startup.volume));
    assert(!existsSync(startup.events));

    mkdirSync(startup.snapshots, { recursive: true });
    writeFileSync(startup.config, 'synthetic');
    const db = new DatabaseSync(startup.database);
    try {
      db.exec(
        "CREATE TABLE task (id TEXT PRIMARY KEY); INSERT INTO task VALUES ('pending')",
      );
    } finally {
      db.close();
    }
    const before = readFileSync(startup.database);
    const wrongMount = startup.run({ mount: '' });
    assert.equal(wrongMount.status, 1);
    assert.match(wrongMount.stderr, /Attach a writable Railway volume/);
    assert(!existsSync(startup.events));

    const delta = 'd'.repeat(40) + '.delta.gz';
    writeFileSync(join(startup.snapshots, delta), 'invalid fixture delta');
    const damaged = startup.run();
    assert.equal(damaged.status, 1);
    assert.match(damaged.stderr, /incorrect header check/);
    assert(!existsSync(startup.events));
    assert.deepEqual(readdirSync(startup.snapshots), [delta]);
    assert.deepEqual(readFileSync(startup.database), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const baseline = '202612250002_demometal_revisions';
const additive = '202612250003_office_field_labels';
const incompatible = '202612250004_fixture_incompatible';

function migrations(root: string, revision: string, names: string[]) {
  const directory = join(root, revision);
  mkdirSync(directory);
  for (const name of names)
    copyFileSync(
      'database/main/migrations/' + name + '.ts',
      join(directory, name + '.ts'),
    );
  return directory;
}

function readBack(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(
      db.prepare('PRAGMA integrity_check').get()?.integrity_check,
      'ok',
    );
    return {
      companies: db.prepare('SELECT * FROM crm_companies').all(),
      receipts: db.prepare('SELECT * FROM mutation_receipts').all(),
      revisions: db.prepare('SELECT note FROM office_next_revisions').all(),
      migrationNames: db
        .prepare('SELECT name FROM __nocobase_migrations ORDER BY name')
        .all()
        .map((row) => row.name),
      labels: db
        .prepare(
          "SELECT name FROM sqlite_master WHERE name='office_field_labels'",
        )
        .get()
        ? db.prepare('SELECT * FROM office_field_labels').all()
        : null,
    };
  } finally {
    db.close();
  }
}

test('Railway schema rehearsals retain data and return using compatible code on the same SQLite volume', () => {
  const root = mkdtempSync(join(tmpdir(), 'railway-version-change-'));
  const startup = railwayStartup(root);
  try {
    symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
    writeFileSync(
      join(root, 'package.json'),
      '{"type":"module","private":true}',
    );
    mkdirSync(startup.storage, { recursive: true });
    writeFileSync(startup.config, 'synthetic-config');
    const upload = join(startup.storage, 'synthetic-attachment');
    const attachmentBytes = Buffer.from([1, 0, 3, 255]);
    writeFileSync(upload, attachmentBytes);
    const db = new DatabaseSync(startup.database);
    try {
      db.exec(`
        CREATE TABLE crm_companies (id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE mutation_receipts (id TEXT PRIMARY KEY, "value" TEXT NOT NULL);
        INSERT INTO crm_companies VALUES ('c1','synthetic-original');
        INSERT INTO mutation_receipts VALUES ('r1','original-receipt');
      `);
    } finally {
      db.close();
    }

    const prior = migrations(root, 'prior-code', [baseline]);
    const next = migrations(root, 'candidate-code', [baseline, additive]);
    const rejected = migrations(root, 'incompatible-code', [
      baseline,
      additive,
    ]);
    const compatible = migrations(root, 'compatible-prior-code', [
      baseline,
      additive,
    ]);
    writeFileSync(
      join(rejected, incompatible + '.mjs'),
      `
      import { defineMigration } from '@nocobase/db';
      export default defineMigration({
        name: '${incompatible}',
        async up({ query, builder }) {
          await query.updateTable('officeNextRevisions').set({ note: 'must roll back' }).where('id', '=', 'e1').execute();
          // Deliberately incompatible with the migration already on this volume.
          await builder.createCollection('officeNextRevisions', (c) => c.string('unexpected'));
        },
        async down() { throw new Error('incompatible fixture migration'); },
      });
    `,
    );

    const initial = startup.run({
      migrations: prior,
      revision: '1'.repeat(40),
    });
    assert.equal(initial.status, 0, initial.stderr);
    assert.deepEqual(readBack(startup.database).migrationNames, [baseline]);
    const original = new DatabaseSync(startup.database);
    try {
      original
        .prepare(
          'INSERT INTO office_next_revisions ' +
            '(id, mandate_id, evidence_id, actor_id, changed_at, revision, changes, note) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          'e1',
          'm1',
          'evidence1',
          'owner1',
          '2000-01-01',
          1,
          '{}',
          'reviewed original',
        );
    } finally {
      original.close();
    }
    const retained = readBack(startup.database);
    const upgraded = startup.run({
      migrations: next,
      reader: 'candidate',
      revision: '2'.repeat(40),
    });
    assert.equal(upgraded.status, 0, upgraded.stderr);
    assert.match(upgraded.stdout, /"reader":"candidate".*"labels":\[\]/);
    const afterUpgrade = readBack(startup.database);
    assert.deepEqual(afterUpgrade, {
      ...retained,
      migrationNames: [baseline, additive],
      labels: [],
    });

    // The pre-upgrade checkpoint contains the earlier schema and existing rows.
    const checkpoint = readdirSync(startup.snapshots).find((name) =>
      name.startsWith('2'.repeat(40) + '.'),
    );
    assert(checkpoint);
    const restored = join(root, 'earlier-copy.sqlite');
    const restore = spawnSync(
      process.execPath,
      [
        'scripts/railway/snapshot.mjs',
        'restore',
        join(startup.snapshots, checkpoint),
        restored,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(restore.status, 0, restore.stderr);
    assert.deepEqual(readBack(restored), retained);

    const writtenAfterUpgrade = new DatabaseSync(startup.database);
    try {
      writtenAfterUpgrade.exec(`
        INSERT INTO office_field_labels VALUES ('owner1','companies.name',1,'New label','2000-01-02');
        INSERT INTO mutation_receipts VALUES ('r2','new-receipt');
        UPDATE crm_companies SET name='synthetic-revised' WHERE id='c1';
      `);
    } finally {
      writtenAfterUpgrade.close();
    }

    const current = readBack(startup.database);
    const eventsBefore = readFileSync(startup.events, 'utf8');
    const failed = startup.run({
      migrations: rejected,
      revision: '3'.repeat(40),
    });
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(
      failed.stderr,
      /office(?:_next_revisions|NextRevisions).*already exists|already exists.*office(?:_next_revisions|NextRevisions)/i,
    );
    assert.deepEqual(readBack(startup.database), current);
    assert.equal(
      readFileSync(startup.events, 'utf8'),
      eventsBefore + 'check\n',
    );

    const wrongVersion = startup.run({
      migrations: prior,
      revision: '1'.repeat(40),
    });
    assert.equal(wrongVersion.status, 1, wrongVersion.stderr);
    assert.match(wrongVersion.stderr, /database is newer than the code/);
    assert.deepEqual(readBack(startup.database), current);
    assert.equal(
      readFileSync(startup.events, 'utf8'),
      eventsBefore + 'check\ncheck\n',
    );

    const returned = startup.run({
      migrations: compatible,
      revision: '4'.repeat(40),
    });
    assert.equal(returned.status, 0, returned.stderr);
    assert.match(
      returned.stdout,
      /"executed":\[\].*"reader":"prior".*"name":"synthetic-revised"/,
    );
    assert.equal(
      readFileSync(startup.events, 'utf8'),
      eventsBefore + 'check\ncheck\ncheck\nstart\n',
    );
    assert.deepEqual(readBack(startup.database), current);
    assert.deepEqual(readFileSync(upload), attachmentBytes);
    assert.equal(readFileSync(startup.config, 'utf8'), 'synthetic-config');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('Linux image wiring and installer version selection preserve synthetic configuration and data roots', () => {
  const root = mkdtempSync(join(tmpdir(), 'railway-installer-'));
  try {
    const dockerfile = readFileSync('Dockerfile', 'utf8');
    for (const fixture of [
      'office-beleg-linux-sample.docx',
      'office-beleg-extract-owner-protected.pdf',
    ]) {
      assert(dockerfile.includes('tests/fixtures/' + fixture));
    }
    const [linux, checks] = dockerfile.split('FROM runtime AS probe');
    assert.match(linux, /^FROM node:24-bookworm-slim AS runtime$/m);
    assert(
      checks.includes(
        'USER 65534:65534\nRUN /usr/bin/python3 -I /probe/scripts/office-probe-offline.py',
      ),
    );
    assert(
      checks.includes(
        'FROM runtime\nCOPY --from=probe /tmp/office-parser.json',
      ),
    );
    assert(!checks.split('FROM runtime\n')[1].includes('/probe/'));
    assert(!dockerfile.includes('RUN --network='));
    const policy = readFileSync('scripts/office-probe-offline.py', 'utf8');
    assert(policy.includes('("socket", "connect")'));
    assert(
      policy.indexOf('policy.load()') > 0 &&
        policy.indexOf('policy.load()') < policy.indexOf('os.execl('),
    );
    assert.match(
      checks,
      /^ENTRYPOINT \["\/usr\/local\/bin\/ai-office-start"\]$/m,
    );
    assert.match(linux, /^WORKDIR \/app$/m);
    assert.match(
      linux,
      /^COPY scripts\/railway\/snapshot\.mjs \/usr\/local\/bin\/office-snapshot\.mjs$/m,
    );
    assert.match(
      linux,
      /^COPY scripts\/railway\/start\.sh \/usr\/local\/bin\/ai-office-start$/m,
    );

    // Source the generated functions with their entrypoint removed. Never
    // invoke preflight, check_port or a live start.
    const installer = readFileSync('scripts/get-nococrm/install.sh', 'utf8');
    const entrypoint = /\nmain "\$@"\s*$/;
    assert.match(installer, entrypoint);
    const harness = join(root, 'installer-fixture.sh');
    writeFileSync(
      harness,
      installer.replace(entrypoint, '') +
        `
docker() { echo 'unexpected Docker call' >&2; exit 97; }
curl() { echo 'unexpected network call' >&2; exit 98; }
i18n_load en-US
parse_args "$@"
settings
has_data || exit 99
if is_dry_run; then
  start
else
  write_files
  write_app_config
fi
printf '\\nFIXTURE_IMAGE=%s\\n' "$S_IMAGE"
`,
    );
    const installation = join(root, 'install');
    const config = join(installation, 'config', 'config.yml');
    const stored = join(installation, 'data', 'storage', 'original.bin');
    const postgres = join(installation, 'data', 'postgres', 'PG_VERSION');
    const envfile = join(installation, '.env');
    const compose = join(installation, 'compose.yml');
    for (const dir of ['config', 'data/storage', 'data/postgres'])
      mkdirSync(join(installation, dir), { recursive: true });
    writeFileSync(config, 'synthetic settings');
    writeFileSync(stored, Buffer.from([255, 0, 3]));
    writeFileSync(postgres, '16\n');
    writeFileSync(
      envfile,
      [
        'NOCOCRM_IMAGE=nocobase/nococrm:fixture-prior',
        'POSTGRES_PASSWORD=synthetic-db-password',
        'ADMIN_PASSWORD=synthetic-admin-password',
      ].join('\n') + '\n',
    );

    const run = (...args: string[]) =>
      spawnSync('/bin/sh', [harness, ...args], {
        encoding: 'utf8',
        timeout: 5000,
        env: {
          PATH: '/usr/bin:/bin',
          HOME: root,
          NOCOCRM_HOME: installation,
          NOCOCRM_PROJECT: 'synthetic-railway',
        },
      });
    const before = readFileSync(envfile);
    const plan = run('--dry-run', '--version', 'fixture-next');
    assert.equal(plan.status, 0, plan.stderr);
    assert.match(plan.stdout, /FIXTURE_IMAGE=nocobase\/nococrm:fixture-next/);
    assert.deepEqual(readFileSync(envfile), before);
    assert(!existsSync(compose));
    assert(!existsSync(join(installation, 'backups')));

    for (const version of ['fixture-next', 'fixture-prior']) {
      const changed = run('--version', version);
      assert.equal(changed.status, 0, changed.stderr);
      const environment = readFileSync(envfile, 'utf8').split('\n');
      assert(environment.includes('NOCOCRM_IMAGE=nocobase/nococrm:' + version));
      assert(environment.includes('POSTGRES_PASSWORD=synthetic-db-password'));
      assert(environment.includes('ADMIN_PASSWORD=synthetic-admin-password'));
      const plan = readFileSync(compose, 'utf8');
      for (const mount of [
        './data/storage:/app/storage',
        './config:/app/config:ro',
        './data/postgres:/var/lib/postgresql/data',
      ])
        assert(plan.includes(mount));
      assert.equal(readFileSync(config, 'utf8'), 'synthetic settings');
      assert.deepEqual(readFileSync(stored), Buffer.from([255, 0, 3]));
      assert.equal(readFileSync(postgres, 'utf8'), '16\n');
      assert(!existsSync(join(installation, 'backups')));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
