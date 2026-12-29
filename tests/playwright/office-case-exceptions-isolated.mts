import { chooseTransferValue } from './transfer-select.js';
import { chooseTransferOption, openTransferSelect } from './transfer-select.js';
import { createHash } from 'node:crypto';
// pnpm exec tsx tests/playwright/office-case-exceptions-isolated.mts
// Q2.6.221 continuation. The planner and activation UI live in office-case-dialog-isolated.
import { chromium, expect as check } from '@playwright/test';
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { startEditorTestApp } from './office-editor-lifecycle-api.js';
import {
  exceptionFixture,
  mixed,
  correspondent,
} from '../setup/office-case-exceptions.js';

// Only the shell and account hooks are synthetic. MailReview gets inspectMailbox's
// actual result and CaseModule reads the signed-in profile through profileModules.
const hooks = `
export const useAuthorizationRevision=()=>1,useCan=()=>({can:true}),useLiveSessionUserId=()=>window.account.userId,useMailboxSessionKey=()=>'synthetic',mailClientToken=Symbol();
export const useTranslation=()=>({i18n:{language:'de'}}),useCrmText=()=>({language:'de'});
const mail={listAccounts:async()=>[window.account]};
export const useMailClient=()=>mail;
export const usePreferenceWrite=()=>async()=>{throw Error('Read-only')};
export const useCrmApi=()=>async(path,method,body)=> (await fetch('/'+path,{method,body:JSON.stringify(body)})).json();
`;
const entry = `
import '/client/styles.css';
import {createRoot} from 'react-dom/client';
import {createElement as h,useState,useEffect} from 'react';
import {CaseModule} from '/client/pages/profile-preview/CaseModule.tsx';
import {MailReview} from '/client/components/crm/mail-review.tsx';
async function readOriginal(input){
 const response=await fetch('/original',{method:'POST',body:JSON.stringify(input)});
 if(!response.ok)throw Error('Unavailable');
 return (await response.json()).data.caseOriginal;
}
function App(){
 const [data,setData]=useState();
 const reload=()=>{setData(undefined);fetch('/cases').then(r=>r.json()).then(setData)};
 useEffect(()=>{reload()},[]);
 return h('main',null,h(MailReview,{allowed:[window.account.id]}),h(CaseModule,{readOriginal,profileId:window.profileId,data,reload,back:()=>history.back()}))
}
createRoot(document.querySelector('#root')).render(h(App));
`;
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind({ optimize: false }),
    {
      name: 'case-exceptions',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === 'case-exceptions') return '\0case-exceptions';
        if (
          importer?.endsWith('/crm/mail-review.tsx') &&
          [
            '@nocobase/app-plugin-authorization/client',
            '@nocobase/app-plugin-mail/client',
            '@nocobase/i18n/client',
            './api.js',
            './mail-session-client.js',
            '../../pages/settings/office-preference-write.js',
          ].includes(id)
        )
          return '\0hooks';
        if (
          importer?.endsWith('/profile-preview/CaseModule.tsx') &&
          id === '#components/crm/api'
        )
          return '\0hooks';
        if (
          importer?.endsWith('/settings/office-case-briefing.tsx') &&
          id === '@nocobase/i18n/client'
        )
          return '\0hooks';
      },
      load(id) {
        if (id === '\0hooks') return hooks;
        if (id === '\0case-exceptions') return entry;
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    target: 'esnext',
    minify: false,
    rollupOptions: {
      input: 'case-exceptions',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const app = await startEditorTestApp();
const expect = check.configure({ timeout: 30000 });
const originalFetch = globalThis.fetch;
const unexpected: string[] = [];
globalThis.fetch = async () => {
  unexpected.push('network');
  throw Error('offline');
};
try {
  const fixture = await exceptionFixture(app);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      hasTouch: true,
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(30000);
    page.on('pageerror', (e) => {
      unexpected.push(e.message);
      console.error(e.message);
    });
    const origin = 'http://localhost/';
    const reads: string[] = [];
    const copies: Array<{
      version: string;
      digest: string;
      rowId: string;
      fileId: string;
    }> = [];
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    let scans = 0;
    await page.route('**/*', async (route) => {
      const req = route.request();
      if (req.url() === origin && req.method() === 'GET')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div></html>',
        });
      if (
        req.url() === origin + 'officeMail/review' &&
        req.method() === 'POST'
      ) {
        const body = JSON.parse(req.postData()!);
        if (
          body.expectedUserId === fixture.account.userId &&
          body.accountId === fixture.account.id
        ) {
          scans++;
          return route.fulfill({ json: { data: fixture.review } });
        }
      }
      if (req.url() === origin + 'original' && req.method() === 'POST') {
        const input = JSON.parse(req.postData()!);
        copies.push(input);
        const response = await fixture.original(input);
        return route.fulfill({
          status: response.status,
          json: await response.json(),
        });
      }
      if (req.url() === origin + 'cases' && req.method() === 'GET') {
        const data = await fixture.cases().catch((error) => {
          console.error(error);
          throw error;
        });
        reads.push(JSON.stringify(data.cases));
        return route.fulfill({ json: data });
      }
      unexpected.push(req.method() + ' ' + req.url());
      return route.abort();
    });
    await page.goto(origin);
    await page.evaluate(
      (values) => {
        Object.assign(window, values);
      },
      { account: fixture.account, profileId: fixture.profileId },
    );
    for (const f of output.output) {
      if (f.type === 'asset' && f.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(f.source) });
      if (f.type === 'chunk')
        await page.addScriptTag({ type: 'module', content: f.code });
    }
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name });
    await button('Absender prüfen').click();
    await button('Verlauf prüfen').click();
    const shop = page.getByRole('article', { name: mixed });
    await shop.getByRole('button', { name: /Hinweise/ }).click();
    await expect(shop).toContainText('Gemischter Versand');
    await expect(shop).toContainText(
      'Mögliche Treffer 2 · Geschützte Nachrichten 2',
    );
    const sent = page.getByRole('article', { name: correspondent });
    await sent.getByRole('button', { name: /Hinweise/ }).click();
    await expect(sent).toContainText('Eingang 3 · Gesendet 1');
    await expect(sent).toContainText('Korrespondenz');
    await expect(sent).toContainText(
      'Mögliche Treffer 0 · Geschützte Nachrichten 3',
    );
    await expect(
      sent.getByRole('button', { name: 'Spam', exact: true }),
    ).toBeDisabled();
    await expect(
      shop.getByRole('button', { name: 'Spam', exact: true }),
    ).toHaveAttribute('data-suggested', 'false');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const selector = page.getByRole('combobox', { name: 'Akte', exact: true });
    const cases = await openTransferSelect(selector);
    await expect(cases.getByRole('option')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(cases).toHaveCount(0);
    const conflict = button(/Zahlungsfrist.*Widersprüchliche Fristen/);
    await expect(conflict).toContainText('Zu prüfen');
    await conflict.click();
    await expect(page.getByText(/^Rechnung.pdf/)).toBeVisible();
    await expect(page.getByText(/^Mahnung.pdf/)).toBeVisible();
    const usage = button('Verwendet in').first();
    await usage.press('Enter');
    const info = page.getByRole('region', { name: 'Verwendet in' });
    await expect(info).toContainText('R-8 · Prüfung');
    await expect(info).toContainText('V09');
    await expect(info).toContainText('Profilablage');
    const trial = info.getByRole('region', { name: 'Ergebnis der Probe' });
    await info.getByRole('checkbox').press('Space');
    await info.getByRole('button', { name: 'Dokumentenindex' }).press('Enter');
    await expect(trial.getByRole('listitem')).toHaveCount(2);
    await expect(trial).toContainText('Rechnung.pdf');
    await expect(trial).toContainText('Mahnung.pdf');
    await expect(trial).not.toContainText('R-80');
    await info.getByRole('button', { name: 'Chronologie' }).press('Enter');
    await expect(trial).toContainText('Prüfaufgabe · Zahlungsfrist');
    await expect(trial).toContainText('Keine bestätigte Frist');
    await expect(trial).not.toContainText(/2027-01-1[16]/);
    await info.getByRole('button', { name: 'Nachschlagen' }).press('Enter');
    await expect(trial.getByRole('listitem')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(usage).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await chooseTransferValue(
      page.getByRole('combobox', { name: 'Ansicht' }),
      'history',
    );
    const search = page.getByRole('searchbox');
    await search.fill('Rechnung.pdf');
    await expect(button(/Profilkopie herunterladen/)).toHaveCount(1);
    await usage.tap();
    await expect(info).toContainText(fixture.invoiceHash);
    await expect(info.getByRole('checkbox')).not.toBeChecked();
    await info.getByRole('checkbox').tap();
    await info.getByRole('button', { name: 'Chronologie' }).tap();
    await expect(trial.getByRole('listitem')).toHaveCount(2);
    await info.getByRole('button', { name: 'Nachschlagen' }).tap();
    await expect(trial).toContainText('Rechnung.pdf');
    await expect(trial).not.toContainText('Mahnung.pdf');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await button('Zurück zur Fundstelle').tap();
    await expect(usage).toBeFocused();
    await expect(search).toHaveValue('Rechnung.pdf');
    expect(downloads).toEqual([]);
    const downloaded = page.waitForEvent('download');
    await button(/Profilkopie herunterladen/).tap();
    const hash = createHash('sha256');
    for await (const chunk of await (await downloaded).createReadStream())
      hash.update(chunk);
    expect(hash.digest('hex')).toBe(fixture.invoiceHash);
    expect(
      (await fixture.original({ ...copies[0], version: '0'.repeat(64) }))
        .status,
    ).toBe(403);
    await fixture.checkForeign(copies[0]);
    await page.setViewportSize({ width: 1280, height: 840 });
    await chooseTransferOption(selector, 'R-80 · Prüfung');
    await expect(conflict).toHaveCount(0);
    for (const [field, issue] of [
      ['Antwortfrist', 'Keine eindeutige Frist. Welche Angabe ist maßgeblich?'],
      ['Antragsfrist', 'Datei verschlüsselt. Lesbare Fassung anfordern.'],
      ['Scanfrist', 'Kopie noch ungeprüft. Welche Frist gilt laut Original?'],
    ]) {
      const row = button(new RegExp(field));
      await expect(row).toContainText('Zu prüfen');
      await row.click();
      await expect(page.getByText(issue, { exact: true })).toBeVisible();
    }
    await expect(
      page.getByText(/Frist mit Profilkopie abgeglichen/),
    ).toHaveCount(0);
    await chooseTransferOption(selector, 'R-8 · Prüfung');
    await expect(conflict).toBeVisible();
    await expect(
      page.getByText(/Datei verschlüsselt|Keine eindeutige Frist/),
    ).toHaveCount(0);
    await button('Neu laden').click();
    await expect.poll(() => reads.length, { timeout: 30000 }).toBe(2);
    await expect(conflict).toBeVisible();
    expect(reads[1]).toBe(reads[0]);
    await fixture.revokeProtected();
    expect((await fixture.original(copies[0], true)).status).toBe(409);
    await button('Neu laden').click();
    await expect.poll(() => reads.length, { timeout: 30000 }).toBe(3);
    await chooseTransferOption(selector, 'R-80 · Prüfung');
    await expect(button(/Antragsfrist/)).toHaveCount(0);
    const scan = button(/Scanfrist/);
    await expect(scan).toContainText('Zu prüfen');
    await scan.click();
    await expect(
      page.getByText('Texterkennung unsicher. Original prüfen.', {
        exact: true,
      }),
    ).toBeVisible();
    await chooseTransferValue(
      page.getByRole('combobox', { name: 'Ansicht' }),
      'history',
    );
    await expect(page.getByText(/^Scan.pdf/)).toBeVisible();
    await expect(page.getByText(/^Vertraulich.pdf/)).toHaveCount(0);
    await fixture.withdraw();
    await button(/Profilkopie herunterladen.*Scan.pdf/).click();
    await expect(page.getByText(/Kopie nicht verfügbar/)).toBeVisible();
    await button('Neu laden').click();
    await expect(page.getByText(/Keine freigegebenen Akten/)).toBeVisible();
    await expect(button('Verwendet in')).toHaveCount(0);
    expect(downloads).toEqual(['Rechnung.pdf']);
    expect(scans).toBe(1);
    expect(unexpected).toEqual([]);
    console.log(
      'P05 Q2.6.221 OK: forwarded EML, mixed sender, sent reply, conflicting dates, case separation, ambiguous and encrypted PDFs, stable reread, revoked copy, OCR hold',
    );
  } finally {
    await browser.close();
  }
} finally {
  globalThis.fetch = originalFetch;
  await app.close();
}
