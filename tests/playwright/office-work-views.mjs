import { chooseTransferOption } from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/api/'))
      writes.push(new URL(r.url()).pathname);
  });
  const root = page.locator('#ak9'),
    body = root.locator('.aContent'),
    work = root.locator('.aWork');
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
  const box = body.locator('.aPath');
  await page.locator('#work9').click();
  await go('Suche');
  await ak('focus', 'M-83').click();
  await expect(work).toContainText('Position 02');
  await expect(box).toContainText('Kunde Süd');
  await ak('proof').click();
  await expect(body).toContainText('Originalbeleg');
  await ak('source').click();
  await expect(ak('mark', 'M-83')).toHaveAttribute('aria-pressed', 'true');
  await go('Unternehmen');
  await work.getByText('Zuordnungen prüfen').click();
  await ak('merge').click();
  await expect(work).toContainText('U-alt → U-17');
  await ak('history').click();
  await ak('archive').click();
  await go('Kontakte');
  await expect(work).toContainText('Neu vergeben ab 19.12.');
  await ak('focus', 'M-88').click();
  await expect(box).toContainText('Kunde Süd');
  await go('Kontakte');
  await ak('focus', 'M-82').click();
  await expect(box).toContainText('Kunde Nord');
  await ak('start', 1).click();
  await expect(body.getByRole('alert')).toContainText('Archivierte Firma');
  await ak('cancel').click();
  await go('Unternehmen');
  await work.getByText('Zuordnungen prüfen').click();
  await ak('archive').click();
  await go('Postfach');
  await ak('mark', 'M-82').click();
  await ak('mark', 'M-89').click();
  await expect(box).not.toContainText('PO 4711');
  await ak('assign').click();
  await expect(box).toContainText('PO 4711');
  await go('Verkaufschancen');
  await expect(work).toContainText('Ausgeblendet');
  await ak('review').click();
  await expect(work).toContainText('Gesonderte Freigabe offen.');
  console.log('CRM focus, source, merge, history, archive, assign, review');
  await go('Kalender & Besuche');
  await work.getByText('Besuch nachbereiten').click();
  await ak('moveVisit').click();
  await expect(work).toContainText('Verschoben');
  await ak('visit').click();
  await expect(work).toContainText('Besucht');
  await work.getByText('Bericht vorbereiten').click();
  await ak('visitReport').click();
  await expect(work).toContainText('Notiz ergänzen.');
  await ak('visitMic').click();
  await expect(f('s.visitNote')).toHaveValue(/Lieferdatum besprochen/);
  await ak('visitReport').click();
  await expect(ak('storeReport')).toBeVisible();
  await f('s.visitNote').fill('Lieferung Mittwoch besprochen');
  await expect(ak('storeReport')).toHaveCount(0);
  await ak('visitReport').click();
  await ak('storeReport').click();
  await expect(work).toContainText('Bericht lokal gesichert.');
  await go('Übersicht');
  await go('Kalender & Besuche');
  await work.getByText('Besuch nachbereiten').click();
  await work.getByText('Bericht vorbereiten').click();
  await expect(work.locator('[data-office-disclosure] p').last()).toHaveText(
    'Lieferung Mittwoch besprochen',
  );
  await ak('sent').click();
  await expect(ak('mark', 'M-87')).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toEqual([]);
  console.log(
    'VISIT moved, visited, simulated dictation, edit invalidation, stored report in preview, sent mail',
  );
}
