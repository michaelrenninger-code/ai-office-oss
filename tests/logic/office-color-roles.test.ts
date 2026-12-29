// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';

it('keeps light surface roles centralized, documented and resolvable', () => {
  const summary = JSON.parse(
    execFileSync(
      process.execPath,
      ['scripts/inspect-color-roles.mjs', '--check'],
      { encoding: 'utf8' },
    ),
  );
  expect(summary.missing).toEqual([]);
  const css = readFileSync('client/theme/themes/surfaces.css', 'utf8');
  const roles = [...css.matchAll(/--ai-office-surface-([\w-]+):/g)].map(
    (match) => match[1],
  );
  expect(roles.length).toBe(summary.roles);
  expect(roles).toEqual(
    expect.arrayContaining([
      'navigation',
      'panel',
      'heading',
      'field',
      'control',
      'dialog',
      'hover',
      'selected',
      'unread',
    ]),
  );
  const doc = readFileSync('docs/ai-office/COLOR-ROLES.md', 'utf8');
  for (const role of roles) expect(doc).toContain(role);
  for (const child of ['heading', 'toolbar', 'panel', 'tile'])
    expect(css).toContain(
      '--ai-office-surface-' + child + ': var(--ai-office-surface-card)',
    );
  for (const density of ['compact', 'default'])
    expect(
      readFileSync('client/theme/themes/' + density + '.css', 'utf8'),
    ).not.toMatch(/--ai-office-surface-[\w-]+:/);
});
