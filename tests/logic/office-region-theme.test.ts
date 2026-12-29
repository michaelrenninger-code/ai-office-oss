import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const theme = (name: string) =>
  readFileSync('client/theme/themes/' + name + '.css', 'utf8');

it('keeps focus and reading borders independent from the brown action colour across presets', () => {
  for (const name of [
    'appearance',
    'surfaces',
    'default',
    'compact',
    'black',
  ]) {
    const css = theme(name);
    for (const [, token, value] of css.matchAll(
      /--(ring|office-editor-ring(?:-dark)?|ai-office-dialog-border)\s*:\s*([^;]+);/gu,
    )) {
      expect(value.trim()).toBe(
        token === 'ai-office-dialog-border'
          ? 'var(--border)'
          : 'var(--status-info)',
      );
    }
  }
  expect(theme('surfaces')).toContain('--ring: var(--status-info)');
  const shared = readFileSync('client/styles.css', 'utf8');
  expect(shared).toContain("@import './theme/themes/office-regions.css'");
  expect(theme('office-regions')).toContain('forced-colors: active');
});
