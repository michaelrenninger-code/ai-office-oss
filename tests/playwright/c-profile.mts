import { chooseTransferOption } from './transfer-select.js';
import {
  checkReassignment,
  checkGroupReassignment,
} from './office-reassignment.js';
import { checkPrivateLifecycle } from './office-private-lifecycle.js';
import { checkDrag, checkChoice } from './office-profile-interactions.js';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'vite';
import { chromium, expect, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'profile-fixture',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          id === './SettingsProfiles.js' &&
          (importer?.endsWith('/profile-preview/index.tsx') ||
            importer?.endsWith('/profile-preview/ProfileEditor.tsx'))
        )
          return '\0no-settings';
        if (
          id === '#components/crm/profile-desk' &&
          importer?.endsWith('/flow-profile-choice.tsx')
        )
          return '\0context';
        if (
          importer?.includes('/client/pages/') &&
          ['#components/crm/api', '@nocobase/i18n/client'].includes(id)
        )
          return '\0desk';
      },
      load(id) {
        if (id === '\0no-settings')
          return 'export function SettingsProfiles(){return null} export function LocalProfile(){return null}';
        if (id === '\0context')
          return "import {api} from '/tests/playwright/c-profile-fixture.tsx';export const useProfileDesk=()=>({stamp:{scope:'one'},client:api})";
        if (id === '\0desk')
          return "export const useTranslation=()=>({i18n:{language:'de'}}),useLiveSessionUserId=()=>'fixture',useCrmText=()=>({language:'de-DE'}),useLocale=()=>({locale:'de-DE'})";
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    rollupOptions: {
      input: 'tests/playwright/c-profile-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output)) throw Error();
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const screenshotDir = process.env.C_VIEWS_DIR;
if (screenshotDir) await mkdir(screenshotDir, { recursive: true });
try {
  for (const width of (process.env.C_WIDTHS ?? '1366,1024,768,520,390,320')
    .split(',')
    .map(Number)) {
    const page = await browser.newPage({
      viewport: { width, height: width === 1024 ? 768 : 900 },
      hasTouch: width < 1024,
      reducedMotion: 'reduce',
    });
    const origin = 'http://profile-fixture.test/';
    await page.route('**/*', (route) => {
      if (
        route.request().isNavigationRequest() &&
        route.request().url().startsWith(origin)
      )
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html>',
        });
      return route.abort();
    });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
    page.setDefaultTimeout(3000);
    for (const view of (process.env.C_VIEWS ?? 'inbox,editor').split(',')) {
      if (process.env.C_SKIP?.split(',').includes(width + '-' + view)) continue;
      await page.goto(origin + view + '#' + view);
      await page.setContent(
        '<html lang="de" class="' +
          (width < 800 ? 'dark' : '') +
          '"><body><div id="root"></div></body></html>',
      );
      for (const asset of output.output)
        if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
          await page.addStyleTag({ content: String(asset.source) });
      for (const file of output.output)
        if (file.type === 'chunk')
          await page.addScriptTag({ content: file.code, type: 'module' });
      const fit = async () =>
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      const button = (name: RegExp) =>
        page.getByRole('button', { name }).first();
      try {
        if (view === 'archive-references') {
          const picker = page.getByRole('combobox', { name: 'Profil öffnen' });
          await picker.press('Enter');
          await page.getByRole('option', { name: /^Planung 0/ }).press('Enter');
          const search = page.getByRole('searchbox', {
            name: 'Verweise und Kopien durchsuchen',
          });
          await expect(search).toBeVisible();
          await expect(button(/Beleg 63 ·/)).toHaveCount(0);
          await button(/^Weitere Einträge anzeigen$/).press('Enter');
          await expect(button(/Beleg 20 ·/)).toBeFocused();
          await search.fill('Beleg 63');
          const opener = button(/Beleg 63 ·/);
          if (width < 800) await opener.tap();
          else await opener.press('Enter');
          await expect(
            page.getByText('Geprüftes Original share-63'),
          ).toBeVisible();
          await expect(
            page.getByText(/Original im Profil · Planung 1/),
          ).toBeVisible();
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'archive-' + width + '.png'),
            });
          await button(/^Freigabe widerrufen$/).press('Enter');
          await expect(button(/^Widerruf bestätigen$/)).toBeVisible();
          await opener.press('Enter');
          await expect(opener).toBeFocused();
          await opener.press('Enter');
          await expect(button(/^Freigabe widerrufen$/)).toBeVisible();
          await expect(search).toHaveValue('Beleg 63');
        } else if (view === 'source-pages') {
          const search = page.getByLabel('Freigegebene Profile suchen');
          await expect(page.getByText('1–6 von 43')).toBeVisible();
          await expect(
            page.locator('.desk-transfer-gallery .desk-tile'),
          ).toHaveCount(6);
          await fit();
          await button(/^Weitere Profile$/).press('End');
          await expect(button(/^Muster 43 /)).toBeFocused();
          await expect(page.getByText('43–43 von 43')).toBeVisible();
          await button(/^Muster 43 /).press('Enter');
          await search.fill('Privat');
          await expect(page.getByText(/Keine passenden Profile/)).toBeVisible();
          await expect(page.getByText('Privat ausgeblendet')).toHaveCount(0);
          const sourceChoice = page.getByRole('combobox', {
            name: 'Vorlage oder Quellprofil',
          });
          await expect(sourceChoice).toContainText('Muster 43');
          await search.fill('00000042');
          await expect(button(/^Muster 42 /)).toBeVisible();
          await search.fill('Nord');
          await button(/^Weitere Profile$/).press('PageDown');
          await expect(button(/^Muster 7 /)).toBeFocused();
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'sources-' + width + '.png'),
            });
          await chooseTransferOption(
            page.getByRole('combobox', { name: 'Arbeitsbereich' }),
            'Nord',
          );
          await button(/^Weiter$/).click();
          await button(/^Zurück$/).press('Enter');
          await expect(search).toHaveValue('Nord');
          await expect(page.getByText('7–12 von 43')).toBeVisible();
          await expect(sourceChoice).toContainText('Muster 43');
          await fit();
        } else if (view === 'guard') {
          await button(/Planung 0/).click();
          await button(/^Datenquellen$/).click();
          await button(/^Vorherigen Ersatzentwurf prüfen$/).press('Enter');
          await button(/^Vorschau$/).press('Enter');
          await expect(button(/^Profil speichern$/)).toBeDisabled();
          await button(/^Zurück zu den Ersatzverbindungen$/).press('Enter');
          await expect(
            page.getByRole('combobox', { name: 'Fassung' }),
          ).toBeVisible();
          await fit();
          await button(/^Abbrechen$/).click();
          await button(/^Weiter bearbeiten$/).press('Enter');
          await button(/^Auswahl verwerfen$/).click();
          await button(/^Vorschau$/).press('Enter');
          await expect(button(/^Profil speichern$/)).toBeEnabled();
          await expect(
            button(/^Zurück zu den Ersatzverbindungen$/),
          ).toHaveCount(0);
        } else if (view === 'in-use') {
          await button(/Planung 0/).click();
          await expect(
            page.getByText(/Diese Kopie wird noch verwendet/),
          ).toBeVisible();
          await expect(button(/^Kopie zurücknehmen$/)).toHaveCount(0);
          await expect(button(/^Vorherige Fassung prüfen$/)).toBeVisible();
          await fit();
        } else if (view === 'logo-history') {
          await button(/Planung 0/).click();
          await button(/^Vorherige Fassung prüfen$/).press('Enter');
          await expect(
            page.getByText(/Das gelöschte Logo bleibt entfernt/),
          ).toBeVisible();
          const confirm = button(/^Fassung übernehmen$/);
          await expect(confirm).toBeDisabled();
          await button(/^Älter$/).press('Enter');
          await expect(confirm).toBeEnabled();
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'logo-history-' + width + '.png'),
            });
          await confirm.press('Enter');
          await expect(page.locator('body')).toHaveAttribute(
            'data-saved',
            /Bisheriger Name/,
          );
        } else if (view === 'links') {
          await button(/Planung 0/).click();
          await button(/^Vorherige Fassung prüfen$/).press('Enter');
          const input = page.getByLabel(/^Fassungsnummer/);
          await input.fill('2');
          await input.press('Enter');
          const changes = button(/^Wechsel der Vorlagenbindung/);
          await expect(changes).toContainText('31');
          await expect(button(/^Einzelne Änderung/)).toHaveCount(0);
          await changes.press('Enter');
          const query = page.getByRole('searchbox', {
            name: /Wechsel der Vorlagenbindung/,
          });
          await query.fill('3 → 2 ·');
          await expect(page.getByText(/^Stand 3 → 2 ·/)).toBeVisible();
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'links-' + width + '.png'),
            });
          await query.press('Escape');
          await expect(changes).toBeFocused();
          await button(/^Rückgängig$/).press('Enter');
          await button(/^Wiederherstellen$/).press('Enter');
          await button(/^Fassung und Vorlagenstatus übernehmen$/).press(
            'Enter',
          );
          await expect(page.locator('body')).toHaveAttribute(
            'data-saved',
            /Version 2/,
          );
        } else if (view === 'receipt') {
          await button(/Planung 0/).click();
          await button(/^Vorherige Fassung prüfen$/).press('Enter');
          await button(/^Älter$/).press('Enter');
          await button(/^Einzelne Änderung prüfen/).press('Enter');
          const confirm = button(/^Nur diese Änderung zurücknehmen$/);
          await confirm.press('Enter');
          await expect(page.getByRole('alert')).toContainText(
            'Speichern fehlgeschlagen',
          );
          await expect(page.getByText('Unexpected')).toHaveCount(0);
          await confirm.press('Enter');
          await expect(page.locator('body')).toHaveAttribute(
            'data-saved',
            /Später ergänzt/,
          );
          await expect(page.locator('body')).toHaveAttribute(
            'data-writes',
            '1',
          );
        } else if (view === 'relations') {
          await button(/Planung 0/).click();
          await button(/^Vorherige Fassung prüfen$/).press('Enter');
          await button(/^Älter$/).press('Enter');
          await button(/^Einzelne Änderung prüfen/).press('Enter');
          await expect(
            page.getByText('1 · Vertrieb → 2 · Kunde'),
          ).toBeVisible();
          const labels = button(/^Entwurf · Arten und Bezeichnungen/);
          const count = labels.getByText('84', { exact: true });
          expect(
            await count.evaluate(
              (el) =>
                el.getClientRects().length === 1 &&
                el.clientHeight <=
                  parseFloat(getComputedStyle(el).lineHeight) + 1,
            ),
          ).toBe(true);
          await labels.press('Enter');
          await expect(page.getByText(/1 · Vertrieb .*Marine/)).toBeVisible();
          await labels.press('Enter');
          const relations = button(/^Neue Beziehungen/);
          await relations.press('Enter');
          const search = page.getByRole('searchbox', {
            name: /Neue Beziehungen/,
          });
          await search.fill('Betrieb 80');
          await expect(
            page.getByText(/1 · Vertrieb → 84 · Betrieb 80/),
          ).toBeVisible();
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'relations-' + width + '.png'),
            });
          await search.press('Escape');
          await expect(relations).toBeFocused();
          await button(/^Rückgängig$/).press('Enter');
          await expect(page.getByLabel(/^Profilname/)).toHaveValue(
            /^Planung 0/,
          );
        } else if (view === 'deep') {
          const start = button(/^Vorherigen Ersatzentwurf prüfen$/);
          await start.press('Enter');
          const version = page.getByRole('combobox', { name: 'Fassung' });
          await button(/^Ältere Fassungen$/).press('Enter');
          await expect(version).toContainText('Fassung 34');
          await expect(version).toBeFocused();
          await button(/^Neuere Fassungen$/).press('Enter');
          await expect(version).toContainText('Fassung 35');
          const input = page.getByLabel(/^Fassungsnummer/);
          await input.fill('45');
          await expect(button(/^Prüfen$/)).toBeDisabled();
          await input.fill('0');
          await input.press('Enter');
          await expect(version).toContainText('Ausgangszustand');
          await expect(button(/^Ältere Fassungen$/)).toHaveCount(0);
          await button(/^Auswahl verwerfen$/).press('Enter');
          await expect(start).toBeFocused();
          await start.press('Enter');
          await expect(version).toContainText('Fassung 44');
          await input.fill('1');
          await input.press('Enter');
          await expect(version).toContainText('Fassung 1');
          await page
            .getByRole('checkbox', { name: 'Bestellablage' })
            .press('Space');
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'deep-' + width + '.png'),
              fullPage: true,
            });
          await button(/^Ersatzentwurf speichern$/).press('Enter');
          await button(/^Berechtigungen neu prüfen$/).press('Enter');
          await expect(
            page.getByText('Deine Auswahl ist bereits gespeichert.'),
          ).toBeVisible();
          await expect(page.locator('body')).toHaveAttribute(
            'data-writes',
            '1',
          );
        } else if (view === 'connections') {
          await button(/^Vorherigen Ersatzentwurf prüfen$/).press('Enter');
          const version = page.getByRole('combobox', { name: 'Fassung' });
          await expect(version).toBeFocused();
          await chooseTransferOption(version, 'Fassung 2');
          await fit();
          await button(/^Auswahl verwerfen$/).press('Enter');
          await expect(version).toHaveCount(0);
          await expect(
            button(/^Vorherigen Ersatzentwurf prüfen$/),
          ).toBeFocused();
          await button(/^Vorherigen Ersatzentwurf prüfen$/).press('Enter');
          await chooseTransferOption(version, 'Fassung 2');
          const filing = page.getByRole('checkbox', {
            name: 'Bestellablage',
            exact: true,
          });
          const inbox = page.getByRole('checkbox', {
            name: 'Eingang',
            exact: true,
          });
          await filing.press('Space');
          await expect(filing).not.toBeChecked();
          await expect(page.getByText('Frühere Auswahl')).toHaveCount(2);
          await inbox.press('Space');
          await expect(button(/^Ersatzentwurf speichern$/)).toBeDisabled();
          await inbox.press('Space');
          await expect(inbox).toBeChecked();
          await expect(version).toHaveAttribute('aria-expanded', 'false');
          await expect(page.getByRole('listbox')).toHaveCount(0);
          await page.evaluate(async () => {
            await Promise.all(
              document
                .getAnimations()
                .filter((a) => a.effect?.getTiming().iterations !== Infinity)
                .map((a) => a.finished.catch(() => {})),
            );
          });
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'connections-' + width + '.png'),
              fullPage: true,
            });
          await button(/^Ersatzentwurf speichern$/).press('Enter');
          await button(/^Berechtigungen neu prüfen$/).press('Enter');
          await expect(
            page.getByText('Deine Auswahl ist bereits gespeichert.'),
          ).toBeVisible();
          await expect(page.locator('body')).toHaveAttribute(
            'data-writes',
            '1',
          );
          await fit();
        } else if (
          view === 'isolated' ||
          view === 'overlap' ||
          view === 'jump' ||
          view === 'refused' ||
          view === 'edited-copy' ||
          view === 'withdraw' ||
          view === 'recover' ||
          view === 'lost-history'
        ) {
          await button(/Planung 0/).click();
          const saved = page.locator('body');
          if (view === 'withdraw' || view === 'edited-copy') {
            await button(/^Kopie zurücknehmen$/).press('Enter');
            await expect(
              page.getByText(
                view === 'withdraw'
                  ? /Die Kopie wechselt/
                  : /Die aktuelle Kopie wird/,
              ),
            ).toBeVisible();
            await expect(button(/^Neuer$/)).toHaveCount(0);
            if (view === 'edited-copy') {
              await button(/^Rückgängig$/).press('Enter');
              await expect(button(/^Vorherige Fassung prüfen$/)).toBeVisible();
              await button(/^Wiederherstellen$/).press('Enter');
              await expect(
                page.getByText(/Die aktuelle Kopie wird/),
              ).toBeVisible();
              if (screenshotDir)
                await page.screenshot({
                  path: join(screenshotDir, 'copy-' + width + '.png'),
                });
            }
            await expect(
              page.getByRole('heading', { name: 'Status', exact: true }),
            ).toBeVisible();
            await expect(page.getByText('Keine Änderungen.')).toHaveCount(0);
            await fit();
            await button(/^Als Entwurf wiederherstellen$/).click();
            await expect(saved).toHaveAttribute('data-saved', /"draft":true/);
          } else {
            await button(/^Vorherige Fassung prüfen$/).press('Enter');
            const older = button(/^Älter$/);
            if (view === 'jump') {
              const lookup = page.getByLabel(/^Fassungsnummer/);
              await lookup.fill('190');
              await expect(button(/^Prüfen$/)).toBeDisabled();
              await lookup.fill('2');
              await lookup.press('Enter');
              await fit();
            } else await older.press('Enter');
            if (view === 'refused')
              await button(/^Fassung übernehmen$/).click();
            if (view === 'isolated' || view === 'overlap') {
              const single = button(/^Einzelne Änderung prüfen/);
              await single.press('Enter');
              if (view === 'overlap') {
                await expect(page.getByRole('alert')).toContainText(
                  'nicht einzeln',
                );
                await expect(button(/^Fassung übernehmen$/)).toHaveCount(0);
                expect(await saved.getAttribute('data-saved')).toBeNull();
              } else {
                await button(/^Gesamte Fassung prüfen$/).press('Enter');
                await single.press('Enter');
                await button(/^Rückgängig$/).press('Enter');
                await expect(page.getByLabel(/^Profilname/)).toHaveValue(
                  /^Planung 0/,
                );
                await button(/^Wiederherstellen$/).press('Enter');
                await expect(
                  page.getByText(/Spätere Änderungen bleiben/),
                ).toBeVisible();
                await fit();
                const reviewPanel = page
                  .getByText(/Spätere Änderungen bleiben/)
                  .locator('..')
                  .locator('..');
                expect(
                  await reviewPanel.evaluate((element) => {
                    const panel = element.getBoundingClientRect();
                    const card = element.parentElement!.getBoundingClientRect();
                    return panel.left >= card.left && panel.right <= card.right;
                  }),
                ).toBe(true);
                if (screenshotDir)
                  await page.screenshot({
                    path: join(screenshotDir, 'isolated-' + width + '.png'),
                  });
                await button(/^Nur diese Änderung zurücknehmen$/).press(
                  'Enter',
                );
                await expect(saved).toHaveAttribute(
                  'data-saved',
                  /Später ergänzt/,
                );
              }
            } else if (view === 'lost-history' || view === 'refused') {
              await expect(page.getByRole('alert')).toContainText(
                'nicht verfügbar',
              );
              await expect(page.getByText(/Planung aus Fassung/)).toHaveCount(
                0,
              );
              await expect(button(/^Wiederherstellen$/)).toHaveAttribute(
                'aria-disabled',
                'true',
              );
              expect(await saved.getAttribute('data-saved')).toBeNull();
            } else {
              await expect(
                page.getByText('Gewählte Fassung · 2'),
              ).toBeVisible();
              await older.press('Enter');
              await expect(
                page.getByText('Gewählte Fassung · 1'),
              ).toBeVisible();
              await expect(older).toBeDisabled();
              await expect(
                page.getByText(/Einträge bleiben inaktiv/),
              ).toBeVisible();
              await fit();
              if (screenshotDir)
                await page.screenshot({
                  path: join(screenshotDir, 'history-' + width + '.png'),
                });
              await button(/^Neuer$/).press('Enter');
              await expect(
                page.getByText('Gewählte Fassung · 2'),
              ).toBeVisible();
              await button(/^Rückgängig$/).press('Enter');
              await expect(page.getByLabel(/^Profilname/)).toHaveValue(
                /^Planung 0/,
              );
              await button(/^Wiederherstellen$/).press('Enter');
              await expect(
                page.getByText('Gewählte Fassung · 2'),
              ).toBeVisible();
              await button(/^Fassung übernehmen$/).click();
              await expect(saved).toHaveAttribute(
                'data-saved',
                /Planung aus Fassung 2/,
              );
            }
          }
        } else if (view === 'previous') {
          await button(/Planung 0/).click();
          const review = button(/^Vorherige Fassung prüfen$/);
          await review.press('Enter');
          const list = button(/^Entwurf.*43/);
          await list.press('Enter');
          const search = page.getByRole('searchbox', { name: /Entwurf/ });
          await search.fill('Firma 42');
          await expect(
            page.getByRole('listitem').getByText(/^Synthetische Firma 42/),
          ).toBeVisible();
          await fit();
          if (screenshotDir)
            await page.screenshot({
              path: join(screenshotDir, 'previous-' + width + '.png'),
            });
          await search.press('Escape');
          await expect(list).toBeFocused();
          await button(/^Rückgängig$/).press('Enter');
          await expect(page.getByLabel(/^Profilname/)).toHaveValue(
            /^Planung 0/,
          );
          expect(
            await page.locator('body').getAttribute('data-saved'),
          ).toBeNull();
          await button(/^Wiederherstellen$/).press('Enter');
          await expect(
            page.getByText(/Eigenständige Kopie von.*Beispielvorlage.*17/),
          ).toBeVisible();
          await expect(
            page.getByText(/Vorlagenstatus werden gemeinsam/),
          ).toBeVisible();
          await expect(button(/^Zurück$/)).toHaveCount(0);
          await button(/^Fassung übernehmen$/).click();
          await expect(page.locator('body')).toHaveAttribute(
            'data-saved',
            /Vorherige Planung/,
          );
        } else if (view === 'private-lifecycle')
          await checkPrivateLifecycle(page, width);
        else if (view === 'private') {
          const preset = button(/^Private Unterlagen/);
          await expect(preset.locator('.desk-tile')).toHaveAttribute(
            'data-tone',
            'umber',
          );
          if (width < 1024) await preset.tap();
          else await preset.press('Enter');
          await expect(page.getByLabel(/^Profilname/)).toHaveValue(
            'Private Unterlagen',
          );
          await chooseTransferOption(
            page.getByRole('combobox', { name: /^Mandat/ }),
            'Nord · north',
          );
          await button(/^Zum Formular$/).click();
          await button(/^Arten und Bezeichnungen/).click();
          await button(/^Bereiche$/).click();
          const household = button(/^Haushalt Aktiv$/);
          await expect(button(/^Vertrauliche Akte Aktiv$/)).toBeVisible();
          await household.press('Enter');
          await expect(button(/^Nach oben$/)).toBeDisabled();
          await button(/^Nach unten$/).press('Enter');
          await expect(button(/^Nach unten$/)).toBeDisabled();
          await expect(household).toHaveAttribute('aria-expanded', 'true');
          await button(/^Felder$/).click();
          await button(/^Frist Aktiv$/).click();
          await expect(
            page.getByRole('checkbox', { name: /Vertrauliche Akte/ }),
          ).toBeChecked();
          await button(/^Belegart Aktiv$/).click();
          await expect(
            page.getByRole('checkbox', { name: /Haushalt/ }),
          ).toBeChecked();
          await button(/^Gestaltung$/).click();
          await expect(page.getByLabel(/^Profilname/)).toHaveValue(
            'Private Unterlagen',
          );
          await expect(page.locator('.desk-tile .desk-mark svg')).toBeVisible();
        } else if (view === 'drag') await checkDrag(page, width);
        else if (view === 'choice') await checkChoice(page, width);
        else if (
          view === 'group-reassign' ||
          view === 'rule-reassign' ||
          view === 'share-reassign'
        )
          await checkGroupReassignment(
            page,
            width,
            screenshotDir,
            view === 'rule-reassign' || view === 'share-reassign',
            view === 'share-reassign',
          );
        else if (
          view === 'reassign' ||
          view === 'role-reassign' ||
          view === 'linked-reassign'
        )
          await checkReassignment(
            page,
            width,
            view !== 'reassign',
            screenshotDir,
            view === 'linked-reassign',
          );
        else if (view.endsWith('-inbox')) {
          await expect(button(/^Offen.*0/)).toBeVisible();
          await expect(
            page.getByText('Mail direkt aufs Profil ziehen'),
          ).toHaveCount(0);
          await expect(
            page.getByText('Abgleich unvollständig', { exact: true }),
          ).toHaveCount(view === 'partial-inbox' ? 1 : 0);
        } else if (view === 'inbox') {
          await expect(
            page.getByText('Mail direkt aufs Profil ziehen'),
          ).toBeVisible();
          await button(/Muster im Dezember/).click();
          await button(/^Weitere Optionen vor der Zuordnung$/).click();
          await button(/Planung 0/).waitFor();
          await fit();
          await button(/Planung 0/).click();
          await button(/Nur Mail zuordnen/).click();
          await button(/Zuordnung prüfen/).click();
          await button(/^Mail zuordnen$/).waitFor();
        } else if (view === 'create-logo') {
          await checkCreation(page, width, fit);
        } else {
          const tile = button(/Planung 0/);
          await tile.click();
          const subtitle = page.getByLabel('Kurzbeschreibung');
          await subtitle.fill('Synthetische Änderung');
          const undo = button(/^Rückgängig$/);
          const redo = button(/^Wiederherstellen$/);
          await undo.press('Enter');
          await expect(subtitle).toHaveValue('');
          await redo.press('Enter');
          await expect(subtitle).toHaveValue('Synthetische Änderung');
          if (screenshotDir)
            await page.screenshot({
              animations: 'disabled',
              path: join(screenshotDir, 'profile-undo-' + width + '.png'),
            });
          await button(/Arten und Bezeichnungen/).click();
          await button(/Einkauf Aktiv/).click();
          await button(/^Farbe wählen/).click();
          await button(/^Schiefer$/).focus();
          expect(
            await page.evaluate(
              () =>
                document.activeElement?.matches(':focus-visible') ||
                document.activeElement?.matches(':focus'),
            ),
          ).toBeTruthy();
          const cancel = button(/^Abbrechen$/);
          await cancel.press('Enter');
          const dialog = page.getByRole('alertdialog');
          const remain = dialog.getByRole('button', {
            name: 'Weiter bearbeiten',
          });
          await expect(remain).toBeFocused();
          if (screenshotDir)
            await page.screenshot({
              animations: 'disabled',
              path: join(screenshotDir, 'profile-discard-' + width + '.png'),
            });
          await remain.press('Escape');
          await expect(dialog).toBeHidden();
          await expect(cancel).toBeFocused();
          await cancel.press('Enter');
          await dialog
            .getByRole('button', { name: 'Entwurf verwerfen' })
            .press('Enter');
          await expect(tile).toBeFocused();
        }
        await fit();
        expect(errors).toEqual([]);
        console.log(width, view, 'ok');
      } catch (e) {
        console.log(
          width,
          view,
          errors,
          (await page.locator('body').innerText()).slice(0, 1600),
        );
        throw e;
      }
    }
    await page.close();
  }
} finally {
  await browser.close();
}

