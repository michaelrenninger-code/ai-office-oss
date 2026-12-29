// @vitest-environment node

import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { expect, it, vi } from 'vitest';
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import {
  editorSession,
  flows,
  mutate,
  origin,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';

register();

it('R05-R09 Simulation allows a known source and rejects an unknown mixed reference and a stale role', async () => {
  const app = await startEditorTestApp();
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(
      new Error('External requests are disabled in this isolated test'),
    );
  try {
    const session = await editorSession(app);
    async function data(path: string, value: unknown) {
      const response = await mutate(session, path, value);
      const body = await response.json();
      expect({ status: response.status, body }).toMatchObject({ status: 200 });
      return body.data;
    }
    const profileName = 'Synthetische Lagerprüfung';
    const { profileId } = await data('/systemSettings/officeDirectory', {
      action: 'new',
      name: profileName,
      kind: 0,
      private: true,
      blank: true,
    });
    const personId = session.user.id;
    const flowId = randomUUID();
    const db = app.database.query();
    const container = app.application.container;
    const preferences = container.resolve(userPreferencesServiceToken);
    const role = (read: boolean) =>
      preferences.set(personId, profileRightsKey(profileId), {
        'Rolle der Testperson': read ? 'Team' : 'Leser',
        'Aktionen je Profil': read ? 'Tabelle lesen' : '',
      });
    await role(true);
    const definition = {
      name: 'Synthetischer Entwurf',
      profileId,
      profileName,
      kind: 'automation',
      start: 'manual',
      event: '',
      goals: ['O1'],
      mapping: [],
      instructions: 'SYNTHETIC_OLD_INSTRUCTION',
      sourceSettings: { ...sourceDefaults, origin: 'Tabelle', view: 'Auswahl' },
    };
    const draft = { flowId, expectedRevision: 0, definition };
    const endpoint = flows + '/proposal/develop';
    const run = async (input: unknown) =>
      developerResult.parse(await data(endpoint, input));
    const catalog = await run(draft);
    expect(catalog.status).toBe('catalog');
    const firstTable = catalog.options.find((item) => item.type === 'table');
    expect(firstTable).toBeDefined();
    if (!firstTable) throw new Error('Synthetic readable table missing');

    const provider = 'office-fixture-developer';
    const model = 'text-proposal';
    const calls: ModelCall[] = [];
    const unknownTable = 'profile:' + randomUUID();
    const answers: Record<string, object> = {
      'R05-R09-native-03': { readTables: ['t0'] },
      'R05-R09-native-04': { readTables: ['t0', unknownTable] },
    };
    const registry = container.resolve(agentsToken).models;
    const unregister = registry.providers.register({
      type: provider,
      title: 'Synthetic developer provider',
      kinds: ['chat'],
      defaultBaseUrl: origin,
      create: () => ({
        language: (modelId) =>
          languageModelOf({ provider, modelId }, async (call) => {
            calls.push(call);
            const id = Object.keys(answers).find((key) =>
              call.prompt.includes(key),
            );
            if (!id) throw new Error('Unknown isolated test case');
            return JSON.stringify({
              ...(id === 'R05-R09-native-03' && { name: `Simulation ${id}` }),
              sourceSettings: answers[id],
            });
          }),
      }),
    });
    try {
      const service = await registry.services.create({
        title: 'Office Fixture Developer',
        provider,
        enabled: true,
        models: [{ value: model, kind: 'chat' }],
      });
      const modelId = `${service.name}/${model}`;
      const mandateId = 'personal:' + personId;
      const write = (id: string, value: unknown) =>
        db
          .insertInto('crmSettings')
          .values({
            id,
            value: JSON.stringify(value),
            updatedAt: new Date().toISOString(),
          })
          .execute();
      await write(officeModelPolicyId('editor'), {
        version: 1,
        primary: modelId,
        fallbacks: [],
        regions: ['test'],
        grants: [
          {
            key: modelId,
            provider,
            region: 'test',
            contexts: ['manual'],
            dataTypes: ['crm', 'text'],
            tools: [],
          },
        ],
      });
      const identity = {
        personId,
        mandateId,
        profileId,
        runId: 'developer:' + flowId,
        operationId: randomUUID(),
      };
      await write(modelAuthorizationId(identity, 'developer-plan'), {
        enabled: true,
        personId,
        mandateId,
        profileId,
        price: { version: 'v1', modelId, input: '2', output: '5', tools: '0' },
        maximum: { input: 40000, output: 2000 },
        timeoutMs: 10000,
        limits: {
          day: '900000',
          mandate: '900000',
          profile: '900000',
          person: '900000',
          run: '900000',
        },
      });
      const command = (id: string) => ({
        ...draft,
        context: catalog.context,
        operationId: randomUUID(),
        goal: `Erstelle einen Ablaufentwurf für die Prüfung von Bestellpositionen in einer Tabelle. Kennung ${id}.`,
      });
      for (const [id, available] of [
        ['R05-R09-native-03', true],
        ['R05-R09-native-04', false],
      ] as const) {
        const result = await run(command(id));
        if (available) {
          expect(result).toMatchObject({
            status: 'preview',
            changes: {
              name: `Simulation ${id}`,
              sourceSettings: { readTables: [firstTable.id] },
            },
          });
        } else {
          expect(result).toMatchObject({
            status: 'blocked',
            reason: 'Die Antwort enthält keine zulässige Änderung.',
          });
          expect(result).not.toHaveProperty('changes');
        }
      }
      const manual = await data(flows + '/proposal', {
        ...draft,
        changes: {
          sourceSettings: { readTables: [firstTable.id, unknownTable] },
        },
      });
      expect(manual).toMatchObject({ proof: null, preview: { ok: false } });
      expect(calls).toHaveLength(2);
      for (const call of calls) {
        expect(call.prompt).toContain(firstTable.label);
        expect(call.prompt).not.toContain('SYNTHETIC_OLD_INSTRUCTION');
      }
      await role(false);
      const changed = await run(draft);
      expect(changed.context).not.toBe(catalog.context);
      expect(changed.options).not.toContainEqual(
        expect.objectContaining({ type: 'table', id: firstTable.id }),
      );
      const stale = await mutate(
        session,
        endpoint,
        command('R05-R09-native-05'),
      );
      expect(stale.status).toBe(409);
      expect(calls).toHaveLength(2);
      expect(
        await db
          .selectFrom('officeFlowVersions')
          .select('flowId')
          .where('flowId', '=', flowId)
          .execute(),
      ).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  } finally {
    fetch.mockRestore();
    await app.close();
  }
});
