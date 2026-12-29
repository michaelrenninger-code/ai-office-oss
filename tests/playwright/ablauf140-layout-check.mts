import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    await mount('/ablaeufe?workspace');
    const opener = page.locator('[data-flow-entry=automation-new]');
    const minimumTarget = async (control: string) => {
      const locator = page.locator(control);
      await expect(locator).toBeVisible();
      const bounds = await locator.boundingBox();
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
    };
    await minimumTarget('[data-flow-entry=automation-new]');
    await opener.click();
    await page.getByRole('button', { name: 'Manual', exact: true }).click();
    await page
      .getByRole('textbox', { name: 'Bezeichnung' })
      .fill('SehrLangeGespeicherteAblaufbezeichnung'.repeat(8));
    await minimumTarget('[data-f7=back]');
    await page.locator('[data-f7=next]').click();
    await expect(
      page.getByRole('heading', { name: 'Was passiert der Reihe nach?' }),
    ).toBeFocused();
    const measured = await page.locator('#sheet7').evaluate((el) => ({
      overflow: el.scrollWidth - el.clientWidth,
      size: el.clientHeight,
    }));
    expect(measured.overflow).toBeLessThanOrEqual(1);
    expect(measured.size).toBeGreaterThan(150);
    if (width <= 390) {
      const peek = page.locator('[data-f7=peek]');
      await peek.click();
      await expect(page.locator('.rail7 h2')).toBeFocused();
      await peek.click();
      await expect(peek).toBeFocused();
    }
  },
  [320, 390, 1440],
);