async function checkCreation(
  page: Page,
  width: number,
  fit: () => Promise<void>,
) {
  const button = (name: RegExp) => page.getByRole('button', { name }).first();
  const screenshot = (stage: string) =>
    screenshotDir &&
    page.screenshot({
      animations: 'disabled',
      path: join(screenshotDir, 'profile-' + stage + '-' + width + '.png'),
    });
  async function expectWholeNavigationWord() {
    const label = button(/^Arten und Bezeichnungen$/).locator('span');
    const lineCount = await label.evaluate((element) => {
      const text = element.firstChild!;
      const word = 'Bezeichnungen';
      const content = text.textContent!;
      const start = content.indexOf(word);
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, start + word.length);
      return range.getClientRects().length;
    });
    expect(lineCount).toBe(1);
  }
  const inputPng = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#874D38';
    context.fillRect(0, 0, 256, 128);
    context.fillStyle = '#F7E5CB';
    context.fillRect(75, 38, 106, 52);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await button(/^Profil anlegen$/).click();
  await button(/^Leer beginnen$/).click();
  await page.getByLabel(/^Profilname/).fill('Musterprofil manuell');
  await chooseTransferOption(
    page.getByRole('combobox', { name: /^Mandat/ }),
    'Nord · north',
  );
  await button(/^Vorschau$/).click();
  await button(/^Profil speichern$/).click();
  await expect(button(/^Musterprofil manuell/)).toBeVisible();
  await fit();

  await button(/^Profil anlegen$/).click();
  await button(/^Mit Agent gestalten$/).click();
  await expect(
    page.getByText('Wie soll dein Profil heißen und aussehen?'),
  ).toBeVisible();
  await page.getByLabel(/^Profilname/).fill('Musterprofil mit Logo');
  await chooseTransferOption(
    page.getByRole('combobox', { name: /^Mandat/ }),
    'Nord · north',
  );
  const picker = page.getByLabel('Kachellogo');
  await picker.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(picker).toBeFocused();
  await expect(page.locator('.profile-logo-pick')).toHaveCSS(
    'outline-style',
    'solid',
  );
  for (const [name, mimeType, buffer] of [
    ['wrong.svg', 'image/svg+xml', Buffer.from('<svg/>')],
    ['invalid.png', 'image/png', Buffer.from('invalid')],
    ['large.png', 'image/png', Buffer.alloc(2000001)],
  ] as const) {
    await picker.setInputFiles({ name, mimeType, buffer });
    await expect(page.getByRole('alert')).toContainText('gültige Bilddatei');
    await expect(page.locator('.desk-tile img')).toHaveCount(0);
  }
  await picker.setInputFiles({
    name: 'synthetisches-logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(inputPng, 'base64'),
  });
  const image = page.locator('.desk-tile img');
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute('alt', /Kachellogo/);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect
    .poll(() =>
      image.evaluate((img: HTMLImageElement) => [
        img.naturalWidth,
        img.naturalHeight,
      ]),
    )
    .toEqual([128, 64]);
  await fit();
  if (width === 390) await expectWholeNavigationWord();
  const next = button(/^Antwort übernehmen und weiter$/);
  await next.focus();
  await expect(next).toBeFocused();
  // Before theme preferences load, a missing CSS variable used to erase
  // the primary fill under the dark label on keyboard focus.
  if (width < 800) {
    await expect
      .poll(() =>
        next.evaluate((element) => {
          const style = getComputedStyle(element);
          const canvas = document.createElement('canvas').getContext('2d')!;
          if (!style.backgroundImage.includes('gradient')) return 0;
          const [fg, start, end] = [
            style.color,
            style.getPropertyValue('--ai-office-surface-assistant-action'),
            style.getPropertyValue('--ai-office-surface-assistant-hover'),
          ].map((color) => {
            canvas.clearRect(0, 0, 1, 1);
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
            if (a !== 255) return NaN;
            const linear = [r, g, b].map((v) =>
              v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4,
            );
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
          });
          return Math.min(
            ...[start, end].map(
              (bg) => (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
            ),
          );
        }),
      )
      .toBeGreaterThanOrEqual(4.5);
  }
  await screenshot('guide');
  await next.click();
  await expect(
    page.getByText('Welche Arten und Rollen brauchst du?'),
  ).toBeVisible();
  await button(/^Zum Formular$/).click();
  await button(/^Gestaltung$/).click();
  await expect(page.getByLabel(/^Profilname/)).toHaveValue(
    'Musterprofil mit Logo',
  );
  await button(/^Vorschau$/).click();
  if (width === 390) {
    await expectWholeNavigationWord();
    await screenshot('guide-nav-complete');
  }
  await button(/^Profil speichern$/).click();

  const card = button(/Musterprofil mit Logo/);
  await expect(card).toBeVisible();
  const saved = card.locator('img');
  await expect(saved).toHaveAttribute('data-logo-id', 'a'.repeat(64));
  const png = await saved.getAttribute('src');
  expect(png).toMatch(/^data:image\/png;base64,/);
  expect(await saved.evaluate((el) => getComputedStyle(el).objectFit)).toBe(
    'contain',
  );
  await page.evaluate(() =>
    Object.assign(document.documentElement.dataset, {
      aiOfficeColor: 'slate',
      aiOfficeForm: 'creative',
      theme: 'compact',
    }),
  );
  await expect(saved).toHaveAttribute('src', png!);
  await expect(saved).toHaveAttribute('data-logo-id', 'a'.repeat(64));
  await expect(button(/^Musterprofil manuell/).locator('img')).toHaveCount(0);
  if (width >= 1024) {
    const tile = card.locator('.desk-tile');
    const normal = await tile.evaluate(
      (value) => getComputedStyle(value).backgroundImage,
    );
    await card.locator('span').getByText('Bearbeiten', { exact: true }).hover();
    await expect
      .poll(() =>
        tile.evaluate((value) => getComputedStyle(value).backgroundImage),
      )
      .toContain('radial-gradient');
    expect(normal).toContain('linear-gradient');
    expect(normal).not.toContain('radial-gradient');
    await screenshot('gallery-hover');
  } else {
    await card.scrollIntoViewIfNeeded();
    await screenshot('gallery-touch');
  }
  await fit();
  await (width >= 1024 ? card.click() : card.tap());
  await expect(page.getByLabel(/^Profilname/)).toHaveValue(
    'Musterprofil mit Logo',
  );
  await button(/^Logo ausblenden$/).click();
  await button(/^Logo beim Speichern löschen$/).click();
  await expect(page.getByText(/Das Logo wird beim Speichern/)).toBeVisible();
  await fit();
  await button(/^Logo behalten$/).click();
  await expect(image).toHaveAttribute('src', png!);
  await button(/^Logo ausblenden$/).click();
  await expect(image).toHaveCount(0);
  await expect(page.locator('.desk-tile .desk-mark svg')).toBeVisible();
  await button(/^Logo wieder anzeigen$/).click();
  await expect(image).toHaveAttribute('src', png!);
  await expect(image).toHaveAttribute('data-logo-id', 'a'.repeat(64));
  await fit();
}
