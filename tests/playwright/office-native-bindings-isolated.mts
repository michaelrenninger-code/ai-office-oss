// NODE_ENV=production pnpm exec tsx tests/playwright/office-native-bindings-isolated.mts
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import {
  data,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
const bundle = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [tailwind()],
  define: { 'process.env.NODE_ENV': '"production"' },
  esbuild: { jsx: 'automatic' },
  build: {
    target: 'esnext',
    write: false,
    rollupOptions: {
      input: 'tests/playwright/office-native-bindings-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(bundle) || !('output' in bundle))
  throw Error('Missing fixture');
const browser = await chromium.launch();
const app = await startEditorTestApp();
const original = globalThis.fetch;
globalThis.fetch = async () => {
  throw Error('offline');
};
try {
  const session = await editorSession(app);
  const profileName = 'Synthetische Bibliothek';
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: profileName,
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  const q = app.database.query();
  const row = await q
    .selectFrom('officeProfileData')
    .select(['model', 'revision'])
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  const rule = {
    id: randomUUID(),
    kind: 'currency',
    key: 'Angebot',
    value: 'EUR',
    source: 'Fiktive Freigabe',
    scope: 'general',
    customerId: '',
    priority: 1,
    approved: true,
    until: '',
  };
  const rules = [
    rule,
    {
      ...rule,
      id: randomUUID(),
      key: 'Verdeckt',
      scope: 'customer',
      customerId: 'example',
    },
  ];
  await q
    .updateTable('officeProfileData')
    .set({
      revision: Number(row.revision) + 1,
      model: JSON.stringify({ ...JSON.parse(String(row.model)), rules }),
    })
    .where('profileId', '=', profileId)
    .where('ownerId', '=', session.user.id)
    .execute();
  for (const width of [1280, 390]) {
    const flowId = randomUUID();
    const page = await browser.newPage({
      viewport: { width, height: 760 },
      hasTouch: width === 390,
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(7500);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const url = 'http://127.0.0.1/native';
    await page.route('**/*', (route) => {
      if (route.request().url() === url)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>',
        });
      errors.push('Unexpected request');
      return route.abort();
    });
    const stored = async () =>
      flowVersion
        .array()
        .parse(await data(await session.fetch(flows)))
        .filter((v) => v.flowId === flowId);
    await page.exposeFunction(
      'saveNative',
      async (definition: unknown, expectedRevision: number) => {
        expect(
          await data(await mutate(session, flows + '/audit', definition)),
        ).toEqual([]);
        return flowVersion.parse(
          await data(
            await mutate(session, flows, {
              flowId,
              definition,
              expectedRevision,
            }),
          ),
        );
      },
    );
    const open = async () => {
      const latest = (await stored())[0];
      const initial = {
        definition: latest?.definition ?? {
          name: 'Probe',
          profileName,
          profileId,
          kind: 'automation',
          goals: ['O1'],
          mapping: [],
          start: 'manual',
          event: '',
          instructions: 'Nur lesen',
        },
        revision: latest?.revision ?? 0,
        rules,
      };
      await page.goto(url);
      await page.evaluate((value) => {
        Object.assign(window, { nativeCase: value });
      }, initial);
      for (const item of bundle.output)
        if (item.type === 'asset' && item.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(item.source) });
      for (const item of bundle.output)
        if (item.type === 'chunk')
          await page.addScriptTag({ content: item.code, type: 'module' });
      await expect(page.getByText(/Verdeckt/)).toHaveCount(0);
    };
    const press = async (name: string) => {
      const target = page.getByRole('button', { name, exact: true });
      await target.scrollIntoViewIfNeeded();
      if (width === 390) await target.tap();
      else await target.click();
    };
    const confirm = async (revision: number) => {
      await press('Save V' + revision);
      await expect(
        page.getByRole('button', { name: 'Save V' + (revision + 1) }),
      ).toBeVisible();
    };
    try {
      await open();
      const selected = page.getByRole('checkbox', { name: /Angebot/ });
      if (width === 390) await selected.tap();
      else await selected.click();
      await press('Quelle hinzufügen');
      await page.getByLabel('Name der Quelle').fill('Akte');
      const input = page.getByLabel('Text der Quelle');
      if (width === 390) await input.tap();
      else await input.focus();
      await expect(input).toBeFocused();
      await input.fill('Synthetische Fassung eins');
      await press('Text übernehmen');
      await confirm(1);
      await open();
      await expect(selected).toBeChecked();
      await press('Ersetzen');
      await input.fill('Verwerfen');
      await press('Schließen');
      await press('Verwerfen');
      await press('Ersetzen');
      await expect(input).toHaveValue('Synthetische Fassung eins');
      await input.fill('Synthetische Fassung zwei');
      await press('Text übernehmen');
      await confirm(2);
      await open();
      await press('Zugriff entziehen');
      await confirm(3);
      await open();
      await expect(page.getByRole('button', { name: 'Ersetzen' })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole('button', { name: 'Lesen erlauben' }),
      ).toBeVisible();
      const versions = await stored();
      expect(versions).toHaveLength(3);
      expect(
        versions.every(
          (v) =>
            !v.active &&
            v.definition.ruleStamp &&
            v.definition.ruleIds?.[0] === rule.id,
        ),
      ).toBe(true);
      const sources = versions.map((v) => v.definition.recipe?.sources?.[0]);
      expect(sources.map((s) => s?.version)).toEqual([2, 2, 1]);
      expect(new Set(sources.map((s) => s?.id)).size).toBe(1);
      expect(sources[0]?.read).toBe(false);
      expect(sources[2]?.text).toBe('Synthetische Fassung eins');
      expect(errors).toEqual([]);
      console.log(
        'PASS native rules, source dialog, correction, revoke and three inactive revisions at ' +
          width,
      );
    } catch (e) {
      console.error(
        errors,
        (await page.locator('body').innerText()).slice(-450),
      );
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  globalThis.fetch = original;
  await app.close();
  await browser.close();
}
