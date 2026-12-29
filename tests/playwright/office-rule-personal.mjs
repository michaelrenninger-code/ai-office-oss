import { officePreferencePayload } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const api = origin + '/main/api';
  expect(
    (await (await page.request.get(api + '/auth/get-session')).json()).user
      .email,
  ).toBe('admin@r14.invalid');
  const prefs = api + '/users/me/preferences';
  const state = async () => (await (await page.request.get(prefs)).json()).data;
  const initial = await state();
  const prefix = 'office.r14.' + initial['office.r14.default'].profile + '.';
  expect(initial[prefix + 'sample'].profile).toBe('P-N');
  page.setDefaultTimeout(5000);
  const go = (area) =>
    page.goto(origin + '/main/settings?area=' + area + '&topic=1');
  const row = (k) => page.locator('.reveal[data-id$="|' + k + '"]');
  const control = (k) =>
    page.locator('#expanded [data-control-id="' + k + '"]');
  const choose = async (k, label) => {
    await row(k).click();
    const b = control('pick.' + k).filter({ hasText: label });
    if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  };
  const save = async (key) => {
    const res = page.waitForResponse(
      (r) => officePreferencePayload(r.request(), api)?.key === key,
    );
    await page.locator('[data-r9-control="orient9.save"]:visible').click();
    expect((await res).ok()).toBe(true);
    await expect(
      page.getByText('Ungespeicherter Entwurf', { exact: true }),
    ).toHaveCount(0);
  };
  await go(7);
  await choose('approvers', 'Einkaufsleitung');
  await row('threshold').click();
  await control('value.threshold').fill('12');
  await row('ruleTest').click();
  const check = async (text) => {
    await control('probe').click();
    await expect(page.locator('#expanded [role=status]')).toContainText(text);
  };
  const discount = page.getByLabel('Rabatt der Probe in Prozent');
  await discount.fill('11');
  await page.getByLabel(/Nach wie vielen Stunden/).fill('4');
  await check('Unterhalb der Schwelle');
  await discount.fill('13');
  await check('Teamleitung');
  await page.getByLabel('Verstrichene Stunden in der Probe').fill('4');
  await check('Vertretung · Einkaufsleitung');
  await save(prefix + '7.1');
  expect((await state())[prefix + '7.1']).toMatchObject({
    'Schwelle in Prozent': '12',
    'Eskalation nach Stunden': '4',
    'Rabatt in Prozent': '13',
  });
  await page.reload();
  await row('ruleTest').click();
  await expect(discount).toHaveValue('13');
  await expect(page.getByLabel(/Nach wie vielen Stunden/)).toHaveValue('4');
  await page.getByLabel('Erste Rolle abwesend').check();
  await check('Vertretung · Einkaufsleitung');
  console.log('E08 Schwelle, Ablauf, Speicherung, Abwesenheit');
  await go(3);
  await choose('zone', 'America/New_York');
  await choose('dateFormat', '2026-12-17');
  await choose('language', 'Englisch');
  await choose('theme', 'Dunkel');
  await save('office.r14.personal');
  const next = await state();
  expect(next['office.r14.personal']).toMatchObject({
    Sprache: 'Englisch',
    Zeitzone: 'America/New_York',
    Datumsformat: '2026-12-17',
    Farbschema: 'Dunkel',
  });
  expect(next['office.r14.personal']).not.toHaveProperty('Signatur');
  for (const k of Object.keys(initial).filter(
    (k) => k.endsWith('.3.0') || k.endsWith('.3.1'),
  ))
    expect(next[k]).toEqual(initial[k]);
  await page.reload();
  await expect(row('zone')).toContainText('America/New_York');
  await expect(row('language')).toContainText('Englisch');
  await expect(row('theme')).toContainText('Dunkel');
  console.log('E04 persönliche Auswahl und getrennte Profilwerte');
}
