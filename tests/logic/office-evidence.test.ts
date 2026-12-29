import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { auditRegister, inspectLinks } from '../../scripts/office-evidence.mjs';

const register = readFileSync('docs/ai-office/PHASE-A-EVIDENCE.md', 'utf8');

test('checks every Phase A ID and each reviewed repository link', () => {
  const output = execFileSync(
    process.execPath,
    ['scripts/office-evidence.mjs', '--repository-only'],
    { encoding: 'utf8' },
  );
  const summary = JSON.parse(output);
  assert.match(summary.revision, /^[a-f0-9]{40}$/);
  assert.equal(summary.sourceComparison, 'skipped');
  assert.equal(summary.positions, 127);
  assert.equal(summary.historical, 23);
  assert(summary.links >= 100);
  assert.deepEqual(summary.errors, []);
});

test('rejects duplicate or missing IDs, section drift, unsupported grades and no evidence link', () => {
  const first = register
    .split('\n')
    .find((line) => line.startsWith('| E01-01 '));
  const seventh = register
    .split('\n')
    .find((line) => line.startsWith('| E01-07 '));
  assert(first && seventh);
  const tampered = register
    .replace(first, first + '\n' + first)
    .replace(seventh, '')
    .replace('## E02 ·', '## E00 ·')
    .replace(/(\| E03-01 \| [^|]+\|)\s*C\s*\|[^|]*\|/, '$1 P | Unproven |')
    .replace(/(\| rule\/TestChange\s*\|)\s*W2\.3\/W6\.2/, '$1 W0');
  const { errors } = auditRegister(tampered, { inspectLink: () => undefined });
  for (const fragment of [
    'duplicates E01-01',
    'missing E01-07',
    'E02-01 occurs in the wrong section',
    'E03-01 has an unsupported evidence grade',
    'E03-01 has no linked consumer or test',
    'rule/TestChange has the wrong work package',
  ]) {
    assert(
      errors.some((error) => error.includes(fragment)),
      errors.join('\n'),
    );
  }
});

test('detects an incomplete external matrix instead of silently using the in-repository inventory', () => {
  const source = [
    '| E01-01 | Case | Meaning | open |',
    '| E01-01 | Duplicate | Meaning | open |',
    '| E01-99 | Unknown | Meaning | open |',
    '| rule/TestChange | W0 | open |',
  ].join('\n');
  const name = 'ABNAHMEMATRIX-AI-OFFICE.md';
  const { errors } = auditRegister(register, {
    sources: { [name]: source },
    inspectLink: () => undefined,
  });
  assert(errors.includes(name + ' duplicates E01-01'));
  assert(errors.includes(name + ' includes an unknown ID E01-99'));
  assert(errors.includes(name + ' is missing E09-11'));
  assert(errors.includes(name + ' work package mismatch for rule/TestChange'));
});

test('rejects missing, unpinned, escaping or malformed evidence links', () => {
  const checkLink = inspectLinks(
    new Set(['tests/logic/railway-restore.test.ts']),
    true,
  );
  assert.equal(
    checkLink('../../tests/logic/railway-restore.test.ts#L122'),
    undefined,
  );
  assert.match(
    String(checkLink('../../tests/logic/railway-restore.test.ts#L999999')),
    /invalid line reference/,
  );
  assert.match(
    String(checkLink('../../tests/logic/railway-restore.test.ts#')),
    /invalid line reference/,
  );
  assert.match(
    String(checkLink('../../tests/logic/railway-snapshot.test.ts')),
    /absent from the reviewed revision/,
  );
  assert.match(
    String(checkLink('../../tests/logic/does-not-exist.test.ts')),
    /missing/,
  );
  assert.match(
    String(checkLink('../../../ABNAHMEMATRIX-AI-OFFICE.md#L1')),
    /escapes the repository|missing/,
  );
  assert.match(
    String(checkLink('https://example.test/claims')),
    /relative repository link/,
  );
});
