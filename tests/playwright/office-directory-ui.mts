import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-directory-fixture.jsx',
  async (page, width, mount) => {
    const fit = async () =>
      expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const company = page
      .getByRole('link', { name: 'Test Workshop', exact: true })
      .first();
    const contact = page
      .getByRole('link', { name: 'Test Buyer', exact: true })
      .first();
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { path: string; ok: boolean }[],
      );
    for (const path of ['/companies', '/contacts']) {
      await mount(path + '?panel=list');
      const self = path === '/companies' ? company : contact;
      try {
        await expect(self).toBeVisible();
        await expect(tab('List')).toHaveAttribute('aria-selected', 'true');
        await fit();
        const filter = page.getByRole('button', {
          name: 'Filters · Name',
          exact: true,
        });
        await filter.click();
        await expect(filter).toHaveAttribute('aria-expanded', 'true');
        await proof(page, 'LEGACY', path + '-filter');
        await page.keyboard.press('Escape');
        await expect(filter).toBeFocused();
        if (path === '/contacts') {
          await expect(company).toHaveAttribute('href', '/companies/firm');
          await company.click();
          if (width >= 768) {
            const drawer = page.getByRole('dialog', { name: 'Companies' });
            await expect(
              drawer.getByRole('heading', { name: 'Test Workshop' }),
            ).toBeVisible();
            await expect(
              drawer.getByRole('button', { name: 'Open full page' }),
            ).toHaveAttribute('href', '/companies/firm');
            await fit();
            await page.keyboard.press('Escape');
            await expect(drawer).toHaveCount(0);
          } else {
            await expect(
              page.getByRole('heading', { name: 'Test Workshop' }),
            ).toBeVisible();
            await expect(page.getByRole('dialog')).toHaveCount(0);
            await page
              .getByRole('button', { name: 'Back', exact: true })
              .click();
          }
          await expect(tab('List')).toHaveAttribute('aria-selected', 'true');
        }
        await self.click();
        await expect(page).toHaveURL(new RegExp(path + '/(firm|person)$'));
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: path === '/companies' ? /Test Workshop/ : /Test Buyer/,
          }),
        ).toBeVisible();
        await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
        await fit();
        await proof(page, 'LEGACY', path + '-detail');
        await tab('Profile').click();
        await expect(tab('Profile')).toHaveAttribute('aria-selected', 'true');
        if (path === '/contacts') {
          await expect(
            page.getByText('sample@example.test', { exact: true }),
          ).toBeVisible();
          await expect(
            page.getByText('Versand gesperrt', { exact: true }),
          ).toBeVisible();
        }

        await fit();
        await proof(page, 'LEGACY', path + '-profile');
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(tab('List')).toHaveAttribute('aria-selected', 'true');
        await expect(self).toBeVisible();
        const log = await calls();
        expect(log.filter((c) => !c.ok)).toEqual([]);
        for (const expected of [
          'workspace/accessRevision',
          'workspace/next/directory',
          path.slice(1),
          path === '/companies' ? 'companies/firm' : 'contacts/person',
        ])
          expect(log.map((c) => c.path)).toContain(expected);
        console.log('PASS', width, path);
      } catch (e) {
        console.error(await calls(), await page.locator('body').ariaSnapshot());
        throw e;
      }
    }
  },
  [320, 390, 820, 1280, 1440],
  true,
);
