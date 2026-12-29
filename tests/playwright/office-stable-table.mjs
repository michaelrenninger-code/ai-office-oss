import { reviewDraft } from './helpers/office-review.mjs';
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(6000);
  const api = origin + '/main/api';
  const path = api + '/systemSettings/officeProfile';
  const prefs = (
    await (await page.request.get(api + '/users/me/preferences')).json()
  ).data;
  const profileId = Object.keys(prefs)
    .find((k) => k.endsWith('.sample') && prefs[k].profile === 'P-N')
    .split('.')[2];
  const get = async () =>
    (await (await page.request.get(path + '?profileId=' + profileId)).json())
      .data;
  const send = async (url, data) => {
    const res = await page.request.post(url, {
      headers: {
        Origin: origin,
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      data,
    });
    expect(res.status()).toBe(200);
    return (await res.json()).data;
  };
  const update = async (change) =>
    send(path, { profileId, revision: (await get()).revision, change });
  const initial = await get();
  const table = {
    name: 'Sonderwerte',
    kind: 'Eigene Tabelle',
    id: randomUUID(),
    fields: ['Kunde', 'Werk', 'Messwert', 'Verpackung'].map((name) => ({
      id: randomUUID(),
      name,
      type: 'Text',
      read: true,
      write: true,
    })),
  };
  const field = table.fields[2];
  const binding = { table: table.id, field: field.id, type: field.type };
  const extension = {
    id: randomUUID(),
    name: 'Werksdaten',
    kind: 'Erweiterung',
    parent: table.id,
    remote: table.fields[0].id,
    fields: [
      {
        id: randomUUID(),
        name: 'Bereich',
        type: 'Text',
        read: true,
        write: false,
      },
    ],
  };
  const ids = [
    'crm:crmCompanies',
    'profile:' + extension.id,
    'profile:' + table.id,
  ];
  await update({
    action: 'schema',
    tables: [...initial.model.tables, table, extension],
  });
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const preview = api + '/systemSettings/officeFlows/preview';
  const drafts = [];
  for (const [index, kind] of [
    'Automatisierung',
    'KI-Workflow',
    'Fachchat',
  ].entries()) {
    await page.goto(origin + '/main/settings');
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await c('open').click();
    await c('field.wish').fill(
      kind +
        ' bei einer E-Mail automatisch den Messwert in die Tabelle Sonderwerte eintragen.',
    );
    await c('plan').click();
    await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
    await page.getByText('Start & Datenzugriff', { exact: true }).click();
    await page
      .getByText('Ansicht und lesbare Tabellen', { exact: true })
      .click();
    for (const name of ['crmCompanies', extension.name, table.name]) {
      const option = c('field.readTables').getByRole('button', {
        name,
        exact: true,
      });
      await expect(option).toBeVisible();
      if (name !== table.name) await option.click();
      await expect(option).toHaveAttribute('aria-pressed', 'true');
    }
    await page.locator('.kr-details > [data-slot=collapsible-trigger]').click();
    await reviewDraft(page);
    const request = page.waitForResponse((r) => r.url() === preview);
    await c('test').click();
    const response = await request;
    expect(response.status()).toBe(200);
    const draft = response.request().postDataJSON();
    expect(draft).toMatchObject({
      kind: ['automation', 'workflow', 'chat'][index],
      sourceSettings: { readTables: ['profile:' + table.id, ids[0], ids[1]] },
      mapping: [{ binding, sourceBinding: binding }],
      goals: ['O2'],
    });
    const report = (await response.json()).data;
    expect(report, report.reason).toMatchObject({
      ok: true,
      channels: ['Änderungsvorschlag'],
    });

    expect((await send(preview, draft)).ok).toBe(true);
    for (const denied of ['profile:' + randomUUID(), 'crm:unregistered']) {
      expect(
        (
          await send(preview, {
            ...draft,
            sourceSettings: {
              ...draft.sourceSettings,
              readTables: [...ids, denied],
            },
          })
        ).ok,
      ).toBe(false);
    }
    drafts.push(draft);
  }
  const revise = (restricted) =>
    update({
      action: 'reviseTable',
      table: table.id,
      name: 'Prüfdaten',
      restricted,
    });
  await revise('');
  for (const draft of drafts)
    expect((await send(preview, draft)).ok).toBe(true);
  await revise(initial.role === 'Team' ? 'Eigentümer' : 'Team');
  for (const draft of drafts)
    expect((await send(preview, draft)).ok).toBe(false);
  await revise('');
  await update({
    action: 'reviseColumn',
    table: table.id,
    field: field.id,
    name: field.name,
    newType: 'Ganzzahl',
  });
  for (const draft of drafts) {
    expect((await send(preview, draft)).ok).toBe(false);
    const m = draft.mapping[0];
    m.sourceBinding.type = m.binding.type = 'Ganzzahl';
    expect((await send(preview, draft)).ok).toBe(true);
  }
  expect((await get()).model.receipts).toEqual(initial.model.receipts);
}
