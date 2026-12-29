import { chooseTransferValue, openTransferSelect } from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(6000);
  const api = origin + '/main/api';
  const c = (k) => page.locator('[data-control-id="' + k + '"]:visible');
  const dialog = page.getByRole('dialog');
  const card = page
    .locator('.dataCard')
    .filter({ hasText: /Messdaten|Labordaten/ });
  const submit = async (button, status = 200) => {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && r.url().endsWith('/officeProfile'),
    );
    await button.click();
    const r = await response;
    expect(r.status()).toBe(status);
    if (status === 200) await expect(dialog).toHaveCount(0);
    else {
      await expect(dialog.getByRole('alert')).toBeVisible();
      await dialog.getByText('Schließen').click();
    }
    return r.request().postDataJSON().profileId;
  };
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await page.locator('.home[data-area="6"]').click();
  await page.locator('[data-r9-control="orient9.1"]').click();
  await c('addObject').click();
  await c('value.objectName').fill('Messdaten');
  await c('value.fieldName').fill('Erster Entwurf');
  await c('value.recordValue').fill('2026-03-03');
  await c('nextField').click();
  await expect(c('value.fieldName')).toBeFocused();
  await expect(c('value.fieldName')).toHaveValue('');
  await expect(c('value.recordValue')).toHaveValue('');
  await expect(c('value.objectName')).toHaveValue('Messdaten');
  const roleSelect = page.locator('[data-k=restricted]');
  await chooseTransferValue(roleSelect, 'Team');
  await c('value.fieldName').fill('Vorschau');
  await page.locator('[data-schema-check]').click();
  await expect(page.locator('[data-schema-probe]')).toBeVisible();
  await chooseTransferValue(roleSelect, 'Eigentümer');
  await expect(page.locator('[data-schema-probe]')).toHaveCount(0);
  await c('value.fieldName').fill('Stufen');
  await chooseTransferValue(c('pick.fieldType'), 'Mehrfachauswahl');
  await c('value.choices').fill('A, B, C');
  await c('optionUp').nth(1).click();
  await expect(c('value.choices')).toHaveValue('B, A, C');
  await c('optionDrop').last().click();
  await expect(c('value.choices')).toHaveValue('B, A');
  const multi = (k) => page.locator('[data-multi="' + k + '"] button');
  await multi('initial').first().click();
  await multi('recordValue').last().click();
  await multi('recordValue').first().click();
  await multi('recordValue').first().click();
  await expect(c('value.initial')).toHaveValue('B');
  await expect(c('value.recordValue')).toHaveValue('A');
  for (const button of await c('optionDrop').all())
    await expect(button).toBeDisabled();
  await page.locator('[data-r9-control="F7.field.fields.0.write"]').check();
  const profileId = await submit(
    page.locator('[data-table-draft] button[type=submit]'),
  );
  const get = async () =>
    (
      await (
        await page.request.get(
          api + '/systemSettings/officeProfile?profileId=' + profileId,
        )
      ).json()
    ).data;
  const original = (await get()).model.tables.find(
    (t) => t.name === 'Messdaten',
  );
  expect(original.restricted).toBe('Eigentümer');
  const after = async () =>
    (await get()).model.tables.find((t) => t.id === original.id);
  const edit = async (name, role, status) => {
    await card.locator('[data-control-id=editObject]').click();
    await c('value.objectName').fill(name);
    await chooseTransferValue(dialog.locator('[data-k=restricted]'), role);
    await submit(c('saveObject'), status);
  };
  await edit('constructor', 'Team', 409);
  expect((await after()).name).toBe('Messdaten');
  const role = (await get()).role;
  await edit('Labordaten', role === 'Team' ? 'Eigentümer' : 'Team');
  await expect(card).toContainText('Labordaten');
  const audit = async () => {
    const data = {
      profileId,
      profileName: 'Probe',
      name: 'Messung',
      kind: 'automation',
      goals: ['O2'],
      instructions: 'Prüfen',
      start: 'manual',
      event: '',
      mapping: [
        {
          source: 'Labordaten.Stufen',
          table: 'Labordaten',
          field: 'Stufen',
          binding: {
            table: original.id,
            field: original.fields[0].id,
            type: 'Mehrfachauswahl',
          },
        },
      ],
    };
    const r = await page.request.post(
      api + '/systemSettings/officeFlows/audit',
      { headers: { Origin: origin }, data },
    );
    expect(r.status()).toBe(200);
    return (await r.json()).data.map((f) => f.code);
  };
  expect(await audit()).toEqual([
    'unknownSource',
    'unknownTarget',
    'needsReview',
  ]);
  await edit('Labordaten', '');
  if (role === 'Eigentümer') {
    expect(await audit()).toEqual([
      'unknownSource',
      'unknownTarget',
      'needsReview',
    ]);
    await card.locator('[data-control-id=editColumn]').click();
    await dialog.getByLabel('Leitung', { exact: true }).check();
    await submit(dialog.locator('[data-control-id=save]'));
  }
  expect(await audit()).toEqual(['needsReview']);
  await card.locator('[data-control-id=archiveObject]').click();
  await submit(c('confirmArchive'), 409);
  await card.locator('[data-control-id=editColumn]').click();
  await c('value.fieldName').fill('Messstufen');
  await submit(dialog.locator('[data-control-id=save]'));
  expect((await after()).fields[0]).toMatchObject({
    name: 'Messstufen',
    id: original.fields[0].id,
    options: { initial: 'B', recordValue: 'A', choices: 'B, A' },
  });
  await card.locator('[data-control-id=addColumn]').click();
  await c('loadField').click();
  await expect(
    dialog.locator('[data-control-id="value.fieldName"]'),
  ).toHaveValue('Messstufen');
  await dialog.getByText('Schließen').click();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await card.locator('[data-control-id=archiveColumn]').click();
  await submit(c('confirmArchive'));
  expect((await after()).fields[0]).toMatchObject({
    archived: true,
    write: false,
    read: false,
  });
  await card.locator('[data-control-id=archiveObject]').click();
  await submit(c('confirmArchive'));
  await expect(card).toHaveCount(0);
  expect(await after()).toBeUndefined();
  expect((await get()).model.archivedTables.at(-1).id).toBe(original.id);

  await c('addObject').click();
  await c('value.objectName').fill('Mengendaten');
  await c('value.fieldName').fill('Stückzahl');
  await chooseTransferValue(c('pick.fieldType'), 'Ganzzahl');
  await c('value.initial').fill('0');
  await c('value.recordValue').fill('12345');
  await chooseTransferValue(c('pick.mandatory'), 'Pflicht');
  await submit(page.locator('[data-table-draft] button[type=submit]'));
  const amount = async () =>
    (await get()).model.tables.find((t) => t.name === 'Mengendaten').fields[0];
  const before = await amount();
  expect(before.type).toBe('Ganzzahl');
  await page
    .locator('.dataCard')
    .filter({ hasText: 'Mengendaten' })
    .locator('[data-control-id=editColumn]')
    .click();
  const types = await openTransferSelect(c('pick.fieldType'));
  await expect(
    types.getByRole('option', { name: 'Datum', exact: true }),
  ).toBeDisabled();
  await types.getByRole('option', { name: 'Dezimalzahl', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText(
    'Bestehende Ganzzahlen bleiben unverändert',
  );
  await submit(dialog.locator('[data-control-id=save]'));
  expect(await amount()).toEqual({ ...before, type: 'Dezimalzahl' });
}
