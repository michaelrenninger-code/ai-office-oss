import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  const path = origin + '/main/api/systemSettings/officeFlows';
  const existing = (await (await page.request.get(path)).json()).data.find(
    (v) => v.definition.profileName.includes('Firma Nord'),
  );
  const flowId = randomUUID();
  const definition = {
    profileId: existing.definition.profileId,
    profileName: existing.definition.profileName,
    name: 'Offene Angebote',
    instructions: 'Musterentwurf prüfen',
    kind: 'chat',
    start: 'dialog',
    event: '',
    goals: ['O1'],
    mapping: [],
  };
  const writes = [];
  const respond = (route) => {
    if (route.request().method() !== 'GET') {
      writes.push(route.request().method());
      return route.abort();
    }
    return route.fulfill({
      json: {
        data: [
          { flowId, revision: 7, definition },
          {
            flowId: randomUUID(),
            revision: 1,
            definition: { ...definition, name: definition.name + ' · Kopie' },
          },
        ],
      },
    });
  };
  await page.route(path, respond);
  try {
    await page.reload();
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
    const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
    const plan = page.locator('#dev12 .ddScroll');
    const start = async () => {
      await c('open').click();
      await c('example').nth(2).click();
      await c('plan').click();
      await expect(c('field.name')).toHaveValue('Offene Angebote');
      await expect(c('compare')).toContainText('Ähnliche Abläufe');
    };
    await start();
    await c('compare').click();
    await c('compare').click();
    await expect(plan).toContainText('Musterentwurf prüfen');
    const firstID = await plan.getAttribute('data-plan-id');
    await c('clone').first().click();
    const id = await plan.getAttribute('data-plan-id');
    expect(id).toBeTruthy();
    expect(id).not.toEqual(firstID);
    expect(id).not.toEqual(flowId);
    await expect(plan).toHaveAttribute('data-plan-revision', '0');
    await expect(c('field.name')).toHaveValue('Offene Angebote · Kopie 2');
    await c('edit').click();
    await c('field.wish').fill('Neuer Text');
    await c('back').click();
    await expect(plan).toHaveAttribute('data-plan-id', id);
    await expect(c('field.name')).toHaveValue('Offene Angebote · Kopie 2');
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await c('close').click();
      await expect(c('resume')).toBeFocused();
      await expect(plan).toHaveAttribute('inert', '');
      await page.screenshot({ path: 'storage/decision-i01-' + width + '.png' });
      await c('resume').click();
      await expect(plan).toHaveAttribute('data-plan-id', id);
    }
    await page.keyboard.press('Escape');
    await c('cancel').click();
    await expect(page.locator('#dev12')).toHaveCount(0);
    await start();
    await c('version').first().click();
    await expect(plan).toHaveAttribute('data-plan-id', flowId);
    await expect(plan).toHaveAttribute('data-plan-revision', '7');
    await expect(c('field.name')).toHaveValue('Offene Angebote');
    await c('close').click();
    await c('cancel').click();
    await c('open').click();
    await expect(c('field.wish')).toHaveValue('');
    await c('close').click();
    await expect(page.locator('#dev12')).toHaveCount(0);
    expect(writes).toEqual([]);
    console.log(
      'DESIGN comparison V7, clone V0, unique name, edit/back, cancel/resume, 0 writes',
    );
  } finally {
    await page.unroute(path, respond);
  }
}
