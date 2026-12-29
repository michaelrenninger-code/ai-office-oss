import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    await mount('/ablaeufe?workspace');
    const open = page.locator('[data-flow-entry="workflow-existing"]');
    await open.click();
    const search = page.getByRole('textbox', { name: 'Search flows' });
    await search.fill('Spam-Adressliste');
    const brief = page.getByRole('button', {
      name: 'View brief · Spam-Adressliste prüfen',
      exact: true,
    });
    await brief.click();
    const article = page.locator('article').filter({ has: brief });
    await expect(article).toContainText(
      'ADRESSVORSCHLAG, NUR_NACHRICHT, SCHÜTZEN, OFFEN',
    );
    await expect(article).toContainText('Absenderkennung, Beleglage');
    await expect(article).toContainText('Einzelprüfung');
    await expect(
      page.getByRole('button', { name: /Kampagne auswerten/ }),
    ).toHaveCount(0);
    const fits = async () =>
      expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    await fits();
    const design = article.getByRole('button', { name: 'Design with agent' });
    await design.click();
    const draft = page.locator('#guide-search');
    await draft.fill('Prüfung der persönlichen Ausnahme');
    await fits();
    await page.locator('[data-f7=back]').click();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(draft).toHaveValue('Prüfung der persönlichen Ausnahme');
    await page.locator('[data-f7=back]').click();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(search).toHaveValue('Spam-Adressliste');
    await expect(brief).toHaveAttribute('aria-expanded', 'true');
    await expect(design).toBeFocused();
    await page.getByRole('button', { name: 'Back to selection' }).click();
    await expect(open).toBeFocused();
    console.log(width, 'sender template review and return passed');
  },
);
