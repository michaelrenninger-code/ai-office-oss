// pnpm exec tsx tests/playwright/office-case-pdf-isolated.mts
import { chooseTransferOption } from './transfer-select.js';
import { createHash, randomUUID } from 'node:crypto';
import { chromium, expect as check } from '@playwright/test';
import { build } from 'vite';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { samplePdf } from '../logic/office-beleg-fixtures.js';
import { image } from '../logic/office-case-raster-fixture.js';
import {
  editorSession,
  mutate,
  startEditorTestApp,
  origin,
} from './office-editor-lifecycle-api.js';

const expect = check.configure({ timeout: 30000 });
const desk = '/workspace/profileDesk';
// Keep the actual History and profile desk client. Bridge only the shell and
// transport. Every history and attachment request goes to the isolated app.
const hooks = `
const api=async(path,method,body)=>{
 const response=await fetch('/'+path,{method,body:JSON.stringify(body)});
 if(!response.ok)throw Error('access denied');
 return response.json();
};
const queries={};
export const useQueryClient=()=>queries,useSubmission=()=>({run:()=>{throw Error('read only')}}),
useCrmApi=()=>api,useCrmAccessRevision=()=>({user:'local'}),useLocale=()=>({locale:'de-DE'}),useLiveSessionUserId=()=>'local';
`;
const entry = `
import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import History from '/client/pages/profile-preview/History.tsx';
import {editorText} from '/client/locales/c-editor.ts';
import {useProfileDesk} from '/client/components/crm/profile-desk.ts';
function App(){
 const {client}=useProfileDesk();
 const [profiles,set]=useState([]);
 useEffect(()=>{client.catalog().then(result=>set(result.profiles))},[client]);
 return h(History,{api:client,profiles,t:editorText()});
}
createRoot(document.querySelector('#root')).render(h(App));`;
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'case-pdf',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === 'case-pdf') return '\0case-pdf';
        if (
          importer?.endsWith('/crm/profile-desk.ts') &&
          [
            '@tanstack/react-query',
            '@nocobase/app-client',
            './api.js',
          ].includes(id)
        )
          return '\0hooks';
        if (
          importer?.endsWith('/profile-preview/History.tsx') &&
          id === '@nocobase/i18n/client'
        )
          return '\0hooks';
      },
      load(id) {
        if (id === '\0hooks') return hooks;
        if (id === '\0case-pdf') return entry;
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
      input: 'case-pdf',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const assets = output.output;
const app = await startEditorTestApp();
const originalFetch = globalThis.fetch;
const unexpected: string[] = [];
globalThis.fetch = async () => {
  unexpected.push('network');
  throw Error('offline');
};
try {
  const session = await editorSession(app);
  const ownerId = session.user.id;
  const scope = 'd'.repeat(64);
  const db = app.database.query();
  await db
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      ownerId,
      slug: 'p04-pdf',
      label: 'Synthetische Prüfung',
      programIndustries: '[]',
    })
    .execute();
  async function post(input: unknown) {
    const res = await mutate(session, desk, input);
    const result = await res.json();
    expect(res.status, JSON.stringify(result)).toBe(200);
    return result.data;
  }
  const proposal = await post({
    action: 'reviewProfilePlan',
    scope,
    proposal: {
      name: 'Prüfakte',
      labels: [{ key: 'cases', kind: 'area', name: 'Belege' }],
    },
  });
  const { profile, review } = proposal.choices[0];
  const draft = await post({ action: 'save', profile, review });
  const active = await post({
    action: 'save',
    profile: { ...draft, draft: false },
  });
  const profileId: string = active.id;
  const grant = (actions: string) =>
    app.application.container
      .resolve(userPreferencesServiceToken)
      .set(ownerId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': actions,
      });
  await grant('Tabelle lesen, Anhänge');
  const historyId = randomUUID();
  const date = '2026-03-11T12:00:00Z';
  const target = 'a'.repeat(64);
  await db
    .insertInto('officeProfileHistory')
    .values({
      id: historyId,
      ownerId,
      profileId,
      sourceId: randomUUID(),
      sourceOperation: randomUUID(),
      target,
      mode: 'copy',
      createdAt: date,
      snapshot: JSON.stringify({
        subject: 'Testscan',
        address: 'test@example.test',
        received: date,
        body: 'Synthetischer Beleg',
      }),
    })
    .execute();
  const label = 'Deadline: 2027-02-18';
  const scan = samplePdf(
    '',
    [''],
    0,
    new Map([
      [1, image('Invoice 4815')],
      [2, image(label)],
    ]),
  );
  // Valid PDF with ASCII comment padding to exercise the size gate independently of compression.
  const large = samplePdf(
    'Oversize',
    [],
    0,
    new Map([[1, ('\n%' + 'x'.repeat(798)).repeat(768)]]),
  );
  expect(large.length).toBeGreaterThan(512000);
  expect(large.length).toBeLessThan(1048576);
  const attachmentId = randomUUID();
  for (const [name, bytes, id] of [
    ['scan.pdf', scan, attachmentId],
    ['large.pdf', large, randomUUID()],
  ] as const) {
    const version = createHash('sha256').update(bytes).digest('hex');
    await db
      .insertInto('officeProfileAttachments')
      .values({
        id,
        historyId,
        source: version,
        version,
        name,
        size: bytes.length,
        payload: JSON.stringify({
          base64: bytes.toString('base64'),
          sha256: version,
        }),
      })
      .execute();
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(30000);
    const statuses: number[] = [];
    const errors: string[] = [];
    page.on('pageerror', (err) => {
      errors.push(err.message);
      console.error(err.message);
    });
    await page.route('**/*', async (route) => {
      const req = route.request();
      if (req.url() === origin + '/' && req.method() === 'GET')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div></html>',
        });
      if (req.url() === origin + desk && req.method() === 'POST') {
        const body = req.postDataJSON();
        if (
          ['catalog', 'history', 'records', 'archive'].includes(body.action) ||
          (body.action === 'attachment' &&
            body.previewPdf === true &&
            body.attachmentId === attachmentId &&
            body.id === historyId &&
            body.profileId === profileId)
        ) {
          const res = await session.fetch(desk, {
            method: 'POST',
            headers: { Origin: origin, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const text = await res.text();
          if (body.action === 'attachment') {
            statuses.push(res.status);
            if (
              !res.headers.get('cache-control')?.includes('no-store') ||
              text.includes('base64') ||
              (res.status !== 200 && text.includes(label))
            )
              unexpected.push('unsafe reply');
          }
          if (!res.ok && res.status !== 403)
            console.error(res.status, body.action, text.slice(0, 200));
          return route.fulfill({
            status: res.status,
            contentType: 'application/json',
            body: text,
          });
        }
      }
      unexpected.push(req.url());
      return route.abort();
    });
    async function open() {
      await page.goto(origin);
      for (const file of assets)
        if (file.type === 'chunk')
          await page.addScriptTag({ type: 'module', content: file.code });
      await chooseTransferOption(
        page.getByRole('combobox', { name: 'Profil öffnen' }),
        `Prüfakte · ${profileId.slice(0, 8)}`,
      );
      await page.getByRole('button', { name: /Testscan/ }).click();
      await expect(
        page.getByRole('button', { name: 'Anhang herunterladen · scan.pdf' }),
      ).toBeVisible();
    }
    await open();
    expect(statuses).toEqual([]);
    await expect(page.getByText(/512\.000 Byte/)).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'PDF-Text prüfen · large.pdf' }),
    ).toHaveCount(0);
    const preview = page.getByRole('button', {
      name: 'PDF-Text prüfen · scan.pdf',
    });
    await preview.press('Enter');
    await expect(page.getByText('Seite 1 · OCR')).toBeVisible();
    await expect(page.getByText('Invoice 4815')).toBeVisible();
    await expect(page.getByText('Seite 2 · OCR')).toBeVisible();
    await expect(page.getByText(label)).toBeVisible();
    await expect(page.getByText(/Mit dem Original vergleichen/)).toBeVisible();
    await page
      .getByRole('button', { name: 'Vorschau schließen · scan.pdf' })
      .click();
    await grant('Tabelle lesen');
    await preview.click();
    await expect(page.getByText(/Vorschau nicht verfügbar/)).toBeVisible();
    expect(statuses).toEqual([200, 403]);
    await expect(page.getByText(label)).toHaveCount(0);
    await open();
    await expect(preview).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(unexpected).toEqual([]);
    console.log(
      'P04 History → signed SQLite API → two OCR pages, oversized file ' +
        large.length +
        ' bytes, stale preview 403, refreshed control absent.',
    );
  } finally {
    await browser.close();
  }
} finally {
  globalThis.fetch = originalFetch;
  await app.close();
}
