import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { chromium, expect } from '@playwright/test';
import { setup, origin } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const backend = await setup();
try {
  const { app, actor } = backend;
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const context = await browser.newContext({
      locale: 'de-DE',
      viewport: { width: 1280, height: 840 },
      colorScheme: 'light',
    });
    const page = await context.newPage();
    const { unexpected } = await mountOffice(page, app, surface, actor);
    const start = origin + surface.base;
    const menu = page.getByRole('button', { name: 'Kontomenü öffnen' });
    const dialog = page.getByRole('dialog', {
      name: 'Darstellung',
      exact: true,
    });
    const root = page.locator('html');
    const radio = (name: string) =>
      page.getByRole('radio', { name, exact: true });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const state = async (mode: string, color: string) => {
      await expect(root).toHaveAttribute('data-ai-office-color-mode', mode);
      await expect(root).toHaveAttribute('data-ai-office-color', color);
    };
    const open = async () => {
      await menu.press('Enter');
      await page.getByRole('menuitem', { name: /Darstellung/ }).press('Enter');
      await expect(dialog).toBeVisible();
    };
    let loads = 0;
    page.on('load', () => loads++);
    await page.goto(start);
    await open();
    await state('light', 'sand');
    await expect(root).toHaveAttribute('data-theme', 'compact');
    await expect(root).toHaveAttribute('data-ai-office-form', 'professional');
    await radio('Schiefer / Blau').click();
    await radio('System').click();
    const sample = dialog.getByRole('textbox', { name: 'Beispieleingabe' });
    await sample.fill('Unveränderter Entwurf');
    await sample.focus();
    await page.emulateMedia({ colorScheme: 'dark' });
    await state('dark', 'slate');
    await expect(sample).toBeFocused();
    await expect(sample).toHaveValue('Unveränderter Entwurf');
    await button('Beispiel öffnen').click();
    const example = page.getByRole('dialog', { name: 'Beispieldialog' });
    await expect(example).toContainText('Unveränderter Entwurf');
    await page.emulateMedia({ colorScheme: 'light' });
    await state('light', 'slate');
    await page.keyboard.press('Escape');
    await expect(example).toBeHidden();
    await radio('Schwarz').click();
    await state('black', 'slate');
    await expect(sample).toHaveValue('Unveränderter Entwurf');
    await button('Abbrechen').click();
    await expect(dialog).toBeHidden();
    await state('light', 'sand');
    await expect(menu).toBeFocused();
    await open();
    await radio('Graphit / Stein').click();
    await radio('Schwarz').click();
    await button('Übernehmen').click();
    await expect(dialog).toBeHidden();
    await state('black', 'graphite');
    expect(loads).toBe(1);
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(start + 'me/preferences');
    await expect(radio('Graphit / Stein')).toBeChecked();
    await state('black', 'graphite');
    await button('Zurücksetzen').click();
    await state('light', 'sand');
    await button('Abbrechen').click();
    await state('black', 'graphite');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    const other = await context.newPage();
    const sibling = await mountOffice(
      other,
      app,
      surface,
      await signIn(app, DEFAULT_ADMIN_CREDENTIALS),
    );
    await other.goto(start + 'me/preferences');
    await expect(
      other.getByRole('radio', { name: 'Hell', exact: true }),
    ).toBeChecked();
    await expect(other.locator('html')).toHaveAttribute(
      'data-ai-office-color',
      'sand',
    );
    await state('black', 'graphite');
    expect([...unexpected, ...sibling.unexpected]).toEqual([]);
    console.log(
      'L04 L08 appearance preview, cancel, account isolation and reload passed',
    );
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
