import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const path = origin + '/main/api/systemSettings/officeDirectory',
    prefs = origin + '/main/api/users/me/preferences**';
  const profiles = (await (await page.request.get(path)).json()).data;
  const prior = (
    await (
      await page.request.get(origin + '/main/api/users/me/preferences')
    ).json()
  ).data;
  delete prior['office.r14.mail7'];
  const calls = [];
  const id = '00000000-0000-4000-8000-000000000114';
  await page.route(path, (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.fulfill({ json: { data: profiles } });
    expect(req.headers()['idempotency-key']).toBeTruthy();
    const { expectedUserId, ...value } = req.postDataJSON();
    expect(expectedUserId).toBeTruthy();
    calls.push(value);
    const item = {
      profileId: id,
      ...value,
      revision: value.action === 'edit' ? value.revision + 1 : 1,
    };
    if (value.action === 'edit')
      Object.assign(
        profiles.find((p) => p.profileId === value.profileId),
        item,
      );
    else profiles.push(item);
    return r.fulfill({ json: { data: item } });
  });
  await page.route(prefs, (r) => {
    if (r.request().method() === 'GET')
      return r.fulfill({ json: { data: prior } });
    return r.abort();
  });
  const guarded = origin + '/main/api/officePreferences/write';
  await page.route(guarded, (r) => {
    const req = r.request();
    expect(req.method()).toBe('POST');
    expect(req.headers()['idempotency-key']).toBeTruthy();
    const { key, expected, value } = req.postDataJSON();
    expect(expected).toBeNull();
    expect(key).toBe('office.r14.mail7');
    expect(prior).not.toHaveProperty([key]);
    calls.push(value);
    prior[key] = value;
    return r.fulfill({ json: { data: { key, saved: true } } });
  });
  try {
    await page.reload();
    const badge = page.locator('#fBadge'),
      f = page.locator('#f7'),
      button = (k) => f.locator('[data-f7="' + k + '"]').first(),
      name = f.getByLabel('Name', { exact: true });
    await expect(badge).toContainText('Firma Nord');
    await badge.click();
    await button('profileNew').click();
    await button('save').click();
    await expect(f).toContainText('Bitte einen Namen');
    await name.fill('firma nord');
    await button('save').click();
    await expect(f).toContainText('Name bereits vergeben');
    await name.fill('Leer 14');
    await f
      .locator('[data-field8=kind] [data-slot=collapsible-trigger]')
      .click();
    await f.locator('[data-v="kind|2"]').click();
    for (const k of ['private', 'blank'])
      await f.locator('[data-k=' + k + ']').check();
    await button('save').click();
    await f.locator('[data-f7=switch]').filter({ hasText: 'Leer 14' }).click();
    await expect(badge).toContainText('Leer 14');
    expect(calls).toEqual([
      { action: 'new', private: true, kind: 2, blank: true, name: 'Leer 14' },
    ]);
    await badge.click();
    await button('profileEdit').click();
    await name.fill('Umbenannt');
    await button('save').click();
    await expect(badge).toContainText('Umbenannt');
    await button('cloneProfile').click();
    await expect(name).toHaveValue(/ · Kopie$/);
    await button('back').click();
    await button('mail').click();
    await button('resolve').click();
    await expect(f).toContainText('Bereits anderweitig geklärt.');
    await expect(f.locator('[data-f7=resolve]')).toHaveCount(0);
    expect(calls.length).toBe(3);
    console.log(
      'PROFILE blank, duplicate and private, template, switch, rename, copy cancelled, M-7 resolved once; writes intercepted',
    );
  } finally {
    await page.unroute(path);
    await page.unroute(guarded);
    await page.unroute(prefs);
  }
}
