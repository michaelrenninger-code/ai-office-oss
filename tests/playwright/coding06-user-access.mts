import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { chromium, expect } from '@playwright/test';
import { setup, origin } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const backend = await setup();
try {
  const { app, actor } = backend;
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const context = await browser.newContext({
      locale: 'de-DE',
      viewport: { width: 1280, height: 840 },
      colorScheme: 'light',
    });
    const page = await context.newPage();
    const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
    const { unexpected } = await mountOffice(page, app, surface, admin);
    const url = origin + surface.base + 'settings/users';
    const calls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('configuredAccess')) calls.push(req.url());
    });
    await page.goto(url);
    const action = page.getByRole('button', {
      name: /Aktionen für .*Browser operator/,
    });
    await expect(action).toBeVisible({ timeout: 12000 });
    expect(calls).toHaveLength(0);
    const open = page.getByText('Zuweisungen ansehen', { exact: true });
    const dialog = page.getByRole('dialog', { name: 'Wirksame Zuweisungen' });
    await action.press('Enter');
    await open.press('Enter');
    await expect(dialog).toContainText('Browser operator');
    await expect(dialog).toContainText('Direkt zugewiesen');
    expect(calls).toHaveLength(1);
    await page.setViewportSize({ width: 320, height: 760 });
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 840 });
    await expect(action).toBeFocused();
    const other = page
      .getByRole('button', { name: /Aktionen für/ })
      .filter({ visible: true })
      .and(page.getByRole('button', { name: /^(?!.*Browser operator)/ }))
      .first();
    await other.click();
    await open.click();
    await expect(dialog).toContainText('uneingeschränkten Berechtigungssatz');
    await expect(dialog).not.toContainText('Browser operator');
    expect(calls).toHaveLength(2);
    const regular = await browser.newPage({ locale: 'de-DE' });
    const limited = await mountOffice(regular, app, surface, actor);
    await regular.goto(url);
    await expect(regular.locator('body')).toContainText(
      /Zugriff|Berechtigung|Zugang|verweigert|403|Heute/,
    );
    await expect(regular.getByText('Zuweisungen ansehen')).toHaveCount(0);
    expect([...unexpected, ...limited.unexpected]).toEqual([]);
    console.log(
      'R01 R02 configured access, recipient, focus, mobile and limited user passed',
    );
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
