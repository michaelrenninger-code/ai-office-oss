import { chooseTransferValue } from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  const c = (k) => page.locator('[data-control-id="' + k + '"]');
  const probe = page.locator('[data-schema-check]');
  const result = page.locator('[data-schema-probe]');
  const seen = new Set();
  const run = async (ok = true) => {
    const checked = page.waitForResponse((r) =>
      r.url().endsWith('/officeProfile/probe'),
    );
    await probe.click();
    const r = await checked;
    expect(r.ok(), String(r.status())).toBe(ok);
    await expect(result).toHaveCount(ok ? 1 : 0);
  };
  const edit = async (k, value) => {
    await run();
    const field = c(k);
    if (k === 'pick.visible') await field.last().check();
    else if (k.startsWith('pick.')) await chooseTransferValue(field, value);
    else await field.fill(value);
    await expect(result).toHaveCount(0);
    seen.add(k);
    console.log('STOCK', k, value);
  };
  await page.locator('.home[data-area="6"]').click();
  await page.locator('[data-r9-control="orient9.1"]').click();
  await c('addColumn').first().click();
  await c('value.fieldName').fill('Nächster Kontakt');
  await edit('pick.table', 'Kontakte');
  await c('value.fieldName').fill('Status');
  await expect(page.locator('[data-table-draft]')).toContainText(
    'Name und Status sind geschützt',
  );
  await c('value.fieldName').fill('Kontakttermin');
  await edit('value.fieldName', 'Terminwunsch');
  await edit('value.fieldEN', 'Next contact');
  await edit('pick.visible', 'Leitung');
  await edit('value.initial', '2027-01-15');
  await edit('pick.legacy', 'Gültigen Vorgabewert ergänzen');
  await edit('pick.mandatory', 'Pflicht');
  await edit('value.recordValue', '2027-02-31');
  await run(false);
  await c('value.recordValue').fill('2027-01-16');
  await edit('pick.fieldType', 'Text');
  await c('value.initial').fill('');
  await c('value.recordValue').fill('');
  await chooseTransferValue(c('pick.mandatory'), 'Optional');
  await chooseTransferValue(c('pick.legacy'), 'Vor Aktivierung prüfen');
  await chooseTransferValue(c('pick.fieldType'), 'Auswahlliste');
  await c('value.choices').fill('Erstkontakt, Rückfrage');
  await edit('value.choices', 'A, a');
  await run(false);
  await chooseTransferValue(c('pick.fieldType'), 'Währung');
  await c('value.currency').fill('EUR');
  await edit('value.currency', 'usd');
  await expect(c('value.currency')).toHaveValue('USD');
  await chooseTransferValue(c('pick.fieldType'), 'Beziehung');
  await edit('value.relation', 'Verkaufschancen');
  await run();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await c('value.relation').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'storage/stock-i01-' + width + '.png' });
    expect(
      await page
        .locator('[data-table-draft]')
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThan(3);
  }
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await c('addObject').click();
  await c('value.objectName').fill('Musterdatenart');
  await c('value.fieldName').fill('Eingang');
  await edit('value.objectName', 'Weitere Muster');
  await run();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  expect(seen.size).toBe(13);
}
