import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  const path = origin + '/main/api/systemSettings/officeFlows';
  const profile = (await (await page.request.get(path)).json()).data.find(
    (v) => v.flowId === '030f0262-01c8-5c81-bfe5-36c36968c14d',
  ).definition.profileId;
  const records = ['workflow', 'chat'].map((kind) => ({
    flowId: randomUUID(),
    revision: 1,
    definition: {
      name: 'Muster ' + kind,
      profileId: profile,
      profileName: 'Firma Nord',
      kind,
      goals: ['O1', 'O5', 'O3'],
      mapping: [],
      event: 'E-Mail erhalten',
      agent: 'Auftragsprüfung',
      instructions: 'Auswahl prüfen',
      start: 'both',
    },
  }));
  const writes = [];
  const handler = (route) => {
    const req = route.request();
    if (req.method() === 'GET')
      return route.fulfill({ json: { data: records } });
    writes.push(req.postDataJSON());
    return route.abort();
  };
  const prefs = origin + '/main/api/users/me/preferences';
  const values = (await (await page.request.get(prefs)).json()).data;
  const key = 'office.r14.' + profile + '.';
  values[key + 'sample'] = { kind: '2', edition: '1' };
  values[key + 'knowledge'] = { edition: '2', blocked: 'no' };
  const fixture = (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { data: values } })
      : route.fallback();
  const preferenceWrites = [];
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    preferenceWrites,
  );
  await page.route(prefs, fixture);
  await page.route(path, handler);
  try {
    await page.reload();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('.home[data-area="0"]').click();
    const f = page.locator('#f7'),
      button = (key, v) =>
        f
          .locator(
            '[data-f7="' +
              key +
              '"]' +
              (v === undefined ? '' : '[data-v="' + v + '"]'),
          )
          .first();

    await page.locator('[data-r9-control=existing]').first().click();

    const sample = (k) => f.locator('[data-k="sample.' + k + '"]');
    const result = f.locator('.test7');
    await button('way', 1).click();
    await button('try').click();

    await expect(f).toContainText('G-4 · SN-8');
    await expect(f).toContainText('75 °C');
    await expect(f).toContainText('Überschritten');
    await button('test').click();
    await expect(result).toHaveCount(1);
    await sample('old').check();
    await expect(result).toHaveCount(0);
    await expect(f).toContainText('80 °C');
    await expect(f).toContainText('Im zulässigen Bereich');
    await button('test').click();
    await expect(result).toHaveCount(1);
    await sample('value').fill('81');
    await expect(result).toHaveCount(0);
    await expect(f).toContainText('Überschritten');
    await button('proof', 'G').click();
    await expect(f).toContainText('G-4 · SN-8 · 81 °C');
    expect(writes).toEqual([]);
    console.log(
      'LIMIT synthetic fixture 78 > 75, historic 78 <= 80, 81 > 80, previous test invalidated on change, page 2 verified',
    );
    expect(preferenceWrites).toEqual([]);
  } finally {
    await page.unroute(prefs, fixture);
    await stopWrites();
    await page.unroute(path, handler);
  }
}
