import { proof } from './office-visual-proof.js';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-shell-history-fixture.jsx',
  async (page, width, mount) => {
    const link = async (name: string) => {
      if (width < 768)
        await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
      await proof(page, 'SHELL', 'navigation');
      await page.getByRole('link', { name, exact: true }).click();
    };
    const entry = page.locator('section.launch [data-control-id=new]').first();
    const note = page.locator('#guide-name');
    const prompt = page.getByRole('alertdialog');
    const directory = page.getByRole('heading', { name: 'Local directory' });
    const check = async () =>
      expect(
        await page.evaluate(() =>
          (
            Reflect.get(window, 'calls') as { ok: boolean; path: string }[]
          ).filter((c: { ok: boolean }) => !c.ok),
        ),
      ).toEqual([]);
    try {
      await mount('/contacts');
      await expect(directory).toBeVisible();
      await proof(page, 'SHELL', 'directory');
      await expect(
        page.getByRole('link', { name: 'Flow library' }),
      ).toHaveCount(0);
      await page.getByRole('link', { name: 'Open authorized flows' }).click();
      await entry.click();
      await note.fill('Keep me');
      await page.goBack();
      await expect(prompt).toBeVisible();
      await proof(page, 'SHELL', 'leave');
      await page.keyboard.press('Escape');
      await expect(note).toHaveValue('Keep me');
      await expect(note).toBeFocused();
      await proof(page, 'SHELL', 'resume');
      await expect(page).toHaveURL(/ablaeufe$/);
      await check();
      console.log(width, 'back ok');
      const reloadPrompt = page
        .waitForEvent('dialog', { timeout: 5000 })
        .then(async (dialog) => {
          const kind = dialog.type();
          await dialog.dismiss();
          return kind;
        });
      await page.evaluate(() => location.reload());
      expect(await reloadPrompt).toBe('beforeunload');
      await expect(note).toHaveValue('Keep me');
      const recheck = async (allowed: boolean) => {
        await page.evaluate(() =>
          (Reflect.get(window, 'recheck') as () => void)(),
        );
        await expect(note).not.toBeVisible();
        await expect(
          page.getByRole('link', { name: 'Flow library' }),
        ).toHaveCount(0);
        await page.evaluate(
          (value) =>
            (Reflect.get(window, 'finish') as (allowed: boolean) => void)(
              value,
            ),
          allowed,
        );
      };
      await recheck(true);
      await expect(note).toBeVisible();
      await expect(note).toHaveValue('Keep me');
      await link('Directory');
      await expect(prompt).toBeVisible();
      await prompt.getByRole('button', { name: 'Cancel' }).click();
      await expect(note).toHaveValue('Keep me');
      await page.goBack();
      await prompt.getByRole('button', { name: 'Confirm' }).click();
      await expect(directory).toBeVisible();
      await page.goForward();
      await entry.click();
      await expect(note).toHaveValue('');
      await note.fill('No longer allowed');
      await recheck(false);
      await expect(
        page.getByText('Access denied', { exact: true }),
      ).toBeVisible();
      await expect(note).toHaveCount(0);
      await check();
      await proof(page, 'SHELL', 'denied-on-change');
      await recheck(true);
      await expect(entry).toBeVisible();
      await expect(note).toHaveCount(0);
      await proof(page, 'FLOW', 'restored-library');
      await page.reload();
      await expect(entry).toBeVisible();
      await check();
      await mount('/ablaeufe?subject=contacts');
      await page
        .getByRole('button', { name: 'Draft as specialist chat' })
        .click();
      await page.getByRole('button', { name: 'Back to contacts' }).click();
      await proof(page, 'FLOW', 'leave-chat');
      await prompt
        .getByRole('button', { name: 'Discard', exact: true })
        .click();
      await expect(directory).toBeVisible();
      await expect(prompt).toHaveCount(0);
      await check();
      await mount('/ablaeufe?denied');
      await expect(
        page.getByText('Access denied', { exact: true }),
      ).toBeVisible();
      await proof(page, 'SHELL', 'direct-denied');
      await expect(entry).toHaveCount(0);
      expect(
        await page.evaluate(() =>
          (Reflect.get(window, 'calls') as { ok: boolean; path: string }[]).map(
            (c: { path: string }) => c.path,
          ),
        ),
      ).not.toContain('systemSettings/officeFlows');
      await check();
      console.log(width, 'history reload and permissions ok');
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(0, 800),
        await page.evaluate(
          () => Reflect.get(window, 'calls') as { ok: boolean; path: string }[],
        ),
      );
      throw e;
    }
  },
  [320, 390, 1280, 1440],
  'reload',
);
