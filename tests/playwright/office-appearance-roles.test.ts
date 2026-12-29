import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Approved opaque palette, ordered by light/dark and sand/slate/graphite.
// The browser resolves the actual custom properties for every form and density.
const palette = [
  [
    '#e2dcd3',
    '#eeeae3',
    '#faf8f3',
    '#fffdf9',
    '#e8e3db',
    '#f0e3d0',
    '#342a24',
    '#5c5046',
    '#93482f',
    '#77351f',
    '#fffdfa',
    '#77695c',
    '#cec6bb',
  ],
  [
    '#d6e0e9',
    '#e6edf3',
    '#f5f8fb',
    '#fcfdff',
    '#dae7f3',
    '#d9e8f7',
    '#202e3a',
    '#43576b',
    '#26527d',
    '#183e66',
    '#ffffff',
    '#5b7084',
    '#b7c6d3',
  ],
  [
    '#dddedf',
    '#eaebec',
    '#f8f8f7',
    '#fdfdfc',
    '#dedfe0',
    '#e0e2e4',
    '#25282b',
    '#505458',
    '#444c54',
    '#2d3339',
    '#ffffff',
    '#686e73',
    '#c2c3c4',
  ],
  [
    '#1d1714',
    '#241c17',
    '#30261f',
    '#392f29',
    '#40332b',
    '#50382b',
    '#f7efe4',
    '#d7c4af',
    '#e8ac83',
    '#f5c7a8',
    '#241c17',
    '#b7a18b',
    '#605046',
  ],
  [
    '#101923',
    '#16212d',
    '#1d2b39',
    '#243443',
    '#2a3a49',
    '#2c4055',
    '#edf4fb',
    '#becede',
    '#9ccbfa',
    '#c0dfff',
    '#102235',
    '#94afc5',
    '#475c70',
  ],
  [
    '#151618',
    '#1b1d20',
    '#24272a',
    '#2a2d31',
    '#323538',
    '#3c4044',
    '#f3f4f5',
    '#c9cdd1',
    '#bdcbda',
    '#dce6ef',
    '#191b1d',
    '#a3acb4',
    '#53575a',
  ],
];
const black = [
  '#000000',
  '#101010',
  '#181818',
  '#222222',
  '#292929',
  '#303030',
];
const thresholds = [
  [10.25, 5.72, 4.8, 3.89, 6.44],
  [10.37, 5.57, 6.07, 3.83, 8.12],
  [11, 5.66, 6.47, 3.83, 8.72],
  [9.48, 6.38, 5.49, 4.36, 8.5],
  [9.6, 6.63, 6.25, 4.66, 9.47],
  [9.49, 6.53, 6.33, 4.53, 10.46],
];
const statusPairs = [
  ['#65421d', '#f0e7d7', '#f2cc92', '#3c2e20'],
  ['#354960', '#e5ecf5', '#bcd9fc', '#1e3042'],
  ['#654000', '#fff0c5', '#ffdb82', '#413414'],
  ['#8a291d', '#fce2db', '#ffb5a4', '#48241f'],
];
const tokens = [
  'ai-office-surface-navigation',
  'ai-office-surface-page',
  'ai-office-surface-card',
  'ai-office-surface-field',
  'ai-office-surface-hover',
  'ai-office-surface-selected',
  'foreground',
  'muted-foreground',
  'primary',
  'ai-office-action-pressed',
  'primary-foreground',
  'ai-office-control-line',
  'ai-office-surface-border',
];
const states = ['success', 'info', 'warning', 'error'];
const luminance = (hex: string) =>
  [1, 3, 5].reduce((sum, offset, i) => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return (
      sum +
      [0.2126, 0.7152, 0.0722][i] *
        (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    );
  }, 0);
