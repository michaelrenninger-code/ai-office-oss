// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { expect, it, vi } from 'vitest';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { jsonValue } from '../../server/providers/crm/values.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  flows,
  mutate,
  editorSession,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();

it('T06 T09 checks the UTF-8 plan envelope and records only one synthetic inference', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    async function post(path: string, value: unknown) {
      const response = await mutate(session, path, value);
      const body = await response.json();
      expect({ status: response.status, body }).toMatchObject({ status: 200 });
      return body.data;
    }
    const profileName = 'Synthetische Dauerprüfung';
    const { profileId } = await post('/systemSettings/officeDirectory', {
      action: 'new',
      name: profileName,
      kind: 0,
      private: true,
      blank: true,
    });
    const base = {
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: {
        name: 'Prüfung',
        profileId,
        profileName,
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: '',
      },
    };
    const endpoint = flows + '/proposal/develop';
    const run = async (value: unknown) =>
      developerResult.parse(await post(endpoint, value));
    const { context } = await run(base);
    const identity = {
      personId: session.user.id,
      mandateId: 'personal:' + session.user.id,
      profileId,
      runId: 'developer:' + base.flowId,
      operationId: randomUUID(),
    };
    const modelId = 'local/test';
    const inputLimit = 30000;
    const write = (id: string, value: unknown) =>
      app.database
        .query()
        .insertInto('crmSettings')
        .values({
          id,
          value: JSON.stringify(value),
          updatedAt: '2026-12-27T00:00:00Z',
        })
        .execute();
    await write(modelAuthorizationId(identity, 'developer-plan'), {
      enabled: true,
      personId: identity.personId,
      profileId,
      mandateId: identity.mandateId,
      price: { version: 'v1', modelId, input: '2', output: '5', tools: '0' },
      limits: {
        day: '900000',
        mandate: '900000',
        profile: '900000',
        person: '900000',
        run: '900000',
      },
      maximum: { input: inputLimit, output: 2000 },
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
    const gateway =
      app.application.container.resolve(agentsToken).models.gateway;
    vi.spyOn(gateway, 'catalog').mockResolvedValue({
      services: [
        {
          name: 'local',
          title: 'Test',
          provider: 'local',
          models: [
            { value: 'test', label: 'Test', kind: 'chat', dimensions: null },
          ],
        },
      ],
    });
    const answer = vi.fn(async (_call: ModelCall) =>
      JSON.stringify({ name: 'Laufzeitprüfung' }),
    );
    const model = vi
      .spyOn(gateway, 'languageModel')
      .mockImplementation(async (ref) => languageModelOf(ref, answer));

    const command = { ...base, context, operationId: identity.operationId };
    const prefix =
      'Plane eine manuelle Laufzeitprüfung für Geräte mit fehlender Rückgabe. ';
    const textLength = 8000 - prefix.length;
    const unicode = prefix + '検'.repeat(textLength);
    expect(await run({ ...command, goal: unicode })).toMatchObject({
      status: 'blocked',
      reason: expect.stringContaining('Eingabelimit'),
    });
    expect(model).not.toHaveBeenCalled();
    expect(await readOfficeCost(app.database, identity)).toBeUndefined();

    const ascii = prefix + 'X'.repeat(textLength);
    const planned = await run({ ...command, goal: ascii });
    expect(planned).toMatchObject({
      status: 'preview',
      changes: { name: 'Laufzeitprüfung' },
    });
    expect((await run({ ...command, goal: ascii })).status).toBe('blocked');
    expect(answer).toHaveBeenCalledOnce();
    const [[call]] = answer.mock.calls;
    const prompt = JSON.parse(call.prompt);
    expect(JSON.parse(prompt.input).goal).toBe(ascii);
    const actual =
      Buffer.byteLength(call.prompt) +
      Buffer.byteLength(call.system ?? '') +
      256;
    expect(actual).toBeLessThanOrEqual(inputLimit);
    expect(
      actual + Buffer.byteLength(unicode) - Buffer.byteLength(ascii),
    ).toBeGreaterThan(inputLimit);
    expect(await readOfficeCost(app.database, identity)).toMatchObject({
      status: 'settled',
      charged: '7',
    });
    const receipts = await app.database
      .query()
      .selectFrom('officeEditorLedger')
      .select(['entry', 'revision'])
      .where('kind', '=', 'cost-receipt')
      .orderBy('revision')
      .execute();
    expect(receipts.map((row) => jsonValue(row.entry))).toMatchObject([
      {
        request: { operationId: identity.operationId },
        result: { status: 'reserved' },
      },
      {
        request: { operationId: identity.operationId },
        result: {
          status: 'settled',
          attempts: [{ input: 1, output: 1, tools: 0 }],
        },
      },
    ]);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 60000);
