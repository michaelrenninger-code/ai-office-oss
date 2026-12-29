import { chooseTransferOption } from './transfer-select.ts';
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
  await page
    .locator('.kr-details:not([data-open]) [data-slot=collapsible-trigger]')
    .first()
    .click();
  const src = page.locator('[data-dev-source]');
  await page.getByText('Start & Datenzugriff', { exact: true }).click();
  const report = page.locator('[data-preview-check] [role="status"]');
  const probe = async () => {
    await reviewDraft(page);
    await expect(c('Dev12.test')).toBeEnabled();
    const pending = page.waitForResponse((r) =>
      r.url().endsWith('/officeFlows/preview'),
    );
    await c('Dev12.test').click();
    const response = await pending;
    expect(response.status()).toBe(200);
    await expect(report).toBeVisible();
    return response.request().postDataJSON();
  };
  await probe();
  const set = async (k, value, expected = value) => {
    const key = 'Dev12.field.' + k;
    const control = c(key);
    await expect(control).toBeVisible();
    const tag = await control.evaluate((e) => e.tagName);
    if (tag === 'INPUT') await control.fill(String(value));
    else if ((await control.getAttribute('role')) === 'combobox')
      await chooseTransferOption(control, String(value));
    else
      await control
        .getByRole('button', { name: String(value), exact: true })
        .click();
    await expect(report).toHaveCount(0);
    const body = await probe();
    const actual =
      k === 'source'
        ? body.event
        : k === 'akMode'
          ? body.start
          : body.sourceSettings[k];
    if (k === 'readTables') expect(actual[0]).toMatch(/^profile:/);
    else expect(actual).toEqual(expected);
    expect(ctx[key]).toBeDefined();
    console.log('DEV SOURCE', k);
  };
  await set('akMode', 'Nur manuell', 'manual');
  await expect(c('Dev12.field.source')).toHaveCount(0);
  await set('akMode', 'Beides', 'both');
  await set('akLabel', 'Lieferstatus');
  await set('akView', 'Unternehmen', '9');
  await set('akChat', 'Nein', false);
  await set('parts', 'Anhänge', ['Mailtext']);
  await set('source', 'CRM-Änderung');
  await set('before', 'Alt');
  await set('after', 'Neu');
  await set('source', 'Zeitplan');
  await set('time', '11:25');
  await set('repeat', 'Wöchentlich');
  await set('source', 'Antwort fehlt');
  await set('wait', 7);
  await chooseTransferOption(c('Dev12.field.source'), 'Auswahl');
  await expect(c('Dev12.field.source')).toHaveTextContent('Auswahl');
  await expect(report).toHaveCount(0);
  await expect(c('Dev12.test')).toHaveCount(0);
  await expect(c('Dev12.editor')).toBeDisabled();
  await expect(page.locator('#dev12')).toContainText('auslösendes Ereignis');
  await set('source', 'E-Mail eingegangen');
  await set('origin', 'Kunde');
  await src.getByText('Ansicht und lesbare Tabellen').click();
  await set('view', 'Gefilterte Liste');
  await set('depth', '2', 2);
  await set('secondary', 'Nein', false);
  await expect(c('Dev12.field.depth')).toHaveCount(0);
  await set('readTables', 'Bestellpositionen');
  await src.getByText('Bedingungen & Ausnahmen').click();
  await set('logic', 'Mindestens eine');
  await set('conditions', 'Antwort erhalten', [
    'Profil passt',
    'Antwort erhalten',
  ]);
  await set('filter', 'Anfrage');
  await set('except', 'Storno');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await src.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'storage/devsrc-' + width + '.png' });
    expect(
      await src.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThan(3);
  }
  await c('Dev12.editor').click();
  await page
    .locator('.office-source [data-slot=collapsible-trigger]')
    .filter({ hasText: 'Manuell · Lieferstatus' })
    .click();
  await expect(c('F7.field.akView')).toContainText('Unternehmen');
  await expect(c('F7.field.akChat')).not.toBeChecked();
  await expect(c('F7.field.readTables')).toContainText('Bestellpositionen');
}
