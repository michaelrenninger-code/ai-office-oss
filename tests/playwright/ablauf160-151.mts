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
    const checkbox = page.getByRole('checkbox', {
      name: 'Freigabedatum mit Beleg verlangen',
    });
    const tabs = page.locator('[data-f7=tab]');
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/' + state + '-' + width + '.png',
      });
    };
    await mount('/ablaeufe');
    await expect(button('Prüfregel bearbeiten')).toBeVisible();
    await button('Prüfregel bearbeiten').click();
    await expect(checkbox).toBeFocused();
    await expect(checkbox).not.toBeChecked();
    await checkbox.press('Space');
    await button('Manuell').click();
    await tabs.nth(1).click();
    await expect(checkbox).toBeChecked();
    const instructions = page.getByRole('textbox', {
      name: 'Schritte und Anweisungen',
    });
    await instructions.fill(
      'Geänderte Prüfreihenfolge für synthetische Musterlieferung, ausführlicher Prüfhinweis.',
    );
    await capture('151-entwurf-geaendert');
    await page.locator('[data-f7=back]').click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await capture('151-sicherheitsabfrage');
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(instructions).toHaveValue(/^Geänderte/u);
    await expect(checkbox).toBeChecked();
    await expect(page.locator('[data-f7=back]')).toBeFocused();
    const profile = page.locator('.cap7 .workspace-profile');
    expect(
      await profile.evaluate(
        (e) =>
          e.scrollWidth <= e.clientWidth + 1 &&
          e.scrollHeight <= e.clientHeight + 1,
      ),
    ).toBe(true);
    await capture('151-weiterbearbeiten');
    await page.locator('[data-f7=back]').click();
    await button('Verwerfen').click();
    await expect(page.locator('#main[data-workspace]')).toBeVisible();
    await capture('151-nach-verwerfen');
    await mount('/ablaeufe');
    await button('Prüfregel bearbeiten').click();
    await expect(checkbox).not.toBeChecked();
    await button('Manuell').click();
    await tabs.nth(1).click();
    await expect(instructions).toHaveValue(/^Freigabe/u);
    await instructions.focus();
    await capture('151-original-wiederhergestellt');
  },
  [320, 390, 1440],
);
