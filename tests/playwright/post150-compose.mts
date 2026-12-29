import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build, transformWithEsbuild } from 'vite';
import { mkdir } from 'node:fs/promises';

declare global {
  interface Window {
    syntheticMailDrafts: {
      accountId: string;
      to: unknown;
      subject: string;
      attachmentIds?: string[];
    }[];
    syntheticSendCount: number;
  }
}

const switching = process.env.ARCHIV160 === 'compose';
const out = switching
  ? 'node_modules/.tmp/archiv160'
  : 'node_modules/.tmp/post150/150';
await mkdir(out, { recursive: true });

const compiler = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind({ optimize: false }),
    {
      name: 'post150-synthetic-native-composer',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source === 'post150-compose-entry')
          return '\0post150-compose-entry.tsx';
        if (!importer?.includes('app-plugin-mail')) return;
        if (source === '@nocobase/i18n/client')
          return '\0post150-compose-translations';
        if (source === '../runtime.js') return '\0post150-compose-runtime';
        if (source === '../extensions.js')
          return '\0post150-compose-extensions';
      },
      async load(id) {
        if (id === '\0post150-compose-translations')
          return 'import words from "/node_modules/@nocobase/app-plugin-mail/client/locales/en-US.ts";const t=(key,opts)=>key==="workspace.invalidRecipient"?words.workspace.invalidRecipient.replace("{{value}}",opts.value):opts?.defaultValue??key;export const useTranslation=()=>({t,i18n:{language:"en"}});';
        if (id === '\0post150-compose-extensions')
          return 'export const useMailExtensions=()=>({slots:{composeToolbar:{list:()=>[]}}});export const resolveMailTemplateVariables=()=>({});';
        if (id === '\0post150-compose-runtime')
          return `
            window.syntheticMailDrafts=[]; window.syntheticSendCount=0;
            const mail = {
              listTemplates: async()=>[],
              listSignatures: async()=>[],
              listIdentities: async(accountId)=>[{id:'sender',accountId,address:accountId==='synthetic'?'sender@example.test':'team@example.test',canSend:true}],
              uploadAttachment: async(file)=>({id:'synthetic-file',fileName:file.name,size:file.size,contentType:file.type}),
              saveDraft: async(input)=>{
                window.syntheticMailDrafts.push(input);
                return {id:'draft-150',accountId:input.accountId,draft:true,draftRevision:input.draftRevision};
              },
              sendMessage: async()=>{window.syntheticSendCount++;throw Error('Sending is outside this synthetic fixture');},
              sendBulk: async()=>{window.syntheticSendCount++;throw Error('Sending is outside this synthetic fixture');},
            };
            export const useMailClient=()=>mail;
          `;
        if (id === '\0post150-compose-entry.tsx')
          return (
            await transformWithEsbuild(
              `
            import '/client/styles.css';
            import {createRoot} from 'react-dom/client';
            import {useState} from 'react';
            import {${switching ? 'MailWorkspaceComposer as MailComposer' : 'MailComposer'}} from '/node_modules/@nocobase/app-plugin-mail/client/components/${switching ? 'mail-workspace-composer' : 'mail-composer'}.tsx';
            const accounts=[{id:'synthetic',status:'active',address:'sender@example.test',provider:{type:'imap-smtp',name:'test'}}];
            if(${switching}) accounts.push({...accounts[0],id:'team',address:'team@example.test'});
            const providers=[{type:'imap-smtp',name:'test',capabilities:{send:true}}];
            const request={accountId:'synthetic',value:{mode:'new',to:'',cc:'',bcc:'',subject:'',text:'',html:'',scheduledAt:''},attachments:[]};
            function Fixture(){
              const [visible,setVisible]=useState(true);
              const [receipt,setReceipt]=useState('');
              return <main className="p-5">
                <h1 className="text-xl font-semibold">Synthetic mail workspace</h1>
                {receipt && <p role="status">Draft saved · {receipt}</p>}
                {visible && <MailComposer onSelectAccount={()=>{}} accounts={accounts} providers={providers} request={request}
                  onClose={()=>setVisible(false)}
                  onComplete={(result,_,error,details)=>{
                    if(result==='draft'&&!error) setReceipt(details.draft.id);
                  }}/>}
              </main>;
            }
            createRoot(document.getElementById('root')).render(<Fixture/>);
          `,
              'post150-compose-fixture.tsx',
              { loader: 'tsx', jsx: 'automatic' },
            )
          ).code;
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'post150-compose-entry',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(compiler) || !('output' in compiler))
  throw Error('Expected one fixture bundle');
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const origin = 'http://localhost/';
try {
  for (const width of [320, 390, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      hasTouch: width < 1000,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    const unexpected: string[] = [];
    page.on('pageerror', (error) => unexpected.push(error.message));
    await page.route('**/*', (route) => {
      if (route.request().url() !== origin) {
        unexpected.push(route.request().url());
        return route.abort();
      }
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div>',
      });
    });
    await page.goto(origin);
    for (const file of compiler.output) {
      if (file.type === 'asset' && file.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(file.source) });
      if (file.type === 'chunk')
        await page.addScriptTag({ content: file.code, type: 'module' });
    }
    const proof = async (state: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.screenshot({
        path: `${out}/${state}-${width}.png`,
        animations: 'disabled',
      });
    };
    const composer = page.getByRole('dialog');
    const to = composer.getByRole('textbox', { name: 'TO', exact: true });
    const subject = composer.getByRole('textbox', {
      name: 'Subject',
      exact: true,
    });
    const save = composer.getByRole('button', {
      name: 'Save draft',
      exact: true,
    });
    await expect(to).toBeVisible();
    await expect(
      composer.getByRole('button', { name: 'Send', exact: true }),
    ).toBeDisabled();
    if (!switching) await proof('empty-draft');
    await to.fill('ungültig');
    await subject.fill('Synthetic draft only');
    await expect(to).toHaveAttribute('aria-invalid', 'true');
    await proof(switching ? 'compose-invalid' : 'recipient-validation');
    const recipient = switching
      ? 'empfaenger'.repeat(6) + '@synthetic.example.test'
      : 'recipient@example.test';
    const name = 'SynthetischeBestellfreigabe'.repeat(4) + '.txt';
    await to.fill(recipient);
    await composer.locator('input[type=file][multiple]').setInputFiles({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from('Synthetic file'),
    });
    await expect(composer.getByText(name, { exact: true })).toBeVisible();
    await expect(save).toBeInViewport();
    if (switching) {
      const sender = composer.getByRole('combobox', { name: 'From address' });
      await proof('compose-long');
      await sender.selectOption(JSON.stringify(['team', 'sender']));
      await expect(to).toHaveValue('');
      await expect(subject).toHaveValue('');
      await expect(composer.getByText(name)).toHaveCount(0);
      await expect(
        composer.getByRole('button', { name: 'Send', exact: true }),
      ).toBeDisabled();
      await proof('compose-team');
      await sender.selectOption(JSON.stringify(['synthetic', 'sender']));
      await expect(to).toHaveValue(recipient);
      await expect(subject).toHaveValue('Synthetic draft only');
      await expect(composer.getByText(name)).toBeVisible();
      const cancel = composer.getByRole('button', {
        name: 'Cancel',
        exact: true,
      });
      await cancel.focus();
      await proof('compose-return');
      await cancel.press('Enter');
      await expect(composer).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => window.syntheticMailDrafts.length))
        .toBeGreaterThan(0);
      expect(await page.evaluate(() => window.syntheticSendCount)).toBe(0);
      expect(
        await page.evaluate(() =>
          window.syntheticMailDrafts.every((d) => d.accountId === 'synthetic'),
        ),
      ).toBe(true);
      expect(unexpected).toEqual([]);
      await page.close();
      console.log(width, 'composer passed');
      continue;
    }
    await proof('draft-attachment');
    await save.click();
    await expect(page.getByRole('status')).toContainText(
      'Draft saved · draft-150',
    );
    await expect(composer).toHaveCount(0);
    const saved = await page.evaluate(() => ({
      drafts: window.syntheticMailDrafts,
      sends: window.syntheticSendCount,
    }));
    expect(saved.drafts.length).toBeGreaterThan(0);
    expect(saved.drafts.at(-1)).toMatchObject({
      accountId: 'synthetic',
      subject: 'Synthetic draft only',
    });
    expect(JSON.stringify(saved.drafts.at(-1))).toContain(recipient);
    expect(JSON.stringify(saved.drafts.at(-1))).toContain('synthetic-file');
    expect(saved.sends).toBe(0);
    await proof('draft-receipt');
    expect(unexpected).toEqual([]);
    await page.close();
    console.log(width, 'passed');
  }
} finally {
  await browser.close();
}
