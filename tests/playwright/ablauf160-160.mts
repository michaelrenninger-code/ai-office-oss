import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const output = 'node_modules/.tmp/ablauf160';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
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
    await mount('/ablaeufe?workspace&de');
    const entry = page
      .locator('section.launch [data-control-id=existing]')
      .nth(1);
    await entry.click();
    const search = page.getByRole('textbox', { name: 'Abläufe durchsuchen' });
    for (const [id, title] of [
      ['demometal-project', 'Bauteilanfrage einem Vorgang zuordnen'],
      ['np-visit-change', 'Terminverschiebung einer Besuchstour prüfen'],
    ]) {
      await search.fill(title);
      const brief = button('Auftrag ansehen · ' + title);
      await brief.click();
      const edit = page
        .locator('article')
        .filter({ has: brief })
        .getByRole('button', { name: 'Mit Agent gestalten' })
        .first();
      await capture('160-' + id + '-uebersicht');
      await edit.click();
      await expect(page.locator('#guide-search')).toBeVisible();
      await capture('160-' + id + '-assistent');
      await button('Manuell').click();
      const tabs = page.locator('[data-f7=tab]');
      await tabs.nth(3).click();
      await expect(button('Entwurf prüfen')).toBeVisible();
      await capture('160-' + id + '-pruefstufe');
      await page.locator('[data-f7=back]').click();
      if (await page.getByRole('alertdialog').count())
        await button('Verwerfen').click();
      await expect(edit).toBeFocused();
      await expect(search).toHaveValue(title);
    }
    await button('Zurück zur Auswahl').click();
    await expect(entry).toBeFocused();
  },
  [320, 390, 1440],
);
