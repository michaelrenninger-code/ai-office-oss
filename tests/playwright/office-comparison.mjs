import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  const control = (k) => page.locator('[data-audit10="' + k + '"]');
  const open = async () => {
    await page.locator('[data-r9-control="Audit10.open"]').click();
    await expect(control('run')).toBeEnabled({ timeout: 25000 });
  };
  await page.locator('.home[data-area="2"]').click();
  const folder = page.locator('[data-r9-control="F7.field.folder"]');
  await folder.fill('Muster-Audit-1');
  await open();
  await control('role').click();
  await expect(page.locator('.auRole')).toContainText('Leserechte');
  await control('role').click();
  const count = await control('all').innerText();
  await control('changes').click();
  await control('mark').click();
  expect(await control('all').innerText()).toBe(count);
  await expect(page.locator('#audit10')).toContainText(
    'Alle offenen Punkte bleiben sichtbar',
  );
  const local = await page.evaluate(() =>
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith('office.audit.i01.'))
      .map((k) => sessionStorage.getItem(k)),
  );
  expect(local).toHaveLength(1);
  expect(local[0]).not.toContain('Muster-Audit-1');
  await control('close').click();
  await folder.fill('Muster-Audit-2');
  await open();
  await control('changes').click();
  await expect(page.locator('.auChanges')).toContainText(
    'Verbindungen · 2.0 · geändert',
  );
  await control('here').click();
  await expect(control('here')).toHaveAttribute('aria-pressed', 'true');
  await control('all').click();
  expect(await control('all').innerText()).toBe(count);
  console.log('SCOPE', count, await control('select').count());
  if ((await control('select').count()) > 1) {
    await control('select').nth(1).click();
    await page.setViewportSize({ width: 390, height: 800 });
    await control('list').click();
    await expect(control('select').nth(1)).toBeFocused();
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await control('changes').click();
    await expect(control('mark')).toBeVisible();
    await page.screenshot({ path: 'storage/audit-scope-' + width + '.png' });
    expect(
      await page
        .locator('#audit10 .bar11')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(3);
  }
  await control('close').click();
  await expect(folder).toHaveValue('Muster-Audit-2');
}
