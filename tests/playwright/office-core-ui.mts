import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-directory-fixture.jsx',
  async (page, width, mount) => {
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const fit = async () =>
      expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { path: string; ok: boolean }[],
      );
    for (const [entity, id] of Object.entries({
      leads: 'lead',
      opportunities: 'deal',
      tasks: 'task',
      approvals: 'review',
    })) {
      const path = '/' + entity;
      const target = path + '/' + id;
      const query = '?view=list&panel=list#test';
      await mount('/crm' + path + query);
      try {
        await expect(page).toHaveURL('http://localhost' + path + query);
        const title = new RegExp(
          'Sample ' + (entity === 'approvals' ? 'approval' : id),
        );
        const link = page.getByRole('link', { name: title });
        await expect(link).toHaveAttribute('href', target);
        await expect(tab('List')).toHaveAttribute('aria-selected', 'true');
        await fit();
        await tab('Board').click();
        await expect(tab('Board')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByText(title).first()).toBeVisible();
        if (entity === 'approvals') {
          // The applicant may withdraw their own pending request even without approver rights.
          const card = page.locator('[data-board-card]');
          await expect(card).toHaveAttribute('draggable', 'true');
          const transfer = await page.evaluateHandle(() => new DataTransfer());
          try {
            await card.dispatchEvent('dragstart', { dataTransfer: transfer });
            const targets = page.locator('[data-ai-office-drop-target=true]');
            await expect(targets).toHaveCount(1);
            await expect(targets).toHaveAttribute(
              'data-ai-office-group',
              'withdrawn',
            );
            const denied = page.locator(
              'section[data-ai-office-group=approved]',
            );
            await denied.dispatchEvent('drop', { dataTransfer: transfer });
            await expect(page.getByRole('dialog')).toHaveCount(0);
            await card.dispatchEvent('dragend', { dataTransfer: transfer });
            await expect(targets).toHaveCount(0);
            await card.dispatchEvent('dragstart', { dataTransfer: transfer });
            await targets.dispatchEvent('dragover', { dataTransfer: transfer });
            await targets.dispatchEvent('drop', { dataTransfer: transfer });
            await card.dispatchEvent('dragend', { dataTransfer: transfer });
            const guard = page.getByRole('dialog', {
              name: /Withdraw.*Sample approval/,
            });
            await expect(guard).toBeVisible();
            await fit();
            await guard.getByRole('button', { name: 'Cancel' }).click();
            await expect(guard).toHaveCount(0);
            await expect(
              page.locator(
                'section[data-ai-office-group=pending] [data-board-card]',
              ),
            ).toHaveCount(1);
          } finally {
            await transfer.dispose();
          }
        } else
          await expect(page.locator('.ai-office-drag-handle')).toHaveCount(0);
        await fit();
        if (entity === 'tasks') {
          await tab('Calendar').click();
          await expect(tab('Calendar')).toHaveAttribute(
            'aria-selected',
            'true',
          );
          await fit();
        }
        await tab('List').click();
        await expect(tab('List')).toHaveAttribute('aria-selected', 'true');
        await link.click();
        await expect(page).toHaveURL('http://localhost' + target);
        await expect(
          page.getByRole('heading', { level: 1, name: title }),
        ).toBeVisible();
        await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
        await fit();
        if (entity === 'tasks') {
          const prep = page.getByRole('button', {
            name: 'AI prep',
            exact: true,
          });
          await expect(prep).toBeDisabled();
          await prep.hover();
          await expect(
            page.locator('[data-slot=tooltip-content]:visible'),
          ).toContainText('No AI model is set up yet');
          await page.keyboard.press('Escape');
        }
        await tab('Timeline').click();
        await expect(tab('Timeline')).toHaveAttribute('aria-selected', 'true');
        await fit();
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(tab('List')).toHaveAttribute('aria-selected', 'true');
        await expect(link).toBeVisible();
        const log = await calls();
        expect(log.filter((c) => !c.ok)).toEqual([]);
        for (const expected of [
          entity,
          entity + '/' + id,
          'workspace/accessRevision',
          'workspace/fieldLabels',
        ])
          expect(log.map((c) => c.path)).toContain(expected);
        console.log('PASS', width, path);
      } catch (e) {
        console.error(
          path,
          await calls(),
          (await page.locator('body').ariaSnapshot()).slice(0, 2400),
        );
        throw e;
      }
    }
    await mount('/crm/accounts/firm/profile?source=test#record');
    await expect(page).toHaveURL(
      'http://localhost/companies/firm/profile?source=test#record',
    );
    await expect(tab('Profile')).toHaveAttribute('aria-selected', 'true');
    await expect(
      page.getByRole('heading', { name: 'Test Workshop' }),
    ).toBeVisible();
    await fit();
    expect((await calls()).filter((c) => !c.ok)).toEqual([]);
    console.log('PASS', width, 'legacy company profile');
  },
  [320, 390, 1280],
  true,
);
