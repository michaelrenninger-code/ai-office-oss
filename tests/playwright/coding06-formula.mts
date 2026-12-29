import { chooseTransferValue, openTransferSelect } from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import type { z } from 'zod';

import type { profileView } from '../../server/providers/crm/office-profile.js';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

type Profile = z.infer<typeof profileView> & {
  capacity?: { fields: { id: string; occupied: number; reserved: number }[] };
};
const endpoint = '/systemSettings/officeProfile';
const capture = process.env.OFFICE_K12_FORMULA_CAPTURE;
if (capture) await mkdir(capture, { recursive: true });
const field = (name: string, original: string, recordValue: string) => ({
  id: randomUUID(),
  name,
  type: 'Dezimalzahl',
  read: true,
  write: true,
  options: {
    fieldEN: '',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '',
    recordValue,
    visible: ['Leitung', 'Vertrieb'],
    legacy: false,
    measure: { version: 1, original, display: 't', precision: 3 },
  },
});
const delivery = field('Lieferung', 'kg', '399,9');
const extra = field('Nachtrag', 't', '0,6');
const table = {
  id: randomUUID(),
  name: 'Synthetische Mengen',
  kind: 'Eigene Tabelle',
  fields: [delivery, extra],
};
const priorFetch = globalThis.fetch;
let outbound = 0;
globalThis.fetch = async () => {
  outbound++;
  throw new Error('D09 Chromium fixture is offline');
};

