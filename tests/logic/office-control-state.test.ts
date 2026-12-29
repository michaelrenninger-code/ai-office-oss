// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { auditorReport } from '../../server/providers/crm/office-auditor-contract.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  agents,
  data,
  editorSession,
  flows,
  mutate,
  preferences,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

register();

it('T09 reads exact saved and active revisions with current rights and stored evidence without writing', async () => {
  const app = await startEditorTestApp();
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Offline synthetic control'));
  const model = vi.spyOn(
    app.application.container.resolve(agentsToken).models.gateway,
    'languageModel',
  );
  try {
    const session = await editorSession(app);
    const q = app.database.query();
    const post = (path: string, value: unknown) => mutate(session, path, value);
    const profileName = 'Synthetic revision control';
    const { profileId } = await data<{ profileId: string }>(
      await post('/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const rights = async (value: string) => {
      await data(
        await mutate(
          session,
          preferences + '/' + profileRightsKey(profileId),
          {
            value: {
              'Rolle der Testperson': 'Team',
              'Aktionen je Profil': value,
            },
            expectedUserId: session.user.id,
          },
          'PUT',
        ),
      );
    };
    await rights('Tabelle lesen, Freigeben');
    const flowId = randomUUID();
    const first = flowDefinition.parse({
      profileId,
      profileName,
      name: 'Synthetic business review',
      kind: 'automation',
      start: 'manual',
      event: '',
      mapping: [],
      goals: ['O1'],
      instructions: 'Check the company fields.',
      sourceSettings: {
        ...sourceDefaults,
        origin: 'Kunde',
        readTables: ['crm:crmCompanies'],
      },
    });
    const save = async (expectedRevision: number, definition: typeof first) =>
      flowVersion.parse(
        await data(await post(flows, { flowId, expectedRevision, definition })),
      );
    const develop = flows + '/proposal/develop';
    const controlInput = (version: z.infer<typeof flowVersion>) => ({
      flowId: version.flowId,
      expectedRevision: version.revision,
      definition: version.definition,
      controlProfileRevision: 1,
    });
    const control = async (version: z.infer<typeof flowVersion>) => {
      const result = developerResult.parse(
        await data(await post(develop, controlInput(version))),
      );
      if (result.status !== 'catalog' || !result.control)
        throw Error('Expected the control projection');
      return result.control;
    };
    const ledger = () =>
      q
        .selectFrom('officeEditorLedger')
        .selectAll()
        .orderBy('stream')
        .orderBy('revision')
        .execute();
    const versions = () =>
      q
        .selectFrom('officeFlowVersions')
        .selectAll()
        .where('ownerId', '=', session.user.id)
        .orderBy('revision')
        .execute();
    const states = () =>
      q
        .selectFrom('officeFlowStates')
        .selectAll()
        .where('ownerId', '=', session.user.id)
        .orderBy('sequence')
        .execute();
    const v1 = await save(0, first);
    const subject = { flowId, profileId, revision: 1, sequence: 0 };
    expect(await control(v1)).toMatchObject({
      saved: { revision: 1, launch: 'inactive', limitations: ['confirmation'] },
    });
    const proof = auditorReport.parse(
      await data(await post(flows + '/checkRevision', subject)),
    );
    expect(proof.passed).toBe(true);
    const reviewed = await control(v1);
    expect(reviewed.saved.review).toMatchObject({
      current: true,
      passed: true,
      liveModel: 'notChecked',
    });
    expect(JSON.stringify(reviewed)).not.toContain(proof.proofId);
    await data(
      await post(flows + '/state', {
        ...subject,
        proofId: proof.proofId,
        state: 'active',
        confirm: true,
      }),
    );
    const v2 = await save(1, {
      ...first,
      name: 'Synthetic unscheduled revision',
    });
    const before = await Promise.all([ledger(), versions(), states()]);

    const current = await control(v2);
    expect(current).toMatchObject({
      profileRevision: 1,
      saved: { revision: 2, launch: 'inactive', limitations: ['confirmation'] },
      active: {
        revision: 1,
        launch: 'active',
        limitations: [],
        sources: [{ kind: 'readTable', status: 'current' }],
        review: { current: false, passed: true },
      },
    });
    expect(current.saved.review).toBeUndefined();
    expect(await Promise.all([ledger(), versions(), states()])).toEqual(before);
    expect(
      (await post(develop, { ...controlInput(v2), controlProfileRevision: 2 }))
        .status,
    ).toBe(409);
    expect(
      (await post(develop, { ...controlInput(v2), definition: first })).status,
    ).toBe(409);

    await rights('Freigeben');
    const revoked = await control(v2);
    expect(revoked.active).toMatchObject({
      launch: 'blocked',
      limitations: ['profileAccess', 'sourceAccess', 'confirmation'],
      sources: [{ kind: 'readTable', status: 'unavailable' }],
    });
    expect(revoked.active?.sources[0]).not.toHaveProperty('label');
    expect(revoked.active?.review).toBeUndefined();
    expect(await Promise.all([ledger(), versions(), states()])).toEqual(before);

    await rights('Mailtext, Freigeben');
    await data(
      await post(agents, {
        action: 'save',
        profileId,
        slot: 'aac000000001',
        expectedUserId: session.user.id,
        expected: null,
        value: {
          Name: 'Synthetic specialist',
          Aufgabe: 'Check the prepared sample.',
          Anweisung: 'Summarize the supplied sample.',
          Modell: 'Lokal',
          Werkzeuge: 'Postfach',
          Skills: 'Abgleich',
          Aktionen: 'lesen',
        },
      }),
    );
    const chatDefinition = flowDefinition.parse({
      ...first,
      kind: 'chat',
      start: 'dialog',
      name: 'Synthetic specialist chat',
      agent: 'Synthetic specialist',
      sourceSettings: {
        ...sourceDefaults,
        origin: 'E-Mail',
        parts: ['Mailtext'],
      },
    });
    expect(
      (
        await post(flows, {
          flowId,
          expectedRevision: 2,
          definition: chatDefinition,
        })
      ).status,
    ).toBe(409);
    const chat = flowVersion.parse(
      await data(
        await post(flows, {
          flowId: randomUUID(),
          expectedRevision: 0,
          definition: chatDefinition,
        }),
      ),
    );
    expect((await control(chat)).saved).toMatchObject({
      launch: 'inactive',
      modelBinding: 'notConfigured',
      agents: [
        {
          name: 'Synthetic specialist',
          sources: ['Mailtext'],
          tools: ['Postfach'],
          access: 'allowed',
        },
      ],
    });
    const beforeAgent = await Promise.all([ledger(), versions(), states()]);
    await rights('Freigeben');
    expect((await control(chat)).saved).toMatchObject({
      limitations: ['profileAccess', 'confirmation'],
      agents: [{ tools: ['Postfach'], access: 'unverified' }],
    });
    expect(model).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(await Promise.all([ledger(), versions(), states()])).toEqual(
      beforeAgent,
    );
  } finally {
    model.mockRestore();
    network.mockRestore();
    await app.close();
  }
}, 150000);
