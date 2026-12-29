import { expect } from '@playwright/test';

// Last probe only. Sign out the synthetic session on the disposable database.
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const api = origin + '/main/api';
  const request = page.request;
  const current = async () =>
    (await (await request.get(api + '/auth/get-session')).json())?.user?.email;
  expect(await current()).toBe('admin@r14.invalid');
  const flows = api + '/systemSettings/officeFlows';
  expect((await request.get(flows)).status()).toBe(200);
  const status = await request.get(api + '/systemSettings/officeSecurity');
  expect(status.status()).toBe(200);
  expect(status.headers()['cache-control']).toContain('no-store');
  expect((await status.json()).data).toEqual({
    passwordLogin: true,
    selfRegistration: false,
    resetEnabled: true,
    storedSessions: true,
    technicalDays: 7,
    audit: 'missing',
    fileDays: [],
    otherDestinations: false,
  });
  await page.goto(origin + '/main/settings?area=8&topic=1');
  await page.locator('.reveal[data-id="logs|securityTest"]').click();
  const panel = page.locator('#expanded');
  await panel.locator('[data-control-id="probe"]').click();
  await expect(panel.locator('b[role=status]')).toContainText('Lokale Probe');
  await expect(panel).toContainText(
    'Auditjournal · kein Speicherziel eingerichtet',
  );
  await expect(panel).toContainText('Technische Protokolle · 7 Tage');
  await expect(panel).toContainText('Zustellung ungeprüft');
  const save = page.locator('[data-r9-control="orient9.save"]');
  const native = async () =>
    expect(
      (await (await request.get(api + '/systemSettings/officeSecurity')).json())
        .data,
    ).toEqual((await status.json()).data);
  for (const [field, count] of [
    ['sessions', 3],
    ['retention', 3],
    ['logs', 2],
    ['login', 3],
  ]) {
    await page.locator('.reveal[data-id$="|' + field + '"]').click();
    const options = panel.locator('[data-control-id="pick.' + field + '"]');
    await expect(options).toHaveCount(count);
    for (let i = 0; i < count; i++) {
      await options.nth(i).click();
      await expect(options.nth(i)).toHaveAttribute('aria-pressed', 'true');
      await native();
    }
  }
  await save.click();
  await expect(page.locator('#feedback')).toContainText(
    'Mindestens eine Anmeldung',
  );
  await native();
  await panel.locator('[data-control-id="pick.login"]').nth(1).click();
  await save.click();
  await expect(page.locator('#feedback')).toContainText('Entwurf gespeichert');
  await native();
  expect(await current()).toBe('admin@r14.invalid');
  console.log(
    '11 security choices compared to native settings. Lockout prevented, isolated draft preserved login and audit configuration.',
  );
  const out = await request.post(api + '/auth/sign-out', {
    headers: { Origin: origin },
    data: {},
  });
  expect(out.status()).toBe(200);
  expect(await current()).toBeUndefined();
  expect([401, 403]).toContain(
    (await request.get(api + '/systemSettings/officeSecurity')).status(),
  );
  expect([401, 403]).toContain((await request.get(flows)).status());
  expect([401, 403]).toContain(
    (
      await request.post(flows + '/preview', {
        headers: { Origin: origin },
        data: {},
      })
    ).status(),
  );
  console.log(
    'Isolated sign-out invalidated the authenticated session and blocked settings access.',
  );
}
