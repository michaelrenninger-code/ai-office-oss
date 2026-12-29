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
    await expect(f).toContainText('K-7 · Bestellung P-17');
    await button('proof', 'M').click();
    await expect(f).toContainText('Zitierter Alttermin');
    await f.locator('#sheet7 [data-f7=back]').click();
    await f.getByText('Weitere Nachrichten', { exact: true }).click();
    await button('test').click();
    await expect(result).toContainText('Vorschlag');
    await sample('later').check();
    await expect(result).toHaveCount(0);
    await button('proof', '01').click();
    await expect(f).toContainText('01 bleibt am 08.01.');
    await f.locator('#sheet7 [data-f7=back]').click();
    await f.getByText('Eingaben & Gegenprobe', { exact: true }).click();
    for (const k of [
      'ambiguous',
      'foreign',
      'duplicate',
      'noFile',
      'reply',
      'elapsed',
      'input',
      'row',
    ]) {
      await button('test').click();
      await expect(result).toContainText('Vorschlag');
      if (k === 'input') await sample(k).fill('Neue Probe');
      else if (k === 'row') {
        await f
          .locator('[data-field8="sample.row"] [data-slot=collapsible-trigger]')
          .click();
        await button('choose', 'sample.row|01').click();
      } else await sample(k).check();
      await expect(result).toHaveCount(0);
      await button('test').click();
      await expect(result).toContainText(
        ['ambiguous', 'foreign', 'duplicate', 'noFile'].includes(k)
          ? 'Keine Wirkung'
          : 'Vorschlag',
      );
      await button('reset').click();
      await expect(result).toHaveCount(0);
      await expect(sample('input')).toHaveValue('Muster · Termin');
      await expect(
        f.locator('[data-field8="sample.row"] [data-slot=collapsible-trigger]'),
      ).toContainText('02');
    }
    for (const k of ['test', 'draft', 'approve', 'partial'])
      await button(k).click();
    const receipts = () =>
      result
        .locator('[data-receipt]')
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.receipt));
    const first = await receipts();
    expect(first[0]).toMatch(/^L-/);
    expect(first.slice(1)).toEqual(['', '']);
    await button('execute').click();
    const all = await receipts();
    expect(all[0]).toBe(first[0]);
    expect(all.every(Boolean) && new Set(all).size === 3).toBe(true);
    await expect(result).toContainText('Belege nur lokal');
    await expect(button('execute')).toHaveCount(0);
    await button('back').click();
    await button('way', 2).click();
    await button('try').click();
    await sample('query').fill('Must');
    await button('ask').click();
    await expect(f.locator('.answer8')).toContainText('10 jüngste');
    await button('wide').click();
    await expect(f.locator('.answer8')).toContainText('M-18');
    await sample('query').fill('KeinTreffer');
    await expect(f.locator('.answer8')).toHaveCount(0);
    await button('wide').click();
    await expect(f.locator('.answer8')).toContainText('Kein Nachweis');
    await expect(f.locator('.answer8')).not.toContainText('M-18');
    expect(writes).toEqual([]);
    console.log(
      'PILOT 10 changed fields, reset, four stops, M-4 and M-5, draft approval, partial 1/3 and retry 3/3 including original, narrow/wide M-18 and miss, no flow writes',
    );
  } finally {
    await page.unroute(path, handler);
  }
}
