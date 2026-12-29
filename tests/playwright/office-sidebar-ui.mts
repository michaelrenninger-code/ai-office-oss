import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const capture = process.env.OFFICE_K12_PROFILE_NAVIGATION;

await inspectApp(
  'tests/playwright/office-sidebar-fixture.jsx',
  async (page, width, mount) => {
    const nav = page.getByRole('navigation', { name: 'Office menu' });
    const button = (name: string) =>
      nav.getByRole('button', { name, exact: true });
    const phone = page.getByRole('button', {
      name: 'Open navigation',
      exact: true,
    });
    const brand = page.locator('[data-office-switch]:visible');
    const work = (id: string) => page.locator(`[data-profile-choice="${id}"]`);
    const calls = () =>
      page.evaluate(
        () =>
          Reflect.get(window, 'calls') as {
            method: string;
            path: string;
            ok: boolean;
            select?: { id: string; revision: number };
          }[],
      );
    const check = async () => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual((page.viewportSize()?.width ?? width) + 1);
      expect((await calls()).filter((call) => !call.ok)).toEqual([]);
    };
    const open = async (path: string) => {
      await mount(path);
      if (width < 768) await phone.click();
      await expect(nav).toBeVisible();
      await check();
    };
    const first = '/contacts/example?tab=history#context';
    try {
      await open(first);
      await expect(nav.getByRole('link', { name: 'Flow library' })).toHaveCount(
        0,
      );
      await button('Pin page').click();
      await expect(button('Unpin page')).toBeFocused();
      await expect(nav.getByRole('link', { name: 'Directory' })).toHaveCount(1);

      const about = page.getByRole('button', { name: 'About AI OFFICE' });
      await about.click();
      await expect(page.getByText('Version', { exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(about).toBeFocused();

      await brand.click();
      await expect(work('office+1')).toBeVisible();
      await expect(work('office2')).toHaveAccessibleName(
        /longer work profile name · Sample mandate/u,
      );
      await expect
        .poll(async () => (await work('office2').boundingBox())?.height ?? 0)
        .toBeGreaterThanOrEqual(44);
      await work('office+1').click();
      await expect(page).toHaveURL(
        'http://localhost/arbeitsprofile?work=office%2B1&revision=3',
      );
      expect(page.context().pages()).toHaveLength(1);
      if (width < 768) await expect(nav).toHaveCount(0);
      if (width < 768) await phone.click();
      await expect(brand).toHaveAccessibleName(
        'Switch profile · Private sample',
      );

      await page.goBack();
      await expect(page).toHaveURL('http://localhost' + first);
      if (width < 768 && !(await nav.isVisible())) await phone.click();
      await expect(button('Unpin page')).toBeVisible();
      if (width === 1280) {
        const collapse = page.getByRole('button', {
          name: 'Collapse navigation',
          exact: true,
        });
        await collapse.click();
        await about.click();
        await expect(page.getByText('Version', { exact: true })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(about).toBeFocused();
        await page
          .getByRole('button', { name: 'Expand navigation', exact: true })
          .click();
        await page.setViewportSize({ width: 320, height: 820 });
        await expect(nav).toHaveCount(0);
        await phone.click();
        await expect(button('Unpin page')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(nav).toHaveCount(0);
        await expect(phone).toBeFocused();
        await page.setViewportSize({ width, height: 820 });
        await expect(button('Unpin page')).toBeVisible();
      }
      await open('/contacts/example?other');
      await expect(button('Pin page')).toBeEnabled();
      await open('/contacts/example?inactive');
      await expect(button('Unpin page')).toBeEnabled();
      await brand.click();
      await expect(work('office2')).toBeVisible();
      await expect(work('office+1')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(brand).toBeFocused();
      await button('Unpin page').click();
      await expect(button('Pin page')).toBeFocused();

      await open('/sales');
      await expect(nav.getByRole('link', { name: 'Sales desk' })).toBeVisible();
      await button('Pin page').click();
      await expect(button('Unpin page')).toBeFocused();
      await open('/sales?restricted');
      await expect(nav.getByRole('link', { name: 'Sales desk' })).toHaveCount(
        0,
      );
      await expect(button('Unpin page')).toHaveCount(0);
      expect((await calls()).map(({ path }) => path)).toEqual(
        expect.arrayContaining(['workspace']),
      );
      expect(
        (await calls()).some(({ path }) => path.includes('officeDirectory')),
      ).toBe(false);
      await brand.click();
      await expect(
        page
          .getByRole('status', { name: '' })
          .filter({ hasText: 'No active work profile available.' }),
      ).toBeVisible();
      await expect(work('office2')).toHaveCount(0);
      await check();

      await open(first);
      await page.evaluate(() => Reflect.get(window, 'delayProfile')());
      await brand.click();
      await work('office+1').click();
      await expect
        .poll(async () =>
          (await calls()).some(
            ({ select }) => select?.id === 'office+1' && select.revision === 3,
          ),
        )
        .toBe(true);
      await page.evaluate(() => Reflect.get(window, 'withdrawProfile')());
      await expect(
        page.getByText('Checking profiles…', { exact: true }),
      ).toHaveCount(0);
      await page.evaluate(() => Reflect.get(window, 'releaseProfile')());
      await expect(page).toHaveURL('http://localhost' + first);
      await brand.click();
      await expect(work('office2')).toBeVisible();
      await expect(work('office+1')).toHaveCount(0);
      await check();

      const current =
        '/arbeitsprofile?work=office%2B1&revision=3&section=tasks#context';
      await open(current);
      await expect(brand).toHaveAccessibleName(
        'Switch profile · Private sample',
      );
      await brand.click();
      await expect(work('office+1')).toHaveAttribute('aria-current', 'true');
      if (capture && (width === 390 || width === 1280))
        await page.screenshot({
          path:
            capture +
            '/target-profile-menu-' +
            (width === 390 ? 'mobile' : 'desktop') +
            '.png',
          animations: 'disabled',
        });
      const confirmations = (await calls()).filter(
        ({ select }) => select,
      ).length;
      await work('office+1').click();
      await expect
        .poll(async () => (await calls()).filter(({ select }) => select).length)
        .toBe(confirmations + 1);
      await expect(page).toHaveURL('http://localhost' + current);
      await expect(brand).toBeFocused();
      console.log(width, 'sidebar/profile permissions and focus ok');
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(-1800),
        await calls(),
      );
      throw e;
    }
  },
  [320, 390, 1280],
  'reload',
);
