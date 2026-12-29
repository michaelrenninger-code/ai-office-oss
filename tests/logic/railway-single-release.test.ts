import { test, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { railwayStartup } from './railway-release-fixture.js';

test('approved release retains exactly one verified pre-upgrade database and rejects legacy chains and mismatched releases', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-single-'));
  const app = railwayStartup(root);
  const revision = 'a'.repeat(40);
  const options = { revision, singleRelease: revision };
  mkdirSync(app.snapshots, { recursive: true });
  writeFileSync(app.config, 'synthetic');
  const db = new DatabaseSync(app.database);
  try {
    db.exec(
      'PRAGMA journal_mode=WAL;CREATE TABLE event (value INTEGER); INSERT INTO event VALUES (1)',
    );
    expect(
      app.run({ ...options, singleRelease: 'b'.repeat(40) }).status,
    ).not.toBe(0);
    expect(readdirSync(app.snapshots)).toEqual([]);
    const start = app.run(options);
    expect(start.status).toBe(0);
    const points = readdirSync(app.snapshots);
    expect(points).toHaveLength(1);
    const point = join(app.snapshots, points[0]);
    const original = readFileSync(point);
    db.exec('INSERT INTO event VALUES (2)');
    expect(app.run(options).status).toBe(0);
    expect(readdirSync(app.snapshots)).toEqual(points);
    expect(readFileSync(point)).toEqual(original);
    expect(db.prepare('SELECT * FROM event').all()).toHaveLength(2);
    const restored = join(root, 'restore.sqlite');
    expect(
      spawnSync(process.execPath, [
        'scripts/railway/snapshot.mjs',
        'restore',
        point,
        restored,
      ]).status,
    ).toBe(0);
    const prior = new DatabaseSync(restored, { readOnly: true });
    try {
      expect(prior.prepare('SELECT * FROM event').all()).toEqual([
        { value: 1 },
      ]);
    } finally {
      prior.close();
    }
    const next = 'b'.repeat(40);
    expect(app.run({ revision: next, singleRelease: next }).status).not.toBe(0);
    writeFileSync(join(app.snapshots, 'legacy.delta.gz'), 'preserve');
    expect(app.run(options).status).not.toBe(0);
    expect(readFileSync(point)).toEqual(original);
    expect(readFileSync(join(app.snapshots, 'legacy.delta.gz'), 'utf8')).toBe(
      'preserve',
    );
    expect(readFileSync(app.events, 'utf8')).toEqual(
      'check\nstart\ncheck\nstart\n',
    );
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 90000);

test('authorized successor verifies the original, captures once and leaves both rollback paths intact', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-advance-'));
  const app = railwayStartup(root),
    previous = 'a'.repeat(40),
    revision = 'b'.repeat(40);
  try {
    mkdirSync(app.snapshots, { recursive: true });
    writeFileSync(app.config, 'synthetic');
    const db = new DatabaseSync(app.database);
    db.exec('CREATE TABLE event (value INTEGER); INSERT INTO event VALUES (1)');
    db.close();
    expect(
      app.run({ revision: previous, singleRelease: previous }).status,
    ).toBe(0);
    const old = join(app.snapshots, readdirSync(app.snapshots)[0]);
    const before = readFileSync(old);
    const options = {
      revision,
      singleRelease: revision,
      previousRelease: previous,
    };
    expect(
      app.run({ ...options, previousRelease: 'c'.repeat(40) }).status,
    ).not.toBe(0);
    expect(app.run(options).status).toBe(0);
    const next = app.snapshots + '-' + revision;
    const files = readdirSync(next);
    expect(files).toHaveLength(1);
    const point = join(next, files[0]);
    const saved = readFileSync(point);
    expect(app.run(options).status).toBe(0);
    expect(readdirSync(next)).toEqual(files);
    expect(readFileSync(point)).toEqual(saved);
    expect(readFileSync(old)).toEqual(before);
    expect(
      app.run({ revision: previous, singleRelease: previous }).status,
    ).toBe(0);
    writeFileSync(old, 'corrupted fixture');
    expect(app.run(options).status).not.toBe(0);
    expect(readFileSync(point)).toEqual(saved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 90000);
