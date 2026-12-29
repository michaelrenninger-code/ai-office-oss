// @vitest-environment node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('denies expired and revoked sessions and preserves private writes in the isolated Office app', () => {
  const root = mkdtempSync(join(tmpdir(), 'office-sensitive-session-'));
  try {
    const run = spawnSync(
      'python3',
      [
        'tests/fixtures/railway-isolation.py',
        process.execPath,
        resolve('tests/fixtures/office-session-app.ts'),
        'seed',
        root,
        '0'.repeat(40),
      ],
      { encoding: 'utf8', timeout: 45_000 },
    );
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    expect(JSON.parse(run.stdout.trim().split('\n').at(-1)!)).toEqual({
      expired: 8,
      revokedDenied: 8,
      writesUnchanged: 3,
    });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}, 50_000);
