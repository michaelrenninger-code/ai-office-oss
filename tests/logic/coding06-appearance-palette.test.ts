import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { expect, it } from 'vitest';

const folder = '../../client/theme/themes/';
function declarations(file: string, selector: string) {
  const css = readFileSync(new URL(folder + file, import.meta.url), 'utf8');
  const result = new Map<string, string>();
  postcss.parse(css).walkRules((rule) => {
    if (rule.selector !== selector) return;
    rule.walkDecls((item) => {
      result.set(item.prop, item.value);
    });
  });
  return result;
}

const grounds = [
  'navigation',
  'page',
  'card',
  'field',
  'hover',
  'selected',
].map((role) => '--ai-office-surface-' + role);
const roles = [
  ...grounds,
  '--foreground',
  '--muted-foreground',
  '--primary',
  '--ai-office-action-pressed',
  '--primary-foreground',
  '--ai-office-control-line',
  '--ai-office-surface-border',
];
const worlds = [
  [
    'light',
    'sand',
    'e2dcd3 eeeae3 faf8f3 fffdf9 e8e3db f0e3d0 342a24 5c5046 93482f 77351f fffdfa 77695c cec6bb',
  ],
  [
    'light',
    'slate',
    'd6e0e9 e6edf3 f5f8fb fcfdff dae7f3 d9e8f7 202e3a 43576b 26527d 183e66 ffffff 5b7084 b7c6d3',
  ],
  [
    'light',
    'graphite',
    'dddedf eaebec f8f8f7 fdfdfc dedfe0 e0e2e4 25282b 505458 444c54 2d3339 ffffff 686e73 c2c3c4',
  ],
  [
    'dark',
    'sand',
    '1d1714 241c17 30261f 392f29 40332b 50382b f7efe4 d7c4af e8ac83 f5c7a8 241c17 b7a18b 605046',
  ],
  [
    'dark',
    'slate',
    '101923 16212d 1d2b39 243443 2a3a49 2c4055 edf4fb becede 9ccbfa c0dfff 102235 94afc5 475c70',
  ],
  [
    'dark',
    'graphite',
    '151618 1b1d20 24272a 2a2d31 323538 3c4044 f3f4f5 c9cdd1 bdcbda dce6ef 191b1d a3acb4 53575a',
  ],
] as const;
const black = declarations(
  'black.css',
  ":root.dark[data-ai-office-color][data-ai-office-color-mode='black']",
);
function luminance(color: string) {
  const srgb = color.slice(1).match(/.{2}/gu) ?? [];
  const coefficients = [0.2126, 0.7152, 0.0722];
  return srgb.reduce((sum, channel, index) => {
    const value = Number.parseInt(channel, 16) / 255;
    const linear =
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * coefficients[index];
  }, 0);
}
function contrast(a: string, b: string) {
  const light = luminance(a);
  const dark = luminance(b);
  return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
}

it.each(worlds)(
  'assigns the L05/L07 colors and L11 text and line minima in %s %s',
  (mode, world, expected) => {
    const selector =
      mode === 'dark'
        ? `:root.dark[data-ai-office-color='${world}']`
        : `:root[data-ai-office-color-mode='light'][data-ai-office-color='${world}']`;
    const values = declarations('appearance.css', selector);
    expect(roles.map((role) => values.get(role))).toEqual(
      expected.split(' ').map((color) => '#' + color),
    );
    const surfaces = [
      ...grounds.map((role) => values.get(role)!),
      ...(mode === 'dark' ? black.values() : []),
    ];
    for (const surface of surfaces) {
      for (const ink of ['--foreground', '--muted-foreground', '--primary'])
        expect(contrast(values.get(ink)!, surface)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(values.get('--ai-office-control-line')!, surface),
      ).toBeGreaterThanOrEqual(3);
    }
    for (const fill of ['--primary', '--ai-office-action-pressed'])
      expect(
        contrast(values.get('--primary-foreground')!, values.get(fill)!),
      ).toBeGreaterThanOrEqual(4.5);
  },
);

it('limits the Black override to the six L08 ground colors', () => {
  expect([...black.entries()]).toEqual(
    grounds.map((role, index) => [
      role,
      ['#000000', '#101010', '#181818', '#222222', '#292929', '#303030'][index],
    ]),
  );
});

it.each([
  [
    ":root[data-ai-office-color-mode='light'][data-ai-office-color]",
    ['65421d f0e7d7', '354960 e5ecf5', '654000 fff0c5', '8a291d fce2db'],
  ],
  [
    ':root.dark[data-ai-office-color][data-ai-office-color-mode]',
    ['f2cc92 3c2e20', 'bcd9fc 1e3042', 'ffdb82 413414', 'ffb5a4 48241f'],
  ],
])('uses all L09 text and background pairs in %s', (selector, pairs) => {
  const values = declarations('appearance.css', selector);
  for (const [index, role] of [
    'success',
    'info',
    'warning',
    'error',
  ].entries()) {
    const ink = values.get(
      role === 'error' ? '--destructive' : '--status-' + role,
    )!;
    const surface = values.get('--ai-office-surface-' + role)!;
    expect([ink, surface]).toEqual(
      pairs[index].split(' ').map((color) => '#' + color),
    );
    expect(contrast(ink, surface)).toBeGreaterThanOrEqual(7);
  }
});
