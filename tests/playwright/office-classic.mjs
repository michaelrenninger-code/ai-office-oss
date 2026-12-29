import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  const path = origin + '/main/api/systemSettings/officeFlows';
  const profile = (await (await page.request.get(path)).json()).data.find(
    (v) => v.definition.profileName === 'Firma Nord',
  ).definition.profileId;
  const id = randomUUID();
  const records = [2, 1].map((revision) => ({
    revision,
    flowId: id,
    sequence: 3,
    active: revision === 2,
    definition: {
      name: 'Bestellprüfung ' + revision,
      profileId: profile,
      profileName: 'Firma Nord',
      kind: 'automation',
      goals: ['O1'],
      mapping: [],
      event: '',
      instructions: 'Position 02 vergleichen',
      start: 'manual',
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
    const name = page.locator('#flow-name');
    await page.locator('[data-r9-control=existing]').first().click();
    await expect(f.locator('.record8')).toHaveCount(1);
    for (const i of [1, 2, 0]) {
      await button('way', i).click();
      await expect(button('way', i)).toHaveAttribute('aria-pressed', 'true');
      await button('new').click();
      await expect(name).toHaveValue('');
      await button('tab', 2).click();
      const targets = f.locator('[data-field8=outputs]');
      await expect(
        targets.locator('[data-slot=collapsible-trigger]'),
      ).toContainText('Bitte wählen');
      await expect(targets.locator('[aria-pressed=true]')).toHaveCount(0);
      await expect(button('save')).toBeDisabled();
      await button('back').click();
      await expect(button('new')).toBeFocused();
    }
    await button('copy').click();
    await expect(name).toHaveValue('Bestellprüfung 2 · Kopie');
    await button('tab', 4).click();
    await expect(f).toContainText('Noch keine gespeicherte Version');
    await expect(f.locator('[data-f7=restore]')).toHaveCount(0);
    await button('back').click();
    await button('yes').click();
    await expect(button('copy')).toBeFocused();
    await button('try').click();
    await expect(button('tab', 3)).toHaveAttribute('aria-pressed', 'true');
    await expect(f.locator('[data-trial="' + id + '"]')).toHaveAttribute(
      'open',
      '',
    );
    await button('back').click();
    await expect(button('try')).toBeFocused();
    await button('flow').click();
    await button('tab', 4).click();
    await button('restore', 1).click();
    await expect(name).toHaveValue('Bestellprüfung 1');
    await expect(f.locator('.bottom7')).toContainText(
      'Ungesicherte Änderungen',
    );
    await button('tab', 3).click();
    await expect(f.locator('[data-trial]')).toHaveCount(0);
    await button('back').click();
    await button('no').click();
    await button('tab', 0).click();
    await expect(name).toHaveValue('Bestellprüfung 1');
    await button('back').click();
    await button('yes').click();
    await expect(button('flow')).toBeFocused();
    await expect(f.locator('.record8')).toContainText('Test aktiv');
    await expect(f.locator('.record8')).toContainText('Bestellprüfung 2');
    expect(writes).toEqual([]);
    console.log(
      'CLASSIC 3 ways empty goals, copy no history, saved test open, restore V1 draft only, abort keeps V2 active, focus restored; no writes',
    );
  } finally {
    await page.unroute(path, handler);
  }
}
