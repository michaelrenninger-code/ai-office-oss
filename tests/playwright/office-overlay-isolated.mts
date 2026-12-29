import { chooseTransferValue } from './transfer-select.js';
// pnpm exec tsx tests/playwright/office-overlay-isolated.mts
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, expect, type Locator } from '@playwright/test';
const fixture = `
import '/client/styles.css';
import '/client/pages/settings/office-reference.css';
import {createRoot} from 'react-dom/client';
import {useState,useContext} from 'react';
import {AppThemeProvider} from '/client/theme/theme-provider.tsx';
import {AppearanceIdentityContext,useAppearance} from '/client/theme/theme-context.ts';
import {themeStorageKeys} from '/client/theme/theme-preferences.ts';
import '/client/pages/settings/office-round.css';
import {Filters} from '/client/pages/settings/office-filters.tsx';
import {PromptTools,Sources} from '/client/pages/settings/office-recipe-sources.tsx';
import {SettingDetails} from '/client/pages/settings/office-setting-details.tsx';
import {PreferenceImpactReview} from '/client/pages/settings/office-preference-impact.tsx';
const keys=themeStorageKeys('/');
if(!sessionStorage.seeded){localStorage.setItem(keys.mode,'black');localStorage.setItem(keys.preset,'default');sessionStorage.seeded='1'}
const impact={items:[{id:'one',title:'Vorgang'.repeat(28)}],coverage:'partial',stamp:'1'};
function Demo(){
const [dialog,setDialog]=useState('');
const [cols,setCols]=useState({});
const [draft,update]=useState({id:'overlay-recipe',values:{name:'Musterprüfung',expert:'Belegprüfung',prompt:'Neue Anleitung',readFields:'Beleg',destination:'Akte',approval:'Prüfen'},prompts:['Alte Anleitung'],sources:[{id:'one',name:'Belege',read:true,text:'Offener Mustertext',version:4},{id:'two',name:'Intern',read:false,text:'Verbotener Mustertext',version:5}]});
const [busy,setBusy]=useState(false);
const identify=useContext(AppearanceIdentityContext);
const appearance=useAppearance();
window.testAppearance={identify,...appearance,setBusy};
const close=()=>setDialog('');
return <><div className="office-surface">
<button id="details" onClick={()=>setDialog('details')}>Details</button>
<button id="impact" onClick={()=>setDialog('impact')}>Prüfen</button>
<Sources draft={draft} update={update}/>
<PromptTools draft={draft} update={update} kind="workflow"/>

{dialog==='details'&&<SettingDetails owner="test" ownerName="Testperson" setting="sample" rows={[{id:'one',field:'Kennung',purpose:'Abgleich',stored:'private-test',shown:'private-test',live:'private-test',protected:true}]} draft language="de" close={close} edit={close}/>}
{dialog==='impact'&&<PreferenceImpactReview impact={impact} language="de" busy={busy} close={close} confirm={()=>setBusy(true)}/>}
</div><div className="sx-desk"><Filters heads={['Ort','Bereich']} rows={[{cells:['Bonn','Nord']},{cells:['Ulm','Süd']}]} cols={cols} apply={setCols}/></div></>}
createRoot(document.querySelector('#root')).render(<AppThemeProvider defaultTheme="light"><Demo/></AppThemeProvider>);
`;
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'office-overlay',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === 'fixture.jsx')
          return process.cwd() + '/tests/playwright/fixture.tsx';
        if (id === '@nocobase/app-client') return '\0client';
        if (id === '@nocobase/app-client/runtime') return '\0runtime';
        if (
          importer?.endsWith('/office-setting-details.tsx') &&
          id.endsWith('/crm/api.js')
        )
          return '\0api';
      },
      load(id) {
        if (id === process.cwd() + '/tests/playwright/fixture.tsx')
          return fixture;
        if (id === '\0runtime')
          return 'export const readAppClientRuntimeConfig=()=>({app:{}})';
        if (id === '\0client')
          return "export const resolveAppBase=()=>'/',createUuid=()=>crypto.randomUUID()";
        if (id === '\0api')
          return `async function api(path,method,body,key,signal){const r=await fetch('/'+path,{method,signal});if(!r.ok)throw Error();return r.json()}export const useCrmApi=()=>api;`;
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'fixture.jsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output)) throw Error();
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  for (const width of [320, 390, 1280, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(3500);
    const faults: string[] = [];
    page.on('pageerror', (e) => {
      faults.push(e.message);
      console.error(e.message);
    });
    let release!: () => void;
    let pending: Promise<void>,
      failure = false;
    await page.route('**/*', async (r) => {
      const req = r.request();
      if (req.method() === 'GET' && req.url() === 'http://localhost/')
        return r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><div id="root"></div></html>',
        });
      if (
        req.method() === 'GET' &&
        req.url() ===
          'http://localhost/officePreferences/inspect?expectedUserId=test&key=sample'
      ) {
        await pending;
        return failure
          ? r.fulfill({ status: 403 })
          : r.fulfill({
              json: {
                data: {
                  key: 'sample',
                  updatedAt: '2026-03-05T12:00:00Z',
                  usedAt: null,
                  reminder: 'quiet',
                },
              },
            });
      }
      faults.push(req.method() + ' ' + req.url());
      return r.abort();
    });
    const mount = async () => {
      await page.goto('http://localhost/');
      for (const file of output.output) {
        if (file.type === 'asset' && file.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(file.source) });
        if (file.type === 'chunk')
          await page.addScriptTag({ content: file.code, type: 'module' });
      }
      await page.locator('#details').waitFor();
    };
    const command = async (method: string, arg?: unknown) =>
      page.evaluate(
        async ({ method, arg }) => {
          const harness = (
            window as unknown as {
              testAppearance: Record<string, (arg: unknown) => void>;
            }
          ).testAppearance;
          harness[method](arg);
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        },
        { method, arg },
      );
    const state = () =>
      page.evaluate(() => {
        const { aiOfficeColorMode, theme, aiOfficeColor, aiOfficeForm } =
          document.documentElement.dataset;
        return [aiOfficeColorMode, theme, aiOfficeColor, aiOfficeForm];
      });
    await mount();
    await command('identify', 'A');
    expect(await state()).toEqual(['black', 'default', 'sand', 'professional']);
    const custom = {
      mode: 'dark',
      preset: 'compact',
      color: 'slate',
      form: 'creative',
    };
    await command('change', custom);
    await command('undo');
    expect(await state()).toEqual(['black', 'default', 'sand', 'professional']);
    await command('change', custom);
    await command('identify', 'B');
    expect(await state()).toEqual(['light', 'compact', 'sand', 'professional']);
    await mount();
    await command('identify', 'A');
    expect(await state()).toEqual(['dark', 'compact', 'slate', 'creative']);
    await command('reset');
    const dialog = page.getByRole('dialog');
    const activate = async (l: Locator) => (width < 500 ? l.tap() : l.click());
    const check = async (label: string, l = dialog) => {
      await expect(l).toBeVisible();
      await expect(l).toHaveAttribute('data-office-cluster', 'dialog');
      await expect
        .poll(() => l.evaluate((el) => el.contains(document.activeElement)))
        .toBe(true);
      const frame = await l.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          overflow: el.scrollWidth - el.clientWidth,
          focus: el.contains(document.activeElement),
          background: getComputedStyle(el).backgroundColor,
        };
      });
      console.log(width, label, JSON.stringify(frame));
      expect(frame.overflow, label).toBeLessThanOrEqual(1);
      expect(frame.x).toBeGreaterThanOrEqual(-1);
      expect(frame.y).toBeGreaterThanOrEqual(-1);
      expect(frame.x + frame.width).toBeLessThanOrEqual(width + 1);
      expect(frame.y + frame.height).toBeLessThanOrEqual(821);
      expect(frame.background).not.toMatch(/rgba|transparent/);
      return frame;
    };
    const details = page.locator('#details');
    for (failure of [false, true]) {
      pending = new Promise((resolve) => {
        release = resolve;
      });
      await details.press('Enter');
      await expect(dialog).toContainText('Wird geladen');
      const before = await check('loading');
      release();
      await expect(dialog).toContainText(
        failure ? 'Zeitangaben nicht verfügbar' : '2026',
      );
      await expect(dialog).toContainText('Geschützter Wert');
      await expect(dialog).not.toContainText('private-test');
      const after = await check(failure ? 'denied' : 'loaded');
      for (const key of ['x', 'y', 'width', 'height'] as const)
        expect(Math.abs(after[key] - before[key])).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
      await expect(details).toBeFocused();
    }
    const impact = page.locator('#impact');
    await activate(impact);
    await check('impact');
    if (width === 1280) {
      const colors = new Set();
      for (const mode of ['light', 'dark', 'black'])
        for (const color of ['sand', 'slate', 'graphite'])
          for (const form of ['professional', 'conservative', 'creative'])
            for (const preset of ['default', 'compact']) {
              await command('change', { mode, color, form, preset });
              expect(await state()).toEqual([mode, preset, color, form]);
              const paint = await dialog.evaluate((el) => {
                const probe = document.createElement('span');
                probe.style.setProperty(
                  'background-color',
                  'var(--ai-office-dialog)',
                  'important',
                );
                el.appendChild(probe);
                const expected = getComputedStyle(probe).backgroundColor;
                probe.remove();
                const real = getComputedStyle(el);
                const ctx = document.createElement('canvas').getContext('2d')!;
                const [bg, fg] = [real.backgroundColor, real.color].map((c) => {
                  ctx.clearRect(0, 0, 1, 1);
                  ctx.fillStyle = c;
                  ctx.fillRect(0, 0, 1, 1);
                  const [r, g, b, a] = Array.from(
                    ctx.getImageData(0, 0, 1, 1).data,
                  ).map((v) => {
                    const x = v / 255;
                    return x <= 0.04045
                      ? x / 12.92
                      : ((x + 0.055) / 1.055) ** 2.4;
                  });
                  if (a !== 1) throw Error('Non-opaque paint ' + c);
                  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                });
                return {
                  expected,
                  actual: real.backgroundColor,
                  ratio: (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05),
                };
              });
              expect(paint.actual).toBe(paint.expected);
              expect(
                paint.ratio,
                JSON.stringify({ mode, color, paint }),
              ).toBeGreaterThanOrEqual(4.5);
              colors.add(paint.actual);
            }
      expect(colors.size).toBeGreaterThanOrEqual(3);
      console.log('54 dialog combinations', colors.size, 'paints');
      await command('reset');
    }
    await dialog.getByText('Änderung speichern').click();
    await expect(dialog.getByText('Zurück zum Entwurf')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await command('setBusy', false);
    await dialog.getByText('Zurück zum Entwurf').click();
    await expect(impact).toBeFocused();
    const add = page.locator('[data-control-id=sourceNew]');
    await add.press('Enter');
    await check('source');
    await page.locator('[data-control-id=addText]').click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByLabel('Name der Quelle').fill('Beispiel');
    await page.getByLabel('Text der Quelle').fill('Muster'.repeat(60));
    const preview = page.locator('[data-control-id=sourcePreview]');
    await preview.press('Enter');
    const child = page.getByRole('dialog', { name: 'Quellenvorschau' });
    await check('preview', child);
    await page.keyboard.press('Escape');
    await expect(child).toHaveCount(0);
    await expect(preview).toBeFocused();
    await page.locator('[data-control-id=sourceRead]').click();
    await preview.press('Enter');
    await check('locked-preview', child);
    await expect(child).toContainText('Zugriff entzogen');
    await expect(child).not.toContainText('Muster');
    await page.keyboard.press('Escape');
    await expect(child).toHaveCount(0);
    await expect(preview).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toContainText('Änderungen an der Quelle übernehmen?');
    await check('discard');
    await dialog.getByText('Weiterarbeiten').click();
    await expect(page.getByLabel('Name der Quelle')).toHaveValue('Beispiel');
    await page.keyboard.press('Escape');
    await dialog.getByText('Verwerfen').click();
    await expect(add).toBeFocused();
    for (const action of ['tryPrompt', 'promptPreview', 'compareVersion']) {
      const trigger = page.locator('[data-control-id=' + action + ']');
      await trigger.press('Enter');
      await check(action);
      await expect(dialog).toContainText('Neue Anleitung');
      if (action === 'compareVersion')
        await expect(dialog).toContainText('Alte Anleitung');
      else {
        await expect(dialog).not.toContainText('Verbotener Mustertext');
        const disclosure = dialog.getByText('Belege · V4');
        const anchor = await disclosure.boundingBox();
        await disclosure.click();
        await expect(dialog.getByText('Offener Mustertext')).toBeVisible();
        await check(action + '-expanded');
        const expanded = await disclosure.boundingBox();
        for (const key of ['x', 'y', 'width', 'height'] as const)
          expect(Math.abs(expanded![key] - anchor![key])).toBeLessThanOrEqual(
            1,
          );
      }
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
    const filter = page.locator(
      width < 500 ? '.sx-filter-all' : '.sx-columns button:first-child',
    );
    await activate(filter);
    const initialFilter = await check('filter');
    const search = dialog.getByRole('searchbox');
    await search.fill('Bonn');
    await expect(dialog.getByRole('checkbox')).toHaveCount(1);
    await dialog.getByRole('checkbox').click();
    await chooseTransferValue(dialog.getByRole('combobox'), '1');
    await expect(search).toHaveValue('');
    await expect(dialog).toContainText('Süd (0)');
    const column = await check('column');
    for (const key of ['x', 'y', 'width', 'height'] as const)
      expect(Math.abs(column[key] - initialFilter[key])).toBeLessThanOrEqual(1);
    await dialog.getByText('Abbrechen').click();
    await expect(filter).toBeFocused();
    await filter.press('Enter');
    await expect(dialog.getByRole('checkbox').first()).not.toBeChecked();
    await dialog.getByRole('checkbox').first().click();
    await dialog.getByText('Anwenden').click();
    await expect(filter).toContainText('(1)');
    await expect(filter).toBeFocused();
    expect(faults).toEqual([]);
    await page.close();
  }
} finally {
  await browser.close();
}
