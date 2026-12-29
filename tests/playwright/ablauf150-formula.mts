import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';
const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-formula-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/146-' + state + '-' + width + '.png',
      });
    };
    await mount('/formeln');
    await expect(page.getByText('Ergebnisse: 1')).toBeVisible();
    await capture('bericht');
    const edit = button('Formel bearbeiten');
    await edit.click();
    const modal = page.getByRole('dialog', { name: 'Gesamtgewicht' });
    const field = (name: string) =>
      modal.getByRole('combobox', { name, exact: true });
    await expect(modal.getByLabel('Formelergebnis')).toContainText('≈ 1 t');
    await capture('editor');
    await field('Ergebniseinheit').click();
    await expect(
      page.getByRole('option', { name: 'kg', exact: true }),
    ).toBeVisible();
    await capture('einheiten');
    await page.getByRole('option', { name: 'kg', exact: true }).click();
    await expect(modal.getByLabel('Formelergebnis')).toContainText('999,9 kg');
    await chooseTransferOption(field('Zweites Feld'), 'Leeres Gewicht');
    await chooseTransferOption(field('Rechenzeichen'), 'Dividieren (÷)');
    await chooseTransferOption(field('Ergebniseinheit'), 'Ohne Einheit');
    await expect(
      modal.getByText('Division durch null. Es gibt kein Ergebnis.'),
    ).toBeVisible();
    await capture('formelfehler');
    await page.keyboard.press('Escape');
    await expect(edit).toBeFocused();
    const run = button('Bericht abrufen');
    const search = page.getByRole('searchbox');
    await search.fill('Kein Treffer');
    await run.click();
    await expect(
      page.getByText('Keine passenden Formelergebnisse.'),
    ).toBeFocused();
    await capture('leersuche');
    await search.fill('Rechte entzogen');
    await run.click();
    await expect(page.getByRole('alert')).toContainText(
      'Der Bericht konnte nicht geladen werden.',
    );
    await capture('zugriffsfehler');
    await button('Filter zurücksetzen').click();
    await expect(search).toBeFocused();
    const threshold = page.getByRole('textbox', { name: 'Grenzwert' });
    await threshold.fill('12');
    await run.click();
    await expect(
      page.getByRole('combobox', { name: 'Ergebniseinheit' }),
    ).toBeFocused();
    await expect(page.getByRole('alert')).toContainText(
      'Wähle die Einheit des Grenzwerts.',
    );
    await capture('pflicht-einheit');
    await button('Filter zurücksetzen').click();
    await run.click();
    const match = page.getByRole('link', {
      name: 'Lieferübersicht · Lieferung A',
    });
    await match.click();
    await expect(
      page.getByRole('heading', { name: 'Lieferung A' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Zurück zum Bericht' }).click();
    await expect(match).toBeFocused();
    await capture('rueckkehr');
  },
  [320, 390, 1440],
);
