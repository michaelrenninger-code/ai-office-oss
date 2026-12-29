import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';

await inspectApp(
  'tests/playwright/post150-history-layout-fixture.tsx',
  async (page, width, mount) => {
    await mount('/');
    await page
      .getByRole('button', { name: 'Zugeordnete Mails', exact: true })
      .click();
    const dialog = page.getByRole('dialog', {
      name: 'Berechtigter Profilverlauf',
      exact: true,
    });
    const close = dialog.getByRole('button', { name: 'Zurück', exact: true });
    const header = dialog.getByRole('heading', {
      name: 'Berechtigter Profilverlauf',
      exact: true,
    });
    await chooseTransferOption(
      dialog.getByRole('combobox', { name: 'Bisheriges Profil', exact: true }),
      'Synthetische Ablage',
    );
    const original = dialog.getByRole('button', {
      name: 'Originalnachricht öffnen',
      exact: true,
    });
    await original.click();
    const files = dialog.getByRole('region', { name: 'Anhänge', exact: true });
    await expect(files).toBeVisible();
    await files.scrollIntoViewIfNeeded();
    await expect(header).toBeInViewport();
    await expect(close).toBeInViewport();
    await expect(files).toBeInViewport();
    await page.screenshot({
      path:
        'node_modules/.tmp/post150/145/history-fixed-zones-' + width + '.png',
      animations: 'disabled',
    });
    await close.click();
    await expect(dialog).toHaveCount(0);
    console.log(width, 'passed');
  },
  [320, 390, 1440],
);
