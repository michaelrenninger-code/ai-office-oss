import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { officeModelPolicyId } from '../../../server/providers/crm-agents/office-model-policy.js';
import { modelAuthorizationId } from '../../../server/providers/crm/office-model-turn.js';
import { languageModelOf, type ModelCall } from '../../setup/model-fake.js';
import { vi } from 'vitest';
import type { startEditorTestApp } from '../../playwright/office-editor-lifecycle-api.js';
export async function planModel(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  personId: string,
  profileId: string,
  flowId: string,
  operationId: string,
  mandateId = 'personal:' + personId,
) {
  const container = app.application.container;
  const db = app.database.query();
  const modelId = 'local/plan-fixture';
  const identity = {
    personId,
    profileId,
    mandateId,
    operationId: operationId,
    runId: 'developer:' + flowId,
  };
  const write = (id: string, value: unknown) =>
    db
      .insertInto('crmSettings')
      .values({
        id,
        value: JSON.stringify(value),
        updatedAt: new Date().toISOString(),
      })
      .execute();
  await write(modelAuthorizationId(identity, 'developer-plan'), {
    enabled: true,
    personId,
    profileId,
    mandateId: identity.mandateId,
    price: { version: 'v1', modelId, input: '1', output: '1', tools: '0' },
    limits: {
      day: '900000',
      mandate: '900000',
      profile: '900000',
      person: '900000',
      run: '900000',
    },
    maximum: { input: 40000, output: 2000 },
    timeoutMs: 10000,
  });
  await write(officeModelPolicyId('editor'), {
    version: 1,
    primary: modelId,
    fallbacks: [],
    regions: ['test'],
    grants: [
      {
        key: modelId,
        provider: 'local',
        region: 'test',
        contexts: ['manual'],
        dataTypes: ['crm', 'text'],
        tools: [],
      },
    ],
  });

  const gateway = container.resolve(agentsToken).models.gateway;
  vi.spyOn(gateway, 'catalog').mockResolvedValue({
    services: [
      {
        name: 'local',
        title: 'Fixture',
        provider: 'local',
        models: [
          {
            value: 'plan-fixture',
            label: 'Fixture',
            kind: 'chat',
            dimensions: null,
          },
        ],
      },
    ],
  });
  const answer = vi.fn<(call: ModelCall) => Promise<string>>();
  vi.spyOn(gateway, 'languageModel').mockImplementation(async (reference) =>
    languageModelOf(reference, answer),
  );
  return answer;
}
