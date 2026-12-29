import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const output = 'node_modules/.tmp/ablauf160';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-project-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/' + state + '-' + width + '.png',
      });
    };
    await mount('/projekt?mode=conflict');
    const run = button('Mit Musterdaten testen');
    const comparison = page.getByRole('group', {
      name: 'Änderungen am Entwurf',
    });
    await expect(comparison).toContainText('Bisher · Optional');
    await expect(comparison).toContainText('Vorgeschlagen · Vorgeschrieben');
    await capture('152-vergleich-regel');
    await run.click();
    await button('Geprüfte Version speichern').click();
    await button('Speichern bestätigen').click();
    const warning = page.getByRole('alert');
    await expect(warning).toBeFocused();
    await expect(run).toBeDisabled();
    await expect(button('Geprüfte Version speichern')).toHaveCount(0);
    await capture('152-konflikt');
    const current = page.getByRole('group', { name: /aktuellen Version V2/u });
    await expect(current).toContainText(
      'Aktueller Wert · Projektabgleich der Fachabteilung Nord',
    );
    const reopen = button('Gespeicherte Fassung bearbeiten');
    await reopen.scrollIntoViewIfNeeded();
    await capture('152-fassung-neu');
    await reopen.click();
    await button('Prüfregel bearbeiten').click();
    await expect(
      page.getByRole('checkbox', { name: 'Freigabedatum mit Beleg verlangen' }),
    ).toBeChecked();
    await capture('152-korrektur');
    await mount('/projekt?mode=difference');
    await run.click();
    await expect(warning).toContainText('Bestätigter Wert · Vorgeschrieben');
    await expect(warning).toContainText(
      'Wert in der Servervorschau · Optional',
    );
    await capture('152-vorschau-differenz');
  },
  [320, 390, 1440],
);
