import { chromium, expect } from '@playwright/test';
import type { TestApp } from '@nocobase/app-testing/server';
import { origin, type editorSession } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

// The browser uses the actual profile editor and authenticated in-process API.
// No remote page, live account, or externally reachable listener is needed.
export async function reviewProfileInBrowser(
  app: TestApp,
  session: Awaited<ReturnType<typeof editorSession>>,
  name: string,
  readRevision: () => Promise<number>,
  revoke: () => Promise<void>,
) {
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    const { unexpected } = await mountOffice(page, app, surface, session, [
      'developProfile',
      'save',
    ]);
    const operations: string[] = [];
    page.on('request', (request) => {
      if (
        request.url().endsWith('/workspace/profileDesk') &&
        request.method() === 'POST'
      ) {
        const { action } = request.postDataJSON();
        if (['developProfile', 'save'].includes(action))
          operations.push(action);
      }
    });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const tile = () =>
      page.getByRole('button', { name: new RegExp(name) }).first();
    const url = origin + surface.base + 'arbeitsprofile';
    const revision = await readRevision();
    await page.goto(url);
    await tile().tap();
    await button('Mit Agent gestalten').tap();
    const panel = page.getByRole('region', {
      name: 'Bestehendes Profil ändern',
    });
    const goal = panel.getByLabel('Änderungswunsch für dieses Profil');
    await goal.fill(
      'Ändere ausschließlich den Untertitel in „Freigabe nach Sichtprüfung“. Behalte alles andere unverändert.',
    );
    const watch = (action: string) =>
      page.waitForResponse(
        (r) =>
          r.url().endsWith('/workspace/profileDesk') &&
          r.request().postDataJSON().action === action,
        { timeout: 120_000 },
      );
    const response = watch('developProfile');
    await button('Änderung vorschlagen').tap();
    const proposal = await response;
    expect(proposal.status()).toBe(200);
    expect((await proposal.json()).data.status).toBe('preview');
    const confirm = button('Änderung bestätigen und speichern');
    await confirm.waitFor();
    await expect(panel).toContainText('Freigabe nach Sichtprüfung');
    expect(operations).toEqual(['developProfile']);
    expect(await readRevision()).toBe(revision);
    await confirm.tap();
    await tile().waitFor();
    expect(operations).toEqual(['developProfile', 'save']);
    expect(await readRevision()).toBe(revision + 1);
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.reload();
    await tile().click();
    await expect(page.getByLabel(/^Kurzbeschreibung/)).toHaveValue(
      'Freigabe nach Sichtprüfung',
    );
    await button('Mit Agent gestalten').click();
    await goal.fill(
      'Ändere ausschließlich den Untertitel. Ich schwanke zwischen „Wareneingang“ und „Materialprüfung“. Frage mich vor der Änderung, welche der beiden Varianten ich möchte, und begründe deine Empfehlung.',
    );
    const question = watch('developProfile');
    await button('Änderung vorschlagen').click();
    const result = await question;
    expect(result.status()).toBe(200);
    const { data } = await result.json();
    expect(data.status).toBe('question');
    const choices = data.choices as {
      label: string;
      profile: { subtitle: string };
    }[];
    expect(choices.map((c) => c.profile.subtitle).sort()).toEqual([
      'Materialprüfung',
      'Wareneingang',
    ]);
    await panel.getByRole('button', { name: /Empfohlen/ }).click();
    await expect(confirm).toBeVisible();
    await button('Antwort korrigieren').click();
    await expect(confirm).toBeHidden();
    const other = choices[data.recommended === 0 ? 1 : 0];
    await panel.getByRole('button', { name: other.label, exact: true }).click();
    await expect(panel).toContainText('→ ' + other.profile.subtitle);
    expect(await readRevision()).toBe(revision + 1);
    await revoke();
    const denied = watch('save');
    await confirm.click();
    expect([403, 409]).toContain((await denied).status());
    await expect(panel.getByRole('alert')).toContainText(
      'Freigabe oder Profilversion geändert',
    );
    await expect(confirm).toBeHidden();
    await expect(goal).toBeDisabled();
    expect(await readRevision()).toBe(revision + 1);
    expect(operations).toEqual([
      'developProfile',
      'save',
      'developProfile',
      'save',
    ]);
    expect(unexpected).toEqual([]);
  } finally {
    await browser.close();
  }
}
