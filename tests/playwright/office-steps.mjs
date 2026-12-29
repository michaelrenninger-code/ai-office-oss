import { reviewDraft } from './helpers/office-review.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(7500);
  const context = JSON.parse(
    readFileSync(join(process.env.R, '..', 'Kontext-I01.json'), 'utf8'),
  ).controls;
  const c = (k) => page.locator('[data-r9-control="' + k + '"]');
  const seq = page.locator('.office-sequence:visible');
  const cards = seq.locator(':scope > [data-office-disclosure]');
  const toggle = async (i) => {
    const card = cards.nth(i);
    if ((await card.getAttribute('data-open')) === null)
      await card.locator(':scope > [data-slot=collapsible-trigger]').click();
  };
  const pick = async (i, k, val) => {
    const el = cards
      .nth(i)
      .locator('[data-field8="steps.' + i + '.' + k + '"]');
    if ((await el.getAttribute('data-open')) === null)
      await el.locator('[data-slot=collapsible-trigger]').click();
    const button = el.locator('button').filter({ hasText: val }).first();
    await button.click();
    if (k === 'scope')
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    else
      await expect(el.locator('[data-slot=collapsible-trigger]')).toContainText(
        val,
      );
  };
  const dev = async () => {
    await page.goto(origin + '/main/settings');
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
    await c('Dev12.open').click();
    await c('Dev12.example').nth(1).click();
    await c('Dev12.plan').click();
  };
  await dev();
  await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
  await c('Dev12.group').click();
  await c('Dev12.add').click();
  await expect(cards).toHaveCount(3);
  await toggle(0);
  await pick(0, 'agent', 'Auftragsprüfung');
  await toggle(1);
  await cards.nth(1).locator('[data-dev="up"]').click();
  await expect(
    cards.first().locator(':scope > [data-slot=collapsible-trigger]'),
  ).toContainText('Warten');
  await cards.first().locator('[data-dev="down"]').click();
  await expect(
    cards.nth(1).locator(':scope > [data-slot=collapsible-trigger]'),
  ).toContainText('Warten');
  await cards.nth(1).locator('[data-dev="drop"]').click();
  await expect(cards).toHaveCount(2);
  await reviewDraft(page);
  await c('Dev12.editor').click();
  const tab = (i) => page.locator('.tabs7 [data-f7="tab"]').nth(i).click();
  await tab(1);
  await expect(cards).toHaveCount(2);
  const add = () => c('F7.add').click();
  await add();
  await toggle(1);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('#sheet7').evaluate((el) => (el.scrollTop = 0));
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'storage/step-' + width + '.png' });
    console.log('SHEET', width, await page.locator('#sheet7').boundingBox());
    expect(
      await page
        .locator('#sheet7')
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const action = (i, name) =>
    cards
      .nth(i)
      .locator('[data-f7="' + name + '"]')
      .click();
  await action(1, 'up');
  await expect(
    cards.first().locator(':scope > [data-slot=collapsible-trigger]'),
  ).toContainText('Warten');
  await action(0, 'down');
  const check = async () => {
    await tab(3);
    const audit = page.waitForResponse((r) =>
      r.url().endsWith('/officeFlows/audit'),
    );
    await page.getByText('Entwurf prüfen', { exact: true }).click();
    const r = await audit;
    expect(r.status()).toBe(200);
    await expect(
      page.getByText('Entwurfsprüfung', { exact: true }),
    ).toBeVisible();
    await tab(1);
    return r.request().postDataJSON();
  };
  const change = async (i, key, value) => {
    await check();
    await toggle(i);
    const selector = context['F7.field.steps.*.' + key].selector.replaceAll(
      '{i}',
      String(i),
    );
    const field = seq.locator(selector).first();
    await expect(field).toBeVisible();

    if (key === 'days' || key === 'instruction') await field.fill(value);
    else if (key === 'pdf') await field.click();
    else await pick(i, key, value);
    await tab(3);
    await expect(
      page.getByText('Entwurfsprüfung', { exact: true }),
    ).toHaveCount(0);
    await tab(1);
    const d = await check();
    const actual = d.steps[i][key];
    if (key === 'scope') expect(actual).toContain(value);
    else expect(actual).toEqual(key === 'days' ? Number(value) : value);
    console.log('STEP', key, value);
  };
  await change(1, 'days', '4');
  await change(1, 'stop', 'Nie');
  await change(1, 'after', 'Stopp');
  await change(1, 'type', 'Entscheidung');
  await change(1, 'rule', 'Antwort erhalten');
  await change(1, 'yes', 'Rückfrage');
  await change(1, 'no', 'Stopp');
  await change(1, 'many', 'Weiter');
  await change(0, 'instruction', 'Nur den Termin prüfen');
  await change(0, 'agent', 'Korrespondenz');
  await change(0, 'model', 'Analyse');
  await change(0, 'model', 'Kompakt');
  await change(0, 'action', 'Lesen');
  await change(0, 'scope', 'Mailtext');
  await change(0, 'pdf', true);
  await change(0, 'pdf', false);
  await toggle(1);
  await action(1, 'drop');
  await expect(cards).toHaveCount(2);
  await tab(3);
  await expect(page.getByText('Entwurfsprüfung', { exact: true })).toHaveCount(
    0,
  );
  await tab(1);
  await add();
  const definition = await check();
  const path = origin + '/main/api/systemSettings/officeFlows';
  const flowId = randomUUID();
  const post = async (suffix, data) =>
    page.request.post(path + suffix, { headers: { Origin: origin }, data });
  const input = {
    flowId,
    expectedRevision: 0,
    definition: {
      ...definition,
      name: 'R14-Schritte ' + flowId.slice(0, 8),
      mapping: [],
      goals: ['O1'],
    },
  };
  expect((await post('', input)).ok()).toBeTruthy();
  const saved = (await (await page.request.get(path)).json()).data.find(
    (v) => v.flowId === flowId,
  );
  expect(saved.definition.steps).toEqual(definition.steps);
  for (const elapsed of [0, 2]) {
    const trial = await post('/trial', {
      flowId,
      profileId: definition.profileId,
      revision: 1,
      trigger: 'manual',
      source: 'Auftrag 42',
      modelReply: 'Termin geprüft',
      eventId: randomUUID(),
      facts: { matches: 1, elapsed, signal: 'Keines' },
    });
    const report = (await trial.json()).data;
    expect(report.status).toBe(elapsed ? 'completed' : 'blocked');
    if (!elapsed) expect(report.reason).toContain('Wartezeit offen');
    else expect(report.outputs[0].text).toBe('Termin geprüft');
  }
  console.log('SAVED', flowId);
}