let app: Awaited<ReturnType<typeof startEditorTestApp>> | undefined;
try {
  app = await startEditorTestApp();
  const application = app;
  const session = await editorSession(app);
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: 'Synthetisches Feldprofil',
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  const read = async () =>
    data<Profile>(await session.fetch(`${endpoint}?profileId=${profileId}`));
  await app.application.container
    .resolve(userPreferencesServiceToken)
    .set(session.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern, Preis, Anhänge',
    });
  const blank = await read();
  const tables = [...blank.model.tables, table];
  const seeded = await data<Profile>(
    await mutate(session, endpoint, {
      profileId,
      revision: blank.revision,
      change: { action: 'schema', tables },
    }),
  );
  expect(seeded.model.tables).toEqual(tables);
  const before = await read();
  expect(
    before.capacity?.fields.find(({ id }) => id === table.id),
  ).toMatchObject({ occupied: 2, reserved: 0 });

  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    const { unexpected } = await mountOffice(page, app, surface, session);
    const requests: {
      path: string;
      status: number;
      body: Record<string, unknown>;
    }[] = [];
    const api = `${surface.base}api`;
    await page.route(
      (url) =>
        url.origin === origin &&
        [api + endpoint, api + endpoint + '/probe'].includes(url.pathname),
      async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') return route.fallback();
        const headers = new Headers(await request.allHeaders());
        headers.set('Cookie', session.cookie);
        const url = new URL(request.url());
        const response = await application.fetch(
          new Request(url, {
            method: 'POST',
            headers,
            body: request.postData(),
          }),
        );
        requests.push({
          path: url.pathname.slice(api.length),
          status: response.status,
          body: request.postDataJSON(),
        });
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      },
    );

    const url =
      origin +
      surface.base +
      'settings?' +
      new URLSearchParams({ area: '6', topic: '1', profile: profileId });
    const card = page.locator('section.dataCard').filter({
      has: page.getByRole('heading', { name: table.name, exact: true }),
    });
    const column = (label: string) =>
      card.locator('[data-control-id="editColumn"]').filter({ hasText: label });
    const draft = page.locator('[data-table-draft]');
    const name = draft.getByRole('textbox', { name: 'Feldname', exact: true });

    const select = (label: string, value: string) =>
      chooseTransferValue(
        draft.getByRole('combobox', { name: label, exact: true }),
        value,
      );
    const button = (label: string) =>
      draft.getByRole('button', { name: label, exact: true });
    try {
      await page.goto(url);
      await expect(column('Lieferung')).toBeVisible();
      await card
        .getByRole('button', { name: 'Feld hinzufügen', exact: true })
        .click();
      await name.fill('Gesamtgewicht');
      await select('Datenart', 'Formel');
      const operand = draft.getByRole('combobox', {
        name: 'Erstes Feld',
        exact: true,
      });
      const operandOptions = await openTransferSelect(operand);
      const revenue = operandOptions.getByRole('option', {
        name: /Jahresumsatz/u,
      });
      await expect(revenue).toBeInViewport();
      expect(
        await operand.evaluate((element) => element.offsetHeight),
      ).toBeGreaterThanOrEqual(44);
      expect(
        await revenue.evaluate((element) => element.offsetHeight),
      ).toBeGreaterThanOrEqual(44);
      if (capture)
        await page.screenshot({
          path: join(capture, 'formel-quelle-mobil.png'),
          animations: 'disabled',
        });
      await revenue.click();
      await select('Zweites Feld', 'crm:companies.annualRevenue');
      await select('Ergebniseinheit', 'EUR');
      const precision = draft.getByRole('combobox', {
        name: 'Nachkommastellen',
        exact: true,
      });
      await expect(precision).toBeDisabled();
      await expect(precision).toHaveAttribute('data-value', '2');
      await expect(draft.getByText(/passenden CRM-Original/)).toBeVisible();
      await button('Wechselkurs hinterlegen').click();
      await select('Ausgangswährung', 'USD');
      await select('Zielwährung', 'EUR');
      await draft
        .getByRole('textbox', { name: 'Kurs pro Einheit' })
        .fill('0,913');
      await draft
        .getByRole('textbox', { name: 'Kursquelle' })
        .fill('Synthetischer Kursbeleg');
      const confirmRate = button('Kursgrundlage übernehmen');
      await expect(confirmRate).toBeDisabled();
      await button('Kursdatum').click();
      const today = await page.evaluate(() => new Date().toLocaleDateString());
      await page.locator(`button[data-day="${today}"]`).click();
      await expect(confirmRate).toBeEnabled();
      await confirmRate.press('Enter');
      await expect(button('Bestätigter Wechselkurs')).toBeFocused();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      if (capture)
        await page.screenshot({
          path: join(capture, 'kursgrundlage-320.png'),
          animations: 'disabled',
        });
      await button('Kursgrundlage entfernen').click();
      await expect(button('Wechselkurs hinterlegen')).toBeFocused();
      await button('Wechselkurs hinterlegen').click();
      await select('Ergebniseinheit', 'JPY');
      await expect(precision).toHaveAttribute('data-value', '0');
      await select('Ergebniseinheit', 'scalar');
      await select('Nachkommastellen', '3');
      await select('Erstes Feld', delivery.id);
      await select('Zweites Feld', extra.id);
      await select('Ergebniseinheit', 'l');
      await expect(button('Übernehmen')).toBeDisabled();
      await select('Ergebniseinheit', 't');
      await expect(
        draft.locator('output[aria-label="Formelergebnis"]'),
      ).toContainText('≈');
      await button('Struktur prüfen').click();
      await expect(draft.locator('[data-schema-probe]')).toBeVisible();
      await button('Übernehmen').click();
      await expect(draft).toHaveCount(0);
      await page.reload();
      await expect(column('Gesamtgewicht')).toBeVisible();
      await column('Gesamtgewicht').click();
      await page
        .getByText('Exakter Wert', { exact: true })
        .click({ timeout: 5000 });
      await expect(page.locator('body')).toContainText('9999/10000');
      const stored = await read();
      expect(Object.values(stored.model.formulaResults ?? {})).toContainEqual(
        expect.objectContaining({
          numerator: '9999',
          denominator: '10000',
          rounded: true,
        }),
      );
      await page
        .getByRole('button', { name: 'Schließen', exact: true })
        .click();
      await page.setViewportSize({ width: 390, height: 740 });
      await page
        .getByRole('button', { name: 'Formelbericht', exact: true })
        .click();
      const report = page.getByRole('button', {
        name: 'Bericht abrufen',
        exact: true,
      });
      await page
        .getByRole('searchbox', { name: 'Tabellenname, Feldname oder Menge' })
        .fill('Gesamtgewicht');
      await chooseTransferValue(
        page
          .getByRole('combobox', { name: 'Ergebniseinheit', exact: true })
          .last(),
        't',
      );
      await page
        .getByRole('textbox', { name: 'Grenzwert', exact: true })
        .fill('1');
      const comparison = page.getByRole('combobox', {
        name: 'Vergleich',
        exact: true,
      });
      await chooseTransferValue(comparison, 'gte');
      await report.click();
      await expect(
        page.getByText('Keine passenden Formelergebnisse.'),
      ).toBeVisible();
      await chooseTransferValue(comparison, 'lt');
      await report.click();
      await expect(
        page.getByText('Ergebnisse: 1', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('list', { name: 'Ergebnisse je Einheit' }),
      ).toHaveText('t · 1');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
      await page.setViewportSize({ width: 1440, height: 900 });
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page
          .getByRole('button', { name: 'JSON herunterladen', exact: true })
          .click(),
      ]);
      expect(download.suggestedFilename()).toBe('formula-results.json');
      const downloaded = await download.createReadStream();
      let json = '';
      for await (const chunk of downloaded) json += String(chunk);
      expect(JSON.parse(json)).toMatchObject({
        profileId,
        revision: stored.revision,
        count: 1,
        rows: [
          {
            fieldName: 'Gesamtgewicht',
            result: { numerator: '9999', denominator: '10000' },
          },
        ],
      });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(1440);
      await column('Gesamtgewicht').click();
      const dialog = page.getByRole('dialog', { name: 'Feld bearbeiten' });
      const operator = dialog.getByRole('combobox', { name: 'Rechenzeichen' });
      const save = dialog.getByRole('button', {
        name: 'Speichern',
        exact: true,
      });
      const loadPrevious = dialog.getByRole('button', {
        name: 'Vorige Formel laden',
        exact: true,
      });
      const operatorSize = await operator.boundingBox();
      expect(operatorSize?.width).toBeGreaterThanOrEqual(160);
      const operations = await openTransferSelect(operator);
      const popup = operations.locator(
        'xpath=ancestor-or-self::*[@data-slot="select-content"]',
      );
      const popupStyle = await popup.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          popover: style.getPropertyValue('--popover'),
          anchorWidth: style.getPropertyValue('--anchor-width'),
          width: element.offsetWidth,
        };
      });
      expect(popupStyle.background, JSON.stringify(popupStyle)).not.toMatch(
        /^transparent$|rgba\([^)]*, 0\)$/u,
      );
      expect(
        popupStyle.width,
        JSON.stringify(popupStyle),
      ).toBeGreaterThanOrEqual(160);
      const subtraction = operations
        .getByRole('option')
        .and(page.locator('[data-value="subtract"]'));
      await expect(subtraction).toBeInViewport();
      if (capture)
        await page.screenshot({
          path: join(capture, 'formel-editor-desktop.png'),
          animations: 'disabled',
        });
      await subtraction.click();
      await save.click();
      await expect(dialog).toHaveCount(0);
      const changed = await read();
      expect(changed.revision).toBe(stored.revision + 1);
      expect(Object.values(changed.model.formulaResults ?? {})).toContainEqual(
        expect.objectContaining({ numerator: '-2001', denominator: '10000' }),
      );
      await column('Gesamtgewicht').click();
      await loadPrevious.click();
      await expect(operator).toHaveAttribute('data-value', 'add');
      await dialog
        .getByRole('button', { name: 'Schließen', exact: true })
        .click();
      expect((await read()).revision).toBe(changed.revision);
      await column('Gesamtgewicht').click();
      await loadPrevious.click();
      await expect(operator).toHaveAttribute('data-value', 'add');
      await save.click();
      await expect(dialog).toHaveCount(0);
      const restored = await read();
      expect(restored.revision).toBe(changed.revision + 1);
      expect(restored.model.formulaResults).toEqual(
        stored.model.formulaResults,
      );
      expect(requests.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      for (const [locale, title, action, count, profileLabel] of [
        [
          'en-US',
          'Formula report',
          'Run report',
          'Results: 1',
          'Profile for formulas',
        ],
        ['zh-CN', '公式报表', '运行报表', '结果数：1', '公式工作档案'],
      ]) {
        const localized = await browser.newPage({
          locale,
          viewport: { width: 390, height: 740 },
        });
        try {
          const browserState = await mountOffice(
            localized,
            app,
            {
              ...surface,
              html: surface.html.replace(
                '"defaultLocale":"de-DE"',
                `"defaultLocale":"${locale}"`,
              ),
            },
            session,
          );
          await localized.goto(url);
          await localized
            .getByRole('button', { name: title, exact: true })
            .click();
          await localized
            .getByRole('button', { name: action, exact: true })
            .click();
          await expect(
            localized.getByText(count, { exact: true }),
          ).toBeVisible();
          expect(
            await localized.evaluate(
              () => document.documentElement.scrollWidth,
            ),
          ).toBeLessThanOrEqual(390);
          const personalReport = new URLSearchParams({
            scope: 'mine',
            section: 'reports.formulas',
            formulaProfile: profileId,
          });
          await localized.goto(
            `${origin}${surface.base}reports?${personalReport}`,
          );
          await expect(
            localized.getByRole('combobox', { name: profileLabel }),
          ).toHaveAttribute('data-value', profileId);
          await expect(
            localized.getByText(count, { exact: true }),
          ).toBeVisible();
          expect(
            await localized.evaluate(
              () => document.documentElement.scrollWidth,
            ),
          ).toBeLessThanOrEqual(390);
          expect(browserState.unexpected).toEqual([]);
        } finally {
          await localized.close();
        }
      }
      await page.goto(`${origin}${surface.base}reports?scope=mine`);
      await page.setViewportSize({ width: 390, height: 740 });
      await expect(
        page.getByRole('navigation', { name: /Bericht/ }),
      ).toBeVisible();
      await page.keyboard.press('Control+k');
      const palette = page.locator('[data-crm-search]');
      await expect(palette).toBeVisible();
      const lookup = palette.locator('[cmdk-input]');
      await lookup.fill('999,9 kg');
      const searchProfile = palette.getByRole('combobox', {
        name: 'Profil für Formeln',
      });
      await expect(searchProfile).toBeVisible();
      await expect(
        palette.getByText('Gesamtgewicht', { exact: true }),
      ).toHaveCount(0);
      const paletteResponse = () =>
        page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            url.pathname.endsWith('/officeProfile/formulaResults') &&
            url.searchParams.get('view') === 'search'
          );
        });
      const [authorizedPalette] = await Promise.all([
        paletteResponse(),
        chooseTransferValue(searchProfile, profileId),
      ]);
      expect((await authorizedPalette.json()).data.count).toBe(1);
      await expect(
        palette.getByText('Gesamtgewicht', { exact: true }),
      ).toBeVisible();
      await palette.getByText('Gesamtgewicht', { exact: true }).click();
      await expect(palette).toBeHidden();
      await expect(page).toHaveURL(/[?&]formulaField=[0-9a-f-]+/u);
      await expect(
        page.getByText('Ergebnisse: 1', { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
      await page.setViewportSize({ width: 1440, height: 900 });
      const focusedReport = new URL(page.url());
      expect(focusedReport.searchParams.get('formulaProfile')).toBe(profileId);
      await page.getByRole('button', { name: 'Team', exact: true }).click();
      await expect(page).toHaveURL(/[?&]scope=team/u);
      expect(new URL(page.url()).searchParams.has('formulaProfile')).toBe(
        false,
      );
      await expect(
        page.getByText('Ergebnisse: 1', { exact: true }),
      ).toHaveCount(0);
      await page.goto(focusedReport.toString());
      await expect(
        page.getByText('Ergebnisse: 1', { exact: true }),
      ).toBeVisible();
      await app.application.container
        .resolve(userPreferencesServiceToken)
        .set(session.user.id, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Eigentümer',
          'Aktionen je Profil': 'Tabelle ändern',
        });
      await page.evaluate(
        (id) =>
          window.dispatchEvent(
            new CustomEvent('office-r14-access-change', { detail: id }),
          ),
        profileId,
      );
      await expect(
        page.getByText('Ergebnisse: 1', { exact: true }),
      ).toHaveCount(0);
      await page.reload();
      await expect(
        page.getByText('Keine passenden Formelergebnisse.', { exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Control+k');
      await expect(palette).toBeVisible();
      await lookup.fill('999,9 kg');
      const [revokedPalette] = await Promise.all([
        paletteResponse(),
        chooseTransferValue(searchProfile, profileId),
      ]);
      expect((await revokedPalette.json()).data).toMatchObject({
        rows: [],
        count: 0,
      });
      await expect(
        palette.getByText('Gesamtgewicht', { exact: true }),
      ).toHaveCount(0);
      expect(unexpected).toEqual([]);
      expect(outbound).toBe(0);
      console.log(
        'PASS D09/D10 formula, personal reports, exact palette, rights withdrawal, export and draft restoration at 320px/390px/1440px',
      );
    } catch (error) {
      console.error(
        (await page.locator('body').innerText()).slice(0, 900),
        requests,
        unexpected.slice(0, 6),
      );
      throw error;
    }
  } finally {
    await browser.close();
  }
} finally {
  try {
    await app?.close();
  } finally {
    globalThis.fetch = priorFetch;
  }
}
