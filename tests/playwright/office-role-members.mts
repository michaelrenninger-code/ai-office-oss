import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-permissions-fixture.jsx',
  async (page, width, mount) => {
    for (const reader of process.env.OFFICE_READER_ONLY === '1'
      ? [true]
      : [false, true]) {
      await mount(
        '/settings/roles/review/edit?membership' + (reader ? '&reader' : ''),
      );
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      const group = page.locator('[data-slot=role-members]');
      const fit = async (w: number) =>
        expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(w + 1);
      try {
        await page.getByRole('tab', { name: 'Members' }).click();
        const layout = async (w: number) => {
          await expect(
            group.locator(w < 768 ? '[data-slot=role-member-cards]' : 'table'),
          ).toBeVisible();
          await expect(group.getByText('Alex Example')).toBeVisible();
          await expect(group.getByText('Observer team')).toBeVisible();
          await expect(
            group.getByRole('link', { name: 'Check permissions' }),
          ).toHaveAttribute('href', /permission-check\?user=alex%2Bone$/);
          await fit(w);
        };
        await layout(width);
        for (const name of ['Add members', 'Remove Alex Example'])
          await expect(button(name)).toHaveCount(reader ? 0 : 1);
        if (!reader) {
          await button('Add members').press('Enter');
          const dialog = page.getByRole('dialog', { name: 'Add members' });
          const field = dialog.getByRole('searchbox');
          await expect(dialog.getByText('Already a member')).toBeVisible();
          await field.fill('Missing');
          await expect(dialog.getByText('No matches')).toBeVisible();
          await field.fill('Bea');
          await expect(button('Add Bea Example')).toBeEnabled();
          for (const w of width === 1280 ? [390, 320, 1280] : [width]) {
            await page.setViewportSize({ width: w, height: 820 });
            await expect(field).toHaveValue('Bea');
            await fit(w);
          }
          await page.keyboard.press('Escape');
          await expect(dialog).toHaveCount(0);
          await expect(button('Add members')).toBeFocused();
          await layout(width);
          await button('Add members').click();
          await expect(field).toHaveValue('');
          await expect(dialog.getByText('Already a member')).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(dialog).toHaveCount(0);
          await expect(button('Add members')).toBeFocused();
        }
        if (width === 1280)
          for (const w of [320, 390, 1280]) {
            await page.setViewportSize({ width: w, height: 820 });
            await layout(w);
          }
        const calls = await page.evaluate(
          () => Reflect.get(window, 'calls') as { ok: boolean; path: string }[],
        );
        expect(calls.filter((c) => !c.ok)).toEqual([]);
        expect(calls.some((c) => c.path.endsWith('observer/assignments'))).toBe(
          true,
        );
        console.log(width, reader ? 'reader' : 'editor', 'membership ok');
      } catch (error) {
        console.error(
          (await page.locator('body').ariaSnapshot()).slice(-1400),
          await page.evaluate(() => Reflect.get(window, 'calls')),
        );
        throw error;
      }
    }
  },
);
