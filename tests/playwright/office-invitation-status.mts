import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-guest-fixture.jsx',
  async (page, width, mount) => {
    for (const [name, message] of Object.entries({
      expired: 'This invitation has expired. Ask for a new one.',
      revoked: 'This invitation has been revoked.',
      not_found: 'This invitation link is not valid.',
      accepted: 'This invitation has already been accepted.',
    })) {
      try {
        await mount('/invite/' + name);
        await expect(page.getByText(message, { exact: true })).toBeVisible();
        await expect(page.locator('form')).toHaveCount(0);
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(width + 1);
        const login = page.locator('a[href="/login"]');
        await expect(login).toHaveCount(name === 'accepted' ? 1 : 0);
        expect(await page.evaluate(() => Reflect.get(window, 'calls'))).toEqual(
          ['POST users/invitations/lookup'],
        );
        await proof(page, 'ENTRY', 'invitation-' + name);
        if (name === 'accepted') {
          await login.click();
          await expect(page).toHaveURL('http://localhost/login');
          await expect(
            page.getByRole('heading', { name: 'Welcome back' }),
          ).toBeVisible();
          await expect
            .poll(() => page.evaluate(() => Reflect.get(window, 'calls')))
            .toEqual([
              'POST users/invitations/lookup',
              'GET authentication/capabilities',
            ]);
          await page.goBack();
          await expect(page.getByText(message, { exact: true })).toBeVisible();
          expect(
            await page.evaluate(() => Reflect.get(window, 'calls')),
          ).toEqual([
            'POST users/invitations/lookup',
            'GET authentication/capabilities',
            'POST users/invitations/lookup',
          ]);
        }
        console.log(width, name, 'ok');
      } catch (e) {
        console.error(
          (await page.locator('body').ariaSnapshot()).slice(-800),
          await page.evaluate(() => Reflect.get(window, 'calls')),
        );
        throw e;
      }
    }
  },
  [320, 390, 1280, 1440],
  'reload',
);
