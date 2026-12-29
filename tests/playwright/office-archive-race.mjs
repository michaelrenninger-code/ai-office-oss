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
  const archive = { ...state, state: 'archived', sequence: 1 };
  const competing = await Promise.all([
    post('/state', archive),
    post('/state', archive),
  ]);
  expect(competing.map((r) => r.status()).sort()).toEqual([200, 409]);
  await page.reload();
  const after = (await (await page.request.get(path)).json()).data.filter(
    (v) => v.flowId === flowId,
  );
  expect(after).toHaveLength(2);
  expect(after.find((v) => v.revision === 2)).toMatchObject({
    sequence: 2,
    active: false,
    archived: true,
  });
  expect(after.find((v) => v.revision === 1)).toMatchObject({ active: false });
  expect(
    (
      await post('/state', { ...state, state: 'active', proofId, sequence: 2 })
    ).status(),
  ).toBe(409);
  expect(
    (
      await post('/dispatch', {
        flowId,
        profileId,
        revision: 2,
        eventId: randomUUID(),
        trigger: 'manual',
        source: 'PO 4711',
        startView: 5,
        sequence: 1,
      })
    ).status(),
  ).toBe(409);
}