function ratio(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function verifyPalette(row: { mode: string; color: string; paint: string[] }) {
  const i =
    (row.mode === 'light' ? 0 : 3) +
    ['sand', 'slate', 'graphite'].indexOf(row.color);
  const expected = palette[i].slice();
  if (row.mode === 'black') expected.splice(0, 6, ...black);
  const actual = row.paint.slice(0, tokens.length);
  expect(actual, row.mode + ' ' + row.color).toEqual(expected);
  const base = actual.slice(0, 6);
  const [text, quiet, action, pressed, ink, line] = actual.slice(6);
  const minimum = [text, quiet, action, line].map((color) =>
    Math.min(...base.map((bg) => ratio(color, bg))),
  );
  minimum.push(Math.min(ratio(ink, action), ratio(ink, pressed)));
  for (const [k, v] of minimum.entries())
    expect(v).toBeGreaterThanOrEqual(thresholds[i][k]);
  const dark = i >= 3;
  const status = row.paint.slice(tokens.length);
  const floors = dark ? [8.62, 9.29, 9.09, 8.01] : [7.28, 7.76, 8.1, 7.05];
  for (const [k, pair] of statusPairs.entries()) {
    const [fg, bg] = status.slice(k * 2, k * 2 + 2);
    expect([fg, bg]).toEqual(dark ? pair.slice(2) : pair.slice(0, 2));
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(floors[k]);
    expect(ratio(action, bg)).toBeGreaterThanOrEqual(5.31);
  }
}

const files = ['surfaces', 'default', 'compact', 'black', 'appearance'];
const roles = [
  'navigation',
  'page',
  'card',
  'heading',
  'toolbar',
  'panel',
  'tile',
  'muted',
  'secondary',
  'stripe',
  'border',
  'field',
  'control',
  'popover',
  'dialog',
  'drawer',
  'hover',
  'selected',
  'unread',
  'success',
  'warning',
  'error',
  'info',
  'assistant',
];

test('resolves every shared appearance combination and accessible text pair in Chromium', async ({
  page,
}) => {
  await page.setContent('<main>Appearance role sample</main>');
  const stylesheets = await Promise.all(
    files.map((file) =>
      readFile(
        new URL(`../../client/theme/themes/${file}.css`, import.meta.url),
        'utf8',
      ),
    ),
  );
  await page.addStyleTag({ content: stylesheets.join('\n') });

  const matrix = await page.evaluate(
    ({ roles, tokens, states }) => {
      const root = document.documentElement;
      const sample = document.createElement('span');
      document.body.append(sample);
      const canvas = document.createElement('canvas').getContext('2d');
      if (!canvas) throw new Error('Canvas unavailable');

      function hex(token: string) {
        if (!getComputedStyle(root).getPropertyValue('--' + token))
          throw Error('Missing ' + token);
        sample.style.color = 'var(--' + token + ')';
        canvas!.clearRect(0, 0, 1, 1);
        canvas!.fillStyle = getComputedStyle(sample).color;
        canvas!.fillRect(0, 0, 1, 1);
        const pixel = canvas!.getImageData(0, 0, 1, 1).data;
        if (pixel[3] !== 255) throw Error('Non-opaque ' + token);
        return (
          '#' +
          Array.from(pixel.slice(0, 3))
            .map((v) => v.toString(16).padStart(2, '0'))
            .join('')
        );
      }
      function luminosity(token: string): number {
        sample.style.color = `var(--${token})`;
        canvas!.fillStyle = getComputedStyle(sample).color;
        canvas!.fillRect(0, 0, 1, 1);
        const pixel = canvas!.getImageData(0, 0, 1, 1).data;
        const [red, green, blue] = Array.from(pixel)
          .slice(0, 3)
          .map((value) => {
            const channel = value / 255;
            return channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          });
        return red * 0.2126 + green * 0.7152 + blue * 0.0722;
      }

      return ['light', 'dark', 'black'].flatMap((mode) =>
        ['sand', 'slate', 'graphite'].flatMap((color) =>
          ['conservative', 'professional', 'creative'].flatMap((form) =>
            ['compact', 'default'].map((preset) => {
              root.className = mode === 'light' ? 'light' : 'dark';
              Object.assign(root.dataset, {
                aiOfficeColorMode: mode,
                aiOfficeColor: color,
                aiOfficeForm: form,
                theme: preset,
              });
              const style = getComputedStyle(root);
              const missing = roles.filter(
                (role) =>
                  !style.getPropertyValue(`--ai-office-surface-${role}`),
              );
              const contrast = [
                ['foreground', 'background'],
                ['card-foreground', 'card'],
                ['popover-foreground', 'popover'],
                ['sidebar-foreground', 'sidebar'],
                ['primary-foreground', 'primary'],
                ['primary-foreground', 'ai-office-action-fill'],
                ['primary-foreground', 'ai-office-action-hover-start'],
                ['primary-foreground', 'ai-office-action-hover-end'],
                ['secondary-foreground', 'secondary'],
                ['accent-foreground', 'accent'],
                ['muted-foreground', 'muted'],
                ['foreground', 'hover'],
              ].flatMap(([foreground, background]) => {
                const values = [luminosity(foreground), luminosity(background)];
                const ratio =
                  (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
                return ratio < 4.5 ? [{ foreground, background, ratio }] : [];
              });
              return {
                mode,
                color,
                form,
                preset,
                missing,
                contrast,
                paint: [
                  ...tokens,
                  ...states.flatMap((name) => [
                    name === 'error' ? 'destructive' : 'status-' + name,
                    'ai-office-surface-' + name,
                  ]),
                ].map(hex),
                radius: style.getPropertyValue('--radius'),
                spacing: style.getPropertyValue('--spacing'),
                primary: style.getPropertyValue('--primary'),
              };
            }),
          ),
        ),
      );
    },
    { roles, tokens, states },
  );

  expect(matrix).toHaveLength(54);
  for (const row of matrix) verifyPalette(row);
  expect(
    matrix.filter(({ missing, contrast }) => missing.length || contrast.length),
  ).toEqual([]);
  expect(new Set(matrix.map(({ radius }) => radius))).toEqual(
    new Set(['0.3rem', '0.65rem', '0.975rem']),
  );
  expect(new Set(matrix.map(({ spacing }) => spacing))).toEqual(
    new Set(['0.225rem', '0.25rem']),
  );

  for (const mode of ['light', 'dark', 'black']) {
    const rows = matrix.filter((row) => row.mode === mode);
    expect(new Set(rows.map(({ primary }) => primary)).size).toBe(3);
  }
});

test('shared settings, status and action roles reach separate consumers without shifting their layout', async ({
  page,
}) => {
  await page.setContent(`<div class="office-surface">
    <div class="office-choices"><button><span data-decision="chosen">Choice</span></button></div>
    <div id="audit10"><div class="office-release"><div class="kr-line" data-confirmed="true"><div class="kr-cell">Confirmed</div></div></div></div>
  </div>
  <div class="office-settings"><button class="r-brand">Brand</button><div class="r-trail"><a>Path</a></div></div>
  <div class="profile-desk"><button class="desk-primary">Open</button><button class="bg-primary">Save</button></div>`);
  for (const file of [
    'theme/themes/surfaces',
    'theme/themes/profile-desks',
    'pages/settings/office-reference',
    'pages/settings/office-areas',
  ]) {
    await page.addStyleTag({
      content: await readFile(
        new URL('../../client/' + file + '.css', import.meta.url),
        'utf8',
      ),
    });
  }
  const sample = async () =>
    page.evaluate(() => {
      // Sample the settled state, including the native choice transition.
      for (const transition of document.getAnimations()) {
        if (transition instanceof CSSTransition) transition.finish();
      }
      const elements = [
        '.office-choices button',
        '.kr-cell',
        '.r-brand',
        '.r-trail a',
        '.desk-primary',
        '.bg-primary',
      ].map((selector) => document.querySelector<HTMLElement>(selector)!);
      return {
        layout: elements.map((node) => [
          node.offsetLeft,
          node.offsetTop,
          node.offsetWidth,
          node.offsetHeight,
        ]),
        paint: elements.map((node, i) => {
          const style = getComputedStyle(node);
          return i < 2
            ? style.backgroundColor
            : i < 4
              ? style.borderRightColor
              : style.backgroundImage;
        }),
      };
    });
  const before = await sample();
  expect(before.paint).toEqual([
    'rgb(230, 239, 230)',
    'rgb(230, 239, 230)',
    'rgba(151, 115, 88, 0.267)',
    'rgba(151, 115, 88, 0.267)',
    'linear-gradient(112deg, rgb(128, 57, 35), rgb(167, 84, 54))',
    'linear-gradient(112deg, rgb(128, 57, 35), rgb(167, 84, 54))',
  ]);
  await page.addStyleTag({
    content: `:root {--ai-office-surface-success:rgb(1 2 3); --office-panel-divider:rgb(4 5 6); --office-action-start:rgb(7 8 9)}`,
  });
  const after = await sample();
  expect(after.layout).toEqual(before.layout);
  expect(after.paint).toEqual([
    'rgb(1, 2, 3)',
    'rgb(1, 2, 3)',
    'rgb(4, 5, 6)',
    'rgb(4, 5, 6)',
    'linear-gradient(112deg, rgb(7, 8, 9), rgb(167, 84, 54))',
    'linear-gradient(112deg, rgb(7, 8, 9), rgb(167, 84, 54))',
  ]);
});

test('keeps category paint local to each chip and separate dark status and assistant roles', async ({
  page,
}) => {
  await page.setContent(`<div class="office-surface dark">
   <div id="audit10"><div class="office-release"><div class="kr-line" data-confirmed="true"><div class="kr-cell">Confirmed</div></div></div></div>
   <span data-classification="a" style="--classification-tone:red">A</span>
   <span data-classification="b" style="--classification-tone:blue">B</span>
  </div>`);
  for (const name of [
    'theme/themes/surfaces',
    'pages/settings/office-reference',
    'styles',
  ]) {
    const css = await readFile(
      new URL('../../client/' + name + '.css', import.meta.url),
      'utf8',
    );
    await page.addStyleTag({ content: css.replace(/^@import .*$/gm, '') });
  }
  await page.addStyleTag({ content: ':root {--office-chip-base:white}' });
  const readPaint = () =>
    page.evaluate(() => {
      const dark = getComputedStyle(document.querySelector('.office-surface')!);
      const status = getComputedStyle(document.querySelector('.kr-cell')!);
      return {
        icon: dark.getPropertyValue('--ai-office-ai-accent').trim(),
        accent: dark.getPropertyValue('--office-assistant-accent-dark').trim(),
        status: [status.backgroundColor, status.borderColor, status.color],
        chips: Array.from(
          document.querySelectorAll('[data-classification]'),
          (el) => getComputedStyle(el).backgroundColor,
        ),
      };
    });
  const result = await readPaint();
  expect(result).toMatchObject({
    icon: '#d7bde5',
    accent: '#d9bdff',
    status: ['rgb(22, 53, 36)', 'rgb(82, 130, 99)', 'rgb(195, 241, 208)'],
  });
  expect(new Set(result.chips).size).toBe(2);
  await page.addStyleTag({
    content:
      ':root {--office-assistant-icon-dark:orange; --office-review-success-edge-dark:lime}',
  });
  expect(await readPaint()).toEqual({
    ...result,
    icon: 'orange',
    status: [result.status[0], 'rgb(0, 255, 0)', result.status[2]],
  });
});
