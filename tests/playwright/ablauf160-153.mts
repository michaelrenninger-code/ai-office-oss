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
    for (const id of ['demometal-project', 'np-visit-change']) {
      for (const mode of ['agent-invalid', 'agent-denied']) {
        await mount('/projekt?mode=' + mode + '&case=' + id);
        const warning = page.getByRole('alert');
        await expect(warning).toBeFocused();
        await expect(warning).toContainText(
          mode === 'agent-invalid'
            ? 'Ungültiger Vorschlag'
            : 'Quellzugriff entzogen',
        );
        await expect(button('Entwurf übernehmen')).toBeDisabled();
        await capture('153-' + id + '-' + mode);
      }
      await mount('/ablaeufe?case=' + id);
      await button('Manuell').click();
      const tabs = page.locator('[data-f7=tab]');
      await tabs.nth(1).click();
      const steps = page.locator('#flow-steps');
      await steps.fill('');
      await tabs.nth(3).click();
      await button('Entwurf prüfen').click();
      await button(/Beschreibe die Arbeitsschritte/u).click();
      await expect(steps).toBeFocused();
      await capture('153-' + id + '-korrektur');
      await steps.fill(
        id === 'demometal-project'
          ? 'Freigabedatum prüfen'
          : 'Terminkonflikt prüfen',
      );
      await tabs.nth(3).click();
      await button('Entwurf prüfen').click();
      await expect(
        page.getByText(/Keine Hinweise aus der Feldprüfung/u),
      ).toBeVisible();
    }
  },
  [320, 390, 1440],
);
