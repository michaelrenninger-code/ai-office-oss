// pnpm exec tsx tests/playwright/office-original-hover.mts
import { readFile } from 'node:fs/promises';
import { chromium, expect, type Locator } from '@playwright/test';
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';

// Reuse the original settings tile JSX without booting the full desk or
// duplicating its markup. Fail if the home boundary moves.
const desk = await readFile('client/pages/settings/office-desk.tsx', 'utf8');
const home = desk.match(
  /<main id='main' className='big' data-view-id='home'>[\s\S]*?<\/main>/u,
)?.[0];
if (!home?.includes("data-r9-control='tile'"))
  throw Error('Settings tile boundary changed');
const entry = process.cwd() + '/tests/playwright/original-hover.tsx';
const fixture = `
import '/client/styles.css';
import '/client/pages/settings/office-reference.css';
import '/client/pages/settings/office-areas.css';
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {Button} from '#components/ui/button';
import {OfficeFlows} from '/client/pages/settings/office-flows.tsx';
const groups=[{index:0,title:'Abläufe & Chats',links:[]}],summaries=['Automatisierung, Workflow und Fachchat'],allowed=false,url=x=>x;
function Demo(){
const [flows,setFlows]=useState(false);
const navigate=()=>setFlows(true);
const workspace=location.search==='?workspace';
return <div className="office-surface pointer" data-section={flows?0:-1} data-workspace={workspace||undefined}>
{flows?<OfficeFlows workspace={workspace} profileId="test" profileName="Testprofil" close={()=>setFlows(false)} openHistory={()=>{throw Error('unexpected history')}}/>:${home}}
</div>}
createRoot(document.querySelector('#root')).render(<Demo/>);
`;
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'original-hover',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === entry) return entry;
        if (id === '@nocobase/i18n/client') return '\0language';
        if (id === '@nocobase/app-client') return '\0client';
        if (
          importer?.endsWith('/office-flows.tsx') ||
          importer?.endsWith('/office-saved-workspace.tsx')
        ) {
          if (id.endsWith('/crm/api.js')) return '\0api';
          if (
            id === './use-office-profile.js' ||
            id === './office-trial-access.js'
          )
            return '\0hooks';
          if (
            (id.startsWith('./office-') &&
              ![
                './office-saved-workspace.js',
                './office-saved.js',
                './office-b-editor.js',
                './office-blueprints.js',
                './office-draft.js',
                './office-task-groups.js',
                './office-blueprint-library.js',
                './office-task-types.js',
                './office-saved-library.css',
              ].includes(id)) ||
            id === '#components/feedback-form' ||
            id === '#components/office/validated-input'
          )
            return '\0unused';
        }
      },
      load(id) {
        if (id === entry) return fixture;
        if (id === '\0unused')
          return { code: 'export default {}', syntheticNamedExports: true };
        if (id === '\0language')
          return "export const useTranslation=()=>({i18n:{language:'de'}})";
        if (id === '\0client')
          return 'export const createUuid=()=>crypto.randomUUID(),useSubmission=()=>({})';
        if (id === '\0api')
          return "export const useCrmApi=()=>()=>{throw Error('No requests')},useSessionUserId=()=>'fixture',useCrmText=()=>({text:k=>k}),useCrmQuery=()=>({data:[]}),useEvidenceQuery=()=>({})";
        if (id === '\0hooks')
          return 'export const useOfficeProfile=()=>({}),useTrialAccess=()=>{}';
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: { input: entry, output: { inlineDynamicImports: true } },
  },
});
if (Array.isArray(output) || !('output' in output)) throw Error();
const browser = await chromium.launch();
const paint = (l: Locator) =>
  l.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      x,
      y,
      width,
      height,
      image: style.backgroundImage,
      fill: style.backgroundColor,
      transform: style.transform,
    };
  });
try {
  for (const width of [1280, 390, 320]) {
    const mobile = width < 500;
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: mobile,
      reducedMotion: mobile ? 'reduce' : 'no-preference',
      serviceWorkers: 'block',
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.setDefaultTimeout(5000);
    await page.route('**/*', (r) =>
      r.request().url().startsWith('http://localhost/?')
        ? r.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="de"><div id="root"></div></html>',
          })
        : r.abort(),
    );
    for (const mode of ['workspace', 'settings']) {
      await page.goto('http://localhost/?' + mode);
      for (const file of output.output) {
        if (file.type === 'asset' && file.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(file.source) });
        if (file.type === 'chunk')
          await page.addScriptTag({ content: file.code, type: 'module' });
      }
      const tile = page.locator('[data-r9-control=tile]');
      await tile.waitFor();
      if (!mobile) {
        const base = await paint(tile);
        await tile.hover();
        const hover = await paint(tile);
        expect(hover.image).toContain('linear-gradient(152deg');
        expect(hover.image).not.toEqual(base.image);
        expect(hover.width).toBe(base.width);
        expect(hover.height).toBe(base.height);
      }
      if (mobile) await tile.tap();
      else await tile.click();
      const cards = page.locator('section.launch');
      await expect(cards).toHaveCount(3);
      for (let i = 0; i < 3; i++) {
        const card = cards.nth(i),
          button = card.locator('.launch8'),
          guide = button.locator('.guide8');
        await page.mouse.move(0, 0);
        await button.scrollIntoViewIfNeeded();
        const before = await paint(card);
        if (!mobile) {
          await button.hover();
          await expect(guide).toHaveCSS('opacity', '1');
          const hover = await paint(card);
          expect(hover.image).toContain('linear-gradient(152deg');
          expect(hover.width).toEqual(before.width);
          expect(hover.height).toEqual(before.height);
          await page.mouse.move(0, 0);
          await expect(guide).toHaveCSS('opacity', '0');
          await button.press('Enter');
        } else await button.tap();
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect
          .poll(async () => (await paint(card)).image)
          .toContain('linear-gradient(152deg');
        await expect(guide).toHaveCSS('opacity', '1');
        if (mobile) await button.tap();
        else await button.press('Enter');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        await expect(guide).toHaveCSS('opacity', '0');
        const after = await paint(card);
        for (const key of ['width', 'height', 'x', 'y'] as const)
          expect(Math.abs(after[key] - before[key])).toBeLessThanOrEqual(1);
      }
      await cards.first().locator('[data-control-id=existing]').click();
      if (mode === 'workspace') {
        const menu = page.locator('.task-head h1 button');
        await menu.press('Enter');
        await expect(page.getByRole('menuitem')).toHaveCount(3);
        await page.keyboard.press('Escape');
        await expect(menu).toBeFocused();
        const brief = page
          .getByRole('button', { name: /Auftrag ansehen/ })
          .first();
        await brief.click();
        await expect(brief).toHaveAttribute('aria-expanded', 'true');
        await brief.click();
        await page.getByRole('button', { name: 'Zurück zur Auswahl' }).click();
      } else {
        const ways = page.locator('[data-f7=way]');
        for (let i = 0; i < 3; i++) {
          await ways.nth(i).click();
          await expect(ways.nth(i)).toHaveAttribute('aria-pressed', 'true');
        }
        await page.locator('[data-f7=back]').click();
      }
      await expect(cards).toHaveCount(3);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      console.log(mode, width, 'passed');
    }
    expect(errors).toEqual([]);
    await page.close();
  }
} finally {
  await browser.close();
}
