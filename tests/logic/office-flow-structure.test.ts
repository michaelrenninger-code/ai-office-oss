// @vitest-environment node
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect } from 'vitest';
import {
  step,
  type Definition,
} from '../../client/pages/settings/office-draft.js';
import {
  bindFlowChoices,
  confirmedBindings,
  flowChoiceRequest,
} from '../../client/pages/settings/office-kompakt-choices.js';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import {
  applyFlowChanges,
  flowChanges,
  flowProposalResult,
} from '../../server/providers/crm/office-flow-proposal.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { officeStep } from '../../server/providers/crm/office-steps.js';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();

const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  server: { env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' } },
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'synthetic-only-office-flow-structure-test-secret',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    ai: { llmServices: {} },
  },
});

function fixture(kind: Definition['kind'], profileId = randomUUID()) {
  const rule = { ...step('Regel', 'Beleg prüfen'), scope: ['Wert'] };
  const end = step('Zielaktion', 'Anzeigen');
  const definition: Definition = {
    name: 'Strukturprobe ' + kind,
    instructions: 'Beleg prüfen',
    profileId,
    profileName: 'Prüfprofil',
    kind,
    start: kind === 'chat' ? 'dialog' : 'manual',
    event: '',
    goals: ['O1'],
    mapping: [],
    steps: [
      rule,
      ...(kind === 'automation' ? [] : [step('Agent', 'Prüfen', 'Prüfrolle')]),
      end,
    ],
  };
  return { definition, rule, end };
}

test('FLOW-STRUCT-01 accepts the same wait shape and typed conversion and rejects invalid identities and combinations', () => {
  const { definition, rule, end } = fixture('automation');
  const raw = { steps: [{ id: rule.id, changes: { type: 'Warten' } }] };
  expect(
    officeStep.safeParse(step('Warten', 'Nachweis abwarten')).success,
  ).toBe(true);
  expect(flowChanges.safeParse(raw).success).toBe(true);
  const base = flowDefinition.parse(definition);
  const add = {
    id: randomUUID(),
    beforeId: end.id,
    changes: { type: 'Warten', instruction: 'Nachweis abwarten' },
  };
  expect(applyFlowChanges(base, { ...raw, addSteps: [add] }).steps).toEqual([
    { ...rule, type: 'Warten' },
    { ...step('Warten', 'Nachweis abwarten'), id: add.id },
    end,
  ]);
  for (const invalid of [
    { addSteps: [{ ...add, id: rule.id }] },
    { addSteps: [{ ...add, beforeId: randomUUID() }] },
    { addSteps: [add, add] },
    { steps: [{ id: randomUUID(), changes: { type: 'Warten' } }] },
    { steps: [{ id: end.id, changes: { type: 'Warten' } }] },
    { steps: [{ id: rule.id, changes: { type: 'Warten', pdf: true } }] },
    {
      steps: [
        {
          id: rule.id,
          changes: { type: 'Agent', agent: 'agent:012345abcdef' },
        },
      ],
    },
    {
      addSteps: [
        { ...add, changes: { ...add.changes, agentSlot: '012345abcdef' } },
      ],
    },
  ])
    expect(() => applyFlowChanges(base, invalid)).toThrow();
});

