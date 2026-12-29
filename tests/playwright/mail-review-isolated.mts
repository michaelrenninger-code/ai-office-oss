import { buildMailReview } from './mail-review-assets.js';
import { chromium, expect } from '@playwright/test';
const stub = `
 export const useAuthorizationRevision=()=>1,useCan=()=>({can:true}), useLiveSessionUserId=()=>'owner', useMailboxSessionKey=()=>'test', mailClientToken=Symbol();
 export const useTranslation=()=>({i18n:{language:'de'},t:(_,opts)=>opts?.defaultValue});
 const account={id:'a',address:'privat@example.test',provider:{type:'imap-smtp'},userId:'owner',status:'active'};
 const mail={listAccounts:async()=>[account]};
 export const useMailClient=()=>mail;
 export const usePreferenceWrite=()=>async (_,next)=>next;
 const first='2025-09-10',last='2026-03-26';
 const base={first,last,count:4,sentCount:0,confidence:'high',candidates:4,exceptions:0};
 export const useCrmApi=()=>async (path,method,body)=>{
 if(path!=='officeMail/review'||method!=='POST'||body.accountId!=='a'||body.expectedUserId!=='owner')throw Error('unexpected request');
 return {data:{accountId:'a',address:account.address,key:'review',first,last,incoming:10,sent:2,skipped:1,months:[
 {period:'2026-03',incoming:6,sent:2},{period:'2026-02',incoming:0,sent:0},{period:'2026-01',incoming:3,sent:0},{period:'2025-10 – 2025-12',incoming:0,sent:0},{period:'2025-09',incoming:1,sent:0}],
 rows:[
 {...base,id:'a',address:'angebote@example.test',category:'advertising',rule:'address',reasons:['marketing']},
 {...base,id:'b',address:'service@example.test',confidence:'low',category:'unclear',rule:'message',reasons:['transaction'],exceptions:1,candidates:3},
 {...base,id:'c',address:'praxis@example.test',category:'protected',rule:'none',reasons:['reply'],exceptions:2,candidates:0,count:2,sentCount:2}]}}};
`;
const files = await buildMailReview(stub);
const browser = await chromium.launch();
try {
  for (const width of [1280, 768, 390, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      hasTouch: width < 768,
      reducedMotion: 'reduce',
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    await page.route('**/*', (r) =>
      r.request().url() === 'http://localhost/'
        ? r.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html lang="de"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div></html>',
          })
        : r.abort(),
    );
    await page.goto('http://localhost/');
    for (const file of files) {
      if (file.type === 'asset' && file.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(file.source) });
      if (file.type === 'chunk')
        await page.addScriptTag({ content: file.code, type: 'module' });
    }
    const entry = page.getByRole('button', {
      name: 'Absender prüfen',
      exact: true,
    });
    if (width < 768) await entry.tap();
    else await entry.click();
    await page.getByText('Verlauf prüfen').click();
    await page.getByText('angebote@example.test').waitFor();
    const dialog = page.getByRole('dialog');

    await page.evaluate(() => document.fonts.ready);
    const anchors = () =>
      dialog
        .locator(
          '[data-slot=dialog-header],[data-office-cluster=toolbar],[data-review-list],[data-slot=dialog-footer]',
        )
        .evaluateAll((nodes) =>
          nodes.flatMap((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return [x, y, width, height];
          }),
        );
    await dialog.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((anim) => anim.finished));
    });
    const baseline = await anchors();
    expect(baseline.length).toBe(16);
    const stable = async () => {
      const next = await anchors();
      expect(next.length).toBe(baseline.length);
      expect(
        Math.max(...next.map((n, i) => Math.abs(n - baseline[i]))),
      ).toBeLessThanOrEqual(1);
    };
    const search = dialog.getByRole('searchbox');
    if (width < 768) await search.tap();
    await search.fill('no-matching-address');
    await page.getByText('Keine passenden Adressen.').waitFor();
    await stable();
    expect(await search.evaluate((el) => document.activeElement === el)).toBe(
      true,
    );
    await search.fill('angebote');
    await dialog
      .getByRole('article', { name: 'angebote@example.test' })
      .getByRole('button', { name: 'Spam', exact: true })
      .click();
    await stable();
    const evidence = dialog.getByRole('button', { name: /Hinweise/ });
    await evidence.press('Enter');
    expect(await evidence.getAttribute('aria-expanded')).toBe('true');
    await page.keyboard.press('Escape');
    await page
      .getByRole('alertdialog')
      .getByText('Weiter prüfen')
      .click({ timeout: 3000 });
    expect(await search.inputValue()).toBe('angebote');
    expect(await evidence.getAttribute('aria-expanded')).toBe('true');
    await evidence.click();
    await dialog.getByRole('button', { name: 'Filter löschen' }).click();
    await stable();

    await expect(
      dialog
        .getByRole('article', { name: 'angebote@example.test' })
        .getByRole('button', { name: 'Spam', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({
      path: 'node_modules/.mail-review/review-' + width + '.png',
    });
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);

    if (width === 1280) {
      const samples = await page.evaluate(() => {
        const root = document.documentElement;
        const toolbar = document.querySelector<HTMLElement>(
          '[data-office-cluster=toolbar]',
        )!;
        const popup =
          document.querySelector<HTMLElement>('[data-mail-review]')!;
        const searchBox =
          document.querySelector<HTMLInputElement>('input[type=search]')!;
        const measures = [];
        for (const mode of ['light', 'dark', 'black']) {
          root.classList.toggle('dark', mode !== 'light');
          root.dataset.aiOfficeColorMode = mode;
          for (const color of ['sand', 'slate', 'graphite']) {
            root.dataset.aiOfficeColor = color;
            for (const form of ['professional', 'conservative', 'creative']) {
              root.dataset.aiOfficeForm = form;
              for (const density of ['compact', 'default']) {
                root.dataset.theme = density;
                measures.push({
                  mode,
                  color,
                  form,
                  density,
                  paint: getComputedStyle(toolbar).backgroundColor,
                  radius: getComputedStyle(popup).borderRadius,
                  spacing: getComputedStyle(root).getPropertyValue('--spacing'),
                  overflow: popup.scrollWidth - popup.clientWidth,
                  query: searchBox.value,
                });
              }
            }
          }
        }
        root.classList.remove('dark');
        root.dataset.aiOfficeColorMode = 'light';
        root.dataset.aiOfficeColor = 'sand';
        root.dataset.aiOfficeForm = 'professional';
        root.dataset.theme = 'default';
        return measures;
      });
      expect(samples.length).toBe(54);
      expect(
        samples.every(
          (x) => x.overflow <= 1 && x.paint !== 'rgba(0, 0, 0, 0)' && !x.query,
        ),
      ).toBe(true);
      expect(
        new Set(samples.filter((x) => x.mode === 'light').map((x) => x.paint))
          .size,
      ).toBe(3);
      expect(new Set(samples.map((x) => x.radius)).size).toBeGreaterThanOrEqual(
        3,
      );
      expect(new Set(samples.map((x) => x.spacing)).size).toBe(2);
      await expect(
        dialog
          .getByRole('article', { name: 'angebote@example.test' })
          .getByRole('button', { name: 'Spam', exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
    }
    await page.getByText(/Monatsübersicht/).click();
    await page.getByText('2026-02').waitFor();
    const send = page.getByRole('button', {
      name: 'Jetzt übermitteln',
      exact: true,
    });
    if (width < 768) await send.tap();
    else await send.click();
    await page.getByText(/Entwurf gespeichert/).waitFor();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeVisible();
    expect(errors).toEqual([]);
    console.log(width, 'passed');
    await page.close();
  }
} finally {
  await browser.close();
}
