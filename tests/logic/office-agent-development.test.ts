// @vitest-environment node
import { officeAgentProposalResult } from '../../server/providers/crm/office-editor-store-agent-proposal.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { it, expect, vi } from 'vitest';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  agents,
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

it('T05–T07 reviews a specialist goal, validates alternatives, and reopens only a confirmed native revision', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) => mutate(session, path, value);
    const profileName = 'Synthetische Prüfung';
    const { profileId } = await data(
      post('/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const personId = session.user.id;
    const container = app.application.container;
    const gateway = container.resolve(agentsToken).models.gateway;
    const modelId = 'local/test';
    const identity = {
      personId,
      mandateId: 'personal:' + personId,
      profileId,
      runId: 'agent:abcd00000001',
      operationId: randomUUID(),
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
      maximum: { input: 40000, output: 2000 },
      timeoutMs: 10000,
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
    const answer = vi.fn(async (call: ModelCall) => {
      expect(call.prompt).not.toContain('Geheime Vorversion');
      return '{}';
    });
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
    vi.spyOn(gateway, 'languageModel').mockImplementation(async (ref) =>
      languageModelOf(ref, answer),
    );

    const path = agents + '/proposal';
    const subject = {
      profileId,
      slot: 'abcd00000001',
      expectedUserId: personId,
      expected: null,
    };
    const goal =
      'Gleiche Etiketten mit den Lieferpositionen ab und frage nach der Prüftiefe.';
    const request = { action: 'develop', subject, draft: {}, goal };
    const run = async (body: unknown) =>
      officeAgentProposalResult.parse(await data(post(path, body)));
    const ask = () => run({ ...request, operationId: randomUUID() });
    const list = () => data(session.fetch(agents + '?profileId=' + profileId));
    expect((await ask()).status).toBe('blocked');
    expect(answer).not.toHaveBeenCalled();
    const key = modelAuthorizationId(identity, 'developer-plan');
    await write(key, grant);
    const changes = {
      name: 'Etikettenprüfung',
      task: 'Vergleiche Positionen',
      instruction: 'Kontrolliere nur Artikelnummern.',
      model: 'local',
      skills: ['reconcile'],
    };
    const question = {
      question: 'Welche Angaben sollen übereinstimmen?',
      reason: 'Artikel allein unterscheiden keine Mengen.',
      recommended: 1,
      choices: [
        {
          label: 'Artikel',
          consequence: 'Nur Artikelnummern prüfen.',
          changes,
        },
        {
          label: 'Artikel und Menge',
          consequence: 'Abweichende Mengen ebenfalls melden.',
          changes: { ...changes, instruction: 'Vergleiche Artikel und Menge.' },
        },
      ],
    };
    for (const bad of [
      { ...changes, tools: ['pdf'] },
      { ...changes, actions: ['read'] },
      { ...changes, knowledge: 'profile' },
      { ...changes, model: 'foreign' },
      { ...question, recommended: 2 },
      {
        ...question,
        choices: [question.choices[0], { ...question.choices[1], changes }],
      },
    ]) {
      answer.mockResolvedValueOnce(JSON.stringify(bad));
      expect((await ask()).status).toBe('blocked');
    }
    answer.mockResolvedValueOnce(JSON.stringify(question));
    const result = await ask();
    if (result.status !== 'developed') throw Error(result.status);
    expect(result.choices).toHaveLength(2);
    expect(await list()).toEqual([]);
    answer.mockResolvedValueOnce(JSON.stringify(question));
    const fixedResult = await run({
      ...request,
      operationId: randomUUID(),
      fixed: { task: 'Lokale Festlegung' },
    });
    if (fixedResult.status !== 'developed') throw Error(fixedResult.status);
    expect(fixedResult.context).not.toBe(result.context);
    expect(
      fixedResult.choices.every((c) => c.changes.task === 'Lokale Festlegung'),
    ).toBe(true);
    expect(answer.mock.calls.at(-1)?.[0].prompt).not.toContain(
      'Lokale Festlegung',
    );
    const selected = result.choices[1];
    const accept = {
      action: 'accept',
      subject,
      draft: {},
      changes: selected.changes,
      reviewId: selected.review.reviewId,
      context: result.context,
      confirm: true,
    };
    expect(
      (await post(path, { ...accept, context: fixedResult.context })).status,
    ).toBe(409);
    expect((await post(path, { ...accept, changes })).status).toBe(409);
    expect((await post(path, { ...accept, context: undefined })).status).toBe(
      409,
    );
    const approved = await run(accept);
    if (approved.status !== 'accepted') throw Error(approved.status);
    expect(await list()).toEqual([]);
    await data(
      post(agents, { action: 'save', ...subject, value: approved.patch }),
    );
    const [saved] = await list();
    expect(saved.value).toEqual({
      Name: changes.name,
      Aufgabe: changes.task,
      Anweisung: 'Vergleiche Artikel und Menge.',
      Modell: 'Lokal',
      Skills: 'Abgleich',
    });
    expect((await run(accept)).status).toBe('conflict');
    const edit = {
      ...request,
      subject: { ...subject, expected: saved.stamp },
      draft: { ...saved.value, Aufgabe: 'Geheime Vorversion' },
      goal: 'Prüfe auch die Chargen.',
    };
    const amend = async () => {
      answer.mockResolvedValueOnce(
        JSON.stringify({ instruction: 'Vergleiche auch die Chargen.' }),
      );
      const proposal = await run({ ...edit, operationId: randomUUID() });
      if (proposal.status !== 'developed') throw Error(proposal.status);
      const option = proposal.choices[0];
      return {
        ...accept,
        subject: edit.subject,
        draft: edit.draft,
        changes: option.changes,
        context: proposal.context,
        reviewId: option.review.reviewId,
      };
    };
    const pending = await amend();
    expect(answer.mock.calls.at(-1)?.[0].prompt).not.toContain(
      'Geheime Vorversion',
    );
    await app.database
      .query()
      .deleteFrom('crmSettings')
      .where('id', '=', key)
      .execute();
    expect((await post(path, pending)).status).toBe(409);
    await write(key, grant);
    const setRole = (role: string) =>
      container
        .resolve(userPreferencesServiceToken)
        .set(personId, profileRightsKey(profileId), {
          'Rolle der Testperson': role,
          'Aktionen je Profil': '',
        });
    const beforeRole = await amend();
    await setRole('Leser');
    expect((await post(path, beforeRole)).status).toBe(403);
    const calls = answer.mock.calls.length;
    expect(
      (await post(path, { ...edit, operationId: randomUUID() })).status,
    ).toBe(403);
    expect(answer).toHaveBeenCalledTimes(calls);
    await setRole('Team');
    const final = await run(await amend());
    if (final.status !== 'accepted') throw Error(final.status);
    expect(final.patch).toEqual({ Anweisung: 'Vergleiche auch die Chargen.' });
    await data(
      post(agents, {
        action: 'save',
        ...edit.subject,
        value: { ...edit.draft, ...final.patch },
      }),
    );
    expect(await list()).toMatchObject([
      {
        slot: subject.slot,
        revision: 2,
        value: { ...edit.draft, ...final.patch },
      },
    ]);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 60000);
