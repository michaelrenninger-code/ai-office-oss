// @vitest-environment node
import { expect, test } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
test('Two full offline releases must independently restore in order without replacing an older point', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-pair-test-'));
  const previous = 'a'.repeat(40),
    current = 'b'.repeat(40);
  const image = (revision: string, when: number, orphan = false) => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(
        'PRAGMA foreign_keys=OFF;CREATE TABLE member(id INTEGER PRIMARY KEY);CREATE TABLE permission(owner INTEGER REFERENCES member(id));INSERT INTO member VALUES(1);INSERT INTO permission VALUES(' +
          (orphan ? '2' : '1') +
          ')',
      );
      const file = join(root, 'build.sqlite');
      db.prepare('VACUUM INTO ?').run(file);
      const data = readFileSync(file);
      rmSync(file);
      const path = join(
        root,
        revision +
          '.' +
          createHash('sha256').update(data).digest('hex') +
          '.sqlite.gz',
      );
      writeFileSync(path, gzipSync(data));
      utimesSync(path, when, when);
      return path;
    } finally {
      db.close();
    }
  };
  const run = () =>
    spawnSync(
      process.execPath,
      ['scripts/railway/backup/verify-pair.mjs', root, previous, current],
      { encoding: 'utf8' },
    );
  try {
    const first = image(previous, 10);
    const before = readFileSync(first);
    expect(run().status).not.toBe(0);
    const last = image(current, 11);
    const result = run();
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      verified: 2,
      releases: [previous, current],
    });
    utimesSync(last, 10, 10);
    expect(run().status).not.toBe(0);
    utimesSync(last, 9, 9);
    expect(run().status).not.toBe(0);
    utimesSync(last, 11, 11);
    writeFileSync(last, 'bad');
    expect(run().status).not.toBe(0);
    rmSync(last);
    image(current, 11, true);
    expect(run().status).not.toBe(0);
    image('c'.repeat(40), 12);
    expect(run().status).not.toBe(0);
    expect(readdirSync(root)).toHaveLength(3);
    expect(readFileSync(first)).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
