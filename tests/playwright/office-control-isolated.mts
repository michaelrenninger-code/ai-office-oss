import { proof } from './office-visual-proof.js';
import { chooseTransferValue } from './transfer-select.js';
// pnpm exec tsx tests/playwright/office-control-isolated.mts
// Exercise OfficeControl and its query lifecycle with a synthetic HTTP transport.
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, expect } from '@playwright/test';

const modules: Record<string, string> = {
  'control-demo': `
import '/client/styles.css';
import '/client/pages/settings/office-reference.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,useLocation} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {OfficeControl} from '/client/pages/settings/office-control.tsx';
function Surface(){
 const location=useLocation();
 if(location.pathname==='/ablaeufe')return h('h1',null,'Ablauf-Ziel');
 return h(OfficeControl);
}
createRoot(document.querySelector('main')).render(h(BrowserRouter,null,h(QueryClientProvider,{client:new QueryClient()},h(Surface))));
`,
  'control-translation':
    "export const useTranslation=()=>({i18n:{language:'de'}})",
  '../../routing/route-context.js': `
export const useRouteAccess=()=>({loading:false,denied:new Set()});
export const useRouteTree=()=>[];
`,
  '../../routing/route-navigation.js': `
export const matchRouteTree=(routes,path)=>path==='/ablaeufe'?[{route:{name:'office-flows'}}]:undefined;
export const routeKey=()=>undefined;
`,
  '../../components/crm/api.js': "export * from '#components/crm/api'",
  './office-draft.js': "export const kinds=['automation','workflow','chat']",
  '#components/crm/api': `
import {useQuery} from '@tanstack/react-query';
import {createContext} from 'react';
export const CrmReadAccess=createContext(undefined);
export async function request(path,method='GET',body,key,signal){
 const r=await fetch('/'+path,{method,signal,body:JSON.stringify(body)});
 if(!r.ok)throw Error('denied');
 return r.json();
}
export const useCrmApi=()=>request;
export const useCrmQuery=(path,enabled)=>useQuery({queryKey:[path],enabled,retry:false,queryFn:async()=> (await request(path)).data});
`,
  '#components/crm/profile-desk': `
import {request} from '#components/crm/api';
import {useEffect,useState} from 'react';
let accessScope='synthetic-control';
export function useProfileDesk(){
 const [scope,setScope]=useState(accessScope);
 useEffect(()=>{
   const change=()=>{
     accessScope+='-changed';
     setScope(accessScope);
   };
   window.addEventListener('control-test-access-scope',change);
   return ()=>window.removeEventListener('control-test-access-scope',change);
 },[]);
 return {stamp:{scope},client:{catalog:()=>request('catalog')},refetch:async()=>({data:{scope},isSuccess:true})};
}
`,
};
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'control-isolated',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          id === '@nocobase/i18n/client' &&
          importer?.includes('/client/pages/settings/')
        )
          return '\0control-translation';
        if (Object.hasOwn(modules, id)) return '\0' + id;
      },
      load(id) {
        if (id.startsWith('\0')) return modules[id.slice(1)];
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'control-demo',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const definition = {
  profileId: 'p',
  profileName: 'Privatprofil',
  name: 'Belegprüfung',
  kind: 'workflow',
  instructions: 'Auftrag 8',
  start: 'Manuell',
  event: 'Eingang',
  agent: 'Prüfer',
  agentSlot: 'Fachzuordnung',
  sourceSettings: { fileSource: 'Quelle 8', conditions: ['Prüfbedingung'] },
  ruleIds: ['Regel 8'],
  steps: [
    {
      instruction: 'Prüfschritt',
      agent: 'Fachrolle',
      yes: 'Weiter',
      no: 'Ende',
      stop: 'Stopp',
      action: 'Lesen',
    },
  ],
  goals: ['Prüfliste'],
  mapping: [{ source: 'Betrag', table: 'Rechnung', field: 'Summe' }],
  outputSettings: { payload: ['Pflichtbeleg'], review: 'Einzeln' },
};
const latest = { flowId: 'f', revision: 8, definition, launchBlocked: true };
const directory = ['p', 'stale'].map((profileId) => ({
  profileId,
  name: profileId === 'p' ? 'Privatprofil' : 'Altprofil',
  bound: true,
  private: true,
  kind: 1,
  revision: 6,
}));
const profile = {
  id: 'p',
  revision: 6,
  scope: 's',
  subtitle: 'Private Ablage',
  icon: 'sales',
  color: 'copper',
  labels: [
    {
      id: 'private-field',
      name: 'Fristen',
      active: true,
      kind: 'field',
      related: ['related'],
      icon: 'sales',
      color: 'copper',
    },
    {
      id: 'related',
      name: 'Dokumente',
      kind: 'area',
      active: false,
      related: [],
      icon: 'sales',
      color: 'copper',
    },
  ],
  accounts: ['a'],
  companies: ['c', 'hidden'],
  contacts: ['k'],
  tasks: ['t'],
  domains: ['example.test'],
  excluded: ['aus.test'],
};
const catalog = {
  templateLinks: {
    p: {
      sourceId: 'template',
      sourceRevision: 2,
      labelMap: { old: 'private-field', removed: 'related' },
      base: [
        { id: 'old', name: 'Frist beim Kopieren', kind: 'field' },
        { id: 'removed', name: 'Ausgeblendete Quelle', kind: 'area' },
      ],
    },
  },
  profiles: [
    {
      ...profile,
      id: 'template',
      name: 'Muster Nord',
      revision: 4,
      labels: [
        { id: 'old', name: 'Heute andere Frist', kind: 'field', related: [] },
      ],
    },
    profile,
    { ...profile, id: 'stale', revision: 5, subtitle: 'Veraltet' },
  ],
  scopes: [{ id: 's', name: 'Mandat Nord' }],
  accounts: [{ id: 'a', name: 'Postfach' }],
  companies: [
    { id: 'c', scope: 's', name: 'Firma' },
    { id: 'hidden', scope: 'other', name: 'Fremdfirma' },
  ],
  contacts: [{ id: 'k', scope: 's', name: 'Kontakt' }],
  tasks: [{ id: 't', name: 'Aufgabe' }],
};
const history = [
  latest,
  {
    ...latest,
    revision: 7,
    active: true,
    launchBlocked: false,
    definition: { ...definition, instructions: 'Auftrag 7' },
  },
  {
    ...latest,
    definition: { ...definition, profileId: 'stale' },
    flowId: 'alt',
  },
];
const kinds = ['Vertrieb', 'Kanzleisuche', 'Wartung', 'Eigener Zweck'];
const scenarios = kinds.flatMap((purpose, kind) =>
  [false, true].map((isPrivate) => {
    const profileId = 'profile-' + kind + '-' + isPrivate;
    const revision = 10 + kind;
    const name = 'Mandat ' + profileId;
    const bound = kind !== 3;
    directory.push({
      profileId,
      name,
      revision,
      kind,
      private: isPrivate,
      bound,
    });
    catalog.profiles.push({
      ...profile,
      id: profileId,
      revision,
      subtitle: 'Aufgabe ' + profileId,
    });
    const flows = ['automation', 'workflow', 'chat'].map((type, index) => ({
      flowId: profileId + '-' + type,
      revision: 21 + index,
      launchBlocked: false,
      definition: {
        ...definition,
        profileId,
        profileName: name,
        kind: type,
        name: type + ' ' + profileId,
        instructions: 'Auftrag ' + type + ' ' + profileId,
        ...(type === 'automation'
          ? { agent: '', agentSlot: '', steps: [] }
          : {}),
      },
    }));
    history.push(...flows);
    return { profileId, revision, purpose, isPrivate, bound, flows };
  }),
);
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  const widths =
    process.env.OFFICE_CONTROL_MOBILE_ONLY === '1'
      ? [320, 390]
      : [1280, 320, 390, 1440];
  for (const width of widths) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(4500);
    const faults: string[] = [],
      posts: unknown[] = [];
    page.on('pageerror', (e) => faults.push(e.message));
    let role = 'reader';
    let profilePresent = true;
    let profileRevision = 6;
    let release!: () => void;
    const gate = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    let pending = gate();
    await page.route('**/*', async (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        path = url.pathname;
      if (url.origin === 'http://localhost') {
        if (req.method() === 'GET') {
          if (path === '/')
            return r.fulfill({
              contentType: 'text/html',
              body: '<!doctype html><html lang="de"><main style="height:100dvh"></main></html>',
            });
          if (path === '/catalog') {
            await pending;
            return role === 'denied'
              ? r.fulfill({ status: 403 })
              : r.fulfill({
                  json: {
                    ...catalog,
                    profiles: catalog.profiles.flatMap((entry) =>
                      entry.id !== 'p'
                        ? [entry]
                        : profilePresent
                          ? [{ ...entry, revision: profileRevision }]
                          : [],
                    ),
                  },
                });
          }
          if (path === '/systemSettings/officeDirectory')
            return r.fulfill({
              json: {
                data: directory.flatMap((entry) =>
                  entry.profileId !== 'p'
                    ? [entry]
                    : profilePresent
                      ? [{ ...entry, revision: profileRevision }]
                      : [],
                ),
              },
            });
          if (path === '/systemSettings/officeFlows')
            return r.fulfill({ json: { data: history } });
        }
        if (
          req.method() === 'POST' &&
          path === '/systemSettings/officeFlows/proposal/develop'
        ) {
          const body = req.postDataJSON();
          posts.push(body);
          await pending;
          if (role === 'revoked') return r.fulfill({ status: 409 });
          const blocked = role === 'reader';
          const projection = {
            revision: body.expectedRevision,
            launch: 'inactive',
            modelBinding: 'notRequired',
            limitations: ['confirmation'],
            sources: [],
            agents: [],
          };
          return r.fulfill({
            json: {
              data: {
                version: 1,
                status: role === 'unexpected' ? 'deferred' : 'catalog',
                context: 'opaque',
                control: {
                  profileRevision:
                    role === 'mismatch' ? 4 : body.controlProfileRevision,
                  saved: projection,
                  ...(body.flowId === 'f' && {
                    active: {
                      ...projection,
                      revision: role === 'absent' ? 3 : 7,
                      launch: blocked ? 'blocked' : 'active',
                      limitations: blocked ? ['sourceAccess'] : [],
                    },
                  }),
                },
                configured: [
                  'Profilversion ' + body.controlProfileRevision,
                  'Entwurfsversion ' + body.expectedRevision,
                ],
                effective: [blocked ? 'Nur lesen' : 'Vorschlag möglich'],
                options: [
                  {
                    type: 'goal',
                    id: 'g',
                    label: 'Ziel',
                    purpose: 'Ergebniskanal',
                    source: 'Profilrechte',
                    requires: 'Bestätigung',
                    blocked: blocked ? 'Recht fehlt' : null,
                    operations: blocked ? [] : ['propose', 'review'],
                  },
                ],
              },
            },
          });
        }
      }
      faults.push(req.method() + ' ' + path);
      return r.abort();
    });
    const main = page.locator('[data-office-control]');
    const select = page.getByRole('combobox').first(),
      buttons = page.locator(
        '[data-flow-control] [data-office-cluster=control]',
      );
    const panel = page.locator(
      '[data-flow-control] [data-slot=collapsible-content]',
    );
    for (role of [
      'reader',
      'editor',
      'revoked',
      'unexpected',
      'mismatch',
      'absent',
      'denied',
    ]) {
      const count = posts.length;
      profilePresent = true;
      profileRevision = 6;
      pending = gate();
      await page.goto('http://localhost/?' + role);
      for (const file of output.output) {
        if (file.type === 'asset' && file.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(file.source) });
        if (file.type === 'chunk')
          await page.addScriptTag({ content: file.code, type: 'module' });
      }
      await page.getByRole('status').waitFor();
      const header = page.locator('header');
      const before = await header.boundingBox();
      release();
      if (role === 'denied') {
        await page.getByRole('alert').waitFor();
        await expect(select).toHaveCount(0);
        expect(posts).toHaveLength(count);
        expect(await header.boundingBox()).toEqual(before);
        continue;
      }
      await chooseTransferValue(select, 'p');
      const details = main.locator('section dl');
      for (const label of [
        'Private Ablage',
        'Mandat Nord',
        'Fristen',
        'Postfach',
        'Firma',
        'Kontakt',
        'Aufgabe',
        'example.test',
        'aus.test',
      ])
        await expect(details.filter({ hasText: label }).first()).toBeAttached();
      await expect(main).not.toContainText('Fremdfirma');
      const profileDetails = main.getByRole('button', {
        name: 'Profildetails',
      });
      if (width < 500) await profileDetails.tap();
      else await profileDetails.press('Enter');
      await expect(
        main.getByText('Aktueller Vorlagenname · Muster Nord'),
      ).toBeVisible();
      await expect(
        main.getByText('Vorlagenfassung bei Übernahme · V2'),
      ).toBeVisible();
      await expect(main.getByText('Frist beim Kopieren')).toBeVisible();
      await proof(page, 'SET', role + '-Profil');
      await expect(main).not.toContainText('Ausgeblendete Quelle');
      await expect(main).not.toContainText('private-field');
      await profileDetails.press('Space');
      await expect(profileDetails).toBeFocused();
      await expect(buttons.first()).toContainText(/V8.*Start gesperrt/);
      await expect(buttons.last()).toContainText(/V7.*Aktiv/);
      await buttons.last().press('Enter');
      await expect(panel).toContainText('Auftrag 7');
      await expect(panel).not.toContainText('Auftrag 8');
      await buttons.last().press('Enter');
      await expect(panel).toHaveCount(0);
      expect(posts).toHaveLength(count);
      pending = gate();
      const current = buttons.first();
      await current.scrollIntoViewIfNeeded();
      const anchor = await current.boundingBox();
      if (width < 500) await current.tap();
      else await current.click();
      await panel.getByRole('status').waitFor();
      const during = await current.boundingBox();
      release();
      if (['revoked', 'unexpected', 'mismatch', 'absent'].includes(role)) {
        await panel.getByRole('alert').waitFor();
        await expect(panel).not.toContainText('Profilrechte');
      } else {
        for (const label of [
          'Auftrag 8',
          'Manuell',
          'Eingang',
          'Prüfer',
          'Fachzuordnung',
          'Rechte für Entwurfsvorschläge',
          'Quelle 8',
          'Prüfbedingung',
          'Regel 8',
          'Prüfschritt',
          'Fachrolle',
          'Weiter',
          'Ende',
          'Stopp',
          'Lesen',
          'Prüfliste',
          'Betrag',
          'Rechnung',
          'Summe',
          'Pflichtbeleg',
          'Einzeln',
          'Profilversion 6',
          'Entwurfsversion 8',
          'Ergebniskanal',
          'Profilrechte',
          'Bestätigung',
          role === 'reader' ? 'Recht fehlt' : 'propose · review',
          role === 'reader' ? 'Nur lesen' : 'Vorschlag möglich',
        ])
          await expect(panel).toContainText(label);
        await expect(panel).not.toContainText(
          role === 'reader' ? 'propose' : 'Recht fehlt',
        );
      }
      const comparison = panel.locator('[data-revision-comparison]');
      const inset = await panel.evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        const fields = node.querySelector('dl')!.getBoundingClientRect();
        return Math.min(fields.left - bounds.left, bounds.right - fields.right);
      });
      expect(inset).toBeGreaterThanOrEqual(11);
      await proof(page, 'SET', role + '-Rechte');
      if (role === 'editor' || role === 'reader') {
        await expect(comparison).toContainText(
          'Abweichende Felder · V8 / V7 · 1',
        );
        await expect(comparison).toContainText('Auftrag 7');
        await expect(comparison).toContainText('Auftrag 8');
        await expect(panel).toContainText('Freigegebene Fassung · V7');
        if (role === 'reader')
          await expect(panel).toContainText('Start gesperrt');
      } else await expect(comparison).toHaveCount(0);
      expect(posts.slice(count)).toEqual([
        {
          flowId: 'f',
          expectedRevision: 8,
          definition,
          controlProfileRevision: 6,
        },
      ]);
      const after = await current.boundingBox();
      const overflow = await main.evaluate(
        (el) => el.scrollWidth - el.clientWidth,
      );
      console.log(
        JSON.stringify({ width, role, anchor, during, after, overflow }),
      );
      expect(overflow).toBeLessThanOrEqual(1);
      for (const box of [during, after])
        for (const key of ['x', 'y', 'width', 'height'] as const)
          expect(Math.abs(box![key] - anchor![key])).toBeLessThanOrEqual(1);
      await expect(
        panel.locator('input,textarea,[contenteditable=true]'),
      ).toHaveCount(0);
      await current.press('Escape');
      await expect(current).toHaveAttribute('aria-expanded', 'false');
      await expect(current).toBeFocused();
      await page.getByRole('searchbox').fill('Fachrolle');
      await expect(buttons).toHaveCount(2);
      const kind = page.getByRole('combobox', { name: 'Art' });
      const priority = page.getByRole('combobox', { name: 'Priorität' });
      const revealFilters = async () => {
        if (width < 640 && !(await priority.isVisible()))
          await main.locator('button[aria-controls$="-filters"]').click();
      };
      await revealFilters();
      await chooseTransferValue(priority, 'review');
      await expect(buttons).toHaveCount(1);
      await expect(buttons.first()).toContainText('V8');
      await revealFilters();
      await chooseTransferValue(kind, 'chat');
      await expect(buttons).toHaveCount(0);
      await main
        .getByRole('button', { name: 'Filter zurücksetzen' })
        .press('Enter');
      await expect(main.getByRole('searchbox')).toHaveValue('');
      await expect(main.getByRole('searchbox')).toBeFocused();
      await revealFilters();
      await expect(priority).toHaveAttribute('data-value', '');
      await expect(select).toHaveAttribute('data-value', 'p');
      await expect(buttons).toHaveCount(2);
      await chooseTransferValue(select, 'stale');
      await page.getByRole('alert').waitFor();
      await expect(main).not.toContainText('Veraltet');
      await buttons.first().click();
      await expect(panel).toContainText('Auftrag 8');
      await expect(panel.getByRole('status')).toHaveCount(0);
      await expect(panel).not.toContainText('Profilrechte');
      await chooseTransferValue(select, '');
      await expect(buttons).toHaveCount(0);
      const runMatrix = role === 'reader' || role === 'editor';
      if (runMatrix) {
        for (const {
          profileId,
          revision,
          purpose,
          isPrivate,
          bound,
          flows,
        } of scenarios) {
          await chooseTransferValue(select, profileId);
          const card = main.locator('section').first();
          await expect(card).toContainText(purpose);
          await expect(card).toContainText('V' + revision);
          expect((await card.innerText()).includes('Privater Zweck')).toBe(
            isPrivate,
          );
          await expect(card.locator(':scope > p + dl')).toHaveCount(
            bound ? 1 : 0,
          );
          if (bound) await expect(card).toContainText('Aufgabe ' + profileId);
          for (const flow of flows) {
            await revealFilters();
            await chooseTransferValue(kind, flow.definition.kind);
            await expect(buttons).toHaveCount(1);
            await buttons.press('Enter');
            await expect(panel).toContainText(flow.definition.instructions);
            await expect(panel).toContainText('Profilversion ' + revision);
            await expect(panel).toContainText(
              'Entwurfsversion ' + flow.revision,
            );
            await expect(panel).toContainText(
              role === 'reader' ? 'Recht fehlt' : 'propose · review',
            );
            await expect(panel).not.toContainText(
              role === 'reader' ? 'propose' : 'Recht fehlt',
            );
            await expect(
              panel.locator('dt').filter({ hasText: /^Fachagent$/ }),
            ).toHaveCount(flow.definition.kind === 'automation' ? 0 : 1);
            expect(
              await main.evaluate((el) => el.scrollWidth - el.clientWidth),
            ).toBeLessThanOrEqual(1);
          }
        }
        expect(posts.slice(count + 1)).toEqual(
          scenarios.flatMap((s) =>
            s.flows.map((f) => ({
              flowId: f.flowId,
              expectedRevision: f.revision,
              definition: f.definition,
              controlProfileRevision: s.revision,
            })),
          ),
        );
        await chooseTransferValue(select, '');
      }
      let accessRechecks = 0;
      if (role === 'editor') {
        await chooseTransferValue(select, 'p');
        await expect(page.getByRole('searchbox')).toHaveValue('');
        await page.getByRole('searchbox').fill('Fachrolle');
        await revealFilters();
        await chooseTransferValue(priority, 'review');
        await buttons.first().press('Enter');
        await expect(panel).toContainText('Vorschlag möglich');
        const beforeReturn = posts.length;
        const exact = panel.getByRole('link', {
          name: /Gespeicherte Fassung öffnen/,
        });
        await exact.press('Enter');
        await expect(page).toHaveURL(
          'http://localhost/ablaeufe?profile=p&profileRevision=6&flow=f&revision=8',
        );
        await expect(
          page.getByRole('heading', { name: 'Ablauf-Ziel' }),
        ).toBeVisible();
        expect(
          await page.evaluate(() => JSON.stringify(window.history.state)),
        ).not.toContain('Fachrolle');
        await page.goBack();
        await expect(exact).toBeFocused();
        await expect(
          main.locator('[data-control-return=priority-filter]'),
        ).toHaveAttribute('data-value', 'review');
        await expect(exact).toBeFocused();
        await expect(panel).toContainText('Vorschlag möglich');
        expect(posts).toHaveLength(beforeReturn + 1);
        accessRechecks += 2;
        pending = gate();
        await page.evaluate(() =>
          window.dispatchEvent(
            new CustomEvent('office-r14-access-change', {
              detail: 'unrelated',
            }),
          ),
        );
        await expect(panel).toContainText('Vorschlag möglich');
        await page.evaluate(() =>
          window.dispatchEvent(
            new CustomEvent('office-r14-access-change', { detail: 'p' }),
          ),
        );
        await expect(main.getByRole('status')).toBeVisible();
        await expect(main).not.toContainText('Privatprofil');
        await expect(panel).toHaveCount(0);
        role = 'revoked';
        release();
        await expect(panel.getByRole('alert')).toBeVisible();
        await proof(page, 'SET', role + '-Fehler');
        await expect(page.getByRole('searchbox')).toHaveValue('Fachrolle');
        await expect(select).toHaveAttribute('data-value', 'p');
        await expect(exact).toBeFocused();
        accessRechecks++;
        role = 'editor';
        pending = gate();
        await page.evaluate(() =>
          window.dispatchEvent(new Event('control-test-access-scope')),
        );
        await expect(page.getByRole('status')).toBeVisible();
        await expect(select).toHaveCount(0);
        await expect(panel).toHaveCount(0);
        release();
        await expect(select).toHaveAttribute('data-value', '');
        await expect(page.getByRole('searchbox')).toHaveCount(0);
        await expect(buttons).toHaveCount(0);
        await chooseTransferValue(select, 'p');
        await expect(page.getByRole('searchbox')).toHaveValue('');
        await page.getByRole('searchbox').fill('Fachrolle');
        const profileFlows = main.locator(
          '[data-control-return=profile-flows]',
        );
        await profileFlows.press('Enter');
        await expect(page).toHaveURL(
          'http://localhost/ablaeufe?profile=p&profileRevision=6',
        );
        await expect(
          page.getByRole('heading', { name: 'Ablauf-Ziel' }),
        ).toBeVisible();
        profileRevision = 7;
        await page.goBack();
        await expect(select).toHaveAttribute('data-value', '');
        await expect(select).toBeFocused();
        await expect(page.getByRole('searchbox')).toHaveCount(0);
        await expect(profileFlows).toHaveCount(0);
        await chooseTransferValue(select, 'p');
        await expect(profileFlows).toHaveAttribute(
          'href',
          '/ablaeufe?profile=p&profileRevision=7',
        );
        await revealFilters();
        await priority.click();
        await expect(page.getByRole('listbox')).toBeVisible();
        await proof(page, 'SET', role + '-Auswahl');
        profilePresent = false;
        await page.evaluate(() =>
          window.dispatchEvent(
            new CustomEvent('office-r14-access-change', { detail: 'p' }),
          ),
        );
        await expect(select).toHaveAttribute('data-value', '');
        await expect(profileFlows).toHaveCount(0);
        await expect(page.getByRole('listbox')).toHaveCount(0);
        await expect(main).not.toContainText('Privatprofil');
      }
      await page.getByRole('link').click();
      await expect(page).toHaveURL('http://localhost/');
      expect(posts).toHaveLength(
        count + 1 + (runMatrix ? scenarios.length * 3 : 0) + accessRechecks,
      );
      expect(await header.boundingBox()).toEqual(before);
    }
    expect(faults).toEqual([]);
    await page.close();
  }
} finally {
  await browser.close();
}
