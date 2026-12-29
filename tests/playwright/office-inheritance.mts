import { inspectMembership } from './office-inheritance-data.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
const decisions = await inspectMembership();
await inspectApp(
  'tests/playwright/office-permissions-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const origins = page.getByRole('region', { name: 'Role assignments' });
    const roles = page.locator('[data-slot=checked-roles]');
    const allowed = page.locator('[data-slot=allowed-list]');
    const calls = () =>
      page.evaluate(
        () =>
          Reflect.get(window, 'calls') as {
            ok: boolean;
            path: string;
            method: string;
          }[],
      );
    const fit = async (w: number) =>
      expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(w + 1);
    try {
      await page.addInitScript((data) => {
        Reflect.set(window, 'inspections', data);
      }, decisions);
      await mount('/settings/roles/review/edit?membership&inherit');
      await page.getByRole('tab', { name: 'Members' }).click();
      await page.getByRole('link', { name: 'Check permissions' }).click();
      await expect(roles.getByRole('listitem')).toHaveCount(2);
      await expect(
        origins.getByText('Review team').locator('..'),
      ).toContainText('Assigned directly');
      await expect(
        origins.getByText('Regional directory').locator('..'),
      ).toContainText('Inherited from team local-group');
      await expect(roles).toContainText('Review team');
      await expect(roles).toContainText('Regional directory');
      await expect(
        allowed.getByText('Read sample').locator('..'),
      ).toContainText('from Review team, Regional directory');
      await expect(
        allowed.getByText('Update sample').locator('..'),
      ).toContainText('from Regional directory');
      await expect(
        allowed.getByText('Update sample').locator('..'),
      ).not.toContainText('Review team');
      await fit(width);
      await page.getByRole('tab', { name: 'Check one operation' }).click();
      await expect(allowed).toHaveCount(0);
      const verdict = page.locator('[data-slot=permission-verdict]');
      const links = page.locator('[data-slot=permission-step-role]');
      await page.locator('#permission-check-resource').click();
      await page.getByRole('option', { name: /Directory example/ }).click();
      await expect(verdict).toHaveAttribute('data-effect', 'permit');
      await expect(links).toHaveCount(2);
      const region = page.getByRole('link', { name: 'Regional records' });
      await expect(region).toHaveAttribute(
        'href',
        '/settings/default-access?rule=sharing-rules&edit=local',
      );
      await expect(page.getByText('Other team records')).toHaveCount(0);
      await page.locator('#permission-check-action').click();
      await page.getByRole('option', { name: 'Update sample' }).click();
      await expect(links).toHaveCount(1);
      await expect(region).toHaveCount(0);
      await expect(links).toHaveText('Regional directory');
      await expect(links).toHaveAttribute(
        'href',
        '/settings/roles/regional/edit',
      );
      await fit(width);
      await page.getByRole('tab', { name: 'All permissions' }).click();
      await expect(allowed).toBeVisible();
      await button('Choose another user').click();
      await expect(origins).toHaveCount(0);
      await expect(roles).toHaveCount(0);
      await expect(allowed).toHaveCount(0);
      await page.getByRole('button', { name: /Casey Example/ }).click();
      await expect(origins).toContainText('Inherited from team local-group');
      await expect(origins).not.toContainText('Assigned directly');
      await expect(roles.getByRole('listitem')).toHaveCount(1);
      await expect(roles).toContainText('Regional directory');
      await expect(
        allowed.getByText('Update sample').locator('..'),
      ).toContainText('from Regional directory');
      await expect(allowed).not.toContainText('Review team');
      await button('Choose another user').click();
      await page.getByRole('button', { name: /Bea Example/ }).click();
      await expect(origins).toContainText('No roles assigned.');
      await expect(page.getByText('This user holds no role.')).toBeVisible();
      await expect(
        page.getByText('This user may do nothing configurable.'),
      ).toBeVisible();
      await expect(page.getByText('Regional directory')).toHaveCount(0);
      await page.getByRole('tab', { name: 'Check one operation' }).click();
      await expect(verdict).toHaveAttribute('data-effect', 'deny');
      await expect(links).toHaveCount(0);
      await expect(region).toHaveCount(0);
      await fit(width);
      // An absent source list differs from a confirmed empty assignment list.
      await button('Choose another user').click();
      await page.evaluate(() => {
        const data = Reflect.get(window, 'inspections') as {
          casey: { configured: { sets?: unknown[] } };
        };
        delete data.casey.configured.sets;
      });
      await page.getByRole('button', { name: /Casey Example/ }).click();
      await expect(origins.getByRole('alert')).toContainText(
        'could not be loaded',
      );
      await page.evaluate(
        (data) => Reflect.set(window, 'inspections', data),
        decisions,
      );
      await origins.getByRole('button', { name: 'Retry' }).click();
      await expect(origins).toContainText('Inherited from team local-group');
      await expect(origins).not.toContainText('Assigned directly');
      await fit(width);
      const reads = await calls();
      expect(
        reads.filter(
          (r) =>
            !r.ok ||
            (r.method !== 'GET' &&
              ![
                'authorization/inspector/batchDecide',
                'authorization/inspector/decide',
              ].includes(r.path)),
        ),
      ).toEqual([]);
      console.log(width, 'inheritance ok');
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(-1550),
        await calls(),
      );
      throw e;
    }
  },
);
