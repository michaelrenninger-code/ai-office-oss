import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-conversations-fixture.jsx',
  async (page, width, mount) => {
    page.setDefaultNavigationTimeout(30000);
    // Consume realtime handshakes locally without connecting to a server.
    await page.routeWebSocket('**/*', () => {});
    const failures = [];
    const calls = () =>
      page.evaluate(() => Reflect.get(window, 'calls') as string[]);
    const check = async () => {
      expect((await calls()).filter((c) => !c.startsWith('GET '))).toEqual([]);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
    };
    for (const [path, empty, title, note] of [
      [
        '/whatsapp',
        'No WhatsApp conversations yet',
        'Synthetic visitor',
        'Local visitor note',
      ],
      [
        '/agent-chat',
        'No conversations yet',
        'Synthetic consultation',
        'Local agent note',
      ],
    ]) {
      try {
        await mount(path + '?empty');
        const shot = (state: string) =>
          proof(page, 'CONVERSATIONS', path + '-' + state);
        await expect(page.getByText(empty, { exact: true })).toBeVisible();
        await check();
        await shot('empty');
        await mount(path + '?failure');
        const retry = page
          .getByRole('button', { name: 'Retry', exact: true })
          .first();
        await expect(retry).toBeVisible({ timeout: 12000 });
        await shot('error');
        await page.evaluate(() => Reflect.set(window, 'recover', true));
        await retry.click();
        await expect(
          page.getByText(title, { exact: true }).first(),
        ).toBeVisible();
        await check();
        await shot('recovered');
        await mount(path);
        const row = page.getByText(title, { exact: true }).first();
        await expect(row).toBeVisible();
        await shot('list');
        await row.click();
        await expect(page).toHaveURL(new RegExp(path + '/c1'));
        await expect(
          page.getByText(note, { exact: true }).last(),
        ).toBeVisible();
        await check();
        if (path === '/whatsapp')
          await expect(
            page.getByText(/You may not send WhatsApp messages/),
          ).toBeInViewport({ ratio: 0.99 });
        await shot('detail');
        expect(await calls()).toContain(
          'GET ' +
            (path === '/whatsapp'
              ? 'whatsapp/conversations/c1'
              : 'agents/conversations/c1/messages'),
        );
        if (path === '/whatsapp') {
          const actions = page.getByRole('button', {
            name: 'Actions for Synthetic visitor',
          });
          const remove = page.getByRole('menuitem', {
            name: 'Delete conversation',
          });
          await actions.click();
          await expect(remove).toBeVisible();
          await shot('actions');
          await remove.click();
          const confirmation = page.getByText(/Delete the conversation with/);
          await expect(confirmation).toBeVisible();
          await shot('confirm');
          await page.evaluate(() =>
            (
              Reflect.get(window, 'grant') as (
                allowed: boolean,
                update?: boolean,
              ) => void
            )(true, false),
          );
          await expect(confirmation).toHaveCount(0);
          await expect(
            page.getByText(note, { exact: true }).last(),
          ).toBeVisible();
          await actions.click();
          await expect(page.getByRole('menu')).toBeVisible();
          await expect(remove).toHaveCount(0);
          await expect(
            page.getByRole('button', {
              name: 'Manage WhatsApp connection',
              includeHidden: true,
            }),
          ).toHaveCount(0);
        } else {
          await expect(
            page.getByRole('button', { name: 'Send', exact: true }),
          ).toBeDisabled();
          await page
            .getByRole('button', { name: 'Conversation actions' })
            .click();
          await expect(page.getByRole('menu')).toBeVisible();
        }
        await shot('menu');
        await page.evaluate(() =>
          (
            Reflect.get(window, 'grant') as (
              allowed: boolean,
              update?: boolean,
            ) => void
          )(false),
        );
        await expect(page.getByRole('menu')).toHaveCount(0);
        await expect(
          page.getByText('Access denied', { exact: true }),
        ).toBeVisible();
        await expect(page.getByText(note, { exact: true })).toHaveCount(0);
        await expect(page.getByText(title, { exact: true })).toHaveCount(0);
        await shot('denied');
        await page.evaluate(() =>
          (
            Reflect.get(window, 'grant') as (
              allowed: boolean,
              update?: boolean,
            ) => void
          )(true),
        );
        await expect(
          page.getByText(note, { exact: true }).last(),
        ).toBeVisible();
        await shot('permissions-restored');
        await page.goBack();
        await expect(page).toHaveURL('http://localhost' + path);
        await expect(row).toBeVisible();
        await check();
        console.log(width, path, 'ok');
      } catch (e) {
        failures.push(e);
        console.log(
          page.url(),
          await calls(),
          (await page.locator('body').ariaSnapshot()).slice(-900),
          String(e).slice(0, 320),
        );
      }
    }
    if (failures.length) throw failures[0];
  },
  [320, 390, 1280, 1440],
  'reload',
);
