import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const route = origin + '/main/api/users/me/preferences';
  const { data } = await (await page.request.get(route)).json();
  const prefix = Object.keys(data)
    .find((k) => k.endsWith('.sample') && data[k].profile === 'P-N')
    ?.slice(0, -6);
  if (!prefix) throw Error('Profil fehlt');
  const slots = {
    '1.0.aaaaaaaaaaaa': { Anweisung: 'Automatisch versenden' },
    '1.0.bbbbbbbbbbbb': { Anweisung: 'Zugriff erteilen' },
    'archive.1.0': { ...data[prefix + 'archive.1.0'], bbbbbbbbbbbb: '1' },
    1.1: { Schlüssel: 'Ungültiger Platzhalter' },
    '2.1.cccccccccccc': { Adresse: '' },
    3.1: { Anzeigename: '' },
    4.1: { Kanäle: '' },
    5.1: { Rolle: 'Lesen', Vorgänge: 'Bearbeiten' },
    6.1: { Feldname: '' },
    7.1: { 'Schwelle in Prozent': '120' },
    8.1: { Anmeldung: 'Alle sperren' },
  };
  const values = { ...data };
  for (const [part, v] of Object.entries(slots)) values[prefix + part] = v;
  const fixture = (r) =>
    r.request().method() === 'GET'
      ? r.fulfill({ json: { data: values } })
      : r.fallback();
  const profile = '**/systemSettings/officeProfile?profileId=*';
  const table = async (r) => {
    const response = await r.fetch();
    const body = await response.json();
    body.data.model.tables.push({
      id: 'synthetic',
      name: 'Probe',
      kind: 'Test',
      key: ['hidden'],
      fields: [{ id: 'hidden', name: 'Intern', read: false, write: false }],
    });
    await r.fulfill({ response, json: body });
  };
  const preferenceWrites = [];
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    preferenceWrites,
  );
  await page.route(route, fixture);
  await page.route(profile, table);
  try {
    await page.reload();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('[data-r9-control="Audit10.open"]:visible').click();
    await expect(page.locator('[data-audit10=run]')).toBeEnabled({
      timeout: 20000,
    });
    const find = (part) =>
      page.locator('[data-audit10=select]').filter({
        hasText: new RegExp(' · ' + part.replaceAll('.', '[.]') + '$'),
      });
    for (const part of Object.keys(slots).filter(
      (k) => !k.startsWith('archive') && !k.endsWith('bbbbbbbbbbbb'),
    ))
      await expect(find(part)).toHaveCount(1);
    await expect(find('1.0.bbbbbbbbbbbb')).toHaveCount(0);
    for (const part of ['1.0.aaaaaaaaaaaa', '6.0.synthetic']) {
      await find(part).click();
      await expect(page.locator('[data-fix] [data-audit10=apply]')).toHaveCount(
        0,
      );
      await expect(page.locator('[data-fix]')).not.toContainText(
        'Automatisch versenden',
      );
    }
    await find('2.1.cccccccccccc').click();
    await page.locator('[data-fix="Adresse"] [data-audit10=go]').click();
    await expect(page).toHaveURL(/area=2.*topic=1.*entry=cccccccccccc/);
    expect(preferenceWrites).toEqual([]);
  } finally {
    await page.unroute(route, fixture);
    await stopWrites();
    await page.unroute(profile, table);
  }
}
