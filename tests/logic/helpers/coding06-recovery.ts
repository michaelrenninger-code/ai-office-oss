import assert from 'node:assert/strict';
import { mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, basename } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import type { DatabaseManager } from '@nocobase/db';
import type { Knex } from 'knex';
import { bindContactStorage } from '../../../server/providers/crm/office-contact-storage.js';

// The only provisioner is a test fixture. It refuses non-test SQLite paths.
export async function rehearseContactRecovery(
  db: DatabaseManager,
  owner: string,
  profile: string,
  revision: number,
) {
  const conn = db.connection();
  assert.equal(conn.dialect, 'sqlite');
  const client = await conn.client<Knex>();
  const paths: { name: string; file: string }[] = await client.raw(
    'pragma database_list',
  );
  const file = paths.find((p) => p.name === 'main')!.file;
  assert.equal(
    dirname(await realpath(file)),
    join(await realpath(tmpdir()), 'nocobase-test-databases'),
  );
  assert.match(basename(file), /^nbt_[\w-]+\.sqlite$/u);
  const dir = await mkdtemp(join(tmpdir(), 'office-recovery-'));
  const snapshot = join(dir, 'copy.sqlite');
  const restored = join(dir, 'restored.sqlite');
  try {
    const open = (name: string) => new DatabaseSync(name, { readOnly: true });
    const check = db
      .query()
      .selectFrom('officeProfileData')
      .select('revision')
      .where('profileId', '=', profile)
      .where('ownerId', '=', owner)
      .compile();
    const tables = [
      'officeProfileData',
      'officeProfileBindings',
      'officeContactProfiles',
      'crmContacts',
      'authorizationPermissionSetAssignments',
    ].map((table) => db.query().selectFrom(table).selectAll().compile().sql);
    const read = (db: DatabaseSync) => {
      assert.equal(
        db.prepare('pragma integrity_check').get()?.integrity_check,
        'ok',
      );
      assert.deepEqual(db.prepare('pragma foreign_key_check').all(), []);
      const rows = db.prepare(check.sql).get(profile, owner);
      assert.equal(Number(Object.values(rows ?? {})[0]), revision);
      return tables.map((sql) => db.prepare(sql + ' order by rowid').all());
    };
    const src = open(file);
    let before;
    try {
      before = read(src);
      await backup(src, snapshot);
    } finally {
      src.close();
    }
    const copy = open(snapshot);
    try {
      await backup(copy, restored);
    } finally {
      copy.close();
    }
    const result = open(restored);
    try {
      assert.deepEqual(read(result), before);
    } finally {
      result.close();
    }
    // The quota is a local test allocation, independent of physical space.
    const provision = (quota = 32 * 1024 * 1024, verified = true) =>
      bindContactStorage(db, {
        file,
        owner,
        profile,
        revision,
        quota,
        verified,
        snapshot,
        recovery: 128 * 1024 * 1024,
      });
    provision();
    return Object.assign(provision, {
      [Symbol.asyncDispose]: async () => {
        await rm(dir, { recursive: true, force: true });
      },
    });
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
