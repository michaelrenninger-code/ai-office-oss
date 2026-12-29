import {
  chooseTransferOption,
  chooseTransferValue,
  openTransferSelect,
} from './transfer-select.ts';
import { proofFor } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const api = origin + '/main/api';
  expect(
    (await (await page.request.get(api + '/auth/get-session')).json()).user
      .email,
  ).toBe('admin@r14.invalid');
  const path = api + '/systemSettings/officeFlows';
  const post = (route, data) =>
    page.request.post(path + route, { headers: { Origin: origin }, data });
  page.setDefaultTimeout(5000);
  const flowId = randomUUID();
  const name = 'Postprobe ' + flowId.slice(0, 8);
  const { profileId, profileName } = (
    await (await page.request.get(path)).json()
  ).data.find((v) =>
    v.definition.profileName.includes('Firma Nord'),
  ).definition;
  const definition = {
    profileId,
    profileName,
    name,
    kind: 'automation',
    start: 'both',
    event: 'E-Mail eingegangen',
    instructions: 'Mustertext prüfen',
    goals: ['O1'],
    mapping: [],
  };
  const saved = await post('', { flowId, expectedRevision: 0, definition });
  expect(saved.ok(), String(saved.status())).toBeTruthy();
  const state = { profileId, flowId, revision: 1, confirm: true };
  const proofId = await proofFor(page, path, { ...state, sequence: 0 });
  expect(
    (
      await post('/state', { ...state, state: 'active', sequence: 0, proofId })
    ).ok(),
  ).toBe(true);
  try {
    await page.reload();
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
    await page.locator('[data-r9-control="work9"]').click();
    const ak = (k, id) =>
      page.locator(
        '[data-ak="' + k + '"]' + (id ? '[data-v="' + id + '"]' : ''),
      );
    const panel = page.locator('.r-work .aContent');
    const config = page.locator('.aTop [data-ak=config]');
    const f = (k) => page.locator('[data-r9-control="AK9.field.' + k + '"]');
    await config.click();
    await chooseTransferValue(f('a.flow'), flowId);
    await expect(f('a.flow')).toHaveAttribute('data-value', flowId);
    await chooseTransferValue(f('s.config'), '7');
    await panel.getByText('Tabelle und Feld', { exact: true }).click();
    const table = f('c.table'),
      field = f('c.field');
    const tables = await openTransferSelect(table);
    const tableIds = await tables
      .getByRole('option')
      .evaluateAll((items) =>
        items.map((item) => item.getAttribute('data-value')).filter(Boolean),
      );
    await page.keyboard.press('Escape');
    for (const id of tableIds) {
      await chooseTransferValue(table, id);
      if (await field.isEnabled()) break;
    }
    const fields = await openTransferSelect(field);
    await fields.getByRole('option').nth(1).click();
    expect(await field.getAttribute('data-value')).toBeTruthy();
    await chooseTransferValue(table, '');
    await expect(field).toHaveAttribute('data-value', '');
    page.once('dialog', (d) => d.accept());
    await ak('undo').click();
    await config.click();
    await expect(f('a.flow')).toHaveAttribute('data-value', 'AK-M0');
    await ak('return').first().click();
    await expect(f('s.config')).toHaveCount(0);
    console.log(
      'AK9 active flow, writable field, reset after table change and undo, return',
    );
    const first = ak('mark', 'M-82');
    const detail = first.locator('..');
    await first.click();
    await expect(detail.locator('i')).toHaveAttribute('title', 'Ungelesen');
    await ak('open', 'M-84').click();
    await expect(ak('open', 'M-84').locator('..').locator('i')).toHaveAttribute(
      'title',
      'Gelesen',
    );
    await expect(page.locator('.aWork')).toContainText(
      'Ausgewählt ist M-82. Geöffnet ist M-84.',
    );
    await panel
      .locator('[data-fold=why] > [data-slot=collapsible-trigger]')
      .click();
    await expect(panel).toContainText('Seite 2 · Position 02');
    await expect(panel.locator('tbody tr')).toHaveCount(2);
    await ak('mark', 'M-83').click();
    await expect(panel.locator('tbody')).toHaveCount(0);
    await expect(ak('start').filter({ hasText: name })).toHaveCount(0);
    await ak('mark', 'M-83').click();
    const send = async (k, expected) => {
      const pending = page.waitForResponse((r) =>
        r.url().endsWith('/officeFlows/dispatch'),
      );
      await ak(k).filter({ hasText: name }).click();
      const res = await pending;
      expect(res.request().postDataJSON().source).toContain('PO 4711');
      expect(res.status()).toBe(expected);
    };
    await send('start', 200);
    await expect(panel).toContainText('Probe abgeschlossen');
    await panel.getByText('Automatischen Start prüfen').click();
    await send('event', 409);
    await ak('use').click();
    await expect(panel).toContainText('Rückfrage');
    await expect(panel.locator('tbody')).toHaveCount(0);
    await expect(ak('start').filter({ hasText: name })).toHaveCount(0);
    const view = page.locator('[data-r9-control="AK9.field.s.view"]');
    const viewOptions = (await openTransferSelect(view)).getByRole('option');
    await expect(viewOptions).toHaveCount(20);
    const labels = await viewOptions.allTextContents();
    await page.keyboard.press('Escape');
    for (const label of labels) {
      await chooseTransferOption(view, label);
      if (label === 'Fachchat') {
        await expect(page.locator('#ak9 .floatBox12')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(view).toBeFocused();
        continue;
      }
      await expect(page.locator('.aWork > h2:first-child')).toHaveText(label);
    }
    await chooseTransferOption(view, 'Postfach');
    await expect(ak('mark', 'M-84')).toHaveAttribute('aria-pressed', 'true');
    await ak('filter').click();
    const query = page.getByLabel('Teilname oder Betreff');
    await query.fill('4711');
    await ak('apply').click();
    await expect(ak('open')).toHaveCount(1);
    await expect(panel).toContainText('Markiere eine Nachricht');
    await query.fill('kein-treffer');
    await ak('apply').click();
    await expect(page.locator('.aWork')).toContainText('Keine Treffer');
    await ak('filter').click();
    await ak('box', '1').click();
    await expect(ak('open')).toHaveText(/Zwei Terminvorschläge/);
    await ak('box', '0').click();
    await ak('open', 'M-82').click();
    await panel
      .locator('[data-fold=why] > [data-slot=collapsible-trigger]')
      .click();
    await expect(panel.locator('tbody tr')).toHaveCount(2);
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(250);
      await page.screenshot({ path: 'storage/mail-i01-' + width + '.png' });
      const widths = await page
        .locator('dialog[open],.aGrid,.aWork,.aContent,.aLetter')
        .evaluateAll((nodes) =>
          nodes
            .map((n) => [n.className, n.scrollWidth - n.clientWidth])
            .filter((a) => a[1] > 2),
        );
      expect(widths).toEqual([]);
    }
    console.log(
      'MAIL',
      flowId,
      '20 views, mark/open/use, filter, dispatch 200/409, 3 widths',
    );
  } finally {
    expect(
      (await post('/state', { ...state, state: 'paused', sequence: 1 })).ok(),
    ).toBeTruthy();
  }
}
