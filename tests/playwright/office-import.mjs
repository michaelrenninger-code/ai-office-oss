import { expect } from '@playwright/test';
// Simulate a clean personal settings store. Do not write to the connected database.
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local test environment required');
  const fields = {},
    flows = [];
  let writes = 0;
  const prefs = origin + '/main/api/users/me/preferences**';
  const path = origin + '/main/api/systemSettings/officeFlows';
  const agents = origin + '/main/api/systemSettings/officeAgents';
  await page.route(prefs, async (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.fulfill({ json: { data: fields } });
    return r.abort();
  });
  const guarded = origin + '/main/api/officePreferences/write';
  await page.route(guarded, (r) => {
    const req = r.request();
    expect(req.method()).toBe('POST');
    expect(req.headers()['idempotency-key']).toBeTruthy();
    const { key, expected, value } = req.postDataJSON();
    expect(expected).toBeNull();
    if (/\.1\.0\./u.test(key))
      throw Error('Agent bypassed the versioned endpoint');
    expect(fields).not.toHaveProperty([key]);
    fields[key] = value;
    writes++;
    return r.fulfill({ json: { data: { key, saved: true } } });
  });
  await page.route(agents, async (r) => {
    const req = r.request();
    if (req.method() !== 'POST') return r.abort();
    const { action, expected, profileId, slot, value } = req.postDataJSON();
    expect({ action, expected }).toEqual({ action: 'save', expected: null });
    expect(req.headers()['idempotency-key']).toMatch(
      /^\d{13}\.[a-f0-9-]{36}$/u,
    );
    const key = `office.r14.${profileId}.1.0.${slot}`;
    expect(fields).not.toHaveProperty([key]);
    fields[key] = { ...value, __officeAgentRevision: '1' };
    writes++;
    await r.fulfill({
      json: { data: { slot, revision: 1, stamp: 'a'.repeat(64) } },
    });
  });
  await page.route(path, async (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.fulfill({ json: { data: flows } });
    if (req.method() !== 'POST') return r.abort();
    const v = { ...req.postDataJSON(), revision: 1 };
    flows.push(v);
    writes++;
    await r.fulfill({ json: { data: v } });
  });
  try {
    await page.goto(origin + '/main/settings');
    const profiles = page.getByRole('button', { name: 'Fachprofil wechseln' });
    const dialog = page.locator('dialog');
    for (let i = 0; i < 2; i++) {
      await profiles.click();
      await dialog.getByText('Musterdaten ergänzen').click();
      await dialog.getByText('Beispiele laden').click();
      await expect(dialog).toHaveCount(0, { timeout: 35000 });
      await expect(profiles).toContainText('Firma Nord');
      expect(writes).toBe(137);
      expect(flows.length).toBe(36);
    }
    await profiles.click();
    for (const n of [
      'Firma Nord',
      'Firma Süd',
      'Privat · Kanzlei',
      'Werkstatt',
    ])
      await expect(dialog).toContainText(n);
    await page.keyboard.press('Escape');
  } finally {
    await page.unroute(guarded);
    await page.unroute(prefs);
    await page.unroute(agents);
    await page.unroute(path);
  }
}
