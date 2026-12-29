import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-permissions-fixture.jsx',
  async (page, width, mount) => {
    const calls = () =>
      page.evaluate(
        () =>
          Reflect.get(window, 'calls') as {
            ok: boolean;
            path: string;
            method: string;
            json?: unknown;
          }[],
      );
    try {
      for (const reader of [false, true])
        for (const [path, name, endpoint] of [
          ['sharing-rules', 'Sharing rule', 'sharingRules'],
          ['restriction-rules', 'Restriction rule', 'restrictionRules'],
          ['default-access', 'Default scope details', 'defaultAccess'],
        ]) {
          await mount(
            '/settings/' +
              path +
              '?existing&edit=sample-rule' +
              (reader ? '&reader' : ''),
          );
          const dialog = page.getByRole('dialog', { name, exact: true });
          await expect(dialog).toBeVisible();
          const save = dialog.getByRole('button', {
            name: 'Save',
            exact: true,
          });
          const title = dialog.getByRole('textbox', { name: 'Rule name' });
          const isDefault = path === 'default-access';
          if (reader) {
            await expect(save).toHaveCount(0);
            await expect(
              dialog.getByRole('button', { name: 'Delete' }),
            ).toHaveCount(0);
            if (!isDefault) await expect(title).toBeDisabled();
            await page.keyboard.press('Escape');
          } else {
            await expect(save).toBeDisabled();
            if (isDefault) {
              await dialog.getByRole('combobox').nth(2).click();
              await page.getByRole('option', { name: 'All records' }).click();
            } else {
              await expect(title).toHaveValue('Sample policy');
              await title.fill('Edited policy');
            }
            for (const w of width === 1280 ? [390, 320, 1280] : [width]) {
              await page.setViewportSize({ width: w, height: 820 });
              await expect
                .poll(() =>
                  dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
                )
                .toBeLessThanOrEqual(1);
              if (!isDefault) await expect(title).toHaveValue('Edited policy');
            }
            await save.click();
          }
          await expect(dialog).toHaveCount(0);
          const log = await calls();
          expect(log.filter((c) => !c.ok)).toEqual([]);
          const writes = log.filter((c) => c.method !== 'GET');
          expect(writes).toHaveLength(reader ? 0 : 1);
          if (!reader) {
            expect(writes[0]).toMatchObject({
              method: 'PATCH',
              path: 'authorization/' + endpoint + '/sample-rule',
            });
            if (isDefault) {
              expect(writes[0].json).toEqual({
                actions: [
                  { action: 'read', selection: { type: 'all' } },
                  { action: 'update', selection: { type: 'all' } },
                ],
              });
            } else {
              expect(writes[0].json).toEqual({
                title: 'Edited policy',
                reason: 'Previous reason',
                subjects: [{ type: 'user', id: 'alex+one' }],
                actions: [
                  {
                    action: 'read',
                    selection:
                      path === 'sharing-rules'
                        ? { type: 'records', ids: ['local'] }
                        : { type: 'all' },
                  },
                ],
              });
            }
            const reopen = page
              .locator('a[href*="edit=sample-rule"]:visible')
              .first();
            await reopen.click();
            await expect(dialog).toBeVisible();
            if (!isDefault) await expect(title).toHaveValue('Edited policy');
            else
              await expect(dialog.getByRole('combobox').nth(2)).toContainText(
                'All records',
              );
            await expect(save).toBeDisabled();
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
          }
          console.log(width, reader, path, 'edit ok');
        }
      await mount('/settings/sharing-rules?existing&edit=sample-rule');
      const sheet = page.getByRole('dialog', {
        name: 'Sharing rule',
        exact: true,
      });
      const title = sheet.getByRole('textbox', { name: 'Rule name' });
      await title.fill('Unsaved title');
      await page.evaluate(() => Reflect.set(window, 'changeRule', true));
      await sheet.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(sheet.getByText(/This rule changed/)).toBeVisible();
      await expect(title).toHaveValue('Unsaved title');
      expect(
        (await calls()).filter((c) => c.method !== 'GET' || !c.ok),
      ).toEqual([]);
      console.log(width, 'conflict ok');
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(-1800),
        await calls(),
      );
      throw e;
    }
  },
);
