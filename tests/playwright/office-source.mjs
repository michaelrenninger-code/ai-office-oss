import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(7000);
  const ctx = JSON.parse(
    readFileSync(join(process.env.R, '..', 'Kontext-I01.json'), 'utf8'),
  ).controls;
  const c = (k) => page.locator('[data-r9-control="' + k + '"]');
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await c('Dev12.open').click();
  await c('Dev12.example').nth(1).click();
  await c('Dev12.plan').click();
  await reviewDraft(page);
  await c('Dev12.editor').click();
  const src = page.locator('.office-source');
  const tab = (i) => page.locator('.tabs7 [data-f7="tab"]').nth(i).click();
  const proof = page.getByText('Entwurfsprüfung', { exact: true });
  const audit = async () => {
    await tab(3);
    await expect(proof).toHaveCount(0);
    const r = page.waitForResponse((r) =>
      r.url().endsWith('/officeFlows/audit'),
    );
    await page.getByText('Entwurf prüfen', { exact: true }).click();
    const res = await r;
    expect(res.status()).toBe(200);
    await expect(proof).toBeVisible();
    await tab(0);
    return res.request().postDataJSON();
  };
  await audit();
  const set = async (k, v) => {
    if (k === 'time')
      await src
        .locator('[data-field8=time] [data-slot=collapsible-trigger]')
        .click();
    const field =
      k === 'time'
        ? src.locator('[data-k=time]')
        : src.locator(ctx['F7.field.' + k].selector).first();
    await expect(field).toBeVisible();
    if (await field.evaluate((e) => e.hasAttribute('data-office-disclosure'))) {
      if ((await field.getAttribute('data-open')) === null)
        await field.locator('[data-slot=collapsible-trigger]').click();
      const b = field.getByRole('button', { name: String(v), exact: true });
      await b.click();
      if ((await field.getAttribute('data-open')) !== null)
        await field.locator('[data-slot=collapsible-trigger]').click();
    } else if (typeof v === 'boolean') await field.setChecked(v);
    else await field.fill(String(v));
    const d = await audit();
    const value =
      k === 'name' ? d.name : k === 'source' ? d.event : d.sourceSettings[k];
    if (k === 'readTables') expect(value[0]).toMatch(/^profile:/);
    else if (k === 'parts') expect(value).toEqual(['Mailtext']);
    else if (k === 'conditions') expect(value).toContain(v);
    else if (k === 'akView') expect(value).toBe('9');
    else expect(value).toEqual(v);
    console.log('SOURCE', k, v);
  };
  await set('name', 'Anfrage prüfen');
  const manual = src
    .locator('[data-slot=collapsible-trigger]')
    .filter({ hasText: 'Manuell ·' });
  await manual.click();
  await set('akLabel', 'Anfrage');
  await set('akView', 'Unternehmen');
  await set('akChat', false);
  await set('readTables', 'Bestellpositionen');
  await set('parts', 'Anhänge');
  await set('source', 'CRM-Änderung');
  await set('before', 'Alt');
  await set('after', 'Neu');
  await set('source', 'Zeitplan');
  await set('time', '11:25');
  await set('repeat', 'Wöchentlich');
  await set('source', 'Antwort fehlt');
  await set('wait', 7);
  await set('source', 'Auswahl');
  await set('origin', 'Kunde');
  await set('view', 'Gefilterte Liste');
  await set('secondary', false);
  await set('secondary', true);
  await set('depth', 2);
  await src
    .locator('[data-conditions]>[data-slot=collapsible-trigger]')
    .click();
  await set('logic', 'Mindestens eine');
  await set('conditions', 'Antwort erhalten');
  await set('filter', 'Anfrage');
  await set('except', 'Storno');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('#sheet7').evaluate((e) => (e.scrollTop = 0));
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'storage/source-' + width + '.png' });
    expect(
      await src.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(2);
  }
}
