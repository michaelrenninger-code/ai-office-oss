// @vitest-environment node
import { provisionSyntheticSeller } from './acquisition-owner.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { it, expect, vi } from 'vitest';
import { localDeveloperModel } from '../setup/office-local-model.js';
import { profileTables } from '../../server/providers/crm/office-profile.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  mutate,
  editorSession,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();

async function data(response: Promise<Response>) {
  const result = await response;
  const payload = await result.json();
  expect({ status: result.status, payload }).toMatchObject({ status: 200 });
  return payload.data;
}

it('reviews an independent textile restoration office plan and a gateway proposal before a confirmed inactive save', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    await provisionSyntheticSeller(session);
    const post = (path: string, value: unknown) => mutate(session, path, value);

    const personId = session.user.id;
    const scope = 'a'.repeat(64),
      profileId = 'new-profile',
      develop = '/workspace/profileDesk';
    await app.database
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'restoration',
        label: 'Private Werkstatt',
        ownerId: personId,
        programIndustries: '[]',
      })
      .execute();
    const run = (body: unknown) => data(post(develop, body));
    async function addSource(name: string) {
      const res = await post('/companies', { name });
      expect(res.status).toBe(201);
      const companyId = (await res.json()).data.id as string;
      const id = randomUUID();
      await app.database
        .query()
        .insertInto('officeAcqMembers')
        .values({
          id,
          mandateId: scope,
          companyId,
          externalId: id,
          industry: 'textile',
        })
        .execute();
      return companyId;
    }
    const textile = await addSource('Textilwerke West');
    await addSource('Katalog intern');
    const goal =
      'Unser Textilatelier restauriert historische Fahnen. Pro Stück brauche ich die empfindlichste Faser und den Übergabetermin.';
    const command = {
      action: 'developProfile',
      goal,
      scope,
      operationId: randomUUID(),
    };
    const plan = {
      name: 'Fahnenatelier',
      subtitle: 'Restaurierung',
      labels: [
        {
          key: 'object',
          name: 'Fahne',
          kind: 'area',
          related: ['fibre', 'delivery'],
        },
        {
          key: 'fibre',
          name: 'Empfindlichste Faser',
          kind: 'field',
          type: 'Text',
        },
        {
          key: 'delivery',
          name: 'Übergabetermin',
          kind: 'field',
          type: 'Datum',
        },
      ],
    };
    const proposal = {
      question: 'Wie dokumentiert ihr den Zustand?',
      reason:
        'Ein Bericht je Fahne oder je Arbeitsgang ergibt unterschiedliche Zuordnungen.',
      recommended: 0,
      choices: [
        {
          label: 'Je Fahne',
          consequence: 'Der Zustand bleibt am Stück.',
          plan,
        },
        {
          label: 'Je Arbeitsgang',
          consequence: 'Zustände können getrennt verglichen werden.',
          plan: {
            ...plan,
            labels: [
              ...plan.labels,
              {
                key: 'step',
                name: 'Arbeitsgang',
                kind: 'area',
                related: ['object'],
              },
            ],
          },
        },
      ],
    };
    const manual = { action: 'reviewProfilePlan', scope, proposal };
    const review = await run(manual);
    expect(review.status).toBe('question');
    expect(review.choices).toHaveLength(2);
    expect((await run({ action: 'catalog' })).profiles).toEqual([]);
    expect(
      (await post(develop, { ...manual, scope: 'b'.repeat(64) })).status,
    ).toBe(403);
    expect(
      (
        await post(develop, {
          ...manual,
          proposal: { ...plan, accounts: ['foreign'] },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await run({
          ...manual,
          proposal: { ...plan, labels: [plan.labels[0]] },
        })
      ).status,
    ).toBe('blocked');
    const save = {
      action: 'save',
      profile: review.choices[1].profile,
      review: review.choices[1].review,
    };
    expect(
      (
        await post(develop, {
          ...save,
          profile: { ...save.profile, name: 'Fremd' },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post(develop, {
          ...save,
          profile: { ...save.profile, draft: false },
        })
      ).status,
    ).toBe(403);
    const check = {
      action: 'recheckProfilePlan',
      profile: { ...save.profile, name: 'Gemeinsames Atelier' },
      columns: save.review.columns,
      context: save.review.context,
    };
    const revision = await run(check);
    expect(revision.profile.id).toBe('');
    expect(revision.review.proof).not.toBe(save.review.proof);
    expect(
      (
        await post(develop, {
          ...check,
          profile: { ...check.profile, contacts: ['foreign'] },
        })
      ).status,
    ).toBe(403);
    expect((await post(develop, { ...check, columns: [] })).status).toBe(409);
    expect(
      (await post(develop, { ...check, context: 'x'.repeat(64) })).status,
    ).toBe(409);
    expect((await run({ action: 'catalog' })).profiles).toEqual([]);
    const saved = await run(save);
    expect(saved).toMatchObject({
      name: plan.name,
      draft: true,
      revision: 1,
      scope,
    });
    expect(saved.labels[3].related).toEqual([saved.labels[0].id]);
    expect((await run({ action: 'catalog' })).profiles).toContainEqual(saved);
    const native = '/systemSettings/officeProfile?profileId=' + saved.id;
    expect((await session.fetch(native)).status).toBe(403);
    const active = await run({
      action: 'save',
      profile: { ...saved, draft: false },
    });
    expect(active.revision).toBe(2);
    const { model } = await data(session.fetch(native));
    expect(profileTables(model, saved.id, 'Team')).toEqual([]);
    expect(profileTables(model, saved.id, 'Eigentümer')).toMatchObject([
      {
        name: 'Fahne',
        read: ['Empfindlichste Faser', 'Übergabetermin'],
        update: [],
        readable: [
          { id: saved.labels[1].id, type: 'Text' },
          { id: saved.labels[2].id, type: 'Datum' },
        ],
      },
    ]);
    const container = app.application.container;
    const gateway = container.resolve(agentsToken).models.gateway;
    const local = process.env.OFFICE_SYNTHETIC_QWEN === '1';
    const modelId = local ? 'local/qwen3-8b-test' : 'local/test';
    const identity = {
      personId,
      mandateId: scope,
      profileId,
      runId: 'profile:' + scope,
      operationId: command.operationId,
    };
    const write = (id: string, value: unknown) =>
      app.database
        .query()
        .insertInto('crmSettings')
        .values({
          id,
          value: JSON.stringify(value),
          updatedAt: new Date().toISOString(),
        })
        .execute();
    const grant = {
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
      maximum: { input: 40000, output: 1800 },
      timeoutMs: 120000,
    };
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
    await write(modelAuthorizationId(identity), grant);

    const answer = vi.fn(async (call: ModelCall) => {
      expect(call.prompt).toContain(goal);
      expect(call.prompt).not.toContain('Private Werkstatt');
      expect(call.prompt).not.toContain('Katalog intern');
      expect(call.prompt).not.toContain(textile);
      expect(call.prompt).not.toContain(saved.id);
      return JSON.stringify(proposal);
    });
    vi.spyOn(gateway, 'catalog').mockResolvedValue({
      services: [
        {
          name: 'local',
          title: 'Test',
          provider: 'local',
          models: [
            {
              value: modelId.split('/')[1],
              label: 'Test',
              kind: 'chat',
              dimensions: null,
            },
          ],
        },
      ],
    });
    vi.spyOn(gateway, 'languageModel').mockImplementation(async (ref) =>
      languageModelOf(ref, answer),
    );

    expect((await run(command)).status).toBe('blocked');
    expect(answer).not.toHaveBeenCalled();
    await write(modelAuthorizationId(identity, 'profile-plan'), grant);
    if (local) {
      vi.mocked(gateway.languageModel).mockImplementationOnce(async () =>
        localDeveloperModel(),
      );
      const proposal = await run({
        ...command,
        operationId: randomUUID(),
        goal: 'Lege das Arbeitsprofil Fahnenatelier mit dem Bereich Restaurierung und den Feldern Faser (Text) und Übergabetermin (Datum) an. Beide Felder gehören zur Restaurierung.',
      });
      expect(proposal.status).toBe('preview');
      const selected = proposal.choices[0];
      expect(
        selected.review.columns.map((c: { type: string }) => c.type),
      ).toContain('Datum');
      expect(selected.profile.name).toMatch(/Fahnenatelier/i);
      const created = await run({
        action: 'save',
        profile: selected.profile,
        review: selected.review,
      });
      expect(created.draft).toBe(true);
      expect((await run({ action: 'catalog' })).profiles).toContainEqual(
        created,
      );
      console.info(
        'Local profile draft verified',
        created.name,
        created.labels.map((l: { name: string }) => l.name),
      );
    }
    const result = await run(command);
    expect(result.status).toBe('question');
    expect((await run(command)).status).toBe('blocked');
    expect(answer).toHaveBeenCalledOnce();
    answer.mockResolvedValueOnce(
      JSON.stringify({
        ...plan,
        labels: plan.labels.map((l) =>
          l.key === 'delivery' ? { ...l, type: undefined } : l,
        ),
      }),
    );
    expect((await run({ ...command, operationId: randomUUID() })).status).toBe(
      'blocked',
    );
    answer.mockResolvedValueOnce(JSON.stringify({ ...plan, activate: true }));
    expect((await run({ ...command, operationId: randomUUID() })).status).toBe(
      'blocked',
    );
    const sameName = {
      name: 'Werkstattbereiche',
      areas: [
        { name: 'Material', fields: [{ name: 'Status', type: 'Text' }] },
        { name: 'Abnahme', fields: [{ name: 'Status', type: 'Datum' }] },
      ],
    };
    const planTables = async (value: unknown) => {
      answer.mockResolvedValueOnce(JSON.stringify(value));
      return run({
        ...command,
        operationId: randomUUID(),
        goal: 'Material mit Status als Text und Abnahme mit Status als Datum.',
      });
    };
    const pair = await planTables(sameName);
    expect(pair.status).toBe('preview');
    const paired = pair.choices[0];
    const [material, state, acceptance, date] = paired.profile.labels;
    expect(state.id).not.toBe(date.id);
    expect(paired.review.columns).toEqual([
      { id: state.id, area: material.id, type: 'Text' },
      { id: date.id, area: acceptance.id, type: 'Datum' },
    ]);
    const reversed = await run({
      action: 'recheckProfilePlan',
      profile: {
        ...paired.profile,
        labels: [date, acceptance, state, material],
      },
      context: paired.review.context,
      columns: paired.review.columns,
    });
    const kept = await run({ action: 'save', ...reversed });
    expect(kept.draft).toBe(true);
    expect(kept.labels).toEqual([date, acceptance, state, material]);
    const stored = await app.database
      .query()
      .selectFrom('officeProfileData')
      .select('model')
      .where('profileId', '=', kept.id)
      .executeTakeFirstOrThrow();
    expect(JSON.parse(String(stored.model)).tables).toMatchObject([
      {
        id: acceptance.id,
        fields: [{ id: date.id, type: 'Datum', write: false }],
      },
      {
        id: material.id,
        fields: [{ id: state.id, type: 'Text', write: false }],
      },
    ]);
    expect(
      (
        await planTables({
          ...sameName,
          areas: [
            {
              name: 'Material',
              fields: [
                { name: 'Status', type: 'Text' },
                { name: 'ＳＴＡＴＵＳ', type: 'Datum' },
              ],
            },
          ],
        })
      ).status,
    ).toBe('blocked');
    const corrected = {
      ...plan,
      name: 'Fahnen und Banner',
      sources: [{ kind: 'companies', name: 'Textilwerke West' }],
    };
    answer.mockResolvedValueOnce(JSON.stringify(corrected));
    expect((await run({ ...command, operationId: randomUUID() })).status).toBe(
      'blocked',
    );
    for (const fragment of [
      'Textilwerke Westfalen',
      'Alt-Textilwerke West',
      'Textilwerke West.test',
    ]) {
      answer.mockResolvedValueOnce(JSON.stringify(corrected));
      const proposed = await run({
        ...command,
        goal: goal + ' Firma ' + fragment + ' verknüpfen.',
        operationId: randomUUID(),
      });
      expect(proposed.status).toBe('blocked');
      expect(proposed).not.toHaveProperty('choices');
    }
    answer.mockResolvedValueOnce(JSON.stringify(corrected));
    const update = await run({
      ...command,
      goal:
        goal +
        ' Bitte auch Banner berücksichtigen und die Firma Textilwerke West verknüpfen.',
      operationId: randomUUID(),
    });
    expect(update.status).toBe('preview');
    const choice = update.choices[0];
    const created = await run({
      action: 'save',
      profile: choice.profile,
      review: choice.review,
    });
    expect(created.name).toBe(corrected.name);
    expect(created.companies).toEqual([textile]);
    expect(choice.sources[0].selected).toBe(textile);
    expect(created.labels[0].id).not.toBe(saved.labels[0].id);
    expect((await run({ action: 'catalog' })).profiles).toContainEqual(created);
    await app.database
      .query()
      .deleteFrom('crmSettings')
      .where('id', '=', modelAuthorizationId(identity, 'profile-plan'))
      .execute();
    expect(
      (
        await post(develop, {
          action: 'save',
          profile: result.choices[0].profile,
          review: result.choices[0].review,
        })
      ).status,
    ).toBe(409);
    const named = { ...manual, proposal: corrected };
    const before = (await run(named)).choices[0];
    const second = await addSource('Textilwerke West');
    expect(
      (
        await post(develop, {
          action: 'save',
          profile: before.profile,
          review: before.review,
        })
      ).status,
    ).toBe(409);
    const after = (await run(named)).choices[0];
    expect(after.profile.companies).toEqual([]);
    expect(
      after.sources[0].options.map((o: { id: string }) => o.id).sort(),
    ).toEqual([textile, second].sort());
    const decided = await run({
      action: 'recheckProfilePlan',
      profile: { ...after.profile, companies: [second] },
      columns: after.review.columns,
      context: after.review.context,
    });
    expect((await run({ action: 'save', ...decided })).companies).toEqual([
      second,
    ]);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 300000);
