import { proof } from './office-visual-proof.js';
import { inspectMembership } from './office-inheritance-data.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
const decisions = await inspectMembership();
await inspectApp(
  'tests/playwright/office-permissions-fixture.jsx',
  async (page, width, mount) => {
    await page.addInitScript((data) => {
      Reflect.set(window, 'visitInspector', true);
      Reflect.set(window, 'inspections', data);
    }, decisions);
    const origins = page.getByRole('region', { name: 'Role assignments' });
    const checked = page.locator('[data-slot=checked-roles]');
    const check = async () =>
      expect(
        await page.evaluate(() =>
          (
            Reflect.get(window, 'calls') as Array<{
              method: string;
              path: string;
              ok: boolean;
            }>
          ).filter(
            (c: { method: string; path: string; ok: boolean }) =>
              !c.ok ||
              !(
                c.method === 'GET' ||
                (c.method === 'POST' &&
                  [
                    'authorization/inspector/batchDecide',
                    'authorization/inspector/decide',
                  ].includes(c.path))
              ),
          ),
        ),
      ).toEqual([]);
    const verify = async () => {
      await expect(origins).toContainText('Assigned directly');
      await expect(origins).toContainText('Inherited from team local-group');
      await expect(checked.getByRole('listitem')).toHaveCount(2);
      expect(new URL(page.url()).searchParams.get('user')).toBe('alex+one');
      await check();
    };
    try {
      await mount('/settings/roles/review/edit');
      const members = page.getByRole('tab', { name: 'Members' });
      await members.click();
      await page.getByRole('link', { name: 'Check permissions' }).click();
      await verify();
      await proof(page, 'ADMIN', 'inherited-roles');
      await page.goBack();
      await expect(members).toBeVisible();
      await expect(origins).toHaveCount(0);
      await proof(page, 'ADMIN', 'role-members');
      await page.goForward();
      await verify();
      await page.reload();
      await verify();
      await page.evaluate(() => {
        const data = Reflect.get(window, 'inspections') as Record<
          string,
          unknown
        >;
        data['alex+one'] = data.bea;
        (Reflect.get(window, 'refreshAccess') as () => void)();
      });
      await expect(origins).toContainText('No roles assigned.');
      await expect(checked.getByRole('listitem')).toHaveCount(0);
      await expect(page.getByText('This user holds no role.')).toBeVisible();
      await expect(page.getByText('Regional directory')).toHaveCount(0);
      await proof(page, 'ADMIN', 'roles-removed');
      await page.evaluate((data) => {
        Reflect.set(window, 'inspections', data);
        (Reflect.get(window, 'refreshAccess') as () => void)();
      }, decisions);
      await verify();
      console.log(width, 'permission history and revisions ok');
    } catch (e) {
      console.error(
        page.url(),
        (await page.locator('body').ariaSnapshot()).slice(-840),
      );
      throw e;
    }
  },
  [320, 390, 1280, 1440],
  'reload',
);
