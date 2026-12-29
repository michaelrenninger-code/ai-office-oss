import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  const path = origin + '/main/api/systemSettings/officeFlows';
  const profile = (await (await page.request.get(path)).json()).data.find(
    (v) => v.definition.profileName === 'Firma Nord',
  ).definition;
  const data = ['Eins', 'Zwei', 'Drei', 'Fremd'].map((name, i) => ({
    flowId: randomUUID(),
    revision: i + 1,
    definition: {
      profileId: i === 3 ? randomUUID() : profile.profileId,
      profileName: i === 3 ? 'Fremd' : 'Firma Nord',
      name,
      kind: 'chat',
      goals: ['O1'],
      mapping: [],
      start: 'dialog',
      event: '',
      instructions: 'Prüfung ' + name,
    },
  }));
  await page.route(path, (r) =>
    r.request().method() === 'GET' ? r.fulfill({ json: { data } }) : r.abort(),
  );
  try {
    await page.reload();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
    await c('open').click();
    await c('field.wish').fill(
      'Fachchat „Eins“ für Fragen. Zeige mir nur die Antwort.',
    );
    await c('plan').click();
    await expect(c('field.name')).toHaveValue('Eins');
    await expect(c('test')).toBeDisabled();
    await expect(c('editor')).toBeDisabled();
    await expect(c('compare')).toContainText('Ähnliche Abläufe · 3');
    const list = c('compare').locator('..');
    for (const v of data.slice(0, 3))
      await expect(list).toContainText(v.definition.instructions);
    await expect(list).not.toContainText('Prüfung Fremd');
    await c('version').nth(1).click();
    await expect(page.locator('#dev12 .ddScroll')).toHaveAttribute(
      'data-plan-id',
      data[1].flowId,
    );
    await expect(c('field.name')).toHaveValue('Zwei');
    await expect(c('test')).toBeEnabled();
  } finally {
    await page.unroute(path);
  }
}
