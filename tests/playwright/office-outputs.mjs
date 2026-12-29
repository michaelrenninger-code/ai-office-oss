import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const ctx = JSON.parse(
    readFileSync(join(process.env.R, '..', 'Kontext-I01.json'), 'utf8'),
  ).controls;
  page.setDefaultTimeout(7500);
  const c = (k) => page.locator('[data-r9-control="' + k + '"]');
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await c('Dev12.open').click();
  await c('Dev12.example').nth(1).click();
  await c('Dev12.plan').click();
  await reviewDraft(page);
  await c('Dev12.editor').click();
  const tab = (i) => page.locator('.tabs7 [data-f7="tab"]').nth(i).click();
  await tab(2);
  const outputs = page.locator('#sheet7 .office-outputs');
  const proof = page.getByText('Entwurfsprüfung', { exact: true });
  const audit = async () => {
    await tab(3);
    await expect(proof).toHaveCount(0);
    const waiting = page.waitForResponse((r) =>
      r.url().endsWith('/officeFlows/audit'),
    );
    await page.getByText('Entwurf prüfen', { exact: true }).click();
    const r = await waiting;
    expect(r.status()).toBe(200);
    await expect(proof).toBeVisible();
    await tab(2);
    return r.request().postDataJSON();
  };
  await audit();
  for (const [goal, key, v] of [
    [0, 'outputs', 'O1 · Anzeigen'],
    [0, 'outputs', 'O3 · Dokumentieren'],
    [0, 'outputs', 'O4 · Kommunizieren'],
    [0, 'outputs', 'O6 · Weitergeben'],
    [1, 'format', 'Bericht'],
    [2, 'write', 'Änderung vorschlagen'],
    [3, 'file', 'Arbeitsfassung'],
    [3, 'folder', 'Probe/{id}'],
    [4, 'communication', 'Serie · Probe'],
    [4, 'recipient', 'Testperson'],
    [5, 'task', 'Beleg prüfen'],
    [5, 'owner', 'Team'],
    [6, 'transfer', 'Korrespondenz'],
    [6, 'subset', 'Auswahl'],
    [6, 'payload', 'Wert'],
    [0, 'review', 'Zusammen'],
  ]) {
    if (goal) {
      const card = outputs.locator('[data-goal="O' + goal + '"]');
      if ((await card.getAttribute('data-open')) === null)
        await card.locator(':scope > [data-slot=collapsible-trigger]').click();
    }
    const sel = ctx['F7.field.' + key].selector;
    const field =
      key === 'outputs'
        ? page
            .locator(sel)
            .first()
            .locator('xpath=ancestor::*[@data-office-disclosure][1]')
        : outputs.locator(sel).first();
    await expect(field).toBeVisible();
    if (await field.evaluate((e) => e.tagName === 'INPUT')) await field.fill(v);
    else {
      await field.locator('[data-slot=collapsible-trigger]').click();
      await field.getByRole('button', { name: v, exact: true }).click();
      if ((await field.getAttribute('data-open')) !== null)
        await field.locator('[data-slot=collapsible-trigger]').click();
    }
    const d = await audit();
    if (key === 'outputs') expect(d.goals).toContain(v.slice(0, 2));
    else if (key === 'payload')
      expect(d.outputSettings.payload).toEqual(['Schlüssel', 'Beleg']);
    else expect(d.outputSettings[key]).toBe(v);
    console.log('OUTPUT', key, v);
  }
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('#sheet7').evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'storage/output-options-' + width + '.png' });
    expect(
      await outputs.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(2);
  }
}
