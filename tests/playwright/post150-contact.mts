import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';
await inspectApp(
  'tests/playwright/post150-contact-fixture.tsx',
  async (page, width, mount) => {
    await mount('/');
    const contact = page.getByRole('combobox', {
      name: 'Kontakt',
      exact: true,
    });
    const kind = page.getByRole('combobox', {
      name: 'Kontaktart',
      exact: true,
    });
    await chooseTransferOption(contact, /Synthetische Kanzleiperson A/u);
    await chooseTransferOption(kind, /Kanzleiperson · type-a/u);
    await expect(page.getByRole('status')).toContainText(
      'Synthetische Kanzleiperson A',
    );
    await expect(contact).toBeVisible();
    await expect(kind).toBeVisible();
    await expect(kind).toBeFocused();
    await expect(
      page.locator('[data-slot=select-content][data-open]'),
    ).toHaveCount(0);
    await page.screenshot({
      path: 'node_modules/.tmp/post150/147/contact-fixture-' + width + '.png',
      animations: 'disabled',
    });
    await expect(contact).toBeVisible();
    await chooseTransferOption(contact, /Synthetische Kanzleiperson B/u);
    await expect(kind).toContainText('Weiter ohne Auswahl');
  },
  [320, 390, 1440],
);
