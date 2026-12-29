import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const path = origin + '/main/api/users/me/preferences';
  const { data } = await (await page.request.get(path)).json();
  const prefix = 'office.r14.' + data['office.r14.default'].profile + '.';
  expect(data[prefix + 'sample'].profile).toBe('P-N');
  const entry = 'aaaaaaaaaaaa';
  data[prefix + '1.0.' + entry] = { Name: 'Prüfrolle intern' };
  data[prefix + 'knowledge'] = { edition: '1' };
  const route = (r) =>
    r.request().method() === 'GET'
      ? r.fulfill({ json: { data } })
      : r.fallback();
  const preferenceWrites = [];
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    preferenceWrites,
  );
  await page.route(path, route);
  const action = (k) => page.locator('[data-audit10="' + k + '"]');
  const compare = async () => {
    await page.reload();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('[data-r9-control="Audit10.open"]:visible').click();
    await expect(action('run')).toBeEnabled({ timeout: 20000 });
    await action('changes').click();
  };
  try {
    await compare();
    await action('mark').click();
    await action('close').click();
    data[prefix + 'archive.1.0'] = {
      ...data[prefix + 'archive.1.0'],
      [entry]: '1',
    };
    data[prefix + 'knowledge'] = { edition: '1', blocked: 'yes' };
    await compare();
    const report = page.locator('.auChanges');
    await expect(report).toContainText('Profilwissen · geändert');
    await expect(report).toContainText(/KI & Modelle .*entfernt/);
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage)
          .filter((k) => k.startsWith('office.audit.i01.'))
          .map((k) => sessionStorage.getItem(k))
          .join(''),
      ),
    ).not.toContain('Prüfrolle intern');
    await action('mark').click();
    await action('changes').click();
    await expect(report).toContainText('0 Änderungen');
    expect(preferenceWrites).toEqual([]);
  } finally {
    await page.unroute(path, route);
    await stopWrites();
  }
}
