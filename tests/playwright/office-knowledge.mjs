import { writeOfficeFixturePreference } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
// Exercise only the local synthetic knowledge fixture and restore its version.
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const api = origin + '/main/api';
  const session = await (
    await page.request.get(api + '/auth/get-session')
  ).json();
  expect(session.user.email).toBe('admin@r14.invalid');
  const prefs = api + '/users/me/preferences';
  const state = async () => (await (await page.request.get(prefs)).json()).data;
  const before = await state();
  const profile = before['office.r14.default'].profile;
  const key = 'office.r14.' + profile + '.knowledge';
  expect(before['office.r14.' + profile + '.sample'].profile).toBe('P-N');
  expect(before[key]?.edition ?? '1').toBe('1');
  expect(before[key]?.blocked).not.toBe('yes');
  const command = (k) => page.locator('[data-r9-control="F7.' + k + '"]');
  await expect(command('fBadge')).toContainText('Firma Nord');
  await command('fBadge').click();
  for (const name of [
    'Firma Süd',
    'Firma Nord',
    'Werkstatt',
    'Privat · Kanzlei',
  ])
    await expect(page.locator('dialog')).toContainText(name);
  await page.keyboard.press('Escape');
  await page.locator('[data-area="1"]').click();
  await expect(page.locator('.bar7 [data-r9-control="F7.agent"]')).toHaveCount(
    2,
  );
  await command('pdf').click();
  const panel = page.locator('dialog');
  await expect(panel).toContainText('Auftragsprüfung');
  try {
    await command('replace').click();
    await expect(panel).toContainText('Entwurf V2');
    await expect(panel).toContainText('Gültig · V1');
    await command('release').click();
    await panel.locator('[data-f7="yes"]').click();
    await expect(panel).toContainText('Gültig · V2');
    await page.reload();
    await expect(
      page.locator('.bar7 [data-r9-control="F7.agent"]'),
    ).toHaveCount(2);
    await command('pdf').click();
    await expect(panel).toContainText('Grenze 75 °C');
    await command('old').click();
    await expect(panel).toContainText('80 °C');
    await command('withdraw').click();
    await panel.locator('[data-f7="yes"]').click();
    await expect(panel).toContainText('Gesperrt');
    await expect(panel).not.toContainText('°C');
    await command('regrant').click();
    await panel.locator('[data-f7="yes"]').click();
    await expect(panel).toContainText('Grenze 75 °C');
  } finally {
    const result = await writeOfficeFixturePreference(
      page.request,
      api,
      session.user.id,
      key,
      before[key] ?? { edition: '1', blocked: 'no', next: 'no' },
    );
    expect(result.ok()).toBe(true);
    expect((await state())[key].edition).toBe('1');
  }
}
