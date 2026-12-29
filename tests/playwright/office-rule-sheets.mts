import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-permissions-fixture.jsx',
  async (page, width, mount) => {
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { ok: boolean; path: string }[],
      );
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    for (const reader of [false, true]) {
      await mount('/settings/default-access' + (reader ? '?reader' : ''));
      try {
        for (const [tab, add, path] of [
          ['Default access', 'New default scope', 'defaultAccess'],
          ['Sharing rules', 'New sharing rule', 'sharingRules'],
          ['Restriction rules', 'New restriction rule', 'restrictionRules'],
        ]) {
          await page.getByRole('tab', { name: tab, exact: true }).click();
          await expect(
            page.getByRole('tab', { name: tab, exact: true }),
          ).toHaveAttribute('aria-selected', 'true');
          await expect
            .poll(async () =>
              (await calls()).some((c) => c.path === 'authorization/' + path),
            )
            .toBe(true);
          await expect(
            page.getByRole('textbox', { name: /Search/ }),
          ).toBeVisible();
          if (reader) await expect(button(add)).toHaveCount(0);
          else {
            await button(add).click();
            const sheet = page.getByRole('dialog', { name: add });
            await expect(sheet).toBeVisible();
            for (const w of width === 1280 ? [390, 320, 1280] : [width]) {
              await page.setViewportSize({ width: w, height: 820 });
              await expect
                .poll(() =>
                  sheet.evaluate((el) => el.scrollWidth - el.clientWidth),
                )
                .toBeLessThanOrEqual(1);
              await expect
                .poll(() =>
                  sheet.evaluate((el) => el.getBoundingClientRect().right),
                )
                .toBeLessThanOrEqual(w + 1);
            }
            await expect(
              sheet.getByRole('button', { name: 'Save', exact: true }),
            ).toBeDisabled();
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
          }
          expect((await calls()).filter((c) => !c.ok)).toEqual([]);
          console.log(width, reader, tab, 'ok');
        }
        if (reader) {
          for (const [path, name] of [
            ['default-access', 'New default scope'],
            ['sharing-rules', 'New sharing rule'],
            ['restriction-rules', 'New restriction rule'],
          ]) {
            await mount('/settings/' + path + '?reader&create=1');
            const sheet = page.getByRole('dialog', { name });
            await expect(sheet).toBeVisible();
            await expect(
              sheet.getByRole('button', { name: 'Save', exact: true }),
            ).toHaveCount(0);
            const inputs = sheet.getByRole('textbox');
            await expect(inputs.first()).toBeVisible();
            for (const control of await inputs.all())
              await expect(control).toBeDisabled();
            await sheet
              .getByRole('button', { name: 'Cancel', exact: true })
              .click();
            await expect(sheet).toHaveCount(0);
            await expect(button(name)).toHaveCount(0);
            expect((await calls()).filter((c) => !c.ok)).toEqual([]);
            console.log(width, path, 'reader deep link ok');
          }
        }
      } catch (e) {
        console.error(
          (await page.locator('body').ariaSnapshot()).slice(-1300),
          await calls(),
        );
        throw e;
      }
    }
  },
);
