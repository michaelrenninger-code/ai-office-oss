import { chooseTransferValue, openTransferSelect } from './transfer-select.js';
// pnpm exec tsx tests/playwright/office-mail-account-preview-isolated.mts
import { chromium, expect } from '@playwright/test';
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { inspectMailbox } from '../../server/providers/crm/mail-review.js';

function box(id: string, userId = 'owner', status = 'active') {
  return {
    id,
    userId,
    status,
    address: id + '@example.test',
    scopes: [],
    provider: { type: 'imap-smtp', name: 'test' },
  };
}
const personal = box('personal');
const accounts = [
  box('foreign', 'other'),
  box('paused', 'owner', 'suspended'),
  box('second'),
  personal,
];
const sender = 'offers@example.test';
const ignored = 'other@example.test';
const reads: string[][] = [];
const mail = {
  listAccounts: async () => accounts,
  listIdentities: async () => [],
  listFolders: async () => [
    {
      id: 'inbox',
      providerFolderId: 'INBOX',
      type: 'inbox',
      accountId: personal.id,
    },
  ],
  listMessages: async (
    _: unknown,
    { accountIds }: { accountIds: string[] },
  ) => {
    reads.push(accountIds);
    return {
      items: [sender, ignored].flatMap((address) =>
        [1, 2].map((n) => ({
          id: address + n,
          accountId: personal.id,
          folderIds: ['INBOX'],
          receivedAt: '2026-03-0' + n + 'T12:00:00Z',
          subject: 'Newsletter Rabatt ' + n,
          from: { address },
          to: [{ address: personal.address }],
          cc: [],
          bcc: [],
          hasAttachments: false,
        })),
      ),
    };
  },
};
// Simulate only the account provider and session. The real accounts page owns
// the review entry. Nothing connects, synchronizes or stores a preference.
const hooks = `
export {default as MailAccountsPage} from '/node_modules/@nocobase/app-plugin-mail/client/pages/mail-accounts-page.tsx';
export const useMailSetup=()=>({can:true,loading:false,accounts:[]});
export const useMailExtensions=()=>({providerTypes:new Map()});
export const useRealtimeRefresh=()=>{};

export const MailSession=({children})=>children,MailSessionClient=({children})=>children,BackButton=()=>null;
let connected=${process.env.ARCHIV160 === 'sender'};
let connectAttempts=0;
let folderRetry=0;
const folderReads=[];
window.firstAccountProbe=()=>({connected,connectAttempts,folderRetry,folderReads});

export const useAuthorizationRevision=()=>1,useCan=()=>({can:true}),useLiveSessionUserId=()=>'owner',useMailboxSessionKey=()=>'local',mailClientToken=Symbol();
const t=(key,opts)=>opts?.defaultValue??key;
export const useLocale=()=>({locale:'de-DE'});
export const useTranslation=()=>({i18n:{language:'de'},t});
const accounts=${JSON.stringify(accounts)};
const mail={
 listProviders:async()=>[{type:'imap-smtp',name:'test',label:'Synthetic',connection:'credentials',configured:true,capabilities:{}}],
 listAccounts:async()=>connected?[...accounts.slice(0,-1),{...accounts.at(-1),syncFolderIds:[]}]:[],
 connectAccount:async input=>{
   if(connected||input.type!=='imap-smtp'||input.name!=='test'||input.address!==accounts.at(-1).address||input.password!=='synthetic-only'||input.syncFolderIds?.length!==0||!input.initialSyncReceivedAfter)throw Error('unexpected setup');
   if(++connectAttempts===1) throw Error('Synthetic connection refused.');
   connected=true;
   return {...accounts.at(-1),syncFolderIds:[]};
 },
 listFolderChoices:async id=>{
   if(!connected||id!==accounts.at(-1).id)throw Error('wrong account');
   folderReads.push(id);
   return {
     complete:folderRetry===1,
     failed:folderRetry===0,
     initialSyncCompleted:false,
     folders:folderRetry===0?[]:[{id:'inbox',providerFolderId:'INBOX',name:'Synthetic inbox',type:'inbox'}]
   };
 },
 startSync:async({accountId})=>{
   if(!connected||accountId!==accounts.at(-1).id||folderRetry!==0)throw Error('unexpected retry');
   folderRetry++;
 }
};
export const useMailClient=()=>mail;
const votes = new Map();
export const usePreferenceWrite=(owner,key)=>async(expected,next)=>{
 if(!${process.env.ARCHIV160 === 'sender'} || owner!=='owner'||!key ||JSON.stringify(votes.get(key)??null)!==JSON.stringify(expected)) {
 await fetch('/unexpected-write');throw Error('no write');
 }
 votes.set(key,next);return next;
};
export const useCrmApi=()=>async(path,method,body,_,signal)=>{
 const response=await fetch('/'+path,{method,signal,body:JSON.stringify(body)});
 if(!response.ok)throw Object.assign(Error(),{status:response.status});
 return response.json();
};
`;
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind({ optimize: false }),
    {
      name: 'mail-account-preview',
      enforce: 'pre',
      resolveId(id, importer) {
        if (importer?.includes('app-plugin-mail')) {
          if (id === '@nocobase/app-plugin-mail/client/mail-accounts')
            return (
              process.cwd() +
              '/node_modules/@nocobase/app-plugin-mail/client/features/mail-accounts.tsx'
            );
          if (
            [
              '../runtime.js',
              '../extensions.js',
              '@nocobase/i18n/client',
            ].includes(id)
          )
            return '\0hooks';
        }
        if (id === 'preview-test') return '\0preview-test';
        if (
          importer?.endsWith('/crm-mail/accounts.tsx') &&
          [
            '@nocobase/app-plugin-mail/client',
            '../../components/back-button.js',
            './mail-session.js',
            '../../components/crm/mail.js',
            '../../components/crm/mail-session-client.js',
            '../../components/crm/mail-session-scope.js',
          ].includes(id)
        )
          return '\0hooks';
        if (
          ['review', 'inventory', 'transfer'].some((name) =>
            importer?.endsWith('/crm/mail-' + name + '.tsx'),
          ) &&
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
      },
      transform(code, id) {
        if (
          id.endsWith('/client/features/mail-accounts.tsx') ||
          id.endsWith('/client/components/mail-sync-folders-dialog.tsx')
        )
          return code.replace(
            /import \{ useRealtimeRefresh,?/u,
            "import {useRealtimeRefresh} from '../runtime.js';\nimport {",
          );
      },
      load(id) {
        if (id === '\0hooks') return hooks;
        if (id === '\0preview-test')
          return `import '/client/styles.css';import {createElement} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router';import Accounts from '/client/pages/crm-mail/accounts.tsx';createRoot(document.querySelector('#root')).render(createElement(MemoryRouter, null, createElement(Accounts)));`;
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
      input: 'preview-test',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  for (const width of [320, 390, 1440]) {
    reads.length = 0;
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width < 1000,
      reducedMotion: 'reduce',
    });
    const proof = async (name: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.screenshot({
        path: 'node_modules/.tmp/post150/148/' + name + '-' + width + '.png',
        animations: 'disabled',
      });
    };
    page.setDefaultTimeout(15000);
    const unexpected: string[] = [];
    page.on('pageerror', (e) => {
      unexpected.push(e.message);
      console.error(e.message);
    });
    const origin = 'http://localhost/';
    const scans: unknown[] = [];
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
        const body = req.postDataJSON();
        scans.push(body);
        const data = await inspectMailbox(
          mail as unknown as Parameters<typeof inspectMailbox>[0],
          { actorId: body.expectedUserId } as Parameters<
            typeof inspectMailbox
          >[1],
          body.accountId,
        );
        if (process.env.ARCHIV160 === 'sender') {
          const row = data.rows.find((r) => r.address === ignored)!;
          row.category = 'protected';
          row.sentCount = 1;
          return route.fulfill({
            json: {
              data:
                scans.length === 2
                  ? { ...data, selection: { [row.id]: 'spam' } }
                  : data,
            },
          });
        }
        if (scans.length === 2) {
          const prior = data.rows.find((row) => row.address === ignored)!;
          prior.rule = 'message';
          prior.exceptions = 1;
          prior.candidates = 1;
          prior.category = 'unclear';
          return route.fulfill({
            json: {
              data: {
                ...data,
                selection: {
                  [prior.id]: 'propose',
                  ['a'.repeat(32)]: 'propose',
                },
              },
            },
          });
        }
        const prototype = data.rows[0];
        data.rows.push(
          ...Array.from({ length: 100 }, (_, i) => ({
            ...prototype,
            id: (i + 1).toString(16).padStart(32, '0'),
            address: 'test' + i + '@example.test',
            category: 'spam' as const,
            reasons: ['spamFlag', 'spamPattern'],
          })),
        );
        return route.fulfill({ json: { data } });
      }
      unexpected.push(req.url());
      return route.abort();
    });
    await page.goto(origin);
    for (const file of output.output) {
      if (file.type === 'asset' && file.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(file.source) });
      if (file.type === 'chunk')
        await page.addScriptTag({ content: file.code, type: 'module' });
    }
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    if (process.env.ARCHIV160) {
      const { inspectArchive, inspectInventory, inspectSenders } =
        await import('./archiv160.js');
      if (process.env.ARCHIV160 === 'inventory')
        await inspectInventory(page, width);
      else if (process.env.ARCHIV160 === 'sender') {
        await inspectSenders(page, width);
        expect(reads).toEqual([[personal.id], [personal.id]]);
      } else await inspectArchive(page, width);
      expect(unexpected).toEqual([]);
      await page.close();
      continue;
    }
    const open = button('Absender prüfen');
    const dialog = page.getByRole('dialog', { name: 'Absender prüfen' });
    await expect(open).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(button('Frühere Post prüfen')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button('Lokales Privatarchiv')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      dialog.getByText('Kein geeignetes persönliches Postfach verbunden.'),
    ).toBeVisible();
    await expect(dialog.getByText(/Persönliches Postfach unter/)).toBeVisible();
    await proof('no-mailbox');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await button('Connect account').click();
    const setup = page.getByRole('dialog');
    const submit = setup.getByRole('button', {
      name: 'Connect account',
      exact: true,
    });
    await expect(submit).toBeDisabled();
    await setup
      .getByRole('combobox', { name: 'Mail account type' })
      .selectOption('imap-smtp:test');
    await setup
      .getByLabel('Email address', { exact: true })
      .fill(personal.address);
    await expect(submit).toBeDisabled();
    await setup.locator('input[type=password]').fill('synthetic-only');
    await submit.click();
    await expect(setup.getByRole('alert')).toHaveText(
      'Synthetic connection refused.',
    );
    await expect(submit).toBeEnabled();
    await expect(
      setup.getByLabel('Email address', { exact: true }),
    ).toHaveValue(personal.address);
    await expect(setup.locator('input[type=password]')).toHaveValue(
      'synthetic-only',
    );
    expect(scans).toHaveLength(0);
    await submit.press('Enter');
    const retryFolder = setup.getByRole('button', { name: 'Try again' });
    await expect(retryFolder).toBeVisible();
    await proof('folder-error');
    await retryFolder.press('Enter');
    await setup.getByText('Selected folders', { exact: true }).click();
    await expect(setup.getByText('Synthetic inbox')).toBeVisible();
    await setup.getByRole('button', { name: 'Cancel' }).click();
    await expect(setup).toHaveCount(0);
    await expect(
      page.getByText(personal.address, { exact: true }),
    ).toBeVisible();
    expect(scans).toHaveLength(0);
    const firstAccount = await page.evaluate(() =>
      (
        window as unknown as { firstAccountProbe: () => unknown }
      ).firstAccountProbe(),
    );
    expect(firstAccount).toEqual({
      connected: true,
      connectAttempts: 2,
      folderRetry: 1,
      folderReads: [personal.id, personal.id],
    });
    await proof('account-overview');
    const select = page.getByRole('combobox', { name: 'Postfach auswählen' });
    const start = button('Verlauf prüfen');
    const choice = page
      .getByRole('article', { name: sender })
      .getByRole('button', { name: 'Spam', exact: true });
    const save = button('Jetzt übermitteln');
    for (const pass of [0, 1]) {
      await open.press('Enter');
      const options = (await openTransferSelect(select)).getByRole('option');
      await expect(options).toHaveText([
        'Postfach auswählen',
        'second@example.test',
        personal.address,
      ]);
      await expect(start).toBeDisabled();
      if (!pass) await proof('select-mailbox');
      await options.filter({ hasText: personal.address }).click();
      await expect(select).toHaveAttribute('data-value', personal.id);
      expect(scans).toHaveLength(pass);
      await start.press('Enter');
      await expect(choice).toHaveAttribute('aria-pressed', 'false');
      await expect(save).toBeDisabled();
      if (!pass) await proof('senders-no-selection');
      const other = page.getByRole('article', { name: ignored });
      await expect(other).toBeVisible();
      if (!pass) {
        await other.getByRole('button', { name: /^Hinweise/ }).click();
        await expect(page.getByRole('article')).toHaveCount(102);

        const last = page.getByRole('article', { name: 'test99@example.test' });
        const lastSpam = last.getByRole('button', {
          name: 'Spam',
          exact: true,
        });
        await expect(lastSpam).toHaveAttribute('data-suggested', 'true');
        await lastSpam.press('Space');
        await expect(lastSpam).toHaveAttribute('aria-pressed', 'true');
        await expect(save).toBeInViewport();
        await proof('senders-long-selection');
        await last.getByRole('button', { name: 'Kein Spam' }).click();
        await expect(lastSpam).toHaveAttribute('aria-pressed', 'false');
        await last.getByRole('button', { name: 'Kein Spam' }).press('Enter');
        await expect(save).toBeDisabled();

        const ignore = other.getByRole('button', {
          name: 'Vorschlag ignorieren',
        });
        await ignore.press('Enter');
        await expect(other).toHaveCount(0);
        await expect(save).toBeDisabled();
        await expect(
          dialog.getByText(/Kein Absender wird gesperrt/),
        ).toBeVisible();
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Alle Adressen' }),
          'ignored',
        );
        await other.getByRole('button', { name: 'Wieder anzeigen' }).click();
        await expect(save).toBeDisabled();
        await expect(choice).toBeVisible();
        await choice.focus();
        await expect(choice).toBeFocused();
        await page.keyboard.press('Space');
        await expect(save).toBeEnabled();
        await expect(
          page
            .getByRole('article', { name: ignored })
            .getByRole('button', { name: 'Spam', exact: true }),
        ).toHaveAttribute('aria-pressed', 'false');
        await other.getByRole('button', { name: /^Hinweise/ }).click();
        await ignore.click();
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Alle Adressen' }),
          'selected',
        );
        await expect(page.getByRole('article')).toHaveCount(1);
        await expect(page.getByRole('article', { name: sender })).toBeVisible();
        await page.keyboard.press('Escape');
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Änderungen verwerfen' })
          .press('Enter');
      } else {
        const filter = page.getByRole('combobox', { name: 'Alle Adressen' });
        await chooseTransferValue(filter, 'recheck');
        await expect(dialog.getByText(/Erneut prüfen · 2/)).toBeVisible();
        await expect(page.getByRole('article')).toHaveCount(1);
        await button('Fehlende Vormerkungen entfernen').click();
        await other.getByRole('button', { name: 'Kein Spam' }).click();
        await chooseTransferValue(filter, 'keptCount');
        await expect(other).toBeVisible();
        await expect(
          dialog.getByText(/Ausdrückliche Ausnahmen · 1 · Erneut prüfen · 0/),
        ).toBeVisible();
        await expect(
          other.getByRole('button', { name: 'Spam', exact: true }),
        ).toBeEnabled();
        await page.keyboard.press('Escape');
        await button('Änderungen verwerfen').click();
      }
      await expect(dialog).toHaveCount(0);
    }
    expect(scans).toEqual(
      Array(2).fill({ expectedUserId: 'owner', accountId: personal.id }),
    );
    expect(reads).toEqual([[personal.id], [personal.id]]);
    expect(unexpected).toEqual([]);
    console.log(width, 'passed');
    await page.close();
  }
  if (!process.env.ARCHIV160)
    console.log(
      'First-account retry and scoped folder recovery passed. P02 preview retained 2 reads and 0 review writes.',
    );
} finally {
  await browser.close();
}
