import {
  chooseTransferValue,
  chooseTransferOption,
} from './transfer-select.ts';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(4000);
  const url = origin + '/main/api/systemSettings/officeFlows';
  const profileId = (await (await page.request.get(url)).json()).data.find(
    (v) => v.definition.profileName === 'Firma Nord',
  ).definition.profileId;
  const data = Array.from({ length: 13 }, (_, i) => ({
    flowId: randomUUID(),
    revision: 1,
    sequence: i === 0 ? 1 : 0,
    active: i === 0,
    definition: {
      profileId,
      profileName: 'Firma Nord',
      name: 'Probe ' + i,
      kind: 'automation',
      goals: ['O1'],
      mapping: [],
      start: 'manual',
      event: '',
      instructions: 'Muster',
      recipe: { id: 'file', values: { actions: ['Ablegen', 'Markieren'] } },
    },
  }));
  const writes = [];
  await page.route(url, (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: { data } });
    writes.push(r.request().method());
    return r.abort();
  });
  try {
    const l = page.locator('[data-library]'),
      c = (k) => l.locator('[data-control-id="' + k + '"]'),
      rows = l.locator('[data-flow]');
    async function start() {
      await page.goto(origin + '/main/settings');
      await page.locator('.home[data-area="0"]').click();
      await page.locator('[data-r9-control=existing]').first().click();
      await page.locator('[data-f7=legacyList]').click();
      await c('group').filter({ hasText: 'Probe 0' }).click();
      await expect(rows).toHaveCount(12);
    }
    await start();
    await c('more').click();
    await expect(rows).toHaveCount(13);
    await chooseTransferOption(c('status'), 'Aktiv');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Probe 0');
    await chooseTransferOption(c('status'), 'Entwurf');
    await expect(rows).toHaveCount(12);
    await c('filter').fill('pRoBe 11');
    await expect(rows).toHaveCount(1);
    const group = await c('category').getAttribute('data-value');
    await chooseTransferValue(c('category'), group === '0' ? '1' : '0');
    await expect(rows).toHaveCount(0);
    await chooseTransferValue(c('category'), group);
    await expect(rows).toContainText('Probe 11');
    await c('filter').fill('leer');
    await c('clearSearch').click();
    await expect(c('filter')).toHaveValue('');
    await expect(rows).toHaveCount(12);
    await c('edit').first().click();
    await c('close').click();
    await expect(c('original')).toHaveCount(0);
    await c('edit').first().click();
    await c('original').click();
    await expect(page.locator('#flow-name')).toHaveValue('Probe 0');
    await start();
    await c('copy').first().click();
    await c('copyMode').click();
    await expect(l.locator('h1')).toContainText('Probe 0 · Kopie');
    await c('offer').click();
    await expect(l.getByRole('dialog')).toContainText('Einkauf');
    await c('useOffer').click();
    await expect(l.locator('h1')).toContainText('Angebote im Kundenordner');
    await expect(l.locator('[data-field-key=subject]')).toContainText(
      'Angebot',
    );
    await c('rename').click();
    const name = l.getByLabel('Neuer Name');
    await name.fill(' ');
    await expect(c('named')).toBeDisabled();
    await name.fill(' Mein Angebot ');
    await c('named').click();
    await expect(l.locator('h1')).toHaveText('Mein Angebot');
    await c('step').filter({ hasText: 'Aktion' }).click();
    const actions = l.locator('[data-field-key=actions]');
    await expect(actions).toContainText('Ablegen, Markieren');
    await c('rotate').click();
    await expect(actions).toContainText('Markieren, Ablegen');
    await c('prev').click();
    await expect(l.locator('[data-field-key=access]')).toBeVisible();
    await c('next').click();
    await expect(actions).toBeVisible();
    await c('step').filter({ hasText: 'Auslöser' }).click();
    await c('pick.startKind').filter({ hasText: 'Zeitplan' }).click();
    await expect(c('confirmStart')).toBeVisible();
    await c('confirmStart').click();
    await expect(l.locator('[data-field-key=date]')).toBeVisible();
    await c('switchType8').click();
    await c('kind').nth(1).click();
    await l.getByText('Weiterarbeiten', { exact: true }).click();
    await expect(l.locator('h1')).toHaveText('Mein Angebot');
    await c('kind').nth(1).click();
    await c('discard').click();
    await expect(c('switch').nth(1)).toHaveAttribute('aria-pressed', 'true');
    await start();
    await c('filter').fill('leer');
    await c('newHere').click();
    await expect(c('create').first()).toBeVisible();
    await c('back').click();
    await expect(c('newGroup').first()).toBeVisible();
    expect(writes).toEqual([]);
  } finally {
    await page.unroute(url);
  }
}
