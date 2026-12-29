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
  const records = ['automation'].map((kind) => ({
    flowId: randomUUID(),
    revision: 1,
    definition: {
      name: 'Muster ' + kind,
      profileId: profile,
      profileName: 'Firma Nord',
      kind,
      goals: ['O1', 'O5', 'O3'],
      mapping: [],
      event: 'Zeitplan',
      sourceSettings: {
        akLabel: '',
        akView: '4',
        akChat: true,
        origin: 'E-Mail',
        view: 'Auswahl',
        secondary: true,
        depth: 1,
        readTables: ['crm:crmCompanies', 'profile:' + randomUUID()],
        parts: ['Mailtext'],
        before: '',
        after: '',
        time: '09:00',
        repeat: 'Werktags',
        wait: 3,
        logic: 'Alle',
        conditions: ['Profil passt'],
        filter: '',
        except: '',
      },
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

    await button('flow').click();
    for (const mode of [0, 1, 2]) {
      await button('mode9', mode).click();
      await expect(button('mode9', mode)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(f.locator('[data-field8=source]')).toHaveCount(
        mode === 0 ? 0 : 1,
      );
      await expect(f.locator('[data-k=akLabel]')).toHaveCount(
        mode === 1 ? 0 : 1,
      );
    }
    await f.getByText('Lesbare Felder · 2', { exact: true }).click();
    await expect(button('prune9')).toBeVisible();
    await button('prune9').click();
    await expect(
      f.getByText('Lesbare Felder · 1', { exact: true }),
    ).toBeVisible();
    await expect(button('prune9')).toHaveCount(0);
    const src = f.locator('[data-field8=source]');
    await src.locator('[data-slot=collapsible-trigger]').click();
    await src.getByRole('button', { name: 'Zeitplan', exact: true }).click();
    const clock = f.locator('[data-field8=time]');
    await clock.locator('[data-slot=collapsible-trigger]').click();
    const input = clock.locator('input');
    await button('clock', '0|23').click();
    await button('clock', '1|55').click();
    await expect(input).toHaveValue('23:55');
    await input.fill('11:25');
    await expect(button('clock', '0|11')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      const groups = clock.locator('.hours8');
      await expect(groups.first()).toHaveCSS('height', '132px');
      await groups
        .nth(1)
        .evaluate((el, n) => (el.scrollTop = n * 44), width === 390 ? 37 : 59);
      await expect(input).toHaveValue(width === 390 ? '11:37' : '11:59');
      expect(
        await clock.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
    await button('tab', 3).click();
    const request = page.waitForRequest(
      (r) => r.url().endsWith('/officeFlows/audit'),
      { timeout: 5000 },
    );
    await f.getByText('Entwurf prüfen', { exact: true }).click();
    const data = (await request).postDataJSON();
    expect(data.sourceSettings.readTables).toEqual(['crm:crmCompanies']);
    expect(data.sourceSettings.time).toBe('11:59');
    expect(data.start).toBe('both');
    expect(writes).toEqual([]);
    console.log(
      'CLOCK 3 modes, removes only stale source, 23:55, input 11:25, wheel 390 and 320 to 11:37 and 11:59, audit payload checked',
    );
  } finally {
    await page.unroute(path, handler);
  }
}
