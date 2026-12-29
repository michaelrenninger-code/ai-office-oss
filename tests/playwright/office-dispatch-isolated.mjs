import { proofFor } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  const path = origin + '/main/api/systemSettings/officeFlows';
  const post = (route, data) =>
    page.request.post(path + route, { headers: { Origin: origin }, data });
  const rows = (await (await page.request.get(path)).json()).data;
  const { profileId, profileName } = rows.find((v) =>
    v.definition.profileName.includes('Firma Nord'),
  ).definition;
  const flowId = randomUUID();
  const name = 'Fachchat ' + flowId.slice(0, 8);
  for (const revision of [1, 2]) {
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
      sourceSettings: {
        akView: revision === 1 ? '4' : '5',
        akLabel: name,
        akChat: revision === 2,
        origin: 'E-Mail',
        view: 'Auswahl',
        secondary: true,
        depth: 1,
        readTables: [],
        parts: ['Mailtext', 'Anhänge'],
        before: '',
        after: '',
        time: '09:00',
        repeat: 'Werktags',
        wait: 3,
        conditions: ['Profil passt', 'Anhang vorhanden'],
        logic: 'Alle',
        filter: 'PO 4711',
        except: '',
      },
    };
    expect(
      (
        await post('', { flowId, expectedRevision: revision - 1, definition })
      ).ok(),
    ).toBe(true);
  }
  const state = { profileId, flowId, revision: 2, confirm: true };
  const proofId = await proofFor(page, path, { ...state, sequence: 0 });
  expect(
    (
      await post('/state', { ...state, state: 'active', sequence: 0, proofId })
    ).ok(),
  ).toBe(true);
  try {
    await page.reload();
    await page.locator('[aria-label="Fachprofil wechseln"]').click();
    await page.locator('dialog [data-f7=work9]').click();
    await page.locator('[data-ak=mark][data-v="M-82"]').click();
    await page.locator('[data-ak=open][data-v="M-84"]').click();
    const launch = page.locator('[data-ak=start][data-v="' + flowId + '"]');
    await expect(launch).toHaveCount(0);
    await page.locator('.aWork [data-ak=chat]').click();
    const dispatch = async () => {
      const pending = page.waitForResponse(
        (r) => r.url() === path + '/dispatch',
      );
      await launch.click();
      return pending;
    };
    const res = await dispatch();
    expect(res.status()).toBe(200);
    const input = res.request().postDataJSON();
    expect(input).toMatchObject({
      flowId,
      profileId,
      revision: 2,
      startView: 16,
      source: expect.stringContaining('PO 4711'),
    });
    expect((await res.json()).data).toMatchObject({
      status: 'completed',
      outputs: [{ goal: 'O1', text: input.source }],
    });
    for (const patch of [
      { startView: 4 },
      { startView: undefined },
      { revision: 1 },
      { profileId: randomUUID() },
    ]) {
      expect(
        (
          await post('/dispatch', { ...input, ...patch, eventId: randomUUID() })
        ).status(),
      ).toBe(409);
    }
    await page.keyboard.press('Escape');
    await page.locator('[data-ak=open][data-v="M-82"]').click();
    const duplicate = await dispatch();
    expect(duplicate.request().postDataJSON()).toMatchObject({
      startView: 5,
      eventId: input.eventId,
    });
    expect(duplicate.status()).toBe(409);
    console.log(
      'V2 chat → O1, wrong location, missing location, old revision, foreign profile and repeated start rejected',
    );
  } finally {
    expect(
      (await post('/state', { ...state, state: 'paused', sequence: 1 })).ok(),
    ).toBe(true);
  }
}
