// pnpm exec tsx tests/playwright/c-profile-amendment-isolated.mts
import { chromium, expect as check } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import type { Profile } from '../../client/c-contract.js';

const assets = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'profile-amendment-locale',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          importer?.includes('/client/') &&
          ['#components/crm/api', '@nocobase/i18n/client'].includes(id)
        )
          return '\0profile-amendment-locale';
      },
      load(id) {
        if (id === '\0profile-amendment-locale')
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
      input: 'tests/playwright/c-profile-amendment-fixture.tsx',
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
const origin = 'http://profile-amendment.test/';
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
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
        body: '<!doctype html><html lang="de"><body><div id="root"></div></body></html>',
      });
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin);
  for (const asset of assets.output)
    if (asset.type === 'asset' && asset.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(asset.source) });
  for (const asset of assets.output)
    if (asset.type === 'chunk')
      await page.addScriptTag({ content: asset.code, type: 'module' });

  const button = (name: string | RegExp) => page.getByRole('button', { name });
  const planner = page.getByRole('region', {
    name: 'Bestehendes Profil ändern',
  });
  const goal = planner.getByLabel('Änderungswunsch für dieses Profil');
  const confirm = planner.getByRole('button', {
    name: 'Änderung bestätigen und speichern',
    exact: true,
  });
  const original = 'Synthetische Auftragsprüfung';
  const revised = 'Lieferrückstände prüfen';
  const request =
    'Benenne das bestehende Profil für die Prüfung offener Teilmengen um.';
  type Audit = {
    plans: { id: string; revision: number; goal: string; operation: string }[];
    attempts: {
      proof: string;
      operation: string;
      revision: number;
      status: number;
    }[];
    writes: Profile[];
    violations: string[];
  };
  async function snapshot() {
    const { audit, stored } = await page.evaluate(() => ({
      ...document.body.dataset,
    }));
    return {
      audit: JSON.parse(audit!) as Audit,
      stored: JSON.parse(stored!) as Profile,
    };
  }
  async function open(name: string) {
    const tile = button(new RegExp(name));
    const logo = tile.getByRole('img');
    await expect(logo).toHaveAttribute('data-logo-id', 'a'.repeat(64));
    await expect
      .poll(() =>
        logo.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBe(2);
    await tile.click();
    await expect(page.getByLabel(/^Profilname/)).toHaveValue(name);
    await button(/^Mit Agent gestalten$/).click();
    await expect(goal).toBeVisible();
  }
  async function propose() {
    await goal.fill(request);
    await planner
      .getByRole('button', { name: 'Änderung vorschlagen', exact: true })
      .click();
    await expect(
      planner.getByText('Welche Bezeichnung passt zur Auftragsprüfung?'),
    ).toBeVisible();
    await expect(
      planner.getByText('Zwei Formulierungen passen zu deinem Wunsch.'),
    ).toBeVisible();
    await expect(confirm).toBeHidden();
  }
  async function returnToGallery() {
    await page
      .locator('header')
      .getByRole('button', { name: 'Abbrechen', exact: true })
      .click();
    const discard = button(/^Entwurf verwerfen$/);
    if (await discard.isVisible()) await discard.click();
    await expect(button(new RegExp(original))).toBeVisible();
  }

  await open(original);
  const initial = (await snapshot()).stored;
  await propose();
  await expect(
    planner.getByText('Teillieferungen bleiben bis zur Restmenge offen.'),
  ).toBeVisible();
  await planner
    .getByRole('button', { name: /^Restmengen prüfen.*Empfohlen/ })
    .click();
  await expect(confirm).toBeVisible();
  await planner
    .getByRole('button', { name: 'Antwort korrigieren', exact: true })
    .click();
  await expect(confirm).toBeHidden();
  await planner.getByRole('button', { name: revised, exact: true }).click();
  expect((await snapshot()).audit.plans).toHaveLength(1);
  expect((await snapshot()).audit.attempts).toEqual([]);
  await planner.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(confirm).toBeHidden();
  expect((await snapshot()).stored).toEqual(initial);
  expect((await snapshot()).audit.attempts).toEqual([]);

  for (const status of [409, 403]) {
    await propose();
    await planner.getByRole('button', { name: revised, exact: true }).click();
    await page.evaluate((status) => {
      document.body.dataset.rejectSave = String(status);
    }, status);
    await confirm.click();
    await expect(page.getByRole('alert')).toContainText(
      'Freigabe oder Profilversion geändert. Öffne das Profil erneut.',
    );
    await expect(confirm).toBeHidden();
    await expect(planner.getByRole('alert')).toBeFocused();
    await expect(goal).toBeDisabled();
    const state = await snapshot();
    expect(state.audit.attempts.at(-1)?.status).toBe(status);
    expect(state.audit.writes).toEqual([]);
    expect(state.stored).toEqual({ ...initial, revision: 8 });
    await returnToGallery();
    await open(original);
  }

  await page.evaluate(() => delete document.body.dataset.rejectSave);
  await propose();
  await planner.getByRole('button', { name: revised, exact: true }).click();
  await confirm.click();
  await expect(button(new RegExp(revised))).toBeVisible();
  const { audit, stored } = await snapshot();
  expect(stored).toEqual({ ...initial, name: revised, revision: 9 });
  expect(audit.writes).toEqual([stored]);
  expect(
    audit.attempts.map(({ status, revision }) => [status, revision]),
  ).toEqual([
    [409, 7],
    [403, 8],
    [200, 8],
  ]);
  expect(
    audit.plans.map(({ goal, id, revision }) => [goal, id, revision]),
  ).toEqual([7, 7, 8, 8].map((revision) => [request, initial.id, revision]));
  expect(audit.attempts.map(({ proof }) => proof)).toEqual(
    audit.plans.slice(1).map(({ operation }) => operation + '-1'),
  );
  expect(new Set(audit.attempts.map(({ operation }) => operation)).size).toBe(
    3,
  );
  expect(audit.violations).toEqual([]);
  await expect(button(new RegExp(original))).toHaveCount(0);
  await open(revised);
  await expect(confirm).toBeHidden();
  expect((await snapshot()).audit.writes).toHaveLength(1);
  await page.setViewportSize({ width: 320, height: 800 });
  const requestSchema = async () => {
    await goal.fill('Typwechsel Text zu Ganzzahl im Prüffeld');
    await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
    await expect(planner.getByText('Text → Ganzzahl')).toBeVisible();
    await expect(
      planner.getByText(/Betroffene Datensätze.*9\.632/u),
    ).toBeVisible();
    await expect(confirm).toBeVisible();
    const overflow = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      elements: [...document.querySelectorAll('body *')]
        .filter((element) => element.getBoundingClientRect().right > 321)
        .slice(0, 12)
        .map((element) => [element.tagName, element.getAttribute('class')]),
    }));
    expect(overflow).toEqual({ width: 320, elements: [] });
  };
  await requestSchema();
  await planner.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(goal).toBeFocused();
  expect((await snapshot()).audit.writes).toHaveLength(1);

  await requestSchema();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  expect((await snapshot()).stored).toEqual({ ...stored, revision: 10 });
  await open(revised);
  await expect(confirm).toBeHidden();
  expect((await snapshot()).audit.writes).toHaveLength(2);
  await goal.fill(
    'Beziehungswechsel zum neuen Lager mit bestätigter Zuordnung',
  );
  await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
  await expect(planner.getByText('Altes Lager → Neues Lager')).toBeVisible();
  const mapping = planner.getByRole('button', {
    name: 'Zuordnung der Datensätze',
  });
  await expect(mapping).toHaveAttribute('aria-expanded', 'true');
  await expect(planner.getByText('Fach Nord → Fach Süd')).toBeVisible();
  await mapping.focus();
  await mapping.press('Enter');
  await expect(planner.getByText('Fach Nord → Fach Süd')).toBeHidden();
  await expect(mapping).toBeFocused();
  await mapping.press('Space');
  await expect(planner.getByText('Fach Nord → Fach Süd')).toBeVisible();
  await confirm.click();
  await expect(button(new RegExp(revised))).toBeVisible();
  expect((await snapshot()).stored).toEqual({ ...stored, revision: 11 });
  await open(revised);
  await goal.fill('Neues Feld Gezählte Packstücke im Lager anlegen');
  await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
  await expect(planner.getByText('Neues Feld Auswahlliste')).toBeVisible();
  await expect(
    planner.getByText(/Das Feld ist zunächst schreibgeschützt/u),
  ).toBeVisible();
  await expect(
    planner.getByText('Inspection grade', { exact: true }),
  ).toBeVisible();
  const options = planner.getByRole('button', { name: 'Felddetails' });
  await expect(options).toHaveAttribute('aria-expanded', 'false');
  await options.focus();
  await options.press('Enter');
  await expect(options).toHaveAttribute('aria-expanded', 'true');
  await expect(
    planner
      .getByRole('listitem')
      .filter({ hasText: 'Messprüfung' })
      .getByText('Vorgabe', { exact: true }),
  ).toBeVisible();

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.click();
  await expect(button(new RegExp(revised))).toBeVisible();
  const added = (await snapshot()).stored;
  expect(added.revision).toBe(12);
  expect(added.labels.slice(0, -1)).toEqual(stored.labels);
  expect(added.labels.at(-1)).toMatchObject({
    active: true,
    kind: 'field',
    related: [stored.labels[1].id],
  });
  await open(revised);
  await goal.fill('Feldvorgabe auf Sichtprüfung ändern');
  await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
  await expect(planner.getByText('Messprüfung → Sichtprüfung')).toBeVisible();
  await expect(
    planner.getByText('Qualitätsprüfung → Sichtprüfung Lager'),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  expect((await snapshot()).stored).toEqual({ ...added, revision: 13 });
  await open(revised);
  await goal.fill('Vorherige Feldvorgabe wiederherstellen');
  await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
  await expect(
    planner.getByText('Vorherige Feldeinstellungen wiederherstellen'),
  ).toBeVisible();
  await expect(planner.getByText('Sichtprüfung → Messprüfung')).toBeVisible();
  await expect(
    planner.getByText('Sichtprüfung Lager → Qualitätsprüfung'),
  ).toBeVisible();
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  expect((await snapshot()).stored).toEqual({ ...added, revision: 14 });
  await open(revised);
  await goal.fill('Anzeigealias auf Menge geprüft ändern');
  await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
  await expect(
    planner.getByText(/Anzeigealias.*→ Menge geprüft/u),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  expect((await snapshot()).stored).toEqual({ ...added, revision: 15 });
  for (const [action, label, active, isTable] of [
    ['Feld archivieren', 'Erhaltene Werte', false, false],
    ['Datenbereich archivieren', 'Erhaltene Datensätze', false, true],
    ['Datenbereich reaktivieren', 'Erhaltene Datensätze', true, true],
    ['Feld reaktivieren', 'Erhaltene Werte', true, false],
  ] as const) {
    await open(revised);
    const before = (await snapshot()).stored;
    await goal.fill(action + ' im bestehenden Profil');
    await planner.getByRole('button', { name: 'Änderung vorschlagen' }).click();
    await expect(planner.getByText(action, { exact: true })).toBeVisible();
    await expect(
      planner.getByText(label + ' 932', { exact: true }),
    ).toBeVisible();
    if (isTable)
      await expect(
        planner.getByText('Sichtbare archivierte Felder 1'),
      ).toBeVisible();
    if (!isTable && active)
      await expect(planner.getByText('Lesen und schreiben')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    await confirm.press('Enter');
    await expect(button(new RegExp(revised))).toBeVisible();
    const after = (await snapshot()).stored;
    const target = isTable ? before.labels[1].id : before.labels.at(-1)!.id;
    expect(after).toEqual({
      ...before,
      revision: before.revision + 1,
      labels: before.labels.map((label) =>
        label.id === target ? { ...label, active } : label,
      ),
    });
  }

  const batchSubmit = planner.getByRole('button', {
    name: 'Änderung vorschlagen',
  });
  const latest = (await snapshot()).stored;
  await open(revised);
  await goal.fill('Feldsatz für das bestehende Profil anlegen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText(
      'PrüfprotokollangabemitlangemOriginalnamen 12 · Ganzzahl',
    ),
  ).toBeVisible();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const withBatch = (await snapshot()).stored;
  expect(withBatch.revision).toBe(latest.revision + 1);
  expect(withBatch.labels.slice(latest.labels.length)).toHaveLength(12);
  await open(revised);
  await goal.fill('Feldsatz gemeinsam zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText('Letzte gemeinsame Feldanlage zurücknehmen'),
  ).toBeVisible();
  await expect(
    planner.getByText('PrüfprotokollangabemitlangemOriginalnamen 12', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    planner.getByText('Erhaltene Werte 932', { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const archivedBatch = (await snapshot()).stored;
  expect(archivedBatch.revision).toBe(withBatch.revision + 1);
  expect(archivedBatch.labels.slice(latest.labels.length)).toEqual(
    withBatch.labels
      .slice(latest.labels.length)
      .map((field) => ({ ...field, active: false })),
  );
  await open(revised);
  await goal.fill('Feldsatz gemeinsam zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(confirm).toBeHidden();
  expect((await snapshot()).stored).toEqual(archivedBatch);

  await goal.fill('Feldsatz tabellenübergreifend anlegen');
  await batchSubmit.press('Enter');
  const secondArea = archivedBatch.labels[2];
  const lastField = 'PrüfprotokollangabemitlangemOriginalnamen 12';
  const lastEntry = planner
    .getByRole('listitem')
    .filter({
      has: page.getByText(lastField + ' · Ganzzahl', { exact: true }),
    })
    .last();
  await expect(
    lastEntry.getByText(secondArea.name, { exact: true }),
  ).toBeVisible();
  await expect(confirm).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const across = (await snapshot()).stored;
  expect(across.revision).toBe(archivedBatch.revision + 1);
  expect(across.labels.at(-2)?.related).toEqual([archivedBatch.labels[1].id]);
  expect(across.labels.at(-1)?.related).toEqual([secondArea.id]);
  await open(revised);
  await goal.fill('Feldsatz tabellenübergreifend zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText(secondArea.name + ' / ' + lastField, { exact: true }),
  ).toBeVisible();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const afterAcross = (await snapshot()).stored;
  expect(afterAcross.revision).toBe(across.revision + 1);
  expect(afterAcross.labels.slice(-12)).toEqual(
    across.labels.slice(-12).map((field) => ({ ...field, active: false })),
  );

  await open(revised);
  await goal.fill('Tabellenanlage mit zwölf Feldern vorschlagen');
  await batchSubmit.press('Enter');
  const tableName = 'WareneingangsprüfungmitlangemOriginalnamen';
  const lastTableField = 'FeldmitlangemPrüfprotokollnamen 12';
  await expect(
    planner.getByText(tableName, { exact: true }).first(),
  ).toBeVisible();
  await expect(
    planner.getByText('Rückverknüpfungen in bestehenden Tabellen'),
  ).toBeVisible();
  await expect(
    planner.getByText('RückverknüpfungmitlangemOriginalnamen · Beziehung'),
  ).toBeVisible();
  await expect(
    planner.getByText(lastTableField + ' · Ganzzahl', { exact: true }),
  ).toBeVisible();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const withNewTable = (await snapshot()).stored;
  expect(withNewTable.revision).toBe(afterAcross.revision + 1);
  const newLabels = withNewTable.labels.slice(afterAcross.labels.length);
  expect(newLabels).toHaveLength(14);
  expect(newLabels[0]).toMatchObject({ kind: 'area', name: tableName });
  expect(
    newLabels
      .slice(1, -1)
      .every((field) => field.related[0] === newLabels[0].id),
  ).toBe(true);
  expect(newLabels.at(-1)?.related).toEqual([afterAcross.labels[1].id]);
  await open(revised);
  await goal.fill('Tabellenanlage mit zwölf Feldern zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText('Tabellenanlage zurücknehmen', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText(lastTableField, { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText('Erhaltene Datensätze 932', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText('Erhaltene Beziehungswerte 7', { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const archivedTable = (await snapshot()).stored;
  expect(archivedTable.revision).toBe(withNewTable.revision + 1);
  expect(archivedTable.labels.slice(-14)).toEqual(
    newLabels.map((label) => ({ ...label, active: false })),
  );
  await open(revised);
  await goal.fill('Tabellenanlage mit zwölf Feldern zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(confirm).toBeHidden();
  expect((await snapshot()).stored).toEqual(archivedTable);

  await goal.fill('Feldeinstellungssatz gemeinsam vorschlagen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText('Ursprungsanzeige A → Arbeitsanzeige A', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText(
      secondArea.name + ' / FeldmitlangemArbeitsoriginalnamen B',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(planner.getByText('2 → 3', { exact: true })).toBeVisible();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const settingsBatch = (await snapshot()).stored;
  expect(settingsBatch).toEqual({
    ...archivedTable,
    revision: archivedTable.revision + 1,
  });
  await open(revised);
  await goal.fill('Feldeinstellungssatz gemeinsam zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText('Letzte gemeinsame Feldeinstellungen zurücknehmen', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    planner.getByText('Arbeitsanzeige A → Ursprungsanzeige A', { exact: true }),
  ).toBeVisible();
  await expect(planner.getByText('3 → 2', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  expect((await snapshot()).stored).toEqual({
    ...settingsBatch,
    revision: settingsBatch.revision + 1,
  });
  await open(revised);
  await goal.fill('Feldeinstellungssatz gemeinsam zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(confirm).toBeHidden();

  const beforeMixed = (await snapshot()).stored;
  await goal.fill('Gemischte Feldanlage mit zwölf Feldern vorschlagen');
  await batchSubmit.press('Enter');
  await expect(planner.getByText('Neue Felder', { exact: true })).toBeVisible();
  await expect(
    planner.getByText('Geänderte Feldeinstellungen', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText(
      'PrüfprotokollmitbesonderslangemOriginalnamen 12 · Text',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    planner.getByText('Original appointment → Review appointment', {
      exact: true,
    }),
  ).toBeVisible();
  await confirm.focus();
  await expect(confirm).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const afterMixed = (await snapshot()).stored;
  expect(afterMixed.revision).toBe(beforeMixed.revision + 1);
  expect(afterMixed.labels.slice(0, -12)).toEqual(beforeMixed.labels);
  expect(afterMixed.labels.slice(-12).every(({ active }) => active)).toBe(true);
  await open(revised);
  await goal.fill('Gemischte Feldanlage mit zwölf Feldern zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(
    planner.getByText('Felder zur Archivierung', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText('Erhaltene Werte 7', { exact: true }),
  ).toBeVisible();
  await expect(
    planner.getByText('Review appointment → Original appointment', {
      exact: true,
    }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await confirm.press('Enter');
  await expect(button(new RegExp(revised))).toBeVisible();
  const undoneMixed = (await snapshot()).stored;
  expect(undoneMixed.revision).toBe(afterMixed.revision + 1);
  expect(undoneMixed.labels.slice(0, -12)).toEqual(beforeMixed.labels);
  expect(undoneMixed.labels.slice(-12)).toEqual(
    afterMixed.labels.slice(-12).map((label) => ({ ...label, active: false })),
  );
  await open(revised);
  await goal.fill('Gemischte Feldanlage mit zwölf Feldern zurücknehmen');
  await batchSubmit.press('Enter');
  await expect(confirm).toBeHidden();
  expect((await snapshot()).stored).toEqual(undoneMixed);

  expect((await snapshot()).audit.violations).toEqual([]);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  console.log(
    'Profile amendment: correction, cancellation, conflict, revocation, type, relation, single-table and cross-table and mixed field batches, option, restore, alias and lifecycle previews at 320px, save and reopen passed',
  );
} finally {
  await browser.close();
}
