import { chooseTransferValue } from './transfer-select.js';
// Run locally with pnpm exec tsx tests/playwright/office-case-day-isolated.mts.
// CASE_CHECK_IMAGES=1 saves paired synthetic frames under test-results/case-day.
// Load the real panel and both stylesheets inside the settings workspace shell.
// A standalone briefing misses the shell's grid, button and scrolling rules.
import { build } from 'vite';
import { chromium, expect, type Locator } from '@playwright/test';
import tailwind from '@tailwindcss/vite';

const stub = `export const useTranslation=()=>({i18n:{language:'de'},t:(_,opts)=>opts?.defaultValue});`;
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'case-day-synthetic',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          id === '#components/crm/api' ||
          (id === './api.js' && importer?.endsWith('/crm/datetime-input.tsx'))
        )
          return '\0text';
        if (id === 'case-day-demo') return '\0demo';
        if (
          importer?.includes('/settings/office-') &&
          id === '@nocobase/i18n/client'
        )
          return '\0stubs';
      },
      load(id) {
        if (id === '\0text')
          return "export const useCrmText=()=>({language:'de',text:k=>k==='desk_reset'?'Zurücksetzen':k});";
        if (id === '\0stubs') return stub;
        if (id === '\0demo')
          return `import '/client/styles.css';
import {createRoot} from 'react-dom/client';
import {createElement} from 'react';
import '/client/pages/settings/office-reference.css';
import {CasePanel} from '/client/pages/settings/office-fall-panel.tsx';
const letter={account:'test',profile:'p',subject:'Akte A',purpose:'Antrag',expires:Date.parse('2099-01-01'),id:'a',type:'Anfrage',source:'Absender-'+ 'a'.repeat(200),version:'v2',section:'Seite 4',day:'2026-03-01',required:[],deadline:{id:'Antwort',day:'2026-03-03',state:'open'}};
const other={...letter,id:'b',source:'Kopie.pdf',deadline:{...letter.deadline,day:'2026-03-04'}};
createRoot(document.getElementById('root')).render(createElement(CasePanel,{
data:{profileId:'p',cases:[letter,other,{...letter,id:'c',subject:'Akte B',source:'Bericht.pdf',section:'Seite 6'}]},
c:{account:'test',access:'1',read:location.search==='?locked'?'0':'1',crm:'1'},view:9,results:[],render:()=>null
}));`;
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'case-day-demo',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.setDefaultTimeout(12000);
    await page.route('**/*', (r) =>
      ['http://localhost/', 'http://localhost/?locked'].includes(
        r.request().url(),
      )
        ? r.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="de"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div class="office-surface"><div id="ak9" data-open><div class="aTop">Privat</div><div class="aRoot"><div class="aNav">Akte</div><div class="aGrid r-work" data-r9-part="workBody"><section class="aWork" id="root" data-r9-part="workBody" tabindex="-1"></section><section class="aContent"></section></div><div class="aFoot"></div></div></div></div></html>',
          })
        : r.abort(),
    );
    const mount = async (locked = false) => {
      await page.goto('http://localhost/' + (locked ? '?locked' : ''));
      for (const file of output.output) {
        if (file.type === 'asset' && file.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(file.source) });
        if (file.type === 'chunk')
          await page.addScriptTag({ content: file.code, type: 'module' });
      }
    };
    await mount();
    const desk = page.locator('[data-office-desk]');
    const work = page.locator('.aWork');
    const trigger = page.getByRole('button', { name: /Heute in der Akte/ });
    const status = desk.getByRole('combobox', { name: 'Ansicht' });
    const search = desk.getByRole('searchbox');
    const clear = desk.getByRole('button', { name: 'Filter zurücksetzen' });
    const conflict = desk.getByRole('button', {
      name: /Widersprüchliche Fristen/,
    });
    const snapshot = (anchor: Locator) =>
      anchor.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const pane = el.closest('.aWork')!;
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          scroll: pane.scrollTop,
          left: box.left - pane.getBoundingClientRect().left,
          right: pane.getBoundingClientRect().right - box.right,
        };
      });
    // The results may change height. The active control and pane must stay
    // put, including the first painted frame and the settled result.
    const transition = async (
      label: string,
      anchor: Locator,
      action: () => Promise<unknown>,
    ) => {
      if (process.env.CASE_CHECK_IMAGES === '1')
        await page.screenshot({
          path: 'test-results/case-day/' + width + '-' + label + '-before.png',
        });
      const before = await snapshot(anchor);
      await action();
      const during = await snapshot(anchor);
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const after = await snapshot(anchor);
      const delta = Math.max(
        ...[during, after].flatMap((frame) =>
          Object.entries(frame).map(([key, v]) =>
            Math.abs(v - before[key as keyof typeof before]),
          ),
        ),
      );
      console.log(
        JSON.stringify({ width, label, before, during, after, delta }),
      );
      expect(delta).toBeLessThanOrEqual(1);
      expect(
        await work.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      if (process.env.CASE_CHECK_IMAGES === '1')
        await page.screenshot({
          path: 'test-results/case-day/' + width + '-' + label + '.png',
        });
    };
    await trigger.focus();
    await transition('open', trigger, () => page.keyboard.press('Enter'));
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS('transition-duration', '0s');
    await page.keyboard.press('Tab');
    await expect(status).toBeFocused();
    await expect(clear).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(search).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      desk.getByRole('button', { name: 'Belegfilter' }),
    ).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(conflict).toBeFocused();
    expect(
      await conflict.evaluate(
        (el) =>
          el.matches(':focus-visible') &&
          parseFloat(getComputedStyle(el).outlineWidth) >= 2,
      ),
    ).toBe(true);
    // A non-overflowing one-letter column is still unreadable.
    expect((await snapshot(conflict)).width).toBeGreaterThan(
      (await snapshot(desk)).width * 0.8,
    );
    await transition('sources', conflict, () => page.keyboard.press('Space'));
    await expect(desk.getByText(/Seite 4/)).toHaveCount(2);
    await expect(desk.getByText(/Überfällig/)).toBeHidden();
    expect(
      await desk.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await status.focus();
    await transition('history', search, () =>
      chooseTransferValue(status, 'history'),
    );
    await expect(status).toBeFocused();
    await transition('empty', search, () => search.fill('unbekannt'));
    await expect(desk.getByRole('status')).toBeVisible();
    await expect(search).toBeFocused();
    await clear.focus();
    await transition('reset', search, () => page.keyboard.press('Enter'));
    await expect(search).toBeFocused();
    await expect(search).toHaveValue('');
    await expect(conflict).toBeVisible();
    await trigger.focus();
    await transition('close', trigger, () =>
      width < 500 ? trigger.tap() : trigger.click(),
    );
    await expect(search).toBeHidden();
    const row = page.getByRole('button', { name: /Kopie.pdf/ });
    await row.focus();
    const initial = await snapshot(row);
    await page.keyboard.press('Enter');
    await expect(page.locator('.aResult strong')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Zurück zur Auswahl' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(row).toBeFocused();
    const returned = await snapshot(row);
    console.log(JSON.stringify({ width, label: 'return', initial, returned }));
    expect(Math.abs(initial.y - returned.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.scroll - returned.scroll)).toBeLessThanOrEqual(1);
    const date = page
      .locator('.aField')
      .filter({ hasText: /^Von/ })
      .locator('button');
    await date.focus();
    await page.keyboard.press('Enter');
    const clearDate = page.getByRole('button', {
      name: 'Zurücksetzen',
      exact: true,
    });
    await clearDate.waitFor();
    await transition('date-error', date, () => clearDate.click());
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(date).toBeFocused();
    await expect(row).toBeHidden();
    const subject = page.getByRole('combobox', { name: /Akte/ }).first();
    await subject.focus();
    await transition('recover', subject, () =>
      chooseTransferValue(subject, 'Akte B'),
    );
    await expect(page.getByRole('alert')).toBeHidden();
    await expect(
      page.getByRole('button', { name: /Bericht.pdf/ }),
    ).toBeVisible();
    await expect(row).toBeHidden();
    await mount(true);
    await expect(page.getByRole('alert')).toHaveText(
      'Kein Zugriff auf die Auswahl.',
    );
    await expect(trigger).toHaveCount(0);
    await expect(work).not.toContainText('Kopie.pdf');
    expect(errors).toEqual([]);
    console.log(width, 'passed');
    await page.close();
  }
} finally {
  await browser.close();
}
