import {
  chooseTransferValue,
  chooseTransferOption,
} from './transfer-select.ts';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const api = origin + '/main/api';
  expect(
    (await (await page.request.get(api + '/auth/get-session')).json()).user
      .email,
  ).toBe('admin@r14.invalid');
  const profileId = randomUUID(),
    flowId = randomUUID();
  const profileName = 'Schema ' + profileId.slice(0, 8);
  const path = api + '/systemSettings/officeProfile';
  const post = (data) =>
    page.request.post(path, {
      headers: {
        Origin: origin,
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      data,
    });
  const get = async () =>
    (await (await page.request.get(path + '?profileId=' + profileId)).json())
      .data;
  const id = randomUUID();
  const parent = {
    id: randomUUID(),
    name: 'Werke',
    kind: 'Eigene Tabelle',
    fields: [{ id, name: 'Werk', type: 'Text', read: true, write: false }],
  };
  const alt = randomUUID();
  parent.fields.push({ ...parent.fields[0], id: alt, name: 'Andere Kennung' });
  expect(
    (
      await post({
        profileId,
        revision: 0,
        change: { action: 'schema', tables: [parent] },
      })
    ).ok(),
  ).toBe(true);
  // Register only this isolated test profile in the browser's profile picker.
  await page.route(api + '/systemSettings/officeFlows', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            flowId,
            revision: 1,
            definition: {
              name: 'Beispiel',
              profileId,
              profileName,
              kind: 'automation',
              goals: ['O1'],
              start: 'manual',
              event: '',
              mapping: [],
              instructions: 'Probe',
            },
          },
        ],
      },
    }),
  );
  await page.goto(origin + '/main/settings?profile=' + profileId);
  page.setDefaultTimeout(5000);
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText(profileName);
  await page.locator('.home[data-area="6"]').click();
  const c = (k) => page.locator('[data-r9-control="F7.' + k + '"]');
  const draft = page.locator('[data-table-draft]');
  const field = (i, k) => c('field.fields.' + i + '.' + k);
  await c('table')
    .filter({ hasText: /^Eigene Tabelle$/ })
    .click();
  await draft.getByLabel('Tabellenname').fill('Positionen');
  const result = draft.locator('[data-schema-probe]');
  let checks = 0;
  const check = async () => {
    await draft.locator('[data-schema-check]').click();
    await expect(result).toContainText('nichts gespeichert');
    checks++;
  };
  const modify = async (change) => {
    await check();
    await change();
    await expect(result).toHaveCount(0);
  };
  await field(0, 'name').fill('Standort');
  await modify(() => field(0, 'name').fill('Werk'));
  await modify(() => field(0, 'read').uncheck());
  await expect(field(0, 'write')).toBeDisabled();
  await field(0, 'read').check();
  await modify(() => field(0, 'write').check());
  await modify(() => c('field.key').first().check());
  await c('addField').click();
  await field(1, 'name').fill('werk');
  await expect(draft.getByRole('alert')).toContainText('eindeutige');
  await field(1, 'name').fill('Menge');
  await modify(() => chooseTransferValue(field(1, 'type'), 'Zahl'));
  await c('addField').click();
  await c('removeField').last().click();
  await expect(c('removeField')).toHaveCount(2);
  await draft
    .locator('[data-slot=collapsible-trigger]')
    .filter({ hasText: 'Werk · Text' })
    .click();
  await c('removeField').first().click();
  await expect(draft.getByRole('alert')).toContainText('Schlüssel');
  await draft
    .getByText('Beziehung', { exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await modify(() => chooseTransferValue(c('field.parent'), parent.id));
  await chooseTransferOption(c('field.join'), 'Menge');
  await chooseTransferValue(c('field.remote'), alt);
  await modify(() => chooseTransferValue(c('field.link'), '1 : 1'));
  await modify(() => chooseTransferOption(c('field.join'), 'Werk'));
  await modify(() => chooseTransferValue(c('field.remote'), id));
  await modify(() => chooseTransferValue(c('field.conflict'), 'Anhalten'));
  await check();
  expect((await get()).revision).toBe(1);
  console.log('TABLE CHECKS', checks, 'before save, unchanged V1');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await c('field.join').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'storage/table-i01-' + width + '.png' });
    expect(
      await draft.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(3);
  }
  await draft.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(draft).toHaveCount(0);
  const saved = await get();
  const t = saved.model.tables[1];
  expect(t).toMatchObject({
    name: 'Positionen',
    key: [t.fields[0].id],
    link: '1 : 1',
    parent: parent.id,
    remote: id,
    join: t.fields[0].id,
    conflict: 'Anhalten',
  });
  expect(t.fields[1].type).toBe('Zahl');
  await page.reload();
  await c('extend').last().click();
  await draft.getByLabel('Feldname').fill('Wunschtermin');
  await chooseTransferValue(draft.getByLabel('Datenart'), 'Datum');
  await draft.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(draft).toHaveCount(0);
  const updated = await get();
  expect(updated.model.tables[1].fields[2].name).toBe('Wunschtermin');
  expect(
    (
      await post({
        profileId,
        revision: 2,
        change: { action: 'schema', tables: saved.model.tables },
      })
    ).status(),
  ).toBe(409);
  console.log(
    'TABLE',
    profileId,
    'V3 isolated profile, protected key, parent, conflict, stale 409',
  );
}
