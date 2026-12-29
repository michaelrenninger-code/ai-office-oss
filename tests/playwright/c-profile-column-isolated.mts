import { chooseTransferOption } from './transfer-select.js';
// pnpm exec tsx tests/playwright/c-profile-column-isolated.mts
import { chromium, expect as check } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import {
  editorSession,
  mutate,
  startEditorTestApp,
  data,
} from './office-editor-lifecycle-api.js';
import { provisionSyntheticSeller } from '../logic/acquisition-owner.js';
import { profileModel } from '../../server/providers/crm/office-profile.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import { z } from 'zod';

const assets = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'profile-column-locale',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          importer?.includes('/client/') &&
          ['#components/crm/api', '@nocobase/i18n/client'].includes(id)
        )
          return '\0profile-column-locale';
      },
      load(id) {
        if (id === '\0profile-column-locale')
          return `export const useTranslation = () => ({ i18n: { language: 'de' } });
export const useCrmText = () => ({ language: 'de-DE' });
export const useLocale = () => ({ locale: 'de-DE' });`;
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    rollupOptions: {
      input: 'tests/playwright/c-profile-column-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(assets) || !('output' in assets))
  throw Error('Expected the bundled profile editor');

const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const expect = check.configure({ timeout: 10000 });
const origin = 'http://profile-column.test/';

const app = await startEditorTestApp();
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async () => {
  throw Error('No external requests');
};
try {
  const session = await editorSession(app);
  await provisionSyntheticSeller(session);
  const scope = 'a'.repeat(64);
  const q = app.database.query();
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'plan-test',
      label: 'Synthetische Sammlung',
      ownerId: session.user.id,
      programIndustries: '[]',
    })
    .execute();
  for (const width of [1280, 390]) {
    const name = 'Sammlung ' + width;
    let saved: string | undefined;
    let before: string | undefined;
    const page = await browser.newPage({
      viewport: { width, height: 840 },
      hasTouch: width === 390,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(10000);
    const requests: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      if (
        route.request().isNavigationRequest() &&
        route.request().url() === origin
      )
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div></body></html>',
        });
      requests.push(route.request().url());
      return route.abort();
    });

    await page.exposeFunction('columnReview', async (body: unknown) => {
      const input = z
        .object({
          action: z.enum([
            'reviewProfilePlan',
            'catalog',
            'recheckProfilePlan',
            'save',
          ]),
        })
        .parse(body);
      const result = await data(
        await mutate(session, '/workspace/profileDesk', body),
      );
      if (input.action === 'save') {
        expect(saved).toBeUndefined();
        saved = z
          .object({ id: z.uuid(), draft: z.literal(true) })
          .parse(result).id;
      }
      if (input.action === 'reviewProfilePlan') {
        before = z
          .object({
            choices: z.array(
              z.object({
                review: z.object({
                  columns: z.array(
                    z.object({
                      settings: z.object({
                        items: z.array(z.object({ id: z.uuid() })).optional(),
                      }),
                    }),
                  ),
                }),
              }),
            ),
          })
          .parse(result).choices[0].review.columns[1].settings.items?.[1].id;
      }
      return result;
    });
    await page.goto(origin);

    for (const asset of assets.output)
      if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
        await page.addStyleTag({ content: String(asset.source) });
    for (const asset of assets.output)
      if (asset.type === 'chunk')
        await page.addScriptTag({ content: asset.code, type: 'module' });

    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const press = async (name: string) => {
      const target = button(name);
      await target.scrollIntoViewIfNeeded();
      if (width === 390) await target.tap();
      else await target.click();
    };
    try {
      await press('Mit Agent gestalten');
      await chooseTransferOption(
        page.getByRole('combobox', { name: /^Mandat/u }).first(),
        `Synthetische Sammlung · ${scope.slice(0, 8)}`,
      );
      const input = page.getByLabel('Was soll das neue Profil abbilden?');
      if (width === 390) await input.tap();
      else await input.focus();
      await expect(input).toBeFocused();
      await input.fill(name);
      await press('Profil mit KI entwerfen');
      await press('Entwurf Schritt für Schritt bearbeiten');
      const next = 'Bereich prüfen und weiter';
      await press(next);
      await chooseTransferOption(
        page.getByRole('combobox', { name: /Bestand → Gewicht/u }),
        'Dezimalzahl',
      );
      await press('Felddetails · Phase');
      const option = page.getByLabel('Optionsname 2');
      if (width === 390) await option.tap();
      else await option.focus();
      await expect(option).toBeFocused();
      await option.fill('Freigegeben');
      await page
        .getByRole('checkbox', { name: 'Vorgabe · Freigegeben' })
        .click();
      await press('Rückgängig');
      await expect(
        page.getByRole('checkbox', { name: 'Vorgabe · Freigegeben' }),
      ).not.toBeChecked();
      await press('Rückgängig');
      await expect(option).toHaveValue('Geprüft');
      await press('Rückgängig');
      await expect(
        page.getByRole('combobox', { name: /Bestand → Gewicht/u }),
      ).toHaveAttribute('data-value', 'Ganzzahl');
      await press('Wiederherstellen');
      await press('Wiederherstellen');
      await press('Wiederherstellen');
      await expect(
        page.getByRole('checkbox', { name: 'Vorgabe · Freigegeben' }),
      ).toBeChecked();
      await press('Felddetails · Phase');
      await press(next);
      await press('Zurück');
      await press('Felddetails · Phase');
      await expect(option).toHaveValue('Freigegeben');
      await expect(
        page.getByRole('checkbox', { name: 'Vorgabe · Freigegeben' }),
      ).toBeChecked();
      await press(next);
      await press(next);
      await press(next);
      expect(saved).toBeUndefined();
      await press('Geprüften Profilentwurf speichern');
      await expect.poll(() => saved).toBeTruthy();
      const row = await q
        .selectFrom('officeProfileData')
        .select('model')
        .where('profileId', '=', saved!)
        .executeTakeFirstOrThrow();
      const fields = profileModel.parse(jsonValue(row.model)).tables[0].fields;
      expect(fields[0]).toMatchObject({
        name: 'Gewicht',
        type: 'Dezimalzahl',
        options: {
          fieldEN: 'Weight',
          measure: { original: 'kg', display: 't', precision: 3 },
        },
      });
      expect(before).toBeTruthy();
      expect(fields[1].options?.selection?.initialIds).toEqual([before]);
      expect(fields[1].options?.initial).toBe('Freigegeben');
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
      console.log(
        'Profile column review, correction, stable defaults, inactive save and readback passed at',
        width,
      );
    } catch (e) {
      console.error(
        (await page.locator('body').innerText()).slice(-990),
        errors,
        requests,
      );
      throw e;
    }
    await page.close();
  }
} finally {
  globalThis.fetch = fetchOriginal;
  await browser.close();
  await app.close();
}
