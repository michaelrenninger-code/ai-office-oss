import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferValue, openTransferSelect } from './transfer-select.js';
const capture = process.env.OFFICE_K12_PROFILE_NAVIGATION;
await inspectApp(
  'tests/playwright/office-directory-fixture.jsx',
  async (page, width, mount) => {
    page.setDefaultNavigationTimeout(30000);
    await page.addInitScript(() => {
      Reflect.set(window, 'reportShell', true);
      Reflect.set(window, 'returnShell', true);
    });
    const change = (id: string) =>
      page.evaluate(
        (value) => Reflect.get(window, 'changeScope')(value) as number,
        id,
      );
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const check = async () => {
      expect(
        await page.evaluate(() =>
          Reflect.get(window, 'calls').filter((c: { ok: boolean }) => !c.ok),
        ),
      ).toEqual([]);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    };
    const tests = [
      async function catalog() {
        await mount('/inbox');
        await button('Start jobs').click();
        const work = page.getByRole('combobox', { name: 'Work profile' });
        await chooseTransferValue(work, 'private');
        await expect(page.getByText('Read private')).toBeVisible();
        await chooseTransferValue(work, 'demometal');
        await expect(page.getByText('Read demometal')).toBeVisible();
        await expect(page.getByText('Read private')).toHaveCount(0);
        await change('private');
        await expect(page.getByText('Read demometal')).toHaveCount(0);
        await expect(
          (await openTransferSelect(work)).locator('[data-value=demometal]'),
        ).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.getByText('Read private')).toBeVisible();
        await expect(
          page.getByRole('link', { name: 'Edit', exact: true }),
        ).toHaveAttribute('href', /profile=private/);
        await check();
      },
      async function control() {
        await mount('/settings?view=control');

        const host = page.locator('[data-office-control]');
        const selector = host.getByRole('combobox').first();
        await chooseTransferValue(selector, 'demometal');
        await expect(host.getByText('Scope demometal')).toBeVisible();
        await chooseTransferValue(selector, 'private');
        await expect(host.getByText('Scope private')).toBeVisible();
        await expect(host.getByText('Scope demometal')).toHaveCount(0);
        const menu = async () => {
          if (width < 768) await button('Open navigation').click();
          await page.locator('[data-office-switch]:visible').click();
          return page.getByRole('menu');
        };
        const close = async () => {
          await page.keyboard.press('Escape');
          if (width < 768) await page.keyboard.press('Escape');
        };
        await expect(
          (await menu()).getByRole('menuitem', { name: 'Private sample' }),
        ).toBeVisible();
        await change('demometal');
        await expect(
          page.getByRole('menuitem', { name: 'Private sample' }),
        ).toHaveCount(0);
        // Page access refresh may hide and remount the protected content.
        const activeMenu = page.getByRole('menu');
        if (await activeMenu.count()) await close();
        else if (
          width < 768 &&
          (await page.getByRole('dialog', { name: 'Office menu' }).isVisible())
        )
          await page.keyboard.press('Escape');
        await expect(host.getByText('Scope private')).toHaveCount(0);
        await chooseTransferValue(selector, 'demometal');
        await expect(host.getByText('Scope demometal')).toBeVisible();
        await expect(
          host.locator('[data-flow-control] [data-office-cluster=control]'),
        ).toHaveText(/Current check demometal/);
        if (capture && width === 390)
          await page.screenshot({
            path: capture + '/target-control-mobile-after-revocation.png',
            animations: 'disabled',
          });
        await expect(
          (await menu()).getByRole('menuitem', { name: 'DEMOMETAL sample' }),
        ).toBeVisible();
        await expect(
          page.getByRole('menuitem', { name: 'Private sample' }),
        ).toHaveCount(0);
        await close();
        await check();
        await page.reload();
        const choices = await openTransferSelect(selector);
        await expect(choices.locator('[data-value=demometal]')).toHaveCount(1);
        await expect(choices.locator('[data-value=private]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await check();
      },
      async function history() {
        const old = '/companies?panel=list&country=DE&status=customer';

        await mount(old);
        const row = page
          .getByRole('link', { name: 'Test Workshop', exact: true })
          .first();
        const view = page.getByRole('button', { name: /^View( ·|$)/ }).first();
        const saved = button('Sample country');
        await row.waitFor();
        await view.click();
        await page
          .getByRole('textbox', { name: 'View name' })
          .fill('Sample country');
        await button('Save').click();
        await expect(saved).toBeVisible();
        await page.keyboard.press('Escape');
        await row.click();
        const detail = page.getByRole('heading', {
          level: 1,
          name: /Test Workshop/,
        });
        await expect(detail).toBeVisible();
        const revision = await change('private');
        await expect
          .poll(() =>
            page.evaluate(
              (expected) =>
                Reflect.get(window, 'calls').some(
                  (c: { revision: number; path: string }) =>
                    c.revision === expected && c.path === 'companies/firm',
                ),
              revision,
            ),
          )
          .toBe(true);
        await expect(detail).toBeVisible();
        await page.goBack();
        const blocked = page.getByText(/This view is unavailable/);
        await expect(blocked).toBeVisible();
        await expect(row).toHaveCount(0);
        await check();
        await page.goForward();
        await expect(detail).toBeVisible();
        await button('Back').click();
        await expect(blocked).toBeVisible();
        await expect(row).toHaveCount(0);
        await check();
        await page.reload();
        await expect(blocked).toBeVisible();
        await expect(row).toHaveCount(0);
        await check();
        await button('Reset view').click();
        await expect(row).toBeVisible();
        await view.click();
        await saved.click();
        await expect(page.getByRole('alert')).toBeVisible();
        expect(new URL(page.url()).searchParams.has('country')).toBe(false);
        await page.keyboard.press('Escape');
        await expect(view).toBeFocused();
        await check();
        await mount('/crm' + old + '#saved');
        await expect(page).toHaveURL('http://localhost' + old + '#saved');
        await expect(blocked).toBeVisible();
        await expect(row).toHaveCount(0);
        await change('demometal');
        await expect(row).toBeVisible();
        await expect(blocked).toHaveCount(0);
        await check();
      },
    ];
    const failures = [];
    for (const test of tests)
      try {
        if (page.url().startsWith('http:'))
          await page.evaluate(() =>
            sessionStorage.setItem('test-grant', 'both'),
          );
        await test();
        console.log(width, test.name, 'ok');
      } catch (e) {
        failures.push(e);
        console.log(
          page.url(),
          (await page.locator('body').ariaSnapshot()).slice(-900),
          await page.evaluate(() =>
            Reflect.get(window, 'calls').map(
              (c: { path: string; revision: number }) => [c.path, c.revision],
            ),
          ),
          String(e).slice(0, 320),
        );
      }
    if (failures.length) throw failures[0];
  },
  capture ? [390] : [320, 390, 1280],
  'reload',
);
