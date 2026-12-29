import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    const profile = page.locator('#flow-profile');
    const guard = page.getByRole('alertdialog');
    const openers = page.locator('section.launch [data-control-id=new]');
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { ok: boolean; path: string }[],
      );
    for (const workspace of [false, true]) {
      await mount(workspace ? '/ablaeufe?workspace' : '/settings');
      try {
        for (let index = 0; index < 3; index++) {
          await expect(openers).toHaveCount(3);
          const entry = openers.nth(index);
          if (workspace) await expect(button('Set up manually')).toHaveCount(0);
          await entry.click();
          if (workspace) {
            await expect(page.locator('#guide-name')).toBeVisible();
            await button('Manual').click();
            await expect(button('Manual')).toHaveAttribute(
              'aria-pressed',
              'true',
            );
          }
          await expect(profile).toHaveValue('Northern office');
          const trigger = button('New profile');
          await expect
            .poll(() =>
              page.locator('#f7 .workspace7').evaluate((el) => el.clientHeight),
            )
            .toBeGreaterThan(150);
          if (!workspace) {
            await trigger.click();
            await expect(profile).toHaveValue('');
            await profile.fill('Local draft');
            await button('Northern office').click();
            await expect(guard).toHaveAccessibleName('Switch work profile?');
            await expect(button('Cancel')).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(guard).toHaveCount(0);
            await expect(profile).toHaveValue('Local draft');
            await expect(button('Northern office')).toBeFocused();
            await button('Northern office').click();
            await button('Discard').click();
            await expect(profile).toHaveValue('Northern office');
            await page.locator('[data-f7=back]').click();
            await expect(openers).toHaveCount(3);
            await entry.click();
          }
          const name = page.getByRole('textbox', { name: 'Bezeichnung' });
          await name.fill('Local flow');
          const back = page.locator('[data-f7=back]');
          await back.click();
          await expect(guard).toHaveAccessibleName('Leave the editor?');
          await expect(button('Cancel')).toBeFocused();
          if (width === 1280) {
            for (const w of [390, 320, 1280]) {
              await page.setViewportSize({ width: w, height: 820 });
              await expect(guard).toBeVisible();
              await expect
                .poll(() =>
                  page.evaluate(() => document.documentElement.scrollWidth),
                )
                .toBeLessThanOrEqual(w + 1);
            }
          }
          await button('Cancel').click();
          await expect(name).toHaveValue('Local flow');
          await expect(back).toBeFocused();
          await back.click();
          await button('Discard').click();
          await expect(openers).toHaveCount(3);
          await expect(entry).toBeFocused();
          expect((await calls()).filter((c) => !c.ok)).toEqual([]);
          console.log(width, workspace, index, 'guard ok');
        }
      } catch (e) {
        console.error(
          (await page.locator('body').ariaSnapshot()).slice(0, 1600),
          await calls(),
        );
        throw e;
      }
    }
  },
);
