import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const output = 'node_modules/.tmp/ablauf160';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-relation-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/158-' + state + '-' + width + '.png',
      });
    };
    await mount('/relation?scenario=twins');
    const create = button('Datensatz anlegen');
    await create.click();
    const form = page.getByRole('form', { name: 'Datensatz anlegen' });
    const picker = form.getByRole('combobox', { name: 'Versandlager' });
    await picker.fill('Nordrampe');
    const options = page.getByRole('option', { name: /Bisherige Nordrampe/u });
    await expect(options).toHaveCount(2);
    await capture('lieferung-gleiche-namen');
    await options.last().click();
    await expect(picker).toHaveValue('Bisherige Nordrampe');
    const direct = button('Datensatz-ID (UUID)');
    await direct.click();
    const input = form.getByRole('textbox', { name: 'Datensatz-ID (UUID)' });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(/113$/u);
    await capture('lieferung-kennung');
    await button('Datensatz suchen').click();
    await expect(picker).toBeFocused();
    await picker.fill('Nicht vorhanden');
    await expect(page.getByText('Keine passenden Datensätze.')).toBeVisible();
    await capture('lieferung-fehlend');
    await picker.fill('Nordrampe');
    await options.first().click();
    await direct.click();
    await expect(input).toHaveValue(/006$/u);
    await button('Datensatz suchen').click();
    await expect(picker).toBeFocused();
    await capture('lieferung-korrigiert');
    await mount('/relation?scenario=lookup-denied');
    await create.click();
    await picker.click();
    await expect(
      page.getByText('Verknüpfte Datensätze konnten nicht geladen werden.'),
    ).toBeVisible();
    await expect(options).toHaveCount(0);
    await capture('lieferung-quellenentzug');
  },
  [320, 390, 1440],
);
