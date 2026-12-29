import {
  reviewDraft,
  proofFor,
  checkSavedRevision,
} from './helpers/office-review.mjs';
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
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const name = 'R14-Status ' + randomUUID().slice(0, 8);
  const rows = async () =>
    (await (await page.request.get(path)).json()).data.filter(
      (v) => v.definition.name === name,
    );
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  await c('open').click();
  await c('example').nth(2).click();
  await c('plan').click();
  await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
  await c('field.name').fill(name);
  await expect(c('save')).toHaveCount(0);
  await reviewDraft(page);
  await c('test').click();
  await c('save').click();
  expect(await rows()).toHaveLength(0);
  const verifySubmission = async (selector, route) => {
    const pending = page.waitForResponse(
      (r) => r.url() === path + route && r.request().method() === 'POST',
    );
    await page.locator(selector).click();
    const response = await pending;
    expect(response.status()).toBe(200);
    const key = response.request().headers()['idempotency-key'];
    expect(key).toMatch(/^\d{13}\.[a-f0-9-]{36}$/u);
    const retry = await page.request.post(path + route, {
      headers: { Origin: origin, 'Idempotency-Key': key },
      data: response.request().postDataJSON(),
    });
    expect(retry.status()).toBe(200);
    expect(await retry.json()).toEqual(await response.json());
    return key;
  };
  const draftKey = await verifySubmission('[data-confirm-save]', '');
  await expect(c('activate')).toBeVisible();
  const [v] = await rows();
  expect(v.active).toBe(false);
  const { flowId, revision, definition } = v;
  const base = { flowId, revision, profileId: definition.profileId };
  const event = {
    ...base,
    eventId: randomUUID(),
    trigger: 'dialog',
    startView: 16,
    sequence: 1,
    source: 'Liefertermin?',
    modelReply: '12. Januar',
  };
  const state = { ...base, confirm: true, sequence: 0, state: 'active' };
  expect((await post('/state', state)).status()).toBe(400);
  const stale = { ...state, proofId: randomUUID() };
  expect((await post('/dispatch', event)).status()).toBe(409);
  expect((await post('/state', { ...state, confirm: false })).ok()).toBe(false);
  expect(
    (await post('/state', { ...stale, profileId: randomUUID() })).status(),
  ).toBe(409);
  await c('activate').click();
  await checkSavedRevision(page);
  expect((await rows())[0].active).toBe(false);
  expect(await verifySubmission('[data-confirm-state]', '/state')).not.toBe(
    draftKey,
  );
  await expect(c('archive')).toBeVisible();
  expect((await rows())[0].active).toBe(true);
  expect((await post('/state', stale)).status()).toBe(409);
  const run = await post('/dispatch', event);
  expect((await run.json()).data.outputs[0].text).toBe('12. Januar');
  expect((await post('/dispatch', event)).status()).toBe(409);
  await page.reload();
  await page.locator('.home[data-area="0"]').click();
  await page.locator('[data-r9-control="existing"]').nth(2).click();
  const card = page.locator('.record8').filter({ hasText: name });
  await expect(card).toContainText('Test aktiv');
  await card.locator('[data-f7="archive"]').click();
  await card.locator('[data-confirm-state]').click();
  await expect(card).toContainText('Entwurf');
  expect(
    (await post('/dispatch', { ...event, eventId: randomUUID() })).status(),
  ).toBe(409);
  await card.locator('[data-f7="activate"]').click();
  await checkSavedRevision(card);
  await card.locator('[data-confirm-state]').click();
  await expect(card).toContainText('Test aktiv');
  const next = await post('', {
    flowId,
    expectedRevision: revision,
    definition: { ...definition, instructions: 'Nur lokale Antwort' },
  });
  expect(next.ok()).toBeTruthy();
  const versions = await rows();
  expect(versions.filter((t) => t.active).map((t) => t.revision)).toEqual([1]);
  expect(versions.find((t) => t.revision === 2)?.active).toBe(false);
  expect((await post('/state', { ...stale, sequence: 3 })).status()).toBe(409);
  const proofId = await proofFor(page, path, {
    ...base,
    revision: 2,
    sequence: 3,
  });
  const race = await Promise.all(
    [0, 1].map(() =>
      post('/state', { ...state, proofId, revision: 2, sequence: 3 }),
    ),
  );
  expect(race.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect(
    (
      await post('/state', {
        ...state,
        revision: 2,
        sequence: 4,
        state: 'paused',
      })
    ).ok(),
  ).toBeTruthy();
  console.log('STATE', flowId, 'V2 paused after race and replay checks');
}
