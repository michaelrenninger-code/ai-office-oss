import { writeOfficeFixturePreference } from './helpers/office-preferences.mjs';
import { proofFor, checkSavedRevision } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  const api = origin + '/main/api',
    url = api + '/systemSettings/officeFlows',
    headers = { Origin: origin };
  const get = async (path) =>
    (await (await page.request.get(path)).json()).data;
  const post = (path, data) => page.request.post(url + path, { data, headers });
  const user = (
    await (await page.request.get(api + '/auth/get-session')).json()
  ).user;
  expect(user.email).toBe('admin@r14.invalid');
  const { profileId, profileName } = (await get(url)).find(
    (v) => v.definition.profileName === 'Firma Nord',
  ).definition;
  const pref = api + '/users/me/preferences',
    key = 'office.r14.' + profileId + '.5.0',
    rights = (await get(pref))[key];
  const grant = async (value) =>
    expect(
      (
        await writeOfficeFixturePreference(
          page.request,
          api,
          user.id,
          key,
          value,
        )
      ).status(),
    ).toBe(200);
  const name = 'Probelauf ' + randomUUID().slice(0, 8),
    label = 'E-Mail eingegangen';
  for (const kind of ['automation', 'workflow'])
    for (const start of ['manual', 'event', 'both']) {
      const flowId = randomUUID(),
        definition = {
          kind,
          start,
          profileName,
          profileId,
          event: start === 'manual' ? '' : label,
          name: name + ' ' + kind + ' ' + start,
          goals: ['O5'],
          instructions: 'Mailtext als Aufgabe prüfen',
          mapping: [],
          ...(kind === 'workflow'
            ? {
                steps: ['Agent', 'Zielaktion'].map((type) => ({
                  id: randomUUID(),
                  type,
                  instruction: 'Mailtext als Aufgabe prüfen',
                  scope: ['Schlüssel'],
                  agent: 'Auftragsprüfung',
                  model: 'Vom Agenten',
                  action: 'Lesen',
                  pdf: false,
                  rule: 'Eindeutiger Treffer',
                  yes: 'Weiter',
                  no: 'Stopp',
                  many: 'Rückfrage',
                  days: 2,
                  stop: 'Fachliche Antwort',
                  after: 'Weiter',
                })),
              }
            : {}),
        };
      const base = { flowId, profileId, revision: 1 },
        state = { ...base, confirm: true, sequence: 0, state: 'active' };
      const dispatch = (trigger, eventId = randomUUID()) =>
        post('/dispatch', {
          ...base,
          sequence: 1,
          ...(trigger === 'manual' ? { startView: 4 } : {}),
          trigger,
          eventId,
          source: 'Nur Muster',
          modelReply: 'Geprüft',
        });
      const history = url + '/trial?' + new URLSearchParams(base);
      expect(
        (await post('', { flowId, definition, expectedRevision: 0 })).ok(),
      ).toBe(true);
      expect((await get(url)).find((v) => v.flowId === flowId)).toMatchObject({
        definition,
        active: false,
      });
      expect((await dispatch('manual')).status()).toBe(409);
      state.proofId = await proofFor(page, url, state);
      expect((await post('/state', state)).status()).toBe(200);
      if (start === 'both') {
        const eventId = randomUUID(),
          responses = await Promise.all([
            dispatch('manual', eventId),
            dispatch(label, eventId),
          ]);
        expect(responses.map((r) => r.status()).sort()).toEqual([200, 409]);
        const saved = await get(history);
        expect(saved).toHaveLength(1);
        expect(saved[0].outputs).toHaveLength(1);
      } else
        for (const trigger of ['manual', label]) {
          const result = await dispatch(trigger);
          const allowed = (start === 'manual') === (trigger === 'manual');
          expect(result.status()).toBe(allowed ? 200 : 409);
          const report = (await result.json()).data;
          if (!allowed) expect(report).toBeUndefined();
          else {
            expect(report.status).toBe('completed');
            expect(report.outputs).toHaveLength(1);
          }
        }
      console.log('Start', kind, start);
      if (start !== 'both') continue;
      await grant({ ...rights, 'Rolle der Testperson': 'Leser' });
      const restricted = await dispatch('manual');
      expect(restricted.status()).toBe(403);
      expect((await restricted.json()).data).toBeUndefined();
      expect((await page.request.get(history)).status()).toBe(403);
      await grant(rights);
      expect(
        (
          await post('', {
            flowId,
            definition: { ...definition, name: definition.name + ' neu' },
            expectedRevision: 1,
          })
        ).ok(),
      ).toBe(true);
      expect((await dispatch(label)).status()).toBe(409);
      await page.goto(origin + '/main/settings');
      await page.locator('.home[data-area="0"]').click();
      await page.locator('[data-r9-control=history]').click();
      const entry = page.locator('dialog [data-office-disclosure]').filter({
        has: page
          .locator(':scope > [data-slot=collapsible-trigger]')
          .filter({ hasText: definition.name + ' · V1' }),
      });
      await entry.locator(':scope > [data-slot=collapsible-trigger]').click();
      await entry.getByText('Testprotokoll öffnen').click();
      await expect(entry.locator('[data-history]')).toContainText('Überholt');
      await expect(entry).toContainText('Gesperrt');
      await expect(entry).toContainText('Erfolgreich');
      await page.keyboard.press('Escape');
      await page
        .locator('[data-r9-control=existing]')
        .nth(kind === 'workflow' ? 1 : 0)
        .click();
      const card = page
        .locator('.record8')
        .filter({ hasText: definition.name + ' neu' });
      await card.locator('[data-f7=flow]').click();
      const versions = page.locator('.tabs7 [data-f7=tab]').nth(4);
      await versions.click();
      const panel = page.locator('[data-flow-state="' + flowId + '"]');
      await panel.locator('[data-control-id=activate]').click();
      await checkSavedRevision(panel);
      await panel.locator('[data-confirm-state]').click();
      await panel.locator('[data-f7=pause]').click();
      await panel.locator('[data-control-id=deactivate]').click();
      await expect(panel.locator('[data-f7=activate]')).toBeVisible();
      expect(
        (await get(url)).find((v) => v.flowId === flowId && v.revision === 2),
      ).toMatchObject({ active: false, sequence: 3 });
      await page.locator('[data-control-id=restore][data-v="1"]').click();
      await expect(page.locator('#flow-name')).toHaveValue(definition.name);
      await versions.click();
      await expect(panel).toHaveCount(0);
      expect((await get(url)).filter((v) => v.flowId === flowId)).toHaveLength(
        2,
      );
    }
}
