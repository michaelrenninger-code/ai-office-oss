import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

await inspectApp(
  'tests/playwright/ablauf140-branch-fixture.jsx',
  async (page, width, mount) => {
    for (const designer of [false, true]) {
      await mount(designer ? '/?designer' : '/');
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      await button('Schrittziele festlegen').click();
      await button('2 · Entscheidung').click();
      const yes = page.getByRole('combobox', { name: 'Ja', exact: true });
      await yes.press('Enter');
      const target = page.getByRole('option', {
        name: /5 · SehrLangeFachlicheZielbezeichnung/,
      });
      await expect(target).toBeVisible();
      await target.click();
      await expect(yes).toBeFocused();
      const branch = page.locator('.office-step-routes:visible').first();
      await expect(branch).toBeVisible();
      const bounds = await branch.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
      expect(
        await branch.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await button('Schritt einfügen · Ja').click();
      await expect(button('3 · Regel')).toBeFocused();
      await expect(
        page.getByRole('combobox', { name: 'Danach', exact: true }),
      ).toContainText('SehrLangeFachlicheZielbezeichnung');
      await button('Zur linearen Reihenfolge').click();
      await expect(button('Abbrechen')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(button('Zur linearen Reihenfolge')).toBeFocused();
    }
  },
  [320, 390, 1440],
);
