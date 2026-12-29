import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local test instance required');
  page.setDefaultTimeout(5000);
  const c = (k) => page.locator('[data-r9-control="' + k + '"]');
  const go = async (area, tab = 0) => {
    await page.goto(origin + '/main/settings?area=' + area + '&topic=' + tab);
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
  };
  const writes = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('preferences'))
      writes.push(r.url());
  });
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    writes,
  );
  for (const [area, field] of [
    [2, 'services'],
    [3, 'language'],
    [3, 'signature'],
    [4, 'days'],
    [5, 'role'],
    [7, 'enabled'],
    [8, 'retention'],
  ]) {
    await go(area);
    const audit = c('Audit10.open');
    await audit.click();
    await expect(page.locator('[data-audit10=run]')).toBeEnabled({
      timeout: 25000,
    });
    await page.locator('[data-audit10=close]').click();
    await expect(audit).toHaveAttribute('data-state', 'open');
    const target = c('F7.field.' + field);
    if (
      await target.evaluate((e) => e.hasAttribute('data-office-disclosure'))
    ) {
      await target.locator('[data-slot=collapsible-trigger]').click();
      await target
        .locator(
          field === 'services' || field === 'enabled'
            ? '[data-slot=collapsible-content] button'
            : 'button[aria-pressed=false]',
        )
        .first()
        .click();
    } else
      await target.fill(
        field === 'signature'
          ? 'Testsignatur'
          : (await target.inputValue()) === '27'
            ? '26'
            : '27',
      );
    await expect(audit).toHaveAttribute('data-state', 'idle');
    await expect(audit.locator('em')).toHaveText('·');
    await expect(page.locator('.bottom7')).toContainText(
      'Ungespeicherter Entwurf',
    );
    console.log('STALE', 'F7.field.' + field);
  }
  await go(2, 1);
  const row = (k) => page.locator('.reveal[data-id$="|' + k + '"]');
  const panel = page.locator('#expanded');
  const op = (k) => panel.locator('[data-control-id="' + k + '"]');
  await row('linkState').click();
  await op('pick.linkState').filter({ hasText: 'Recht entzogen' }).click();
  await row('linkState').click();
  await expect(panel).toHaveCount(0);
  await expect(row('linkState')).toContainText('Recht entzogen');
  await row('accountTest').click();
  await op('probe').click();
  await expect(panel.getByRole('status')).toContainText('Lokale Probe');
  await row('linkState').click();
  await op('reconnect').click();
  await expect(row('linkState')).toContainText('Verbunden');
  await expect(row('accountTest')).toContainText('Noch nicht geprüft');
  console.log('STALE fold reconnect');
  await go(3, 1);
  const theme = row('theme');
  const before = await theme.innerText();
  await theme.click();
  await op('pick.theme')
    .filter({ hasText: before.includes('Dunkel') ? 'Hell' : 'Dunkel' })
    .click();
  await expect(theme).not.toHaveText(before);
  await op('undo').click();
  expect(await theme.innerText()).toBe(before);
  await stopWrites();
  expect(writes).toEqual([]);
  console.log('RESTORE undo');
}
