import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferValue } from './transfer-select.js';
const capture = process.env.OFFICE_K12_PROFILE_NAVIGATION;
await inspectApp(
  'tests/playwright/office-directory-fixture.jsx',
  async (page, width, mount) => {
    page.setDefaultNavigationTimeout(30000);
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      Reflect.set(window, 'reportShell', true);
    });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const link = (name: string) =>
      page.getByRole('link', { name, exact: true }).first();
    const view = page.getByRole('button', { name: /^View( ·|$)/ }).first();
    const nav = async (name: string) => {
      if (width < 768) await button('Open navigation').click();
      await link(name).click();
    };
    const profile = async (id: string) => {
      const url = page.url();
      if (width < 768) await button('Open navigation').click();
      const brand = page.locator('[data-office-switch]:visible');
      await brand.click();
      await page.locator(`[data-profile-choice="${id}"]`).click();
      await expect(page).toHaveURL(/\/arbeitsprofile\?work=/u);
      const query = new URL(page.url()).searchParams;
      expect(query.get('work')).toBe(id);
      expect(query.get('revision')).toBe('1');
      await expect(
        page.getByRole('heading', {
          name: id === 'north' ? 'North sample' : 'South sample',
          exact: true,
        }),
      ).toBeVisible();
      expect(page.context().pages()).toHaveLength(1);
      await page.goBack();
      await expect(page).toHaveURL(url);
    };
    const sections = page.getByRole('navigation', {
      name: 'Sections of the reports',
    });
    const section = (name: string) =>
      sections.getByRole('button', { name, exact: true });
    const check = async () => {
      expect(
        await page.evaluate(() =>
          (
            Reflect.get(window, 'calls') as { ok: boolean; path: string }[]
          ).filter((c: { ok: boolean }) => !c.ok),
        ),
      ).toEqual([]);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    };
    const grants = async (report: boolean, country: boolean) =>
      page.evaluate(
        ([r, c]) =>
          (
            Reflect.get(window, 'grants') as (
              report: boolean,
              country: boolean,
              profile?: boolean,
            ) => void
          )(r, c),
        [report, country],
      );
    const sample = link('Test Workshop');
    const name = page.getByRole('textbox', { name: 'View name' });
    const base = '/companies?panel=list';
    const tests = [
      async () => {
        await mount('/jobs');
        await button('Start jobs').click();
        const work = page.getByRole('combobox', { name: 'Work profile' });
        const north = page.getByText('Review north', { exact: true }),
          south = page.getByText('Review south', { exact: true });
        await expect(north).toBeVisible();
        await chooseTransferValue(work, 'south');
        await expect(north).toHaveCount(0);
        await expect(south).toBeVisible();
        await expect(link('Edit')).toHaveAttribute('href', /profile=south/);
        await chooseTransferValue(work, 'north');
        await expect(north).toBeVisible();
        await expect(button('Run now')).toBeEnabled();
        await expect(south).toHaveCount(0);
        await page.evaluate(() =>
          (
            Reflect.get(window, 'grants') as (
              report: boolean,
              country: boolean,
              profile?: boolean,
            ) => void
          )(true, true, false),
        );
        await expect(
          page.getByText('Access denied', { exact: true }),
        ).toBeVisible();
        await expect(north).toHaveCount(0);
        await expect(button('Run now')).toHaveCount(0);
        await check();
        console.log(width, 'profiles ok');
      },
      async () => {
        await mount('/reports');
        for (const [tab, title, entity, metric, id] of [
          ['Key figures', 'Weighted pipeline', 'opportunities', 'open', 'deal'],
          [
            'Key figures',
            'Won this month',
            'opportunities',
            'wonThisMonth',
            'deal',
          ],
          [
            'Key figures',
            'New leads this month',
            'leads',
            'newThisMonth',
            'lead',
          ],
          ['Sales performance', 'Customers', 'companies', 'customers', 'firm'],
          [
            'This month',
            'Converted this month',
            'leads',
            'convertedThisMonth',
            'lead',
          ],
          [
            'This month',
            'Completed this month',
            'tasks',
            'completedThisMonth',
            'task',
          ],
          [
            'This month',
            'Churned this month',
            'companies',
            'churnedThisMonth',
            'firm',
          ],
          [
            'This month',
            'Approved this month',
            'approvals',
            'approvedThisMonth',
            'review',
          ],
          [
            'This month',
            'Rejected this month',
            'approvals',
            'rejectedThisMonth',
            'review',
          ],
        ]) {
          if ((await section(tab).getAttribute('aria-pressed')) !== 'true')
            await section(tab).click();
          await page.getByText(title, { exact: true }).first().click();
          await expect(page).toHaveURL(
            'http://localhost/' +
              entity +
              '?metric=' +
              metric +
              '&scope=all&reportFrom=team%3A' +
              (tab === 'Key figures'
                ? 'keyFigures'
                : tab === 'Sales performance'
                  ? 'overall'
                  : 'monthBusiness'),
          );
          await expect(
            page.locator('a[href="/' + entity + '/' + id + '"]').first(),
          ).toBeVisible();
          await check();
          const back = link('Back to report');
          await expect(back).toBeVisible();
          await proof(page, 'BERICHT', tab + '-' + entity + '-' + id);
          if (metric === 'completedThisMonth') {
            await back.focus();
            if (process.env.OFFICE_REPORT_SOURCE_CAPTURE)
              await page.screenshot({
                path:
                  process.env.OFFICE_REPORT_SOURCE_CAPTURE +
                  '/metric-' +
                  width +
                  '.png',
                animations: 'disabled',
              });
            await back.press('Enter');
          } else if (metric === 'customers') {
            await grants(false, true);
            await expect(back).toHaveCount(0);
            await grants(true, true);
            await expect(back).toBeVisible();
            await back.click();
          } else await page.goBack();
          await expect(section(tab)).toHaveAttribute('aria-pressed', 'true');
        }
        console.log(width, 'metrics ok');
      },
      async () => {
        await mount(base + '&country=DE&status=customer');
        await expect(sample).toBeVisible();
        await view.click();
        await proof(page, 'BERICHT', 'save-filters');
        await name.fill('German sample');
        await button('Save').click();
        await expect(button('German sample')).toBeVisible();
        await proof(page, 'BERICHT', 'saved');
        await page.keyboard.press('Escape');
        await expect(view).toBeFocused();
        await profile('north');
        await expect(sample).toBeVisible();
        await check();
        await mount(base + '&otherUser');
        await profile('south');
        await view.click();
        await expect(name).toBeVisible();
        await proof(page, 'BERICHT', 'edit');
        await proof(page, 'BERICHT', 'other-account');
        await expect(button('German sample')).toHaveCount(0);
        await check();
        await mount(base);
        await view.click();
        await button('German sample').click();
        await proof(page, 'BERICHT', 'reapplied');
        await expect(page).toHaveURL(/country=DE/);
        expect(new URL(page.url()).searchParams.get('status')).toBe('customer');
        await expect(sample).toBeVisible();
        await expect(view).toBeFocused();
        await sample.click();
        await expect(
          page.getByRole('heading', { level: 1, name: /Test Workshop/ }),
        ).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/country=DE/);
        expect(new URL(page.url()).searchParams.get('status')).toBe('customer');
        await expect(sample).toBeVisible();
        await view.click();
        await expect(button('German sample')).toBeVisible();
        expect(
          await page.evaluate(() => Reflect.get(window, 'calls')),
        ).toContainEqual(
          expect.objectContaining({
            path: 'companies',
            query: expect.objectContaining({
              country: 'DE',
              status: 'customer',
            }),
          }),
        );
        await grants(true, false);
        await expect(page.getByText(/This view is unavailable/)).toBeVisible();
        await proof(page, 'BERICHT', 'unavailable');
        await expect(sample).toHaveCount(0);
        await expect(button('German sample')).toHaveCount(0);
        await expect(page.getByText('Germany', { exact: true })).toHaveCount(0);
        if (capture && width === 390)
          await page.screenshot({
            path: capture + '/target-saved-view-mobile-after-revocation.png',
            animations: 'disabled',
          });
        await button('Reset view').click();
        await expect(sample).toBeVisible();
        await view.click();
        await button('German sample').click();
        await expect(page.getByRole('alert')).toBeVisible();
        await proof(page, 'BERICHT', 'error');
        expect(new URL(page.url()).searchParams.has('country')).toBe(false);
        await page.keyboard.press('Escape');
        await check();
        console.log(width, 'views ok');
      },
      async () => {
        await mount(base);
        await expect(sample).toBeVisible();
        await nav('Sample reports');
        await expect(section('Key figures')).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await section('Team').click();
        await expect(page.getByText('Sample seller 2')).toBeVisible();
        await grants(true, true);
        await expect(page.getByText('Sample seller 3')).toBeVisible();
        await expect(page.getByText('Sample seller 2')).toHaveCount(0);
        await button('Mine').click();
        await expect(button('Mine')).toHaveAttribute('aria-pressed', 'true');
        expect(new URL(page.url()).searchParams.has('section')).toBe(false);
        await button('Team').click();
        await expect(section('Team')).toBeVisible();
        await profile('south');
        await expect(section('Key figures')).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        for (const label of [
          'Sales performance',
          'Revenue and forecast',
          'This month',
          'Losses and pace',
          'Lead sources',
          'Team',
        ]) {
          await section(label).click();
          await expect(section(label)).toHaveAttribute('aria-pressed', 'true');
          await expect(
            page.getByRole('region', { name: label, exact: true }),
          ).toBeVisible();
          await check();
        }
        await expect(page.getByText('Sample seller 3')).toBeVisible();
        await profile('north');
        await expect(section('Team')).toHaveAttribute('aria-pressed', 'true');
        await grants(true, true);
        await expect(page.getByText('Sample seller 4')).toBeVisible();
        await expect(page.getByText('Sample seller 3')).toHaveCount(0);
        await button('Mine').click();
        await expect(button('Mine')).toHaveAttribute('aria-pressed', 'true');
        expect(new URL(page.url()).searchParams.has('section')).toBe(false);
        await expect(section('Team')).toHaveCount(0);
        await expect(section('Key figures')).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        await page.getByText('Open pipeline', { exact: true }).first().click();
        await expect(page).toHaveURL(/opportunities\?metric=open&scope=mine/);
        await expect(
          page.getByRole('link', { name: /Sample deal\b/ }),
        ).toHaveAttribute('href', '/opportunities/deal');
        await page.goBack();
        await expect(button('Mine')).toHaveAttribute('aria-pressed', 'true');
        expect(new URL(page.url()).searchParams.has('section')).toBe(false);
        await page.reload();
        await expect(button('Mine')).toHaveAttribute('aria-pressed', 'true');
        expect(new URL(page.url()).searchParams.has('section')).toBe(false);
        await grants(false, true);
        await expect(
          page.getByText('Access denied', { exact: true }),
        ).toBeVisible();
        await expect(sections).toHaveCount(0);
        await check();
        await grants(true, true);
        await expect(section('Key figures')).toBeVisible();
        await check();
        console.log(width, 'reports ok');
      },
    ];
    const errors = [];
    for (const test of tests)
      try {
        await test();
      } catch (e) {
        console.error(
          page.url(),
          (await page.locator('body').ariaSnapshot()).slice(0, 970),
          await page.evaluate(() =>
            (
              Reflect.get(window, 'calls') as { ok: boolean; path: string }[]
            ).map((c: { path: string }) => c.path),
          ),
          String(e).slice(0, 320),
        );
        errors.push(e);
      }
    if (errors.length) throw errors[0];
  },
  capture ? [390] : [320, 390, 1280, 1440],
  'reload',
);
