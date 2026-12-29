import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';
const output = 'node_modules/.tmp/ablauf160';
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
        path: output + '/154-' + state + '-' + width + '.png',
      });
    };
    await mount('/formeln');
    const exact = button('Exakter Wert');
    await exact.click();
    await expect(page.getByText('9999/10000 t')).toBeVisible();
    await page.getByText('9999/10000 t').scrollIntoViewIfNeeded();
    await capture('detail-genau');
    await exact.click();
    const run = button('Bericht abrufen');
    const threshold = page.getByRole('textbox', { name: 'Grenzwert' });
    const unit = page.getByRole('combobox', { name: 'Ergebniseinheit' });
    await chooseTransferOption(unit, 't');
    await threshold.fill('1,2,3');
    await run.click();
    await expect(threshold).toBeFocused();
    await expect(threshold).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert')).toContainText('Gib eine Zahl');
    await capture('grenzwert-ungueltig');
    await threshold.fill('1,5');
    await run.click();
    const link = page.getByRole('link', {
      name: 'Lieferübersicht · Lieferung A',
    });
    await link.click();
    const back = page.getByRole('link', { name: 'Zurück zum Bericht' });
    await back.click();
    await expect(link).toBeFocused();
    await expect(threshold).toHaveValue('1,5');
    await expect(unit).toContainText('t');
    await capture('filter-erhalten');
    await page.getByRole('searchbox').fill('Entfallen');
    await run.click();
    await link.click();
    await back.click();
    await expect(
      page.getByText('Keine passenden Formelergebnisse.'),
    ).toBeFocused();
    await expect(link).toHaveCount(0);
    await capture('rueckkehr-ohne-treffer');
    await button('Filter zurücksetzen').click();
    await expect(page.getByRole('searchbox')).toBeFocused();
    await expect(threshold).toHaveValue('');
    await capture('filter-entfernt');
  },
  [320, 390, 1440],
);
