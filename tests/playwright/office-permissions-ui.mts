import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-permissions-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const box = (name: string) =>
      page.getByRole('checkbox', { name, exact: true });
    const fit = async () =>
      expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { path: string; ok: boolean }[],
      );
    const auth = '/settings/authentication';
    for (const path of [
      '/settings/roles/review/edit',
      '/settings/roles/review/edit?reader',
      '/settings/roles/create',
      '/settings/api-keys',
      '/settings/api-keys?reader',
      '/settings/api-keys/members',
      '/settings/api-keys/rules',
      '/settings/api-keys/rules?reader',
      '/me/security',
      auth + '?retry',
      auth + '/sso',
      auth + '/passkey',
      auth + '/two-factor',
    ]) {
      if (
        process.env.OFFICE_ROLE_EDIT_ONLY === '1' &&
        !path.startsWith('/settings/roles/review/edit')
      )
        continue;
      if (process.env.OFFICE_READER_ONLY === '1' && !path.endsWith('?reader'))
        continue;
      await mount(path);
      const reader = path.endsWith('?reader');
      const checkEditor = async (
        control: import('@playwright/test').Locator,
      ) => {
        if (reader) await expect(control).toBeDisabled();
        else await expect(control).toBeEnabled();
      };
      try {
        if (path.includes('/roles/')) {
          const creating = path.endsWith('/create');
          await expect(box('Companies')).toBeVisible();
          await expect(box('Companies')).not.toBeChecked();
          await checkEditor(box('Companies'));
          if (creating) {
            await page
              .getByRole('textbox', { name: 'Role name *' })
              .fill('Local draft');
            await page
              .getByRole('textbox', { name: 'Key *' })
              .fill('local-draft');
          } else
            await expect(
              page.getByRole('heading', { name: 'Review team' }),
            ).toBeVisible();
          if (!reader) await box('Companies').click();
          await tab('Operations').click();
          await expect(box('Read sample')).toBeChecked({ checked: !creating });
          await expect(box('Update sample')).not.toBeChecked();
          for (const name of ['Read sample', 'Update sample'])
            await checkEditor(box(name));
          await fit();
          if (reader) {
            await expect(button('Review and save')).toHaveCount(0);
            await expect(
              page.getByText('These permissions are read-only.'),
            ).toBeVisible();
          } else {
            await box('Update sample').click();
            await expect(box('Update sample')).toBeChecked();
            await button('Review and save').click();
            const review = page.getByRole('dialog', { name: 'Review changes' });
            await expect(review).toContainText('Companies');
            await expect(review).toContainText('Update sample');
            await fit();
            await button('Back to editing').click();
            await expect(box('Update sample')).toBeChecked();
            await button('Discard changes').click();
            if (creating) {
              const guard = page.getByRole('alertdialog', {
                name: 'Discard changes?',
              });
              await guard.getByRole('button', { name: 'Cancel' }).click();
              await expect(box('Update sample')).toBeChecked();
              await button('Discard changes').click();
              await guard.getByRole('button', { name: 'Confirm' }).click();
              await expect(
                page.getByRole('heading', { name: 'Review team' }),
              ).toBeVisible();
              await tab('Operations').click();
            }
            await expect(box('Update sample')).not.toBeChecked();
            await expect(box('Read sample')).toBeChecked();
            await tab('Page access').click();
            await expect(box('Companies')).not.toBeChecked();
          }
        } else if (path.includes('/api-keys')) {
          if (path.endsWith('/members')) {
            await expect(page.getByText('No keys match.')).toBeVisible();
          } else if (path.includes('/rules')) {
            const rule = box(
              'Allow members to create keys with all their permissions',
            );
            await expect(rule).toBeVisible();
            await expect(rule).not.toBeChecked();
            await checkEditor(rule);
          } else {
            await expect(
              page.getByRole('link', { name: 'Example service' }),
            ).toHaveAttribute('href', '/settings/api-keys/service');
            await expect(button('New system key')).toHaveCount(reader ? 0 : 1);
            await button('More actions').click();
            await expect(button('Review member keys')).toHaveAttribute(
              'href',
              '/settings/api-keys/members',
            );
            await expect(button('Key rules')).toHaveAttribute(
              'href',
              '/settings/api-keys/rules',
            );
            await page.keyboard.press('Escape');
            await expect(button('More actions')).toBeFocused();
          }
        } else if (path === '/me/security') {
          await expect(
            page.getByRole('heading', { name: 'Signed-in devices' }),
          ).toBeVisible();
          await button('Change password').click();
          const form = page.getByRole('dialog', { name: 'Change password' });
          await expect(form.locator('input[type=password]')).toHaveCount(3);
          await fit();
          await button('Cancel').click();
          await expect(form).toHaveCount(0);
        } else if (path.endsWith('?retry')) {
          await expect(page.getByRole('alert')).toContainText(
            'Could not load the authentication settings.',
          );
          await button('Retry').click();
          for (const name of [
            'Registration',
            'Password & recovery',
            'Sessions & security',
            'Sign-in methods',
          ]) {
            await tab(name).click();
            await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
            await expect(page.getByRole('tabpanel', { name })).toBeVisible();
            await fit();
          }
          expect(
            (await calls()).filter((c) => c.path === 'authentication/settings'),
          ).toHaveLength(2);
        } else {
          const prompt = page.getByRole('textbox', {
            name: 'Prompt for your development agent',
          });
          await expect(prompt).toHaveValue(/.+/);
          await expect(
            page.getByRole('link', { name: 'Authentication' }),
          ).toHaveAttribute('href', auth);
          if (path.endsWith('/sso')) {
            await button('OIDC').click();
            await expect(button('OIDC')).toHaveAttribute(
              'aria-pressed',
              'true',
            );
            await page
              .getByRole('textbox', { name: 'Identifier' })
              .fill('example');
            await expect(prompt).toHaveValue(/example/);
          }
        }
        await fit();
        const log = await calls();
        expect(log.length).toBeGreaterThan(0);
        expect(log.filter((c) => !c.ok)).toEqual([]);
        console.log('PASS', width, path);
      } catch (e) {
        console.error(
          path,
          await calls(),
          (await page.locator('body').ariaSnapshot()).slice(-2100),
        );
        throw e;
      }
    }
  },
);
