import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferOption } from './transfer-select.js';
const output = 'node_modules/.tmp/ablauf160';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-case-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/157-' + state + '-' + width + '.png',
      });
    };
    await mount('/akten');
    const subject = page.getByRole('combobox', { name: /Akte/u }).first();
    const copy = button(/Belegkopie\.pdf/u);
    await expect(copy).toBeVisible();
    const briefing = button(/Heute in der Akte/u);
    await briefing.click();
    const desk = page.locator('[data-office-desk]');
    const deadline = desk.getByRole('button', { name: /Antwort/u }).first();
    await deadline.click();
    await expect(
      desk.getByText('Manuell angegebene Quelle').first(),
    ).toBeVisible();
    await capture('antwortfrist');
    const details = desk
      .getByRole('button', { name: 'Fundstelle', exact: true })
      .last();
    await details.click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await details.scrollIntoViewIfNeeded();
    await capture('quellenkennung');
    await details.click();
    await briefing.click();
    await copy.click();
    await expect(page.locator('.aResult strong')).toBeFocused();
    await capture('belegkopie');
    await page.keyboard.press('Escape');
    await expect(copy).toBeFocused();
    await capture('rueckkehr-beleg');
    await chooseTransferOption(subject, 'Zweite synthetische Akte');
    await expect(copy).toHaveCount(0);
    await expect(button(/Bericht\.pdf/u)).toBeVisible();
    await capture('andere-akte');
  },
  [320, 390, 1440],
);
