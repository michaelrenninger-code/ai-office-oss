import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local test instance required');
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
  await page.locator('#work9').click();
  const ak = (k, v) =>
    page.locator(
      '#ak9 [data-ak="' +
        k +
        '"]' +
        (v === undefined ? '' : '[data-v="' + v + '"]'),
    );
  const field = (k) =>
    page.locator('[data-r9-control="AK9.field.s.' + k + '"]');
  const panel = page.locator('#ak9 .aContent');
  const path = panel.locator('.aPath');
  const mark = async (id) => ak('mark', id).click();
  await mark('M-84');
  await expect(panel).toContainText('Im Dokument steht K-42');
  await panel.getByText('Andere suchen').click();
  await field('find').fill('@gruppe');
  await ak('find').click();
  await expect(panel).toContainText(
    'einkauf.nord@gruppe.example · einkauf.sued@gruppe.example',
  );
  await field('response').fill('K-17 und K-42');
  await ak('submit').click();
  await expect(panel.getByRole('alert')).toHaveText(
    'Firma, Nummer und Werk unterscheiden.',
  );
  await ak('discard').click();
  await expect(field('response')).toHaveValue('');
  await ak('candidate', 'B-42').click();
  await field('rule').check();
  await ak('submit').click();
  await expect(panel).toContainText('Regel künftig anwenden?');
  await ak('noRule').click();
  await expect(path).toContainText('Kunde Süd (K-42)');
  await mark('M-84');
  await mark('M-82');
  await expect(path).toContainText('Kunde Nord (K-17)');
  await panel
    .locator('[data-fold=why] > [data-slot=collapsible-trigger]')
    .click();
  await ak('wrong').click();
  await field('response').fill('Köln');
  await field('rule').check();
  await ak('submit').click();
  await ak('saveRule').click();
  await expect(path).toContainText('Kunde Süd (K-42)');
  await expect(panel.locator('tbody')).toHaveCount(0);
  await mark('M-82');
  await mark('M-88');
  await expect(path).toContainText('Kunde Süd (K-42)');
  await ak('box', '1').click();
  await mark('M-87');
  await expect(path).toContainText('Kunde Nord (K-17)');
  await ak('box', '0').click();
  await mark('M-85');
  await ak('later').click();
  await expect(panel).toContainText('Markiere eine Nachricht');
  await page.route(endpoint, sandbox);
  try {
    await ak('close').click();
    await expect(page.locator('#ak9')).toHaveCount(0);
  } finally {
    await page.unroute(endpoint, sandbox);
  }
  await page.locator('#work9').click();
  await mark('M-82');
  await expect(path).toContainText('Kunde Nord (K-17)');
  expect(writes).toEqual(['/main/api/systemSettings/officeProfile']);
  console.log(
    'LINK M-84 contradiction, two hits, M-82 correction with rule, incoming M-88, outgoing M-87, M-85 deferred, isolated reset',
  );
}