test('A-206 confirms, saves and reopens the same structural edit as the form and blocks stale or revoked proposals', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const profileId = randomUUID();
  await prefs.set(
    person.user.id,
    'office.r14.' + profileId + '.1.0.012345abcdef',
    {
      Name: 'Prüfrolle',
      Modell: 'Lokal',
      Aktionen: 'lesen, vorschlagen',
      Skills: 'Abgleich',
      Anweisung: 'Nur synthetisch prüfen',
    },
  );
  const base = '/systemSettings/officeFlows';
  const post = (path: string, input: unknown) =>
    person.fetch(base + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(input),
    });
  const read = async (result: Response) => {
    const body = await result.json();
    expect({ status: result.status, body }).toMatchObject({ status: 200 });
    return body.data;
  };
  const q = testApp.database.query();
  for (const kind of ['automation', 'workflow', 'chat'] as const) {
    const { definition, rule, end } = fixture(kind, profileId);
    const initial = { flowId: randomUUID(), expectedRevision: 0, definition };
    const manual = { ...initial, flowId: randomUUID() };
    const start = flowVersion.parse(await read(await post('', initial)));
    await read(await post('', manual));
    const wait = step('Warten', 'Nachweis abwarten');
    const changed: Definition = {
      ...start.definition,
      steps: start.definition.steps!.flatMap((step) =>
        step.id === rule.id
          ? [{ ...step, type: 'Warten', days: 3 }]
          : step.id === end.id
            ? [wait, step]
            : [step],
      ),
    };
    const wanted = reviewedFlowProposal(start.definition, start, changed);
    expect(wanted.changes).toEqual({
      steps: [{ id: rule.id, changes: { type: 'Warten', days: 3 } }],
      addSteps: [
        {
          id: wait.id,
          beforeId: end.id,
          changes: { type: 'Warten', instruction: wait.instruction },
        },
      ],
    });
    const check = flowProposalResult.parse(
      await read(await post('/proposal', wanted)),
    );
    expect(check.preview.ok).toBe(true);
    expect(check.schema).toMatchObject({
      properties: {
        addSteps: {
          items: {
            properties: {
              beforeId: { enum: start.definition.steps!.map(({ id }) => id) },
            },
          },
        },
        steps: {
          items: {
            properties: {
              changes: {
                properties: {
                  type: { 'x-id': 'office.flow.steps[].changes.type' },
                },
              },
            },
          },
        },
      },
    });
    expect(check.proof).toMatch(/^[a-f0-9]{64}$/u);
    const manualNext = flowVersion.parse(
      await read(
        await post('', {
          ...manual,
          expectedRevision: 1,
          definition: changed,
        }),
      ),
    );
    const confirmation = { ...wanted, proof: check.proof, confirm: true };
    const saved = flowVersion.parse(
      await read(await post('/proposal/save', confirmation)),
    );
    expect(saved.definition).toEqual(manualNext.definition);
    expect(saved.revision).toBe(2);
    expect(saved.active).not.toBe(true);
    expect((await post('/proposal', wanted)).status).toBe(409);
    expect((await post('/proposal/save', confirmation)).status).toBe(409);
    const listed = (await read(await person.fetch(base))) as unknown[];
    const reopened = listed
      .map((entry) => flowVersion.parse(entry))
      .find(
        (entry) =>
          entry.flowId === saved.flowId && entry.revision === saved.revision,
      );
    expect(reopened).toMatchObject({ definition: saved.definition });
    expect(reopened?.active).not.toBe(true);
    expect(
      await q
        .selectFrom('officeFlowStates')
        .select('state')
        .where('flowId', '=', saved.flowId)
        .execute(),
    ).toEqual([]);
  }

  const { definition, end } = fixture('automation', profileId);
  const flow = { flowId: randomUUID(), expectedRevision: 0, definition };
  await read(await post('', flow));
  const rights = (value: string) =>
    prefs.set(person.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': value,
    });
  await rights('Mailtext');
  const wanted = {
    ...flow,
    expectedRevision: 1,
    changes: {
      addSteps: [
        {
          id: randomUUID(),
          beforeId: end.id,
          changes: {
            type: 'Warten',
            instruction: 'Eingang abwarten',
            scope: ['Mailtext'],
          },
        },
      ],
    },
  };
  const { proof } = flowProposalResult.parse(
    await read(await post('/proposal', wanted)),
  );
  expect(proof).toMatch(/^[a-f0-9]{64}$/u);
  await rights('');
  expect(
    (await post('/proposal/save', { ...wanted, proof, confirm: true })).status,
  ).toBe(403);
  expect(
    await q
      .selectFrom('officeFlowVersions')
      .select('revision')
      .where('flowId', '=', flow.flowId)
      .execute(),
  ).toEqual([{ revision: 1 }]);
}, 25_000);

test('A-206 new Agent binding uses a scoped slot for inserted and converted steps', async ({
  testApp,
}) => {
  const person = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const prefs = testApp.application.container.resolve(
    userPreferencesServiceToken,
  );
  const { definition, rule, end } = fixture('workflow');
  const slot = '012345abcdef';
  const prefix = 'office.r14.' + definition.profileId + '.';
  await prefs.set(person.user.id, prefix + '1.0.' + slot, {
    Name: 'Prüfrolle',
    Modell: 'Lokal',
    Aktionen: 'lesen, vorschlagen',
    Skills: 'Abgleich',
    Anweisung: 'Nur synthetisch prüfen',
  });
  const post = (path: string, input: unknown) =>
    person.fetch('/systemSettings/officeFlows' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': Date.now() + '.' + randomUUID(),
      },
      body: JSON.stringify(input),
    });
  const read = async (result: Response) => {
    const body = await result.json();
    expect({ status: result.status, body }).toMatchObject({ status: 200 });
    return body.data;
  };
  const flow = { flowId: randomUUID(), expectedRevision: 0, definition };
  const saved = flowVersion.parse(await read(await post('', flow)));
  const added = step('Agent', 'Beleg prüfen', 'Prüfrolle');
  const changed: Definition = {
    ...saved.definition,
    steps: [
      { ...rule, type: 'Agent', agent: 'Prüfrolle' },
      saved.definition.steps![1],
      added,
      end,
    ],
  };
  const selector = (id: string) => `steps.${id}.agent` as const;
  const planned = { ...saved, definition: changed };
  const choice = { id: 'agent:' + slot, label: 'Prüfrolle' };
  const field = selector(added.id);
  const lookup = flowChoiceRequest(planned, field);
  const options = flowProposalResult.parse(
    await read(await post('/proposal?sourceFor=' + field, lookup)),
  );
  expect(options.sources).toEqual([choice]);

  const raw = reviewedFlowProposal(saved.definition, planned, changed);
  expect((await post('/proposal', raw)).status).toBe(400);
  const bound = bindFlowChoices(raw, changed, {
    [selector(rule.id)]: choice,
    [field]: choice,
  });
  const review = flowProposalResult.parse(
    await read(await post('/proposal', bound)),
  );
  expect(review.proof).toMatch(/^[a-f0-9]{64}$/u);
  expect(review.definition.steps).toEqual(
    confirmedBindings(changed, bound).steps,
  );
  expect(
    review.definition.steps
      ?.filter((step) => step.agentSlot === slot)
      .map(({ id }) => id),
  ).toEqual([rule.id, saved.definition.steps![1].id, added.id]);
  await prefs.set(person.user.id, prefix + 'archive.1.0', { [slot]: '1' });
  expect(
    (
      await post('/proposal/save', {
        ...bound,
        confirm: true,
        proof: review.proof,
      })
    ).status,
  ).toBe(409);
  expect(
    await testApp.database
      .query()
      .selectFrom('officeFlowVersions')
      .select('revision')
      .where('flowId', '=', flow.flowId)
      .execute(),
  ).toEqual([{ revision: 1 }]);
}, 25_000);
