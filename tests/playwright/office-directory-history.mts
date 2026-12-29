import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-directory-fixture.jsx',
  async (page, width, mount) => {
    await page.addInitScript(() => {
      Reflect.set(window, 'paged', true);
    });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const link = (name: string) =>
      page.getByRole('link', { name, exact: true }).first();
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
    for (const [entity, name] of [
      ['companies', 'Test Workshop'],
      ['contacts', 'Test Buyer'],
    ]) {
      const start = '/' + entity + '?panel=list';
      const selected = link(name);
      try {
        await mount(start);
        await expect(link('Local row 1')).toBeVisible();
        await expect(button('Previous')).toBeDisabled();
        await button('Next').click();
        await expect(selected).toBeVisible();
        await expect(button('Next')).toBeDisabled();
        const target = page.url();
        expect(new URL(target).searchParams.get('page')).toBe('2');
        await check();
        await page.reload();
        await expect(selected).toBeVisible();
        await selected.click();
        const detail = page.getByRole('heading', {
          level: 1,
          name: new RegExp(name),
        });
        await expect(detail).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(target);
        await expect(selected).toBeVisible();
        await page.goForward();
        await expect(detail).toBeVisible();
        await button('Back').click();
        await expect(page).toHaveURL(target);
        await expect(selected).toBeVisible();
        await button('Previous').click();
        await expect(link('Local row 20')).toBeVisible();
        expect(new URL(page.url()).searchParams.has('page')).toBe(false);
        await check();
        await mount(start + '&search=absent');
        await expect(link('Local row 1')).toHaveCount(0);
        await expect(
          page.getByRole('tab', { name: 'List', exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
        await expect(
          page.getByText('No results', { exact: false }).first(),
        ).toBeVisible();
        await check();
        console.log(width, entity, 'history ok');
      } catch (e) {
        console.error(
          page.url(),
          (await page.locator('body').ariaSnapshot()).slice(-920),
        );
        throw e;
      }
    }
  },
  [320, 390, 1280],
  'reload',
);
