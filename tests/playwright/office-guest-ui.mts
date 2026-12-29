import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-guest-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const logo = page.getByRole('img', { name: 'AI OFFICE', exact: true });
    const check = async (count = 1) => {
      await expect(logo).toBeVisible();
      await expect(logo).toHaveAttribute('viewBox', '0 0 176 34');
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await expect
        .poll(() => page.evaluate(() => Reflect.get(window, 'calls')))
        .toEqual(Array(count).fill('GET authentication/capabilities'));
    };
    try {
      await mount('/device');
      await expect(page).toHaveURL('http://localhost/login?redirect=%2Fdevice');
      await expect(
        page.getByRole('heading', { name: 'Welcome back' }),
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Forgot password?' }),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: 'Sign up' })).toHaveCount(0);
      await expect(page.locator('aside')).toBeVisible({
        visible: width >= 1280,
      });
      await proof(page, 'ENTRY', 'device-return');
      await button('Show password').click();
      await expect(button('Hide password')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await button('Hide password').click();
      await expect(page.locator('input[type=password]')).toHaveValue('');
      await check();
      if (width === 1280) {
        const field = page.getByRole('textbox', { name: 'Username or email' });
        await field.fill('sample@example.test');
        for (const w of [390, 320, 1280]) {
          await page.setViewportSize({ width: w, height: 820 });
          await expect(page.locator('aside')).toBeVisible({
            visible: w >= 1280,
          });
          await expect(field).toHaveValue('sample@example.test');
          await expect(logo).toBeVisible();
          await expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth),
            )
            .toBeLessThanOrEqual(w + 1);
        }
        await field.clear();
        await check();
      }
      console.log('PASS', width, 'guest redirect and logo');
      await mount('/reset-password');
      await expect(
        page.getByText('This password reset link is invalid or has expired.'),
      ).toBeVisible();
      await proof(page, 'ENTRY', 'reset-invalid');
      await expect(button('Reset password')).toBeDisabled();
      await check();
      await page
        .getByRole('link', { name: 'Request a new reset link' })
        .click();
      await expect(button('Send reset link')).toBeVisible();
      await check();
      console.log('PASS', width, 'missing token');
      await mount('/forgot-password?retry&unavailable');
      await expect(
        page.getByText('Could not check password reset availability.'),
      ).toBeVisible();
      await proof(page, 'ENTRY', 'reset-unavailable');
      await button('Retry').click();
      await expect(
        page.getByText(/Self-service password reset is not enabled/),
      ).toBeVisible();
      await expect(button('Send reset link')).toHaveCount(0);
      await proof(page, 'ENTRY', 'reset-disabled');
      await check(2);
      await page.getByRole('link', { name: 'Sign in' }).click();
      await expect(button('Sign in')).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Forgot password?' }),
      ).toHaveCount(0);
      await check(2);
      console.log('PASS', width, 'unavailable reset');
    } catch (e) {
      console.error((await page.locator('body').ariaSnapshot()).slice(0, 1000));
      throw e;
    }
  },
  [320, 390, 1280, 1440],
  true,
  { auth: { emailAndPassword: { enabled: true, disableSignUp: true } } },
);
