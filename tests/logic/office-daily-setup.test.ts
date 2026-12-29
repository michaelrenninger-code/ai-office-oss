// @vitest-environment node
import { register } from 'tsx/esm/api';
import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { dailyCatalog } from '../../server/providers/crm/office-daily-setup.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import {
  editorSession,
  startEditorTestApp,
  data,
  mutate,
  flows,
  agents,
} from '../playwright/office-editor-lifecycle-api.js';
register();
it('installs reviewed inactive templates once per selected profile and rejects stale or foreign confirmations', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const user = await editorSession(app);
    const create = async (name: string, personal = false) =>
      (
        await data<{ profileId: string }>(
          await mutate(user, '/systemSettings/officeDirectory', {
            action: 'new',
            name,
            private: personal,
            kind: 0,
            blank: true,
          }),
        )
      ).profileId;
    const proposal = flows + '/proposal';
    const url = (id: string) => proposal + '/daily?profileId=' + id;
    const read = async (id: string) =>
      dailyCatalog.parse(await data(await user.fetch(url(id))));
    const unknown = url(randomUUID());
    expect((await app.request(unknown)).status).toBe(401);
    expect((await user.fetch(unknown)).status).toBe(403);
    const personal = await create('Privat', true);
    expect((await user.fetch(url(personal))).status).toBe(403);
    const ids = [await create('Kaltakquise · DEMOMETAL'), await create('DEMOPOLY')];
    const rights = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    for (const [i, id] of ids.entries()) {
      const before = await read(id);
      expect(before.plans).toHaveLength(i ? 19 : 8);
      expect(
        before.plans.filter((p) => p.moduleKey === 'acquisition'),
      ).toHaveLength(i ? 2 : 8);
      expect(
        before.plans
          .filter((p) => p.kind !== 'automation')
          .every((p) => !p.choices.length),
      ).toBe(true);
      const slot = i ? 'a02100000002' : 'a02100000001';
      await data(
        await mutate(user, agents, {
          action: 'save',
          profileId: id,
          slot,
          expectedUserId: user.user.id,
          expected: null,
          value: {
            Name: 'Prüfung',
            Aufgabe: 'Prüfe bereitgestellte Daten.',
            Anweisung: 'Nur Belege prüfen.',
            Modell: 'Lokal',
            Werkzeuge: 'Postfach',
            Skills: 'Abgleich, Extraktion, Recherche, Formulierung',
            Aktionen: 'lesen',
          },
        }),
      );
      const choices = await read(id);
      for (const plan of choices.plans) {
        expect(plan.choices).toHaveLength(1);
        const input = plan.choices[0].input;
        const review = flowProposalResult.parse(
          await data(await mutate(user, proposal, input)),
        );
        expect(review.preview.ok).toBe(true);
        expect(review.proof).toBeTruthy();
        const save = { ...input, proof: review.proof, confirm: true };
        const submit = proposal + '/save';
        if (plan === choices.plans[0]) {
          const changed = {
            ...save,
            definition: { ...input.definition, profileId: ids[1 - i] },
          };
          expect([403, 409]).toContain(
            (await mutate(user, submit, changed)).status,
          );
        }
        const saved = flowVersion.parse(
          await data(await mutate(user, submit, save)),
        );
        expect(saved.revision).toBe(1);
        expect(saved.active).not.toBe(true);
        expect(saved.definition).toMatchObject({
          name: plan.name,
          moduleKey: plan.moduleKey,
          profileId: id,
          kind: plan.kind,
        });
        if (plan.kind !== 'automation')
          expect(saved.definition.steps?.[0].agentSlot).toBe(slot);
        if (plan === choices.plans[0])
          expect((await mutate(user, submit, save)).status).toBe(409);
      }
      expect(
        (await read(id)).plans.every((p) => p.existing && !p.choices.length),
      ).toBe(true);
      await rights.set(user.user.id, profileRightsKey(id), {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': '',
      });
      expect((await user.fetch(url(id))).status).toBe(403);
    }
    expect(
      flowVersion.array().parse(await data(await user.fetch(flows))),
    ).toHaveLength(27);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    await app.close();
    vi.restoreAllMocks();
  }
}, 120000);
