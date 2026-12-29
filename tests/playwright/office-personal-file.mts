import { proof } from './office-visual-proof.js';
// pnpm exec tsx tests/playwright/office-personal-file.mts
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, expect } from '@playwright/test';
const entry = process.cwd() + '/tests/playwright/personal-file-fixture.tsx';
const fixture = `
import '/client/styles.css';
import {createRoot} from 'react-dom/client';
import {useState,useLayoutEffect,useContext} from 'react';
import {AppThemeProvider} from '/client/theme/theme-provider.tsx';
import {AppearanceIdentityContext} from '/client/theme/theme-context.ts';
import Appearance from '/client/pages/me/appearance.tsx';
import {FileUploadField} from '/client/extensions/nocobase-file-component-ui/components/file-upload-field.tsx';
import {FilePreviewDialog} from '/client/extensions/nocobase-file-component-ui/components/file-preview-dialog.tsx';
const files=['one','two'].map(id=>({id,filename:id+'.txt',contentUrl:'/'+id,mimeType:'text/plain',size:10}));
const repository={uploadOne:async({file},{signal})=>{
 document.body.dataset.count=String(Number(document.body.dataset.count||0)+1);
 if(file.name==='wait.txt')return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Cancel','AbortError'))));
 return {record:{...files[0],filename:file.name}};
}};
function Demo(){
const identify=useContext(AppearanceIdentityContext);
useLayoutEffect(()=>identify('fixture'),[identify]);
const [open,show]=useState(false),[value,update]=useState([]),[error,fail]=useState('');
if(location.pathname==='/me/preferences')return <Appearance/>;
return <>
<FileUploadField repository={repository} onChange={update} value={value} onError={e=>fail(e.message)} accept={['.txt']} maxSize={64}/>
<FileUploadField repository={repository} onChange={update} value={[]} disabled/>
<output>{error}</output>
<button id="preview" onClick={()=>show(true)}>Vorschau</button>
<FilePreviewDialog open={open} onOpenChange={show} files={files} download={false}/>
</>}
createRoot(document.querySelector('main')).render(<AppThemeProvider defaultTheme="light"><Demo/></AppThemeProvider>);
`;
const mocks: Record<string, string> = {
  '@nocobase/i18n/client':
    'export const useTranslation=()=>({t:(k,o)=>o?.defaultValue??k})',
  '@nocobase/app-plugin-i18n/client':
    "export const useAppLocale=()=>({locale:'de',locales:[{locale:'de'}],switching:false})",
  '../../layouts/components/use-locale-change.js':
    "export const useLocaleChange=()=>()=>{throw Error('No locale writes')}",
  '@nocobase/app-client/runtime':
    'export const readAppClientRuntimeConfig=()=>({app:{}})',
  '@nocobase/app-client':
    "export const resolveAppBase=()=>'/',usePendingFeedback=()=>({visible:false})",
  '#components/crm/markdown':
    "export function Markdown(){throw Error('Unexpected markdown')}",
  './office-open-xml-preview.js':
    "export function OfficeOpenXmlPreview(){throw Error('Unexpected office preview')}",
};
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'office-personal',
      enforce: 'pre',
      resolveId(id) {
        if (id === entry) return entry;
        if (Object.hasOwn(mocks, id)) return '\0' + id;
      },
      load(id) {
        if (id === entry) return fixture;
        if (id.startsWith('\0')) return mocks[id.slice(1)];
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
    const faults: string[] = [];
    page.on('pageerror', (e) => {
      faults.push(e.message);
      console.error(e.message);
    });
    await page.route('**/*', (r) => {
      const req = r.request(),
        url = new URL(req.url());
      if (req.method() === 'GET' && url.origin === 'http://localhost') {
        if (['/me/preferences', '/file'].includes(url.pathname))
          return r.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="de"><main></main></html>',
          });
        if (['/one', '/two'].includes(url.pathname))
          return r.fulfill({
            contentType: 'text/plain',
            body: 'Beispiel ' + url.pathname,
          });
      }
      faults.push(req.url());
      return r.abort();
    });
    const mount = async (path: string) => {
      await page.goto('http://localhost' + path);
      for (const file of output.output) {
        if (file.type === 'asset' && file.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(file.source) });
        if (file.type === 'chunk')
          await page.addScriptTag({ content: file.code, type: 'module' });
      }
    };
    page.setDefaultTimeout(4500);
    const fit = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
    const dialog = page.getByRole('dialog');
    await mount('/me/preferences');
    const input = page.getByLabel('Beispieleingabe');
    await input.fill('Entwurf');
    const palette = page.getByText('Schiefer / Blau', { exact: true });
    if (width < 500) await palette.tap();
    else await palette.click();
    await page.getByText('Kreativ', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute(
      'data-ai-office-color',
      'slate',
    );
    await expect(page.locator('html')).toHaveAttribute(
      'data-ai-office-form',
      'creative',
    );
    await proof(page, 'ACCOUNT', 'palette');
    await page.getByRole('tab', { name: 'Details' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Details' })).toHaveText(
      'Entwurf',
    );
    await page.getByRole('tab', { name: 'Übersicht' }).click();
    await expect(input).toHaveValue('Entwurf');
    const example = page.getByRole('button', { name: 'Beispiel öffnen' });
    await example.press('Enter');
    await expect(dialog).toContainText('Entwurf');
    await proof(page, 'ACCOUNT', 'palette-example');
    await page.keyboard.press('Escape');
    await expect(example).toBeFocused();
    await fit();
    await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
    await mount('/me/preferences');
    await expect(page.locator('html')).toHaveAttribute(
      'data-ai-office-form',
      'creative',
    );
    await expect(input).toHaveValue('');
    await page.getByText('Zurücksetzen').click();
    await expect(page.locator('html')).toHaveAttribute(
      'data-ai-office-color',
      'sand',
    );
    await fit();
    await proof(page, 'ACCOUNT', 'palette-reset');
    console.log(width, 'appearance passed');
    await mount('/file');
    const zones = page.locator('[data-slot=file-upload-field] > [aria-busy]');
    const send = async (index: number, name: string) => {
      const transfer = await page.evaluateHandle((name) => {
        const data = new DataTransfer();
        data.items.add(new File(['test'], name, { type: 'text/plain' }));
        return data;
      }, name);
      const zone = zones.nth(index);
      await zone.dispatchEvent('dragover', { dataTransfer: transfer });
      if (index === 1) await expect(zone).not.toHaveClass(/border-primary/);
      else await expect(zone).toHaveClass(/border-primary/);
      await zone.dispatchEvent('drop', { dataTransfer: transfer });
      await transfer.dispose();
      await expect(zone).not.toHaveClass(/border-primary/);
    };
    await send(1, 'locked.txt');
    await send(0, 'wrong.bin');
    await expect(page.locator('output')).toContainText('File type');
    await expect(page.locator('body')).not.toHaveAttribute('data-count', /.+/);
    await proof(page, 'ACCOUNT', 'file-type');
    await send(0, 'wait.txt');
    await expect(zones.first()).toHaveAttribute('aria-busy', 'true');
    await proof(page, 'ACCOUNT', 'file-cancel');
    await page.getByRole('button', { name: /Cancel wait/ }).click();
    await expect(zones.first()).toHaveAttribute('aria-busy', 'false');
    await send(0, 'one.txt');
    await expect(page.locator('body')).toHaveAttribute('data-count', '2');
    await expect(zones.first()).toContainText('one.txt');
    await fit();
    const preview = page.locator('#preview');
    await proof(page, 'ACCOUNT', 'file-selected');
    await preview.press('Enter');
    await expect(dialog).toContainText('Beispiel /one');
    await proof(page, 'ACCOUNT', 'file-first');
    await dialog.getByRole('button', { name: 'Next file' }).click();
    await expect(dialog).toContainText('Beispiel /two');
    await expect(dialog.getByRole('button', { name: /Download/ })).toHaveCount(
      0,
    );
    await proof(page, 'ACCOUNT', 'file-second');
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(preview).toBeFocused();
    await zones
      .first()
      .getByRole('button', { name: /Remove/ })
      .click();
    await expect(zones.first()).not.toContainText('one.txt');
    expect(faults).toEqual([]);
    console.log(width, 'file passed');
    await page.close();
  }
} finally {
  await browser.close();
}
