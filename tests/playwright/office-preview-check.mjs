import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const ctx = JSON.parse(
    readFileSync(join(process.env.R, '..', 'Kontext-I01.json'), 'utf8'),
  ).controls;
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const report = page.locator('[data-preview-check] [role="status"]');
  const path = origin + '/main/api/systemSettings/officeFlows';
  const history = async () =>
    (await (await page.request.get(path)).json()).data.map(
      (v) => v.flowId + '.' + v.revision,
    );
  const before = await history();
  page.setDefaultTimeout(7500);
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await c('open').click();
  await c('example').nth(2).click();
  await c('plan').click();
  await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
  async function test(blocked = false) {
    const audit = page.waitForResponse((r) => r.url() === path + '/audit');
    await reviewDraft(page, !blocked);
    const response = await audit;
    if (blocked) {
      const issues = (await response.json()).data;
      expect(issues.map((f) => f.code)).toContain(blocked);
      await expect(c('test')).toHaveCount(0);
      await expect(page.locator('[data-release]')).toContainText(
        blocked === 'invalidAgent'
          ? 'Modell fehlt oder ist für diesen Fachagenten nicht freigegeben'
          : 'Empfänger fehlt',
      );
      return response.request().postDataJSON();
    }
    await expect(c('test')).toBeEnabled();
    await expect(report).toHaveCount(0);
    const wait = page.waitForResponse((r) => r.url() === path + '/preview');
    await c('test').click();
    const r = await wait;
    expect(r.status()).toBe(200);
    for (const label of [
      'Fremdes Profil',
      'Doppelstart',
      'Mehrdeutige Zuordnung',
    ])
      await expect(report).toContainText(label + ' · gesperrt');
    return r.request().postDataJSON();
  }
  const initial = await test();
  await expect(report).toContainText('Probe bestanden');
  await c('field.name').fill('Test in der Vorschau');
  expect((await test()).name).toBe('Test in der Vorschau');
  const group = c('group');
  await group.click();
  await c('add').click();
  await expect(report).toHaveCount(0);
  await expect(c('test')).toHaveCount(0);
  const rows = page.locator('[data-step-id]');
  const unfold = async (card) => {
    if ((await card.getAttribute('data-open')) === null)
      await card.locator(':scope > [data-slot=collapsible-trigger]').click();
  };
  async function set(k, val, i) {
    const id = 'Dev12.field.' + (typeof i === 'number' ? 'steps.*.' : '') + k;
    const el =
      ctx[id].selector === '[data-dev="choice"]'
        ? c(id.slice(6).replace('*', String(i)))
        : page.locator(ctx[id].selector.replace('*', String(i))).first();
    await expect(el).toBeVisible();
    if (await el.evaluate((e) => e.hasAttribute('data-office-disclosure'))) {
      await unfold(el);
      await el.getByRole('button', { name: String(val), exact: true }).click();
      if ((await el.getAttribute('data-open')) !== null)
        await el.locator('[data-slot=collapsible-trigger]').click();
    } else if (typeof val === 'boolean') await el.setChecked(val);
    else await el.fill(String(val));
    const d = await test(
      k === 'model' && val === 'Lokal'
        ? 'invalidAgent'
        : (k === 'outputs' && val.startsWith('O6')) ||
            (k === 'transfer' && val === 'Korrespondenz')
          ? 'missingRecipient'
          : false,
    );
    const actual =
      typeof i === 'number'
        ? d.steps[i][k]
        : k === 'outputs'
          ? d.goals
          : d.outputSettings[k];
    if (k === 'scope') expect(actual).toContain(val);
    else if (k === 'outputs') expect(actual).toContain(val.slice(0, 2));
    else if (k === 'payload') expect(actual).not.toContain(val);
    else expect(actual).toBe(val);
    console.log('PREVIEW', id, val);
  }
  await unfold(rows.first());
  await set('agent', 'Auftragsprüfung', 0);
  for (const [k, v] of [
    ['agent', 'Korrespondenz'],
    ['instruction', 'Prüfe die Bestellung'],
    ['scope', 'Mailtext'],
    ['model', 'Lokal'],
    ['model', 'Kompakt'],
    ['action', 'Lesen'],
    ['pdf', true],
    ['pdf', false],
  ])
    await set(k, v, 0);
  await unfold(rows.nth(1));
  for (const [k, v] of [
    ['days', 4],
    ['stop', 'Nie'],
    ['after', 'Stopp'],
    ['type', 'Entscheidung'],
    ['rule', 'Antwort erhalten'],
    ['yes', 'Stopp'],
    ['no', 'Weiter'],
    ['many', 'Stopp'],
  ])
    await set(k, v, 1);
  await group.click();
  await expect(rows.first()).toBeHidden();
  await page
    .locator('[data-slot=collapsible-trigger][data-dev="group"]')
    .last()
    .click();
  for (const [goal, key, v] of [
    [1, 'format', 'Bericht'],
    [0, 'outputs', 'O3 · Dokumentieren'],
    [0, 'outputs', 'O4 · Kommunizieren'],
    [0, 'outputs', 'O5 · Nachverfolgen'],
    [3, 'file', 'Bericht'],
    [3, 'folder', 'Probe'],
    [4, 'communication', 'Postfachentwurf'],
    [4, 'recipient', 'Testperson'],
    [5, 'task', 'Beleg prüfen'],
    [5, 'owner', 'Team'],
    [0, 'outputs', 'O6 · Weitergeben'],
    [6, 'transfer', 'Korrespondenz'],
    [6, 'transfer', 'Auftragsprüfung'],
    [6, 'subset', 'Auswahl'],
    [6, 'payload', 'Wert'],
    [0, 'review', 'Zusammen'],
  ]) {
    if (goal) await unfold(page.locator('[data-goal="O' + goal + '"]'));
    await set(key, v);
  }
  await expect(report).toContainText('Probe bestanden');
  await expect(report).toContainText('Übergabeprobe · Auftragsprüfung');
  expect(await history()).toEqual(before);
  expect(initial.kind).toBe('chat');
}
