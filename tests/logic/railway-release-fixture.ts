import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDatabaseManager } from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';

export function railwayStartup(root: string) {
  const app = join(root, 'app');
  const volume = join(root, 'volume');
  const scratch = join(root, 'scratch');
  const storage = join(volume, 'storage');
  const events = join(root, 'events');
  const start = join(root, 'start.sh');
  const fixture = resolve('tests/logic/railway-release-fixture.ts');

  mkdirSync(join(app, 'cli'), { recursive: true });
  mkdirSync(join(app, 'server'));
  mkdirSync(scratch);
  writeFileSync(join(app, 'package.json'), '{"type":"module","private":true}');
  const event = (message: string) =>
    `appendFileSync(${JSON.stringify(events)}, ${JSON.stringify(message + '\n')});`;
  writeFileSync(
    join(app, 'cli', 'index.js'),
    `import { appendFileSync } from 'node:fs'; ${event('check')}`,
  );
  writeFileSync(
    join(app, 'server', 'standalone.js'),
    `import { appendFileSync } from 'node:fs';
    import { spawnSync } from 'node:child_process';
    if (process.env.RAILWAY_FIXTURE_MIGRATIONS) {
      const result = spawnSync(process.execPath, [
        '--import', 'tsx',
        ${JSON.stringify(fixture)}, process.env.RAILWAY_FIXTURE_MIGRATIONS, process.env.RAILWAY_FIXTURE_READER,
      ], { cwd: ${JSON.stringify(resolve('.'))}, stdio: 'inherit' });
      if (result.error) throw result.error;
      if (result.status !== 0) process.exit(1);
    }
    ${event('start')}`,
  );
  // Remap the fixed image paths only. Keep the actual conditionals, calls
  // and ordering of the shipped entrypoint.
  writeFileSync(
    start,
    readFileSync('scripts/railway/start.sh', 'utf8')
      .replace('cd /app/dist', 'cd "$RAILWAY_FIXTURE_APP"')
      .replaceAll('/data', '${RAILWAY_FIXTURE_VOLUME}')
      .replace(
        '/usr/local/bin/office-snapshot.mjs',
        '"$RAILWAY_FIXTURE_SNAPSHOT"',
      ),
  );

  return {
    volume,
    storage,
    config: join(volume, 'config.yml'),
    database: join(storage, 'crm.sqlite'),
    snapshots: join(storage, 'pre-upgrade'),
    events,
    run(
      options: {
        revision?: string;
        singleRelease?: string;
        previousRelease?: string;
        migrations?: string;
        reader?: 'prior' | 'candidate';
        nodeOptions?: string;
        mount?: string;
      } = {},
    ) {
      return spawnSync('/bin/bash', [start], {
        encoding: 'utf8',
        timeout: 20_000,
        env: {
          PATH: dirname(process.execPath) + delimiter + process.env.PATH,
          TMPDIR: scratch,
          NODE_OPTIONS: options.nodeOptions,
          RAILWAY_FIXTURE_APP: app,
          RAILWAY_FIXTURE_VOLUME: volume,
          RAILWAY_FIXTURE_SNAPSHOT: resolve('scripts/railway/snapshot.mjs'),
          RAILWAY_FIXTURE_MIGRATIONS: options.migrations,
          RAILWAY_FIXTURE_READER: options.reader ?? 'prior',
          RAILWAY_VOLUME_MOUNT_PATH: options.mount ?? volume,
          AI_OFFICE_SINGLE_RELEASE_SHA: options.singleRelease,
          AI_OFFICE_PREVIOUS_RELEASE_SHA: options.previousRelease,
          RAILWAY_GIT_COMMIT_SHA: options.revision ?? 'b'.repeat(40),
          APP_PUBLIC_ORIGIN: 'https://synthetic.invalid',
          INITIAL_ADMIN_USERNAME: 'fixture',
          INITIAL_ADMIN_EMAIL: 'fixture@example.invalid',
          INITIAL_ADMIN_PASSWORD: 'synthetic-only-password',
          SECRETS_KEYS: '1:' + '0'.repeat(64),
        },
      });
    },
  };
}

if (import.meta.main) {
  const [directory, reader] = process.argv.slice(2);
  const filename = process.env.DB_FILENAME;
  if (
    !directory ||
    (reader !== 'prior' && reader !== 'candidate') ||
    !filename ||
    filename !==
      join(process.env.RAILWAY_FIXTURE_VOLUME ?? '', 'storage', 'crm.sqlite')
  )
    throw Error('Expected only the disposable Railway SQLite fixture');
  const db = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename }) },
  });
  try {
    await db.connect();
    const result = await db
      .createMigrator({ directory, packageName: 'crm' })
      .latest();
    const readback = new DatabaseSync(filename, { readOnly: true });
    try {
      // The compatibility release keeps the later migration sources but
      // uses the same legacy read contract as the source fixture.
      const companies = readback
        .prepare('SELECT name FROM crm_companies ORDER BY id')
        .all();
      const labels =
        reader === 'candidate'
          ? readback
              .prepare(
                'SELECT label FROM office_field_labels ORDER BY revision',
              )
              .all()
          : undefined;
      console.log(
        JSON.stringify({
          executed: result.executed,
          warnings: result.warnings,
          reader,
          companies,
          labels,
        }),
      );
    } finally {
      readback.close();
    }
  } finally {
    await db.destroy();
  }
}
