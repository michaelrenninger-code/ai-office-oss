import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-admin-fixture.jsx',
  async (page, width, mount) => {
    for (const reader of process.env.OFFICE_READER_ONLY === '1'
      ? [true]
      : [false, true])
      for (const path of [
        '/settings/users',
        '/settings/roles',
        '/me/api-keys',
      ]) {
        await mount(path + (reader ? '?reader' : ''));
        const shot = (name: string) =>
          proof(
            page,
            path.startsWith('/me') ? 'ACCOUNT' : 'ADMIN',
            path + '-' + name,
          );
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const fit = async () =>
          expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth),
            )
            .toBeLessThanOrEqual(width + 1);
        const dialog = page.locator(
          '[role="dialog"]:visible,[role="alertdialog"]:visible',
        );
        const inspect = async (name: string, menu?: string) => {
          if (name === 'Alice') await page.getByRole('link', { name }).click();
          else if (menu) {
            await button(menu).click();
            await expect(
              page.getByRole('menuitem', { name, exact: true }),
            ).toBeVisible();
            await shot(menu);
            await page.getByRole('menuitem', { name, exact: true }).click();
          } else await button(name).click();
          await expect(dialog).toBeVisible();
          await expect(dialog).toHaveAccessibleName(/.+/);
          await fit();
          await expect
            .poll(() =>
              dialog.evaluate((el) => {
                const box = el.getBoundingClientRect();
                return (
                  box.left >= -1 &&
                  box.right <= innerWidth + 1 &&
                  el.scrollWidth <= el.clientWidth + 1
                );
              }),
            )
            .toBe(true);
          if (name === 'Invite users')
            await dialog.locator('textarea').fill('draft@example.test');
          if (name === 'Reset password')
            await expect(dialog.locator('input[type=password]')).toHaveCount(2);
          if (name === 'Delete') await expect(dialog).toContainText('Alice');
          if (name === 'New user' || name === 'Alice')
            await expect(dialog.getByRole('textbox').first()).toBeVisible();
          if (name === 'Alice')
            await expect(dialog.locator('input').first()).toHaveValue('Alice');
          await shot(name);
          const cancel = dialog
            .getByRole('button', { name: /^Cancel/ })
            .first();
          if (await cancel.isVisible()) await cancel.click();
          else await page.keyboard.press('Escape');
          const discard = page.getByRole('alertdialog', {
            name: 'Discard changes?',
          });
          if (name === 'Invite users') {
            await expect(discard).toBeVisible();
            await shot('discard');
            await discard.getByRole('button', { name: 'Keep editing' }).click();
            await expect(dialog.locator('textarea')).toHaveValue(
              'draft@example.test',
            );
            await cancel.click();
          }
          await expect
            .poll(
              async () =>
                (await discard.isVisible()) || (await dialog.count()) === 0,
            )
            .toBe(true);
          if (await discard.isVisible())
            await discard
              .getByRole('button', { name: 'Discard', exact: true })
              .click();
          await expect(dialog).toHaveCount(0);
        };
        try {
          if (path === '/settings/users') {
            await expect(
              page.getByText('Review team', { exact: true }),
            ).toBeVisible();
            if (!reader) {
              await inspect('Invite users');
              await inspect('Reset password', 'Actions for Alice');
              await inspect('Delete', 'Actions for Alice');
              await expect(
                button('Actions for "pending@example.test"'),
              ).toBeVisible();
              await inspect('Revoke', 'Actions for "pending@example.test"');
              await inspect('New user');
              await inspect('Alice');
            } else {
              await expect(
                page.getByRole('link', { name: 'Alice' }),
              ).toHaveCount(0);
              for (const name of [
                'Actions for Alice',
                'Invite users',
                'New user',
                'Revoke',
              ])
                await expect(button(name)).toHaveCount(0);
            }
          } else if (path === '/settings/roles') {
            await expect(
              page.getByRole('complementary', { name: 'Roles' }),
            ).toBeVisible();
            await expect(
              page.getByRole('tab', { name: 'Roles', exact: true }),
            ).toHaveCount(reader ? 0 : 1);
            await expect(
              page
                .getByText('Review team', { exact: true })
                .filter({ visible: true })
                .first(),
            ).toBeVisible();
            await expect(
              page.getByRole('tab', { name: 'Permission check' }),
            ).toHaveCount(reader ? 0 : 1);
            if (reader) {
              await expect(button('New role')).toHaveCount(0);
              await expect(button('Actions for Review team')).toHaveCount(0);
            } else {
              await inspect('New role');
              for (const name of [
                'Edit role',
                'Duplicate as new role',
                'Delete role',
              ])
                await inspect(name, 'Actions for Review team');
            }
          } else {
            await expect(
              page.getByRole('link', { name: 'Example only' }),
            ).toHaveAttribute('href', '/me/api-keys/sample');
            await expect(button('New key')).toHaveCount(reader ? 0 : 1);
            await expect(
              page.getByRole('cell', { name: 'Same as me' }),
            ).toBeVisible();
            if (!reader) {
              await inspect('Rotate');
              await inspect('Revoke');
            }
          }
          await fit();
          const calls = await page.evaluate(
            () => Reflect.get(window, 'calls') as { ok: boolean }[],
          );
          await shot(reader ? 'reader' : 'manage');
          expect(calls.length).toBeGreaterThan(0);
          expect(calls.filter((c: { ok: boolean }) => !c.ok)).toEqual([]);
          console.log('PASS', width, path, reader);
        } catch (e) {
          console.error(
            await page.evaluate(() => Reflect.get(window, 'calls')),
            await page.locator('body').ariaSnapshot(),
          );
          throw e;
        }
      }
  },
);
