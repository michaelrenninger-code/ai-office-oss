import { expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';

const embedded = process.env.POST150_EMBEDDED === '1';
const second = process.env.ARCHIV160 === 'actions';
const out = second
  ? 'node_modules/.tmp/archiv160'
  : 'node_modules/.tmp/post150/' + (embedded ? '149-panel' : '149');
await mkdir(out, { recursive: true });

await inspectApp(
  'tests/playwright/post150-actions-fixture.tsx',
  async (page, width, mount) => {
    const path = embedded ? '/?embedded' : '/';
    await page.route('http://localhost' + path, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>',
      }),
    );
    await mount(path);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const proof = async (state: string) => {
      if (second && !state.startsWith('action160-')) return;
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.screenshot({
        path: `${out}/${state}-${width}.png`,
        animations: 'disabled',
      });
    };
    const more = button('Mehr');
    const forward = button('Weiterleiten');
    const file = button('Bestellung erfassen');
    await more.click();
    await expect(forward).toBeFocused();
    await proof('context-menu');
    await forward.press('Enter');
    await expect(button('M-82')).toBeFocused();
    await proof('multiple-message-choice');
    await page.keyboard.press('Escape');
    await expect(forward).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await proof('menu-canceled');

    await file.click();
    if (second) {
      await button('M-83').focus();
      await proof('action160-choose');
      await button('M-83').press('Enter');
    } else await button('M-82').click();
    await file.click();
    const format = page.getByRole('combobox', {
      name: 'Original',
      exact: true,
    });
    await expect(format).toBeVisible();
    await proof('action-preview');
    if (second) {
      const commit = page.locator('[data-ak="commit"]');
      const alert = page.getByRole('alert');
      await chooseTransferOption(format, 'Unklare Lieferzeile');
      await expect(alert).toContainText('Beleg gesperrt oder unklar');
      await expect(commit).toHaveCount(0);
      await button('Abbrechen').scrollIntoViewIfNeeded();
      await expect(button('Abbrechen')).toBeInViewport({ ratio: 0.99 });
      await proof('action160-unclear');
      await chooseTransferOption(format, 'Scan');
      await expect(commit).toContainText('1 ·');
      const line = page.locator('[data-r9-control="AK9.field.z.two"]');
      await line.press('Space');
      await expect(commit).toContainText('2 ·');
      await proof('action160-line');
      await button('Zwischenänderung simulieren').click();
      await expect(alert).toContainText('Stand geändert');
      await expect(commit).toHaveCount(0);
      await button('Abbrechen').scrollIntoViewIfNeeded();
      await expect(button('Abbrechen')).toBeInViewport({ ratio: 0.99 });
      await proof('action160-changed');
      await button('Abbrechen').press('Enter');
      await expect(file).toBeFocused();
      await expect(alert).toHaveCount(0);
      await proof('action160-back');
      await file.press('Enter');
      await expect(commit).toContainText('1 ·');
      await proof('action160-reopened');
      await button('Abbrechen').click();
      await expect(file).toBeFocused();
      console.log(width, 'passed');
      return;
    }
    await chooseTransferOption(format, 'Geschützt');
    await expect(page.getByRole('alert')).toContainText('Beleg gesperrt');
    await expect(page.getByRole('button', { name: /übernehmen/u })).toHaveCount(
      0,
    );
    await proof('permission-error');
    await chooseTransferOption(format, 'Scan');
    await expect(
      page.getByRole('button', { name: /übernehmen/u }),
    ).toBeVisible();
    await button('Abbrechen').click();
    await expect(file).toBeFocused();
    await expect(format).not.toBeVisible();
    await proof('preview-canceled');
    console.log(width, 'passed');
  },
  [320, 390, 1440],
);
