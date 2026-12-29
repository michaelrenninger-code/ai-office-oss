import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferValue } from './transfer-select.js';
import { homedir } from 'node:os';
await inspectApp(
  'tests/playwright/office-control-revisions-fixture.jsx',
  async (page, width, mount) => {
    await mount('/settings');
    if (width === 320)
      await page.locator('html').evaluate((el) => el.classList.add('dark'));
    await chooseTransferValue(
      page.locator('[data-control-return=profile-selector]'),
      'sample',
    );
    await expect(page.getByText('1–8 von 35')).toBeVisible();
    await expect(
      page.locator('[data-control-return=profile-selector]'),
    ).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-slot=select-content]')).toBeHidden();
    if (width < 640) {
      const toggle = page.getByRole('button', { name: 'Filter', exact: true });
      const kind = page.locator('[data-control-return=kind-filter]');
      await expect(kind).toBeHidden();
      await toggle.press('Enter');
      await expect(kind).toBeVisible();
      await toggle.click();
      await expect(kind).toBeHidden();
    }
    const next = page.getByRole('button', { name: 'Weiter', exact: true });
    await next.press('End');
    await expect(page.getByText('33–35 von 35')).toBeVisible();
    const old = page.getByRole('button', { name: /Wareneingang.*V1 ·/u });
    await old.press('Enter');
    await expect(old).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(old).toBeFocused();
    await expect(old).toHaveAttribute('aria-expanded', 'false');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path:
        homedir() +
        '/.codex/ai-office-evidence/K12/private/control-originals/revisions-' +
        width +
        '.png',
      fullPage: true,
      animations: 'disabled',
    });
    const search = page.locator('[data-control-return=search-filter]');
    await search.fill('Angebot');
    await expect(
      page.getByRole('button', { name: /Angebot prüfen.*V1/u }),
    ).toBeVisible();
    await expect(old).toHaveCount(0);
    await search.clear();
    await expect(page.getByText('1–8 von 35')).toBeVisible();
    console.log(width, 'revisions passed');
  },
  [320, 375, 390, 1280],
);
