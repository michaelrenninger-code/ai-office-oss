import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:13914');
  const path = origin + '/main/api/systemSettings/officeFlows';
  const rows = (await (await page.request.get(path)).json()).data;
  const { profileId, profileName } = rows.find((v) =>
    v.definition.profileName.includes('Firma Nord'),
  ).definition;
  const flowId = randomUUID();
  const version = (revision, akView, akChat) => ({
    flowId,
    revision,
    active: true,
    sequence: 4,
    definition: {
      profileId,
      profileName,
      name: 'Startprobe',
      kind: 'automation',
      start: 'both',
      goals: ['O1'],
      mapping: [],
      sourceSettings: { akView, akChat, akLabel: 'Test V' + revision },
    },
  });
  const requests = [];
  const unexpected = [];
  await page.route('**/main/api/**', async (route) => {
    const r = route.request();
    if (r.method() === 'PUT' && r.url() === origin + '/main/api/i18n/locale')
      return route.abort();
    if (r.url() === path && r.method() === 'GET')
      return route.fulfill({
        json: {
          data: [
            ...rows,
            { ...version(1, '4', true), active: false },
            { ...version(3, '4', true), active: false },
            version(2, '5', true),
            {
              ...version(1, '4', false),
              flowId: flowId.replace(/^./, flowId[0] === 'a' ? 'b' : 'a'),
            },
          ],
        },
      });
    if (r.url() === path + '/dispatch' && r.method() === 'POST') {
      requests.push(r.postDataJSON());
      return route.fulfill({
        json: {
          data: { status: 'completed', reason: 'Isolierte Probe', outputs: [] },
        },
      });
    }
    if (r.method() !== 'GET') {
      unexpected.push(new URL(r.url()).pathname);
      return route.abort();
    }
    return route.continue();
  });
  await page.reload();
  page.setDefaultTimeout(5500);
  const profile = page.locator('[aria-label="Fachprofil wechseln"]');
  const change = async (name) => {
    await profile.click();
    await page
      .locator('[data-f7=switch]')
      .filter({ hasText: name })
      .first()
      .click();
    await expect(profile).toContainText(name);
  };
  const open = async () => {
    await profile.click();
    await page.locator('dialog [data-f7=work9]').click();
    await page.locator('[data-ak=mark][data-v="M-82"]').click();
  };
  await change('Firma Süd');
  await open();
  const button = page.locator('[data-ak=start][data-v="' + flowId + '"]');
  await expect(button).toHaveCount(0);
  await page.keyboard.press('Escape');
  await change('Firma Nord');
  await open();
  await expect(button).toHaveCount(0);
  await page.locator('[data-ak=open][data-v="M-84"]').click();
  await expect(button).toHaveCount(0);
  await page.locator('.aWork [data-ak=chat]').click();
  const chat = page.locator('[data-mail-chat]');
  await expect(chat.locator('[data-ak=start]')).toHaveCount(1);
  await chat.locator('[data-ak=start]').click();
  await expect(chat).toContainText('Isolierte Probe');
  await expect(chat.locator('[data-ak=start]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(
    page.locator('[data-ak=mark][data-v="M-82"]').locator('..').locator('i'),
  ).toHaveAttribute('title', 'Ungelesen');
  await page.locator('[data-ak=open][data-v="M-82"]').click();
  await button.click();
  await expect(page.locator('.aContent')).toContainText('Isolierte Probe');
  expect(requests.map((r) => r.startView)).toEqual([16, 5]);
  for (const r of requests)
    expect(r).toMatchObject({
      flowId,
      profileId,
      revision: 2,
      sequence: 4,
      trigger: 'manual',
      source: expect.stringContaining('PO 4711'),
      eventId: requests[0].eventId,
    });
  expect(unexpected).toEqual([]);
  console.log(
    'F7.work9 Süd → Nord, M-82 vs M-84, chat grant, V2, shared event, intercepted dispatch',
  );
}
