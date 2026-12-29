import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import {
  origin,
  mutate,
  editorSession,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const previous = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('offline');
};
const app = await startEditorTestApp();
try {
  const session = await editorSession(app);
  const identity = {
    email: 'second-editor@example.test',
    password: randomUUID(),
  };
  const created = await mutate(session, '/users', {
    ...identity,
    name: 'Zweite Person',
    roleScopes: { app: ['root', 'crm-sales-manager'] },
  });
  expect(created.status).toBe(201);
  const other = await editorSession(app, identity);
  expect(other.user.id).not.toBe(session.user.id);
  const path = '/approverRule';
  const read = async () => {
    const r = await other.fetch(path);
    expect(r.status).toBe(200);
    return (await r.json()).data;
  };
  const initial = await read();
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    page.setDefaultTimeout(6000);
    const { unexpected } = await mountOffice(page, app, surface, session);
    try {
      await page.goto(origin + surface.base + 'settings/approval-flow');
      await page
        .getByRole('region', { name: 'Wer genehmigen darf' })
        .getByRole('button', { name: 'Bearbeiten' })
        .click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Rollen', { exact: true }).click();
      await page
        .getByRole('option', { name: 'Administrator', exact: true })
        .click();
      await page.keyboard.press('Escape');
      const save = dialog.getByRole('button', {
        name: 'Speichern',
        exact: true,
      });
      const concurrent = async (revision: number, users: string[]) => {
        const response = await mutate(
          other,
          path,
          {
            roles: ['sales-manager'],
            users,
            revision,
            requestId: randomUUID(),
          },
          'PUT',
        );
        expect(response.status).toBe(200);
      };
      await concurrent(initial.revision, [other.user.id]);
      await save.click();
      const diff = dialog.locator('[data-rule-comparison]');
      await expect(diff).toContainText('Zweite Person');
      await expect(diff).toContainText('Administrator');
      await expect(save).toBeDisabled();
      expect((await read()).revision).toBe(initial.revision + 1);
      await diff.getByText('Meine weiterbearbeiten').click();
      await expect(dialog.getByLabel('Rollen', { exact: true })).toContainText(
        'Administrator',
      );
      await concurrent(initial.revision + 1, [session.user.id]);
      await save.click();
      await expect(diff).toContainText(
        'Gespeicherte Fassung ' + (initial.revision + 2),
      );
      await diff.getByText('Gespeicherte übernehmen').click();
      await expect(save).toBeDisabled();
      await dialog.getByLabel('Rollen', { exact: true }).click();
      await page
        .getByRole('option', { name: 'Administrator', exact: true })
        .click();
      await page.keyboard.press('Escape');
      await save.click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await expect(
        page.getByRole('region', { name: 'Wer genehmigen darf' }),
      ).toBeVisible();
      expect(await read()).toMatchObject({
        roles: expect.arrayContaining([
          'sales-manager',
          'system-administrator',
        ]),
        users: [session.user.id],
        revision: initial.revision + 3,
      });
      expect(unexpected).toEqual([]);
      console.log(
        'PASS two distinct editors, two conflicts, review, reload and confirmed save',
      );
    } catch (e) {
      console.error(
        (await page.locator('body').innerText()).slice(-900),
        unexpected.slice(0, 3),
      );
      throw e;
    }
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
  globalThis.fetch = previous;
}
