import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
// Run with the clarification UI from 4c310fca or later.
await inspectApp(
  'tests/playwright/office-shell-history-fixture.jsx',
  async (page, width, mount) => {
    await page.addInitScript(() => {
      Reflect.set(window, 'askLocal', true);
    });
    await mount('/contacts');
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    if (width < 768) await button('Toggle Sidebar').click();
    await page.getByRole('link', { name: 'Flow library' }).click();
    await page.locator('section.launch [data-control-id=new]').first().click();
    await page.locator('#guide-name').fill('Example');
    await button('Send · Use name').click();
    await page.locator('#guide-search').fill('Local request');
    await button('Clarify with model').click();
    await button('Confirm model request').click();
    const answer = page.getByRole('textbox', { name: 'Your answer' });
    await answer.fill('Local field');
    await page.goBack();
    await expect(button('Cancel')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(answer).toBeFocused();
    await expect(answer).toHaveValue('Local field');
    await expect(page).toHaveURL(/ablaeufe$/);
    await expect(page.locator('#guide-search')).toHaveValue('Local request');
    await button('Manual').click();
    await button('Design with agent').click();
    await expect(answer).toHaveValue('Local field');
    await page.goBack();
    await button('Confirm').click();
    await expect(
      page.getByRole('heading', { name: 'Local directory' }),
    ).toBeVisible();
    const log = await page.evaluate(
      () =>
        Reflect.get(window, 'calls') as {
          ok: boolean;
          method: string;
          path: string;
        }[],
    );
    expect(log.filter((c) => !c.ok)).toEqual([]);
    expect(log.filter((c) => c.method !== 'GET').map((c) => c.path)).toEqual(
      Array(2).fill('systemSettings/officeFlows/proposal/develop'),
    );
    console.log(width, 'clarification history ok');
  },
  [320, 390, 1280],
  'reload',
);
