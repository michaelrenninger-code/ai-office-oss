import { chooseTransferOption } from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/'))
      writes.push(new URL(r.url()).pathname);
  });
  const root = page.locator('#ak9'),
    body = root.locator('.aContent');
  const ak = (k, v) =>
    root
      .locator(
        '[data-ak="' +
          k +
          '"]' +
          (v === undefined ? '' : '[data-v="' + v + '"]'),
      )
      .first();
  const f = (k) => root.locator('[data-r9-control="AK9.field.' + k + '"]');
  const go = (label) =>
    chooseTransferOption(
      root.locator('[data-r9-control="AK9.field.s.view"]'),
      label,
    );
  const receipts = root.locator('.aWork [data-receipt]');
  const path = '**/systemSettings/officeProfile';
  const deny = (route) => route.abort();
  await page.route(path, deny);
  try {
    await page.locator('#work9').click();
    await ak('mark', 'M-82').click();
    await ak('start', 0).click();
    await ak('commit').click();
    await body.getByText('Ergebnis öffnen').click();
    await expect(receipts).toHaveCount(2);
    await expect(receipts.first()).toContainText('Bestellungen');
    await expect(receipts.last()).toContainText('Rechnungen');
    await go('Rückfragen');
    await ak('resolve', 'M-82').click();
    await expect(f('z.original')).not.toBeChecked();
    await expect(f('z.invoice')).not.toBeChecked();
    await expect(f('z.unknown').getByRole('combobox')).toContainText(
      'Technische Anlage',
    );
    await ak('commit').click();
    await body.getByText('Ergebnis öffnen').click();
    await expect(receipts).toHaveCount(3);
    await expect(receipts.last()).toContainText(
      'K-17_4711_2026-12-18_Technik.pdf',
    );
    await go('Rückfragen');
    await expect(root.locator('[data-ak=resolve]')).toHaveCount(0);
    await go('Aufgaben');
    await ak('question').click();
    const chat = root.locator('[data-mail-chat]');
    await expect(chat.locator('textarea')).toHaveValue(
      'Was brauche ich für diese Aufgabe?',
    );
    await expect(chat).toContainText('Kunde Nord');
    await expect(chat.locator('.aResult')).toContainText('12.01.2027');
    await chat
      .locator(
        '[data-fold="Weitere Frage stellen"] > [data-slot=collapsible-trigger]',
      )
      .click();
    await chat.locator('textarea').fill('Preis zu diesem Auftrag?');
    await chat.locator('[data-ak=ask]').click();
    await expect(chat).toContainText('Preis ausgeblendet');
    await page.keyboard.press('Escape');
    await expect(ak('question')).toBeFocused();
    await expect(
      root.locator('[data-r9-control="AK9.field.s.view"]'),
    ).toHaveAttribute('data-value', 'Aufgaben');
    expect(writes).toEqual([]);
    console.log(
      'ATTACH M-82 two document targets, separate technical attachment, no duplicates; task chat with proof, price denied, focus restored',
    );
  } finally {
    await page.unroute(path, deny);
  }
}
