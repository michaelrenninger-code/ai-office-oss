import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';

const output = 'node_modules/.tmp/ablauf160';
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
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/155-' + state + '-' + width + '.png',
      });
    };
    const open = async () => {
      await schema.click();
      await chooseTransferOption(field('Feld'), 'Versandlager');
      await chooseTransferOption(field('Neue Zieltabelle'), 'Neue Lager');
    };
    await mount('/relation?scenario=filled&long');
    await open();
    const source = field('Bisherige Datensätze');
    const target = field('Neuer Datensatz');
    await source.click();
    await page.getByRole('option', { name: /Bisherige Nordrampe/u }).click();
    await target.fill('Eingang Ost');
    const choices = page.getByRole('option', { name: /Eingang Ost/u });
    await expect(choices).toHaveCount(2);
    await capture('doppelte-namen');
    await choices.last().click();
    const id = button(/Datensatz-ID .*00000011/u);
    await id.click();
    await expect(
      page.getByText('52564b70-bb2f-4dc5-9dba-000000000011', { exact: true }),
    ).toBeVisible();
    await capture('identitaet-offen');
    await id.click();
    await button('Zuordnung übernehmen').click();
    await button('Übernommene Zuordnungen · 1').click();
    await button(/Zuordnung bearbeiten/u).click();
    await expect(target).toBeFocused();
    await target.fill('000000000010');
    await page.getByRole('option', { name: /Eingang Ost/u }).click();
    await expect(id).toHaveCount(0);
    await expect(button(/Datensatz-ID .*00000010/u)).toBeVisible();
    await capture('ziel-korrigiert');
    await button('Auswahl verwerfen').click();
    await expect(id).toBeVisible();
    await expect(preview).toBeEnabled();
    await capture('auswahl-zurueck');
  },
  [320, 390, 1440],
);
