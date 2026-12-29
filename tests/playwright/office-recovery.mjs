import {
  chooseTransferOption,
  chooseTransferValue,
} from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  const endpoint = '**/systemSettings/officeProfile';
  const sandbox = async (route) => {
    const req = route.request();
    if (
      req.method() !== 'POST' ||
      req.postDataJSON().change.action !== 'preview'
    )
      return route.abort();
    await route.fulfill({ json: { data: {} } });
  };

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
  const open = () => page.locator('#work9').click();
  const calendar = async () => {
    await ak('box', 1).click();
    await ak('mark', 'M-87').click();
    await ak('start', 4).click();
  };
  await open();
  await ak('config').click();
  await chooseTransferValue(f('s.config'), '7');
  await ak('testLink').click();
  await expect(body.locator('.aPath')).toContainText('Kunde Nord (K-17)');
  await ak('start', 1).click();
  await ak('concurrent').click();
  await expect(body.getByRole('alert')).toContainText('Stand geändert');
  await expect(root.locator('[data-ak=commit]')).toHaveCount(0);
  await ak('restart').click();
  await expect(ak('commit')).toBeVisible();
  await ak('cancel').click();
  await ak('mark', 'M-82').click();
  await ak('mark', 'M-85').click();
  await body.getByText('Andere suchen').click();
  await f('s.find').fill('EINKAUF.NORD@gruppe.example');
  await ak('newContact').click();
  await expect(body).toContainText('Vollständige neue Musteradresse');
  await f('s.find').fill('kontakt@probe.example');
  await ak('newContact').click();
  await expect(body).toContainText('Kontakt zur Prüfung vorgemerkt');
  await ak('later').click();
  await go('Rückfragen');
  await ak('resolve', 'M-85').click();
  await ak('candidate', 'B-17').click();
  await ak('submit').click();
  await go('Rückfragen');
  await expect(root.locator('[data-ak=resolve]')).toHaveCount(0);
  await go('Ausführungen');
  await expect(root.locator('.aWork')).toContainText('kontakt@probe.example');
  console.log(
    'LINK testLink M-82, concurrent, restart, duplicate, newContact, later/resolve M-85',
  );
  await go('Postfach');
  await calendar();
  await f('z.slots.1').check();
  await expect(body.getByRole('alert')).toContainText('kollidiert');
  await ak('free').click();
  await expect(f('z.at2')).toHaveValue('11:00');
  await f('z.date2').fill('2027-03-28');
  await f('z.at2').fill('02:30');
  await expect(body.getByRole('alert')).toContainText('Zeitumstellung');
  await f('z.at2').fill('11:00');
  const previous = await ak('commit').getAttribute('data-v');
  await chooseTransferOption(
    f('z.fail').getByRole('combobox'),
    'Status unbekannt',
  );
  await expect(ak('commit')).not.toHaveAttribute('data-v', previous);
  await ak('commit').click();
  await expect(body).toContainText('Status unbekannt');
  await expect(root.locator('[data-ak=commit]')).toHaveCount(0);
  await ak('reconcile').click();
  await expect(f('z.fail').getByRole('combobox')).toContainText('Normal');
  await ak('commit').click();
  await ak('home').click();
  await go('Kalender & Besuche');
  await expect(root.locator('.aWork [data-receipt]')).toHaveCount(2);
  console.log('CAL collision, free, DST, unknown, reconcile, two slots');
  await go('Weitere Kanäle');
  await ak('channel').click();
  await expect(f('s.reply')).toHaveAttribute('data-value', '1');
  await chooseTransferValue(f('s.slot'), '1');
  for (const v of ['3', '4', '0']) {
    await chooseTransferValue(f('s.reply'), v);
    await expect(ak('respond')).toHaveCount(0);
  }
  await chooseTransferValue(f('s.reply'), '1');
  await ak('respond').click();
  const receipts = root.locator('.aWork [data-receipt]');
  await expect(receipts.first()).toContainText('Freigegeben');
  await expect(receipts.last()).toContainText('Bestätigt');
  await expect(root.locator('.aWork')).toContainText('Fremdtermin · belegt');
  await go('Unternehmen');
  await expect(receipts).toContainText(['Zusage']);
  await go('Kalender & Besuche');
  await chooseTransferValue(f('s.reply'), '2');
  await ak('respond').click();
  await expect(receipts).toContainText(['Freigegeben', 'Freigegeben']);
  await go('Unternehmen');
  await expect(receipts).toContainText(['Absage']);
  console.log(
    'CAL channel, slot, tentative/absence unchanged, confirmation, decline, unrelated entry preserved',
  );
  await page.route(endpoint, sandbox);
  try {
    await ak('close').click();
    await expect(page.locator('#ak9')).toHaveCount(0);
  } finally {
    await page.unroute(endpoint, sandbox);
  }
  await open();
  await calendar();
  await chooseTransferOption(
    f('z.fail').getByRole('combobox'),
    'Vermerk scheitert',
  );
  await ak('commit').click();
  await expect(ak('commit')).toContainText('Nur Vermerk nachholen');
  await ak('commit').click();
  await body.getByText('Ergebnis öffnen').click();
  await expect(root.locator('.aWork [data-receipt]')).toHaveCount(1);
  await expect(root.locator('.aWork')).toContainText('Anfrage vom 18.12.2026');
  await go('Kalender & Besuche');
  await expect(root.locator('.aWork [data-receipt]')).toHaveCount(1);
  expect(writes).toEqual(['/main/api/systemSettings/officeProfile']);
  console.log('CAL recovery 1 event, 1 note, no external writes');
}
