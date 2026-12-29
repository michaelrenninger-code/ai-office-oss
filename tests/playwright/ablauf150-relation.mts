import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';

const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-relation-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const field = (name: string) =>
      page.getByRole('combobox', { name, exact: true });
    const schema = button('Feldstruktur ändern');
    const preview = button('Auswirkungen prüfen');
    const confirm = button('Änderung bestätigen');
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/142-' + state + '-' + width + '.png',
      });
    };
    const open = async () => {
      await schema.click();
      await chooseTransferOption(field('Feld'), 'Versandlager');
      await chooseTransferOption(field('Neue Zieltabelle'), 'Neue Lager');
    };
    await mount('/relation?scenario=filled');
    await expect(
      page.getByRole('heading', { name: 'Lieferübersicht' }),
    ).toBeVisible();
    await expect(
      page.getByText('Lieferung A', { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await capture('tabelle');
    await open();
    const source = field('Bisherige Datensätze');
    const target = field('Neuer Datensatz');
    await source.click();
    await page.getByRole('option', { name: /Bisherige Nordrampe/u }).click();
    await target.click();
    await expect(
      page.getByRole('option', { name: /Neues Zentrallager/u }),
    ).toHaveCount(40);
    await capture('auswahl');
    await target.press('PageDown');
    await expect(
      page.getByRole('option', { name: /Neues Zentrallager/u }),
    ).toHaveCount(2);
    await capture('auswahl-seite-2');
    await page
      .getByRole('option', { name: /Neues Zentrallager/u })
      .first()
      .click();
    await button('Zuordnung übernehmen').click();
    const review = button('Übernommene Zuordnungen · 1');
    await review.click();
    await expect(button(/Zuordnung bearbeiten/u)).toBeVisible();
    await button(/Zuordnung bearbeiten/u).scrollIntoViewIfNeeded();
    await capture('zuordnung-aufgeklappt');
    await button(/Zuordnung bearbeiten/u).click();
    await expect(target).toBeFocused();
    await button('Zuordnung entfernen').click();
    await expect(preview).toBeDisabled();
    await mount('/relation?scenario=legacy');
    await open();
    await preview.click();
    const correction = field('Bestätigtes Ziel für den Altwert');
    await expect(correction).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await capture('altwert-fehler');
    await correction.click();
    await page
      .getByRole('option', { name: /Neues Zentrallager/u })
      .first()
      .click();
    await preview.click();
    await button('Korrekturen prüfen · 1').click();
    await expect(confirm).toBeVisible();
    await capture('korrektur-geprueft');
    await mount('/relation?scenario=empty');
    await open();
    await expect(page.getByText('Zuordnungen · 0 von 0')).toBeVisible();
    await expect(preview).toBeEnabled();
    await capture('leer');
    await mount('/relation?scenario=denied');
    await open();
    await expect(preview).toBeDisabled();
    await expect(target).toHaveCount(0);
    await expect(button('Erneut versuchen')).toBeVisible();
    await capture('zugriffsfehler');
    expect(await page.evaluate(() => Reflect.get(window, 'writes'))).toEqual(
      [],
    );

    await mount('/relation?scenario=records');
    const captureRecord = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/147-' + state + '-' + width + '.png',
      });
    };
    const catalog = field('Geschäftstabelle');
    await catalog.click();
    await expect(
      page.getByRole('option', { name: 'Bisherige Lager' }),
    ).toBeVisible();
    await captureRecord('tabellenauswahl');
    await page.getByRole('option', { name: 'Bisherige Lager' }).click();
    let menu = button('Aktionen für Bisherige Nordrampe').filter({
      visible: true,
    });
    await menu.click();
    await page.getByRole('menuitem', { name: 'Ansehen' }).click();
    const detail = page.getByRole('heading', { name: 'Bisherige Nordrampe' });
    await expect(detail).toBeFocused();
    const stableId = button('Datensatz-ID (UUID)');
    await stableId.click();
    await expect(stableId).toHaveAttribute('aria-expanded', 'true');
    await captureRecord('langes-detail');
    await page.keyboard.press('Escape');
    await expect(stableId).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await chooseTransferOption(catalog, 'Lieferübersicht');
    menu = button('Aktionen für Lieferung A').filter({ visible: true });
    await menu.click();
    await page.getByRole('menuitem', { name: /Formeln|Bericht/u }).click();
    const relation = page.getByRole('link', { name: 'Bisherige Nordrampe' });
    await expect(relation).toBeVisible();
    await captureRecord('beziehungsdetails');
    await relation.click();
    const incoming = page.getByRole('link', { name: 'Lieferung A' });
    await expect(incoming).toBeVisible();
    await captureRecord('gegenbeziehung');
    await incoming.click();
    await expect(relation).toBeVisible();
    const backToList = page.getByRole('link', {
      name: 'Alle Datensätze der Tabelle',
    });
    await backToList.click();
    const search = page.getByRole('searchbox', {
      name: 'In dieser Tabelle suchen',
    });
    await search.fill('Kein Treffer');
    await button('Suchen').click();
    await expect(page.getByText('Keine Datensätze vorhanden.')).toBeVisible();
    await captureRecord('leersuche');
    await button('Suche zurücksetzen').click();
    await expect(menu).toBeVisible();
    await mount('/relation?scenario=record-denied');
    await expect(page.getByRole('alert')).toBeVisible();
    await captureRecord('entzogene-rechte');
  },
  [320, 390, 1440],
);
