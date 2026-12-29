// @vitest-environment node
import { sourceDefaults } from '../../client/pages/settings/office-draft.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { it, expect, vi } from 'vitest';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import type { Formula } from '../../server/providers/crm/office-formula.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  flows,
  origin,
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

it('T01 T05–T07 T09 binds choices, scope, cost, model, review and inactive save', async () => {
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
        instructions: 'Vertraulicher Mustertext',
      },
    };
    const develop = flows + '/proposal/develop';
    const run = async (body: unknown) =>
      developerResult.parse(await data(post(develop, body)));
    const catalog = await run(base);
    expect(catalog.status).toBe('catalog');
    const editable = catalog.options.filter((o) => o.type === 'field');
    expect(
      editable.find((o) => o.id === 'office.flow.instructions')?.binding,
    ).toEqual({
      storage: 'officeFlowVersions.definition.instructions',
      revision: 0,
      plannerKey: 'instructions',
      review: 'officeFlows/proposal',
      save: 'officeFlows/proposal/save',
      effect: 'draft',
    });
    for (const field of editable)
      expect(field.binding?.revision).toBe(base.expectedRevision);
    for (const native of catalog.options.filter((o) => o.type === 'native'))
      expect(native.operations).toEqual([]);
    const goal =
      'Zeig mir bei gestaffeltem Wareneingang jede noch ausstehende Position.';
    const command = {
      ...base,
      goal,
      operationId: randomUUID(),
      context: catalog.context,
    };
    const container = app.application.container;
    const gateway = container.resolve(agentsToken).models.gateway;
    const modelId = 'local/test';
    const identity = {
      personId,
      mandateId: 'personal:' + personId,
      profileId,
      runId: 'developer:' + base.flowId,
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
    await write(modelAuthorizationId(identity), grant);
    const answer = vi.fn(async (call: ModelCall) => {
      expect(call.prompt).toContain(goal);
      expect(call.prompt).not.toContain('Vertraulicher Mustertext');
      return JSON.stringify({
        name: 'Offene Positionen',
        instructions: 'Prüfe jede Position auf fehlende Mengen.',
        append: [
          {
            type: 'Regel',
            instruction: 'Vergleiche Lieferung und Bestellung.',
          },
          { type: 'Zielaktion', instruction: 'Zeige offene Positionen.' },
        ],
      });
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
    expect((await run(command)).status).toBe('blocked');
    expect(answer).not.toHaveBeenCalled();
    await write(modelAuthorizationId(identity, 'developer-plan'), grant);
    const result = await run(command);
    expect(
      result.status === 'preview' ? result.review.preview : result,
    ).toMatchObject({ ok: true });
    if (result.status !== 'preview') throw Error('preview missing');
    expect(answer).toHaveBeenCalledOnce();
    expect((await run(command)).status).toBe('blocked');
    expect(answer).toHaveBeenCalledOnce();
    answer.mockResolvedValueOnce(
      JSON.stringify({ profileId: randomUUID(), activate: true }),
    );
    expect((await run({ ...command, operationId: randomUUID() })).status).toBe(
      'blocked',
    );
    const undecided = { ...command, operationId: randomUUID() };
    const plan = {
      name: 'Prüfung vorbereiten',
      instructions: 'Prüfe offene Positionen.',
      decision: { kind: 'goal', optionIds: ['O1', 'O5'], recommendedId: 'O1' },
    };
    answer.mockResolvedValueOnce(JSON.stringify(plan));
    const choice = await run(undecided);
    expect(
      choice.status === 'question' ? choice.question : choice.status,
    ).toMatchObject({ choices: [{ id: 'O1' }, { id: 'O5' }, { id: 'later' }] });
    if (choice.status !== 'question') throw Error('Missing output question');
    const select = (optionId: string) => ({
      ...undecided,
      answer: { questionId: choice.question.id, optionId },
    });
    expect((await post(develop, select('O4'))).status).toBe(403);
    expect(
      (await post(develop, { ...select('O1'), goal: 'Anderes Ziel' })).status,
    ).toBe(409);
    const first = await run(select('O1'));
    const corrected = await run(select('O5'));
    expect(first).toMatchObject({
      status: 'preview',
      changes: { name: plan.name, goals: ['O1'] },
    });
    expect(corrected).toMatchObject({
      status: 'preview',
      changes: { name: plan.name, goals: ['O5'] },
    });
    expect((await run(select('later'))).status).toBe('deferred');
    expect((await post(develop, select('O1'))).status).toBe(409);
    expect(answer).toHaveBeenCalledTimes(3);
    const tables = catalog.options
      .filter((o) => o.type === 'table' && !o.blocked)
      .slice(0, 2)
      .map((o) => o.id);
    expect(tables).toHaveLength(2);
    answer.mockResolvedValueOnce(
      JSON.stringify({
        ...plan,
        decision: {
          kind: 'table',
          optionIds: tables,
          recommendedId: tables[0],
        },
      }),
    );
    const pickTable = await run({ ...command, operationId: randomUUID() });
    expect(pickTable.status).toBe('question');
    if (pickTable.status !== 'question') throw Error('Missing table question');
    expect(pickTable.question.reason).toContain('unbekannt');
    expect(pickTable.question.reason).toContain(profileName);
    expect(pickTable.question.reason).toContain(base.definition.name);
    expect(pickTable.question.recommendation).toContain('Zugriffsrechte');
    expect(pickTable.question.choices.map((o) => o.id)).toEqual([
      ...tables,
      'later',
    ]);
    const tableDecision = {
      ...command,
      operationId: randomUUID(),
      answer: { questionId: pickTable.question.id, optionId: tables[1] },
    };
    const selected = await run(tableDecision);
    expect(selected).toMatchObject({
      status: 'preview',
      changes: { sourceSettings: { readTables: [tables[1]] } },
    });
    expect(answer).toHaveBeenCalledTimes(4);
    const detailed = {
      ...command,
      goal: goal + ' Bei jeder Lieferung nur Restmengen prüfen.'.repeat(100),
      operationId: randomUUID(),
    };
    answer.mockResolvedValueOnce(
      JSON.stringify({
        name: plan.name,
        instructions: plan.instructions,
        decisions: [
          plan.decision,
          { kind: 'table', optionIds: ['t0', 't1'], recommendedId: 't1' },
        ],
      }),
    );
    const firstQuestion = await run(detailed);
    if (firstQuestion.status !== 'question')
      throw Error('Missing first question');
    expect(firstQuestion.question.local).toBe(true);
    const choose = (questionId: string, optionId: string) => ({
      ...detailed,
      operationId: randomUUID(),
      answer: { questionId, optionId },
    });
    const rootId = firstQuestion.question.id;
    const second = await run(choose(rootId, 'O5'));
    if (second.status !== 'question') throw Error('Missing second question');
    expect(second.question.choices.map((c) => c.id)).toEqual([
      ...tables,
      'later',
    ]);
    expect(await run(choose(second.question.id, tables[1]))).toMatchObject({
      status: 'preview',
      changes: { goals: ['O5'], sourceSettings: { readTables: [tables[1]] } },
      review: { proof: expect.any(String) },
    });
    const revised = await run(choose(rootId, 'O1'));
    if (revised.status !== 'question') throw Error('Missing revised question');
    expect(
      (await post(develop, choose(second.question.id, tables[1]))).status,
    ).toBe(409);
    expect(await run(choose(revised.question.id, tables[0]))).toMatchObject({
      status: 'preview',
      changes: { goals: ['O1'], sourceSettings: { readTables: [tables[0]] } },
    });
    expect((await run(choose(revised.question.id, 'later'))).status).toBe(
      'deferred',
    );
    expect((await post(develop, choose(rootId, 'O5'))).status).toBe(409);
    expect(answer).toHaveBeenCalledTimes(5);
    const simpleGoal =
      'Ein Regelschritt und eine abschließende Zielaktion. Zeige ab 23 kg eine Vorschau.';
    const simpleRequest = () =>
      run({ ...command, operationId: randomUUID(), goal: simpleGoal });
    const simpleReply = {
      name: 'Schwelle',
      rule: 'Prüfe ab 23 kg.',
      preview: 'Nur Vorschau.',
    };
    answer.mockResolvedValueOnce(JSON.stringify(simpleReply));
    const simpleResult = await simpleRequest();
    expect(simpleResult).toMatchObject({
      status: 'preview',
      review: {
        definition: {
          steps: [
            { type: 'Regel', instruction: simpleReply.rule },
            { type: 'Zielaktion', instruction: simpleReply.preview },
          ],
        },
      },
    });
    expect(answer.mock.calls.at(-1)![0].prompt).not.toContain('selectedTables');
    answer.mockResolvedValueOnce(
      JSON.stringify({ ...simpleReply, goals: ['O5'] }),
    );
    expect((await simpleRequest()).status).toBe('blocked');
    expect(answer).toHaveBeenCalledTimes(7);
    const save = {
      ...base,
      changes: result.changes,
      proof: result.review.proof,
      confirm: true,
    };
    expect(
      (
        await post(flows + '/proposal/save', {
          ...save,
          changes: { name: 'Andere Fassung' },
        })
      ).status,
    ).toBe(409);
    const saved = flowVersion.parse(
      await data(post(flows + '/proposal/save', save)),
    );
    expect(saved.revision).toBe(1);
    expect((await post(develop, tableDecision)).status).toBe(409);
    expect(saved.active).not.toBe(true);
    expect(
      flowVersion
        .array()
        .parse(await data(session.fetch(flows)))
        .find((f) => f.flowId === base.flowId)?.definition,
    ).toEqual(saved.definition);
    const manualSettings = {
      sourceSettings: {
        akLabel: 'Lieferung prüfen',
        akView: '5',
        akChat: true,
        secondary: true,
        depth: 2,
        logic: 'Mindestens eine',
      },
      outputSettings: { task: 'Fehlmenge klären', owner: 'Ich' },
      goals: ['O5'],
    };
    const manualRequest = { ...base, flowId: randomUUID() };
    const manualContext = await run(manualRequest);
    for (const key of ['akLabel', 'akView', 'akChat', 'secondary', 'logic']) {
      const path = 'sourceSettings.' + key;
      expect(
        manualContext.options.find((o) => o.id === 'office.flow.' + path)
          ?.binding?.plannerKey,
      ).toBe(path);
    }
    const proposeManual = async (change: object) => {
      answer.mockResolvedValueOnce(JSON.stringify(change));
      return run({
        ...manualRequest,
        context: manualContext.context,
        operationId: randomUUID(),
        goal: 'Zeige Lieferung prüfen in Ansicht 5 auch im Chat, mit Zusatzkontext der Tiefe 2. Mindestens eine Bedingung muss passen. Plane für mich die Aufgabe Fehlmenge klären.',
      });
    };
    for (const invalid of [
      { sourceSettings: { secondary: false, depth: 2 } },
      { sourceSettings: { before: 'offen' } },
      { outputSettings: { owner: 'Team' } },
      { sourceSettings: { akView: '999' } },
    ])
      expect(
        (await proposeManual({ name: 'Keine Teiländerung', ...invalid }))
          .status,
      ).toBe('blocked');
    const manualPlan = await proposeManual(manualSettings);
    expect(manualPlan).toMatchObject({
      status: 'preview',
      changes: manualSettings,
    });
    if (manualPlan.status !== 'preview') throw Error('Missing manual controls');
    const manualSaved = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...manualRequest,
          changes: manualPlan.changes,
          proof: manualPlan.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(manualSaved.active).not.toBe(true);
    expect(manualSaved).toMatchObject({
      revision: 1,
      definition: manualSettings,
    });
    expect(
      flowVersion
        .array()
        .parse(await data(session.fetch(flows)))
        .find((f) => f.flowId === manualRequest.flowId),
    ).toMatchObject({ ...manualSaved, active: false });
    const beforeControl = await data(session.fetch(flows));
    const control = {
      flowId: base.flowId,
      definition: saved.definition,
      expectedRevision: saved.revision,
      controlProfileRevision: 1,
    };
    const savedCatalog = await run(control);
    expect(savedCatalog.status).toBe('catalog');
    expect(
      savedCatalog.options.find((o) => o.id === 'office.flow.instructions')
        ?.binding?.revision,
    ).toBe(saved.revision);
    expect(
      (await post(develop, { ...control, controlProfileRevision: 2 })).status,
    ).toBe(409);
    expect(
      (
        await post(develop, {
          ...control,
          definition: { ...saved.definition, name: 'Abweichender Entwurf' },
        })
      ).status,
    ).toBe(409);
    expect(await data(session.fetch(flows))).toEqual(beforeControl);
    expect((await post(develop, command)).status).toBe(409);
    const emptyChat = {
      ...base,
      flowId: randomUUID(),
      definition: { ...base.definition, kind: 'chat', start: 'dialog' },
    };
    const chatCatalog = await run(emptyChat);
    expect(chatCatalog.available?.agent).toBe(true);
    const newAgent = {
      ...emptyChat,
      operationId: randomUUID(),
      goal: 'Ermittle die fehlenden Positionen für die Schichtübergabe.',
      context: chatCatalog.context,
    };
    const countBefore = answer.mock.calls.length;
    expect(await run(newAgent)).toMatchObject({
      status: 'blocked',
      suggestedResource: 'agent',
    });
    expect(answer).toHaveBeenCalledTimes(countBefore);
    const askAgent = await run({
      ...newAgent,
      prepare: { kind: 'agent', action: 'ask' },
    });
    if (askAgent.preparation?.phase !== 'question')
      throw Error('Missing specialist question');
    const questionId = askAgent.preparation.questionId;
    expect(askAgent.preparation.choices.map((o) => o.id)).toContain(
      'reconcile',
    );
    const newSpecialist = {
      kind: 'agent',
      name: 'Schichtvergleich',
      skill: 'reconcile',
      additionalSkills: ['extract', 'compose'],
      model: 'local',
      criteria: 'Jede fehlende Position mit Nummer und Restmenge aufführen.',
    };
    const prepare = { action: 'preview', questionId, changes: newSpecialist };
    for (const [additionalSkills, status] of [
      [['reconcile'], 400],
      [['foreign'], 403],
    ] as const) {
      expect(
        (
          await post(develop, {
            ...newAgent,
            prepare: {
              ...prepare,
              changes: { ...newSpecialist, additionalSkills },
            },
          })
        ).status,
      ).toBe(status);
    }
    expect(
      (
        await post(develop, {
          ...newAgent,
          prepare: {
            ...prepare,
            changes: { ...newSpecialist, tools: ['mailbox'] },
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(develop, {
          ...newAgent,
          prepare: {
            ...prepare,
            changes: { ...newSpecialist, model: 'foreign' },
          },
        })
      ).status,
    ).toBe(403);
    const readyAgent = (await run({ ...newAgent, prepare })).preparation;
    if (readyAgent?.phase !== 'preview')
      throw Error('Missing specialist preview');
    const acceptAgent = {
      ...prepare,
      action: 'accept',
      proof: readyAgent.proof,
      confirm: true,
    };
    expect(
      (
        await post(develop, {
          ...newAgent,
          prepare: {
            ...acceptAgent,
            changes: { ...newSpecialist, criteria: 'Jetzt ändern' },
          },
        })
      ).status,
    ).toBe(409);
    expect(
      (await run({ ...newAgent, prepare: acceptAgent })).preparation,
    ).toMatchObject({
      phase: 'accepted',
      active: false,
      profileId,
      draft: {
        kind: 'agent',
        value: {
          Name: 'Schichtvergleich',
          Skills: 'Extraktion, Abgleich, Formulierung',
          Modell: 'Lokal',
          Wissen: 'Kein Zugriff',
          Tabellen: 'Kein Zugriff',
          Werkzeuge: '',
          Aktionen: '',
          Aufgabe: newAgent.goal,
          Anweisung: newSpecialist.criteria,
        },
      },
    });
    const submitWithKey = (key?: string) =>
      session.fetch(develop, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify({ ...newAgent, prepare: acceptAgent }),
      });
    expect((await submitWithKey()).status).toBe(400);
    const operationKey = Date.now() + '.' + randomUUID();
    const replay = await data(submitWithKey(operationKey));
    expect(await data(submitWithKey(operationKey))).toEqual(replay);
    expect((await run(emptyChat)).context).toBe(chatCatalog.context);
    const reopenAgent = { action: 'open', kind: 'agent', revision: 1 };
    const reopenFromProfile = {
      ...newAgent,
      operationId: randomUUID(),
      goal: 'Entwürfe prüfen',
    };
    expect(
      (await run({ ...reopenFromProfile, prepare: reopenAgent })).preparation,
    ).toEqual((await run({ ...newAgent, prepare: acceptAgent })).preparation);
    expect(
      (
        await run({
          ...reopenFromProfile,
          prepare: { action: 'ask', kind: 'agent' },
        })
      ).preparation,
    ).toMatchObject({ saved: [{ revision: 1, name: 'Schichtvergleich' }] });
    const anotherFlow = { ...emptyChat, flowId: randomUUID() };
    const handoff = {
      ...reopenFromProfile,
      ...anotherFlow,
      context: (await run(anotherFlow)).context,
      prepare: reopenAgent,
    };
    expect((await run(handoff)).preparation).toMatchObject({
      phase: 'accepted',
      profileId,
      draft: readyAgent.draft,
    });
    const secondName = 'Synthetische Zweitwerkstatt';
    const secondProfile = await data(
      post('/systemSettings/officeDirectory', {
        action: 'new',
        name: secondName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const secondFlow = {
      ...anotherFlow,
      flowId: randomUUID(),
      definition: {
        ...anotherFlow.definition,
        profileName: secondName,
        profileId: secondProfile.profileId,
      },
    };
    const isolated = {
      ...handoff,
      ...secondFlow,
      context: (await run(secondFlow)).context,
    };
    expect((await post(develop, isolated)).status).toBe(409);
    expect(
      (await run({ ...isolated, prepare: { action: 'ask', kind: 'agent' } }))
        .preparation,
    ).toMatchObject({ saved: [] });
    expect(answer).toHaveBeenCalledTimes(countBefore);
    for (const slot of ['abc100000001', 'abc100000002', 'abc100000003']) {
      await data(
        post(agents, {
          action: 'save',
          profileId,
          slot,
          expectedUserId: personId,
          expected: null,
          value: {
            Name: 'Prüfer ' + slot.at(-1),
            Aufgabe: 'Prüfe bereitgestellte Daten.',
            Anweisung: 'Nur Belege prüfen.',
            Modell: 'Lokal',
            Werkzeuge: 'Postfach',
            Skills: 'Abgleich',
            Aktionen: 'lesen',
          },
        }),
      );
    }
    expect(
      (await post(develop, { ...newAgent, prepare: acceptAgent })).status,
    ).toBe(409);
    expect(
      (
        await post(develop, {
          ...newAgent,
          context: (await run(emptyChat)).context,
          prepare: reopenAgent,
        })
      ).status,
    ).toBe(409);
    const availableSkills = (
      await run({
        ...newAgent,
        context: (await run(emptyChat)).context,
        prepare: { kind: 'agent', action: 'ask' },
      })
    ).preparation;
    expect(availableSkills).toMatchObject({
      existing: expect.arrayContaining([
        { choice: 'reconcile', label: 'Prüfer 1' },
      ]),
    });
    const workflow = {
      ...base,
      flowId: randomUUID(),
      definition: { ...base.definition, kind: 'workflow' },
    };
    const ask = {
      ...workflow,
      goal,
      operationId: randomUUID(),
      context: (await run(workflow)).context,
    };
    const q = await run(ask);
    expect(q.status).toBe('question');
    if (q.status !== 'question') throw Error('question missing');
    const decision = (optionId: string) => ({
      ...ask,
      answer: { questionId: q.question.id, optionId },
    });
    expect((await run(decision('later'))).status).toBe('deferred');
    expect((await post(develop, decision('agent:abc100000999'))).status).toBe(
      403,
    );
    expect(
      (await post(develop, { ...decision('later'), goal: 'Andere Frage' }))
        .status,
    ).toBe(409);
    const valid = decision(q.question.choices[0].id);
    const graph = {
      name: 'Mehrdeutige Teillieferung klären',
      instructions:
        'Vergleiche Position und Menge. Bei mehreren Belegen vor der Vorschau nachfragen.',
      append: [
        {
          key: 'read',
          type: 'Agent',
          instruction: 'Lies die Positionsnummer aus den Belegen.',
          to: { next: 'match' },
        },
        {
          key: 'match',
          type: 'Entscheidung',
          instruction: 'Wie viele Positionen passen?',
          yes: 'Weiter',
          no: 'Weiter',
          many: 'Weiter',
          to: { yes: 'ok', no: 'clarify', many: 'clarify' },
        },
        {
          key: 'ok',
          type: 'Regel',
          instruction: 'Vergleiche die belegten Mengen.',
          to: { next: 'result' },
        },
        {
          key: 'clarify',
          type: 'Rückfrage',
          instruction: 'Welche der Lieferpositionen gilt?',
          to: { next: 'result' },
        },
        {
          key: 'result',
          type: 'Zielaktion',
          instruction: 'Zeige das geprüfte Ergebnis.',
        },
      ],
    };
    answer.mockResolvedValueOnce(JSON.stringify(graph));
    const branch = await run(valid);
    if (branch.status !== 'preview')
      throw Error('Missing workflow preview ' + JSON.stringify(branch.status));
    expect(branch.review.preview.ok).toBe(true);
    const reviewed = branch.review.definition.steps!;
    expect(reviewed[1].routes).toEqual({
      yes: reviewed[2].id,
      no: reviewed[3].id,
      many: reviewed[3].id,
    });
    expect(reviewed[0].action).toBe('Lesen');
    const workflowSaved = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...workflow,
          changes: branch.changes,
          proof: branch.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(workflowSaved.active).not.toBe(true);
    expect(workflowSaved.definition.steps).toEqual(reviewed);
    const existing = {
      ...workflow,
      expectedRevision: workflowSaved.revision,
      definition: workflowSaved.definition,
    };
    const updatedQuestion =
      'Welche Position soll bei mehreren Treffern geprüft werden?';
    answer.mockResolvedValueOnce(
      JSON.stringify({ edit: [{ id: 'p3', instruction: updatedQuestion }] }),
    );
    const correction = await run({
      ...existing,
      context: (await run(existing)).context,
      operationId: randomUUID(),
      goal: 'Korrigiere nur die Rückfrage bei mehreren Treffern.',
    });
    const routePrompt = answer.mock.calls.at(-1)![0].prompt;
    expect(routePrompt).toContain('existingRoutes');
    for (const step of reviewed) {
      expect(routePrompt).not.toContain(step.id);
      expect(routePrompt).not.toContain(step.instruction);
    }
    if (correction.status !== 'preview')
      throw Error('Missing correction: ' + correction.status);
    expect(correction.review.definition.steps).toEqual(
      reviewed.map((s, i) =>
        i === 3 ? { ...s, instruction: updatedQuestion } : s,
      ),
    );
    const extraStep = {
      type: 'Rückfrage',
      instruction: 'Welche Freigabenummer gilt?',
    };
    const insert = {
      from: 2,
      via: 'many',
      to: 4,
      insert: [
        extraStep,
        { type: 'Warten', days: 3, instruction: 'Drei Tage abwarten.' },
      ],
    };
    const extend = async (payload: unknown) => {
      answer.mockResolvedValueOnce(JSON.stringify(payload));
      return run({
        ...existing,
        context: (await run(existing)).context,
        operationId: randomUUID(),
        goal: 'Füge zwischen Schritt 2 und 4 nur bei mehreren Treffern eine Frage nach der Freigabenummer und 3 Tage Wartezeit ein.',
      });
    };
    for (const bad of [
      { ...insert, to: 5 },
      { ...insert, via: 'yes' },
      { ...insert, insert: [{ ...extraStep, action: 'Vorschlag' }] },
      { ...insert, insert: [{ ...extraStep, type: 'Warten', days: 0 }] },
      { ...insert, goals: ['O2'] },
    ]) {
      expect((await extend(bad)).status).toBe('blocked');
    }
    const expanded = await extend(insert);
    if (expanded.status !== 'preview')
      throw Error(
        'Missing inserted section ' +
          JSON.stringify(
            'reason' in expanded ? expanded.reason : expanded.status,
          ),
      );
    const updated = expanded.review.definition.steps!;
    expect(updated).toHaveLength(7);
    expect(updated[1].routes).toEqual({
      ...reviewed[1].routes,
      many: updated[3].id,
    });
    expect(updated[3]).toMatchObject({
      ...extraStep,
      routes: { next: updated[4].id },
    });
    expect(updated[4]).toMatchObject({
      type: 'Warten',
      days: 3,
      stop: 'Nie',
      routes: { next: reviewed[3].id },
    });
    expect(updated.slice(5)).toEqual(reviewed.slice(3));
    for (const step of reviewed)
      expect(answer.mock.calls.at(-1)![0].prompt).not.toContain(step.id);
    // A readable task setting does not become editable without the task goal.
    for (const outputSettings of [
      { task: 'Nicht gewählte Aufgabe' },
      { write: 'Änderung vorschlagen' },
      { file: 'Arbeitsfassung' },
    ]) {
      answer.mockResolvedValueOnce(
        JSON.stringify({ name: 'Keine Teiländerung', outputSettings }),
      );
      const hidden = await run({
        ...existing,
        context: (await run(existing)).context,
        operationId: randomUUID(),
        goal: 'Ändere das Ausgabeformat.',
      });
      expect(hidden.status).toBe('blocked');
      expect(hidden).not.toHaveProperty('changes');
    }
    const editReader = {
      id: 'p0',
      skills: ['Abgleich'],
      scope: ['Wert'],
      model: 'Lokal',
      action: 'Lesen',
    };
    for (const entry of [
      editReader,
      { ...editReader, skills: ['Recherche'] },
      { id: 'p2', model: 'Lokal' },
      { id: 'p1', after: 'Weiter' },
    ]) {
      answer.mockResolvedValueOnce(JSON.stringify({ edit: [entry] }));
      const readerReview = await run({
        ...existing,
        context: (await run(existing)).context,
        operationId: randomUUID(),
        goal: 'Lies im ersten Schritt nur den Wert mit dem lokalen Modell und der Fähigkeit Abgleich.',
      });
      if (entry === editReader) {
        expect(readerReview).toMatchObject({
          status: 'preview',
          review: { preview: { ok: true } },
        });
        if (readerReview.status === 'preview')
          expect(readerReview.review.definition.steps![0]).toMatchObject({
            ...editReader,
            id: reviewed[0].id,
            agentSlot: reviewed[0].agentSlot,
          });
      } else expect(readerReview.status).toBe('blocked');
    }
    const criterionCalls = answer.mock.calls.length;
    const evidenceRules = {
      categories: ['Gleich', 'Abweichend'],
      fields: ['Auftrag', 'Position'],
    };
    const editSettings = async (
      draft: typeof existing,
      edit: unknown[],
      description: string,
    ) => {
      answer.mockResolvedValueOnce(JSON.stringify({ edit }));
      return run({
        ...draft,
        context: (await run(draft)).context,
        operationId: randomUUID(),
        goal: description,
      });
    };
    const evidenceGoal =
      'Erster Agent benötigt Auftrag und Position. Kategorien Gleich und Abweichend.';
    const proofStep = { id: 'p0', resultRules: evidenceRules };
    const positionRequest = {
      ...existing,
      context: (await run(existing)).context,
      goal: 'Ergänze nur die Pflichtfelder. ' + evidenceGoal,
    };
    for (const result of [
      { step: 3, ...evidenceRules },
      { step: 1, ...evidenceRules, name: 'Umbenennung' },
      { step: 1, fields: ['NichtAngefragt'], categories: [] },
    ]) {
      answer.mockResolvedValueOnce(JSON.stringify(result));
      expect(
        (await run({ ...positionRequest, operationId: randomUUID() })).status,
      ).toBe('blocked');
    }
    answer.mockResolvedValueOnce(JSON.stringify({ step: 1, ...evidenceRules }));
    const positionResult = await run({
      ...positionRequest,
      operationId: randomUUID(),
    });
    const compactPrompt = answer.mock.calls.at(-1)![0].prompt;
    expect(compactPrompt).toContain('eligibleReaders');
    for (const step of reviewed) {
      expect(compactPrompt).not.toContain(step.id);
      expect(compactPrompt).not.toContain(step.instruction);
    }
    expect(positionResult).toMatchObject({
      status: 'preview',
      changes: {
        steps: [
          { id: reviewed[0].id, changes: { resultRules: evidenceRules } },
        ],
      },
    });

    for (const edit of [
      [{ id: 'p0', days: 4 }],
      [{ ...proofStep, id: 'p2' }],
      [proofStep, proofStep],
      [{ id: 'p0', resultRules: { fields: ['Fremdfeld'], categories: [] } }],
    ]) {
      expect((await editSettings(existing, edit, evidenceGoal)).status).toBe(
        'blocked',
      );
    }
    const waiting = {
      ...existing,
      definition: {
        ...existing.definition,
        steps: [
          { ...reviewed[0], routes: undefined },
          {
            ...reviewed[3],
            routes: undefined,
            type: 'Warten' as const,
            instruction: 'Warte auf Antwort.',
          },
          reviewed[4],
        ],
      },
    };
    const delayPlan = await editSettings(
      waiting,
      [{ id: 'p1', days: 4, stop: 'Manuell erledigt', after: 'Rückfrage' }],
      'Warte vier Tage, stoppe bei manueller Erledigung und frage sonst nach.',
    );
    if (delayPlan.status !== 'preview')
      throw Error(
        'Missing wait preview ' +
          JSON.stringify(
            'reason' in delayPlan ? delayPlan.reason : delayPlan.status,
          ),
      );
    expect(delayPlan.review.definition.steps![1]).toEqual({
      ...waiting.definition.steps[1],
      days: 4,
      stop: 'Manuell erledigt',
      after: 'Rückfrage',
    });
    const criteria = await editSettings(existing, [proofStep], evidenceGoal);
    if (criteria.status !== 'preview')
      throw Error('Missing structured criteria preview');
    expect(criteria.review.definition.steps![0].resultRules).toEqual(
      evidenceRules,
    );
    const storedRules = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...existing,
          changes: criteria.changes,
          proof: criteria.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(storedRules.active).not.toBe(true);
    expect(storedRules.revision).toBe(2);
    const readBack = flowVersion
      .array()
      .parse(await data(session.fetch(flows)))
      .find((v) => v.flowId === existing.flowId);
    expect(readBack?.definition.steps![0].resultRules).toEqual(evidenceRules);
    const protectedRules = {
      ...existing,
      definition: storedRules.definition,
      expectedRevision: storedRules.revision,
    };
    expect(
      (
        await editSettings(
          protectedRules,
          [{ id: 'p0', resultRules: { fields: ['Auftrag'], categories: [] } }],
          evidenceGoal,
        )
      ).status,
    ).toBe('blocked');
    expect(answer).toHaveBeenCalledTimes(criterionCalls + 11);
    const addEvidence = async (fields: string[], categories: string[] = []) => {
      answer.mockResolvedValueOnce(
        JSON.stringify({ step: 1, fields, categories }),
      );
      return run({
        ...protectedRules,
        context: (await run(protectedRules)).context,
        operationId: randomUUID(),
        goal: 'Ergänze nur das Pflichtfeld Belegdatum im ersten Schritt. Auftrag und Position sowie die Kategorie Gleich beibehalten.',
      });
    };
    for (const result of [
      await addEvidence(['Auftrag']),
      await addEvidence(['Belegdatum'], ['Gleich']),
      await addEvidence(['Fremdfeld']),
      await addEvidence(['Beleg']),
    ])
      expect(result.status).toBe('blocked');
    const augmented = await addEvidence(['Belegdatum']);
    if (augmented.status !== 'preview')
      throw Error('Expected additive evidence');
    const oldSteps = storedRules.definition.steps!;
    expect(augmented.review.definition.steps).toEqual(
      oldSteps.map((step, i) =>
        i === 0
          ? {
              ...step,
              resultRules: {
                ...evidenceRules,
                fields: [...evidenceRules.fields, 'Belegdatum'],
              },
            }
          : step,
      ),
    );
    expect(answer.mock.calls.at(-1)![0].prompt).toContain(
      'additionalFieldsOnly',
    );
    expect(answer).toHaveBeenCalledTimes(criterionCalls + 16);

    // A valid model envelope can still describe a start that is incompatible
    // with an automation. Return a correctable result, never a partial save.
    const incompatible = { ...base, flowId: randomUUID() };
    const previousVersions = await data(session.fetch(flows));
    answer.mockResolvedValueOnce(
      JSON.stringify({ start: 'dialog', name: 'Falscher Start' }),
    );
    const rejected = await run({
      ...incompatible,
      goal,
      operationId: randomUUID(),
      context: (await run(incompatible)).context,
    });
    expect(rejected).toMatchObject({
      status: 'blocked',
      reason: expect.stringContaining('Ablaufart'),
    });
    expect(await data(session.fetch(flows))).toEqual(previousVersions);

    // A fresh dialogue must select an authorized agent before making one
    // planning request. Reopening its saved revision is read-only.
    const chat = {
      ...base,
      flowId: randomUUID(),
      definition: { ...base.definition, kind: 'chat', start: 'dialog' },
    };
    const chatGoal =
      'Welche Papierrollen fehlen mir noch für die nächste Druckschicht?';
    const chatCommand = {
      ...chat,
      goal: chatGoal,
      operationId: randomUUID(),
      context: (await run(chat)).context,
    };
    const count = answer.mock.calls.length;
    const pick = await run(chatCommand);
    if (pick.status !== 'question') throw Error('Missing chat agent choice');
    expect(answer).toHaveBeenCalledTimes(count);
    const optionId = 'agent:abc100000002';
    expect(pick.question.choices.map((o) => o.id)).toContain(optionId);
    answer.mockImplementationOnce(async (call: ModelCall) => {
      expect(call.prompt).toContain(chatGoal);
      return JSON.stringify({
        name: 'Papier für die nächste Schicht',
        instructions: 'Ermittle die offenen Rollen je Position.',
        append: [
          {
            type: 'Agent',
            instruction: 'Lies die bestätigten Mengen je Rolle.',
          },
          {
            type: 'Zielaktion',
            instruction: 'Zeige offene Rollen im Gespräch.',
          },
        ],
      });
    });
    const planned = await run({
      ...chatCommand,
      answer: { questionId: pick.question.id, optionId },
    });
    if (planned.status !== 'preview')
      throw Error('Missing chat preview ' + planned.status);
    expect(planned.review.preview.ok).toBe(true);
    const storedChat = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...chat,
          changes: planned.changes,
          proof: planned.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(storedChat.active).not.toBe(true);
    expect(storedChat.definition).toMatchObject({
      kind: 'chat',
      start: 'dialog',
      steps: [
        { type: 'Agent', agentSlot: 'abc100000002', action: 'Lesen' },
        { type: 'Zielaktion' },
      ],
    });
    const reopenedChat = flowVersion
      .array()
      .parse(await data(session.fetch(flows)))
      .find((f) => f.flowId === chat.flowId);
    expect(reopenedChat?.definition).toEqual(storedChat.definition);
    expect(answer).toHaveBeenCalledTimes(count + 1);
    const multi = { ...workflow, flowId: randomUUID() };
    const design = {
      ...multi,
      context: (await run(multi)).context,
      goal,
      operationId: randomUUID(),
    };
    const firstReader = await run(design);
    if (firstReader.status !== 'question') throw Error('Missing first reader');
    const beforeReaders = answer.mock.calls.length;
    const matchPlan = {
      count: 'Zähle Akten je Kennung.',
      none: 'Welche Akte fehlt?',
      one: 'Vergleiche die Version.',
      many: 'Welche Nummer ist gemeint?',
      result: 'Zeige die Prüfung.',
    };
    answer.mockResolvedValueOnce(
      JSON.stringify({ name: 'Aktenzuordnung', matchPlan }),
    );
    const secondReader = await run({
      ...design,
      answer: {
        questionId: firstReader.question.id,
        optionId: 'agent:abc100000001',
      },
    });
    if (secondReader.status !== 'question')
      throw Error('Missing second reader: ' + secondReader.status);
    expect(secondReader.question).toMatchObject({
      local: true,
      text: expect.stringContaining('Schritt 4'),
      reason: expect.stringContaining('Prüfer 1'),
    });
    expect(secondReader.question.text).toContain(matchPlan.one);
    const selectReader = (optionId: string) => ({
      ...design,
      answer: { questionId: secondReader.question.id, optionId },
    });
    expect(
      (await post(develop, selectReader('agent:abc100000999'))).status,
    ).toBe(403);
    const same = await run(selectReader('agent:abc100000001'));
    const split = await run(selectReader('agent:abc100000002'));
    if (same.status !== 'preview' || split.status !== 'preview')
      throw Error('Missing match-plan preview');
    expect(same.review.definition.steps![3].agentSlot).toBe('abc100000001');
    expect(split.review.definition.steps!.map((s) => s.id)).toEqual(
      same.review.definition.steps!.map((s) => s.id),
    );
    expect(split.review.proof).toBeTruthy();
    expect(split.review.proof).not.toEqual(same.review.proof);
    const savedSplit = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...multi,
          changes: split.changes,
          proof: split.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(savedSplit.active).not.toBe(true);
    const splitSteps = savedSplit.definition.steps!;
    expect(
      splitSteps.filter((s) => s.type === 'Agent').map((s) => s.agentSlot),
    ).toEqual(['abc100000001', 'abc100000002']);
    expect(splitSteps[1].routes?.yes).toBe(splitSteps[3].id);
    expect(
      flowVersion
        .array()
        .parse(await data(session.fetch(flows)))
        .find((f) => f.flowId === multi.flowId)?.definition,
    ).toEqual(savedSplit.definition);
    expect(
      (await post(develop, selectReader('agent:abc100000001'))).status,
    ).toBe(409);
    expect(answer).toHaveBeenCalledTimes(beforeReaders + 1);

    // Keep an existing manually bound reader when inserting a new reader.
    const manual = {
      ...chat,
      expectedRevision: storedChat.revision,
      definition: storedChat.definition,
    };
    const extraReader = {
      ...manual,
      context: (await run(manual)).context,
      goal,
      operationId: randomUUID(),
    };
    answer.mockResolvedValueOnce(
      JSON.stringify({
        append: [
          { type: 'Agent', instruction: 'Vergleiche anschließend die Maße.' },
        ],
      }),
    );
    const extension = await run(extraReader);
    if (extension.status !== 'question')
      throw Error('Missing assignment for new reader ' + extension.status);
    expect(extension.question.text).toContain('Schritt 2');
    const extendAnswer = {
      ...extraReader,
      answer: {
        questionId: extension.question.id,
        optionId: 'agent:abc100000001',
      },
    };
    const extended = await run(extendAnswer);
    if (extended.status !== 'preview') throw Error('Missing extended workflow');
    expect(extended.review.definition.steps![0]).toEqual(
      storedChat.definition.steps![0],
    );
    expect(extended.review.definition.steps![1].agentSlot).toBe('abc100000001');
    expect(extended.review.proof).toBeTruthy();
    expect(answer).toHaveBeenCalledTimes(beforeReaders + 2);
    const withdrawn = 'abc100000003';
    const chooseThird = {
      ...extendAnswer,
      answer: { ...extendAnswer.answer, optionId: 'agent:' + withdrawn },
    };
    const beforeArchive = await run(chooseThird);
    if (beforeArchive.status !== 'preview' || !beforeArchive.review.proof)
      throw Error('Missing third reader preview');
    expect(beforeArchive.review.definition.steps![1].agentSlot).toBe(withdrawn);
    const snapshots: { slot: string; stamp: string }[] = await data(
      session.fetch(agents + '?profileId=' + profileId),
    );
    await data(
      post(agents, {
        action: 'archive',
        profileId,
        slot: withdrawn,
        expectedUserId: personId,
        expected: snapshots.find((a) => a.slot === withdrawn)!.stamp,
      }),
    );
    expect((await post(develop, chooseThird)).status).toBe(409);
    expect(
      (
        await post(flows + '/proposal/save', {
          ...manual,
          changes: beforeArchive.changes,
          proof: beforeArchive.review.proof,
          confirm: true,
        })
      ).status,
    ).toBe(409);
    expect(
      (await run(manual)).options
        .filter((o) => o.type === 'agent')
        .map((o) => o.id)
        .sort(),
    ).toEqual(['agent:abc100000001', 'agent:abc100000002']);
    expect(answer).toHaveBeenCalledTimes(beforeReaders + 2);
    // T06/T07: All field options are authorized, but a date cannot be
    // transferred into either of the two text columns.
    const tableId = randomUUID();
    const field = (name: string, write = false, type = 'Text') => ({
      id: randomUUID(),
      name,
      type,
      read: true,
      write,
    });
    const packField = field('Packstück');
    const next = field('Begleitschein');
    const date = field('Erfasst am', false, 'Datum');
    const received = field('Eingang am', true, 'Datum');
    const options = (visible: string[]) => ({
      visible,
      fieldEN: '',
      choices: '',
      mandatory: false,
      initial: '',
      relation: '',
      legacy: false,
      currency: '',
      recordValue: '',
    });
    const left = {
      ...field('Kontrollliste', true),
      options: options(['Leitung']),
    };
    const hidden = {
      ...field('Gesperrtes Ziel', true),
      options: options(['Vertrieb']),
    };
    const childId = randomUUID();
    const childField = field('Aktenvermerk', true);
    const childRef = 'profile:' + childId + ':' + childField.id;
    const right = field('Rücklauf', true);
    const ref = (f: typeof packField) => 'profile:' + tableId + ':' + f.id;
    const db = app.database.query();
    const profile = await db
      .selectFrom('officeProfileData')
      .selectAll()
      .where('profileId', '=', profileId)
      .where('ownerId', '=', personId)
      .executeTakeFirstOrThrow();
    await db
      .updateTable('officeProfileData')
      .set({
        revision: Number(profile.revision) + 1,
        model: JSON.stringify({
          ...JSON.parse(String(profile.model)),
          tables: [
            {
              id: tableId,
              name: 'Leergut',
              kind: 'Tabelle',
              fields: [packField, next, date, left, right, received, hidden],
            },
            {
              id: childId,
              name: 'Aktenablage',
              kind: 'Tabelle',
              parent: tableId,
              remote: left.id,
              fields: [childField],
            },
          ],
        }),
      })
      .where('profileId', '=', profileId)
      .where('ownerId', '=', personId)
      .execute();
    const draft = {
      ...base,
      flowId: randomUUID(),
      definition: {
        ...base.definition,
        sourceSettings: {
          ...sourceDefaults,
          origin: 'Tabelle',
          readTables: ['profile:' + tableId],
        },
      },
    };
    const request = {
      ...draft,
      context: (await run(draft)).context,
      goal: 'Kennzeichne beim Leergutrücklauf die Behälter anhand eines Belegs.',
    };
    const newField = { ...request, operationId: randomUUID() };
    const beforeHint = await data(session.fetch(flows));
    answer.mockResolvedValueOnce(
      JSON.stringify({ suggestedResource: 'field' }),
    );
    const hint = await run({ ...newField, operationId: randomUUID() });
    expect(hint).toMatchObject({
      status: 'blocked',
      suggestedResource: 'field',
      available: { field: true },
    });
    expect(hint.preparation).toBeUndefined();
    answer.mockResolvedValueOnce(
      JSON.stringify({ suggestedResource: 'agent' }),
    );
    const unavailable = await run({ ...newField, operationId: randomUUID() });
    expect(unavailable).toMatchObject({
      status: 'blocked',
      available: { agent: false },
    });
    expect(unavailable).not.toHaveProperty('suggestedResource');
    answer.mockResolvedValueOnce(
      JSON.stringify({
        suggestedResource: 'field',
        name: 'Ungeprüfte Änderung',
      }),
    );
    const mixed = await run({ ...newField, operationId: randomUUID() });
    expect(mixed.status).toBe('blocked');
    expect(mixed).not.toHaveProperty('suggestedResource');
    expect(await data(session.fetch(flows))).toEqual(beforeHint);
    const beforeClarification = answer.mock.calls.length;
    const criterionRequest = { clarify: 'matching', subject: 'Behälter' };
    answer.mockResolvedValueOnce(JSON.stringify(criterionRequest));
    const clarify = await run({ ...newField, operationId: randomUUID() });
    expect(clarify).toMatchObject({
      status: 'blocked',
      reason: expect.stringMatching(/Behälter.*Merkmalen/),
    });
    expect(clarify).not.toHaveProperty('changes');
    for (const invalid of [
      { ...criterionRequest, name: 'Änderung' },
      { ...criterionRequest, subject: 'Fremder Text' },
      { ...criterionRequest, clarify: 'unknown' },
    ]) {
      answer.mockResolvedValueOnce(JSON.stringify(invalid));
      expect(
        await run({ ...newField, operationId: randomUUID() }),
      ).toMatchObject({
        status: 'blocked',
        reason: expect.stringContaining('Änderungsformat'),
      });
    }
    expect(await data(session.fetch(flows))).toEqual(beforeHint);
    expect(answer).toHaveBeenCalledTimes(beforeClarification + 4);
    answer.mockResolvedValueOnce(
      JSON.stringify({ name: 'Verfrühter Entwurf' }),
    );
    const guarded = await run({
      ...newField,
      operationId: randomUUID(),
      goal: 'Frage mich vor der Planung nach der Grenze.',
    });
    expect(guarded).toMatchObject({
      status: 'blocked',
      reason: expect.stringContaining('vor der Planung'),
    });
    expect(guarded).not.toHaveProperty('changes');
    expect(answer.mock.calls.at(-1)![0].prompt).not.toContain('selectedTables');
    if (clarify.status !== 'blocked' || !clarify.clarification)
      throw Error('Missing clarification');
    const resolution = {
      ...clarify.clarification,
      text: 'Nur identische Seriennummern.',
    };
    const answered = { ...newField, resolution, operationId: randomUUID() };
    expect(
      (await post(develop, { ...answered, goal: 'Anderer Auftrag' })).status,
    ).toBe(409);
    expect(
      (
        await post(develop, {
          ...answered,
          resolution: { ...resolution, kind: 'threshold' },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post(develop, {
          ...answered,
          resolution: { ...resolution, text: ' ' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(develop, {
          ...answered,
          prepare: { action: 'ask', kind: 'field' },
        })
      ).status,
    ).toBe(400);
    answer.mockResolvedValueOnce(JSON.stringify({ name: 'Kennung prüfen' }));
    expect((await run(answered)).status).toBe('preview');
    expect(answer.mock.calls.at(-1)![0].prompt).toContain(newField.goal);
    expect(answer.mock.calls.at(-1)![0].prompt).toContain(resolution.text);
    expect(await data(session.fetch(flows))).toEqual(beforeHint);
    answer.mockResolvedValueOnce(JSON.stringify({ clarify: 'period' }));
    const period = await run({ ...answered, operationId: randomUUID() });
    const previous = [{ criterion: resolution.kind, answer: resolution.text }];
    expect(period).toMatchObject({
      status: 'blocked',
      clarification: { kind: 'period', previous },
    });
    if (period.status !== 'blocked' || !period.clarification)
      throw Error('Missing second criterion');
    const nextResolution = {
      ...period.clarification,
      text: '30 Tage ab Wareneingang.',
    };
    const nextTurn = {
      ...newField,
      operationId: randomUUID(),
      resolution: nextResolution,
    };
    const beforeChanged = answer.mock.calls.length;
    for (const altered of [
      undefined,
      [{ criterion: 'matching', answer: 'Neue Kennung' }],
    ]) {
      expect(
        (
          await post(develop, {
            ...nextTurn,
            resolution: { ...nextResolution, previous: altered },
          })
        ).status,
      ).toBe(409);
    }
    expect(answer).toHaveBeenCalledTimes(beforeChanged);
    answer.mockResolvedValueOnce(JSON.stringify({ clarify: 'matching' }));
    const repeated = await run(nextTurn);
    expect(repeated.status).toBe('blocked');
    expect(repeated).not.toHaveProperty('clarification');
    answer.mockResolvedValueOnce(
      JSON.stringify({ name: 'Kennung und Zeitraum prüfen' }),
    );
    expect((await run({ ...nextTurn, operationId: randomUUID() })).status).toBe(
      'preview',
    );
    for (const value of [newField.goal, resolution.text, nextResolution.text])
      expect(answer.mock.calls.at(-1)![0].prompt).toContain(value);
    expect(await data(session.fetch(flows))).toEqual(beforeHint);
    const fieldCount = answer.mock.calls.length;
    const askField = (
      await run({ ...newField, prepare: { action: 'ask', kind: 'field' } })
    ).preparation;
    if (askField?.phase !== 'question') throw Error('Missing field question');
    expect(askField.targets).toEqual([
      { id: 'profile:' + tableId, label: 'Leergut' },
      { id: 'profile:' + childId, label: 'Aktenablage' },
    ]);
    const fieldChanges = {
      kind: 'field',
      name: 'Wiedervorlage',
      criteria: 'Ankunftstag laut Lieferschein',
      type: 'Datum',
      table: askField.targets[0].id,
    };
    const previewField = {
      action: 'preview',
      questionId: askField.questionId,
      changes: fieldChanges,
    };
    const askToPrepare = (changes: object) =>
      post(develop, { ...newField, prepare: { ...previewField, changes } });
    expect(
      (await askToPrepare({ ...fieldChanges, table: 'crm:crmCompanies' }))
        .status,
    ).toBe(403);
    expect(
      (await askToPrepare({ ...fieldChanges, name: 'PACKSTÜCK' })).status,
    ).toBe(409);
    expect((await askToPrepare({ ...fieldChanges, write: true })).status).toBe(
      400,
    );
    const complex = async (settings: object) => {
      const result = (
        await run({
          ...newField,
          prepare: {
            ...previewField,
            changes: { ...fieldChanges, ...settings },
          },
        })
      ).preparation;
      if (result?.phase !== 'preview' || result.draft.kind !== 'field')
        throw Error('Missing complex field');
      return result.draft.field.options;
    };
    const selection = async (labels: string[]) =>
      (await complex({ type: 'Mehrfachauswahl', labels }))?.selection?.items;
    const items = await selection(['Bereit', 'Prüfen']);
    expect(items?.map((item) => item.label)).toEqual(['Bereit', 'Prüfen']);
    expect(new Set(items?.map((item) => item.id)).size).toBe(2);
    expect(await selection(['Prüfen', 'Bereit'])).toEqual(
      items?.slice().reverse(),
    );
    expect(
      await complex({ type: 'Beziehung', relation: fieldChanges.table }),
    ).toMatchObject({ relation: 'Leergut', relationTableId: tableId });
    expect(await complex({ type: 'Währung', currency: 'eur' })).toMatchObject({
      currency: 'EUR',
    });
    const measure = { version: 1, original: 'kg', display: 't', precision: 3 };
    expect(await complex({ type: 'Dezimalzahl', measure })).toMatchObject({
      measure,
    });
    for (const invalid of [
      { type: 'Auswahlliste', labels: ['Bereit', 'bereit'] },
      { labels: ['Falsch'] },
      { type: 'Währung' },
      { type: 'Ganzzahl', measure: { ...measure, display: 'm' } },
    ])
      expect((await askToPrepare({ ...fieldChanges, ...invalid })).status).toBe(
        400,
      );
    expect(
      (
        await askToPrepare({
          ...fieldChanges,
          type: 'Beziehung',
          relation: 'crm:crmCompanies',
        })
      ).status,
    ).toBe(403);
    const checkedField = (await run({ ...newField, prepare: previewField }))
      .preparation;
    if (checkedField?.phase !== 'preview') throw Error('Missing field preview');
    const confirmField = {
      ...previewField,
      action: 'accept',
      proof: checkedField.proof,
      confirm: true,
    };
    expect(
      (await run({ ...newField, prepare: confirmField })).preparation,
    ).toMatchObject({
      active: false,
      phase: 'accepted',
      draft: {
        kind: 'field',
        field: {
          name: 'Wiedervorlage',
          type: 'Datum',
          read: true,
          write: false,
        },
      },
    });
    expect(
      (
        await run({
          ...newField,
          prepare: {
            kind: 'field',
            action: 'later',
            questionId: askField.questionId,
          },
        })
      ).preparation,
    ).toEqual({ phase: 'deferred' });
    expect((await run(draft)).context).toBe(request.context);
    const openField = { action: 'open', kind: 'field', revision: 1 };
    expect(
      (
        await run({
          ...newField,
          operationId: randomUUID(),
          prepare: openField,
        })
      ).preparation,
    ).toMatchObject({
      phase: 'accepted',
      active: false,
      draft: checkedField.draft,
    });
    expect(
      await db
        .selectFrom('officeEditorLedger')
        .select('kind')
        .where('kind', '=', 'inactive-resource')
        .execute(),
    ).toHaveLength(2);
    expect(answer).toHaveBeenCalledTimes(fieldCount);
    const source = {
      kind: 'source',
      optionIds: [packField, date, next].map(ref),
    };
    const target = { kind: 'target', optionIds: [left, right].map(ref) };
    const askFields = async (decisions: object[]) => {
      answer.mockResolvedValueOnce(
        JSON.stringify({
          name: 'Behälter abgleichen',
          instructions: 'Vergleiche die Kennzeichen.',
          decisions,
        }),
      );
      return run({ ...request, operationId: randomUUID() });
    };
    const reply = (questionId: string, optionId: string) => ({
      ...request,
      operationId: randomUUID(),
      answer: { questionId, optionId },
    });
    const question = (
      result: Awaited<ReturnType<typeof run>>,
      ids: string[],
    ) => {
      if (result.status !== 'question')
        throw Error(
          JSON.stringify({
            status: result.status,
            reason: result.status === 'blocked' && result.reason,
          }),
        );
      expect(result.question.choices.map((c) => c.id)).toEqual([
        ...ids,
        'later',
      ]);
      return result.question.id;
    };
    const folders = await askFields([
      {
        kind: 'target',
        optionIds: [ref(right), childRef, ref(hidden)],
        fixedId: ref(packField),
        recommendedId: ref(right),
      },
    ]);
    const folderQuestion = question(folders, [ref(right), childRef]);
    if (folders.status !== 'question') throw Error('Missing target roles');
    expect(folders.question.choices[0].consequence).toContain(
      'Profilfilter für Eigentümer, Team, Leser.',
    );
    expect(folders.question.choices[1].consequence).toContain(
      'Profilfilter für Eigentümer.',
    );
    expect(folders.question.reason).toContain(
      'tatsächlich mitlesen kann, ist unbekannt',
    );
    expect(folders.question.recommendation).toContain(
      'Aktenablage.Aktenvermerk',
    );
    expect(JSON.stringify(folders)).not.toContain('Gesperrtes Ziel');
    expect(
      (await post(develop, reply(folderQuestion, ref(hidden)))).status,
    ).toBe(403);
    expect(await run(reply(folderQuestion, childRef))).toMatchObject({
      status: 'preview',
      changes: { mapping: [{ sourceId: ref(packField), targetId: childRef }] },
    });
    expect(await run(reply(folderQuestion, 'later'))).toMatchObject({
      status: 'deferred',
    });
    expect((await post(develop, reply(folderQuestion, childRef))).status).toBe(
      409,
    );
    const allTargets = [...target.optionIds, ref(received)];
    const reverse = question(
      await askFields([{ ...target, optionIds: allTargets }, source]),
      allTargets,
    );
    // Only one source can supply a date. Skip the redundant question.
    expect(await run(reply(reverse, ref(received)))).toMatchObject({
      status: 'preview',
      changes: { mapping: [{ sourceId: ref(date), targetId: ref(received) }] },
    });
    const validSources = [packField, next].map(ref);
    const reverseSource = question(
      await run(reply(reverse, ref(right))),
      validSources,
    );
    expect((await post(develop, reply(reverseSource, ref(date)))).status).toBe(
      403,
    );
    expect(await run(reply(reverseSource, ref(next)))).toMatchObject({
      status: 'preview',
      changes: { mapping: [{ sourceId: ref(next), targetId: ref(right) }] },
    });
    const output = question(
      await askFields([
        { ...source, fixedId: ref(left) },
        { kind: 'goal', optionIds: ['O1', 'O2'] },
      ]),
      validSources,
    );
    const resultId = question(await run(reply(output, ref(packField))), [
      'O1',
      'O2',
    ]);
    expect(await run(reply(resultId, 'O1'))).toMatchObject({
      status: 'preview',
      changes: {
        goals: ['O1', 'O2'],
        mapping: [{ sourceId: ref(packField), targetId: ref(left) }],
      },
    });
    // 30 raw tuples, 18 compatible. The review cap applies after filtering.
    const allSources = [...source.optionIds, ref(left), ref(right)];
    const from = question(
      await askFields([
        { ...source, optionIds: allSources },
        { ...target, optionIds: allTargets },
        { kind: 'goal', optionIds: ['O1', 'O2'] },
      ]),
      allSources,
    );
    question(await run(reply(from, ref(left))), target.optionIds);
    const obsolete = question(
      await run(reply(from, ref(packField))),
      target.optionIds,
    );
    const to = question(await run(reply(from, ref(next))), target.optionIds);
    expect((await post(develop, reply(obsolete, ref(left)))).status).toBe(409);
    const channel = question(await run(reply(to, ref(right))), ['O1', 'O2']);
    const checked = await run(reply(channel, 'O1'));
    if (checked.status !== 'preview') throw Error('Missing reviewed pair');
    expect(checked.review.proof).toBeTruthy();
    expect(checked.review.preview.ok).toBe(true);
    const stored = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...draft,
          changes: checked.changes,
          proof: checked.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(stored.active).not.toBe(true);
    expect(stored.definition.mapping).toMatchObject([
      { sourceBinding: { field: next.id }, binding: { field: right.id } },
    ]);
    const reopened = flowVersion
      .array()
      .parse(await data(session.fetch(flows)))
      .find((f) => f.flowId === draft.flowId);
    expect(reopened?.definition).toEqual(stored.definition);
    expect((await post(develop, reply(to, ref(left)))).status).toBe(409);
    const reopen = {
      ...draft,
      expectedRevision: stored.revision,
      definition: stored.definition,
    };
    const reopenContext = (await run(reopen)).context;
    expect(
      (
        await post(develop, {
          ...newField,
          ...reopen,
          context: reopenContext,
          prepare: openField,
        })
      ).status,
    ).toBe(409);
    const newBase = { ...base, flowId: randomUUID() };
    const other = {
      ...newBase,
      context: (await run(newBase)).context,
      goal,
      operationId: randomUUID(),
    };
    answer.mockResolvedValueOnce(JSON.stringify(plan));
    const open = await run(other);
    if (open.status !== 'question') throw Error('Expected pending answer');
    const pendingAnswer = {
      ...other,
      answer: { questionId: open.question.id, optionId: 'O1' },
    };
    expect((await run(pendingAnswer)).status).toBe('preview');
    await app.database
      .query()
      .updateTable('crmSettings')
      .set({ value: JSON.stringify({ ...grant, enabled: false }) })
      .where('id', '=', modelAuthorizationId(identity, 'developer-plan'))
      .execute();
    expect((await post(develop, pendingAnswer)).status).toBe(409);
    expect(
      (await post(develop, { ...newField, prepare: openField })).status,
    ).toBe(409);
    await container
      .resolve(userPreferencesServiceToken)
      .set(personId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': '',
      });
    expect(
      (await post(develop, { ...newField, prepare: confirmField })).status,
    ).toBe(409);
    expect(
      (
        await post(develop, {
          ...newAgent,
          context: (await run(emptyChat)).context,
          prepare: { kind: 'agent', action: 'ask' },
        })
      ).status,
    ).toBe(403);
    const readOnly = { ...newAgent, context: (await run(emptyChat)).context };
    expect(
      (await post(develop, { ...readOnly, prepare: reopenAgent })).status,
    ).toBe(403);
    expect(
      (await post(develop, { ...readOnly, prepare: openField })).status,
    ).toBe(403);
    expect(
      await db
        .selectFrom('officeEditorLedger')
        .select('kind')
        .where('kind', '=', 'inactive-resource')
        .execute(),
    ).toHaveLength(2);
    expect((await post(develop, valid)).status).toBe(409);
    expect((await post(develop, tableDecision)).status).toBe(409);
    expect(
      (
        await post(develop, {
          ...request,
          ...reopen,
          context: reopenContext,
          operationId: randomUUID(),
        })
      ).status,
    ).toBe(409);
    expect((await post(develop, extendAnswer)).status).toBe(409);
    expect(answer).toHaveBeenCalledTimes(64);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 120000);

it('prepares an inactive formula with authorized original field IDs', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) => mutate(session, path, value);
    const profileName = 'Synthetische Mengenprüfung';
    const { profileId } = await data(
      post('/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const tableId = randomUUID();
    const childId = randomUUID();
    const target = 'profile:' + tableId;
    const field = (
      name: string,
      visible: string[],
      initial = '',
      recordValue = '',
    ) => ({
      id: randomUUID(),
      name,
      type: 'Ganzzahl',
      read: true,
      write: false,
      options: {
        visible,
        initial,
        recordValue,
        fieldEN: '',
        choices: '',
        mandatory: false,
        relation: '',
        legacy: false,
        currency: '',
      },
    });
    const storedCount = '637492';
    const cartons = field('Kartonanzahl', ['Leitung'], '72614', storedCount);
    const pallets = field('Palettenanzahl', ['Leitung']);
    const moneyField = field('Lokaler Betrag', ['Leitung'], '', '8376,105');
    moneyField.type = 'Währung';
    moneyField.options.currency = 'EUR';
    const hiddenCount = field('Gesperrte Menge', ['Vertrieb']);
    const childCount = field('Aktenanzahl', ['Leitung']);
    const profilePath = '/systemSettings/officeProfile';
    const { revision, model } = await data(
      session.fetch(profilePath + '?profileId=' + profileId),
    );
    await data(
      post(profilePath, {
        profileId,
        revision,
        change: {
          action: 'schema',
          tables: [
            ...model.tables,
            {
              id: tableId,
              name: 'Wareneingänge',
              kind: 'Eigene Tabelle',
              fields: [cartons, pallets, moneyField, hiddenCount],
            },
            {
              id: childId,
              name: 'Aktenablage',
              kind: 'Eigene Tabelle',
              fields: [childCount],
            },
          ],
        },
      }),
    );
    const develop = flows + '/proposal/develop';
    const run = async (value: unknown) =>
      developerResult.parse(await data(post(develop, value)));
    const draft = {
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: {
        profileId,
        profileName,
        name: 'Synthetische Mengenprüfung',
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Zähle Kartons und Paletten pro Wareneingang.',
        sourceSettings: {
          ...sourceDefaults,
          origin: 'Tabelle',
          readTables: [target],
        },
      },
    };
    const newFormula = {
      ...draft,
      context: (await run(draft)).context,
      goal: 'Berechne die Gesamtanzahl der Packstücke.',
      operationId: randomUUID(),
    };
    const beforeHint = await data(session.fetch(flows));
    const db = app.database.query();
    const askFormula = (
      await run({ ...newFormula, prepare: { action: 'ask', kind: 'field' } })
    ).preparation;
    if (askFormula?.phase !== 'question')
      throw Error('Missing formula field question');
    expect(askFormula.choices).toContainEqual({
      id: 'Formel',
      label: 'Formel',
    });
    const formulaTable = askFormula.formulaTables?.find(
      (item) => item.id === target,
    );
    expect(formulaTable?.fields).toEqual(
      expect.arrayContaining(
        [cartons, pallets].map(({ id, name, type }) =>
          expect.objectContaining({ id, name, type, read: true }),
        ),
      ),
    );
    expect(
      formulaTable?.fields.find(({ id }) => id === cartons.id)?.options,
    ).toMatchObject({ initial: '', recordValue: '' });
    expect(formulaTable?.fields.map(({ id }) => id)).not.toContain(
      hiddenCount.id,
    );
    expect(formulaTable?.fields.map(({ id }) => id)).not.toContain(
      childCount.id,
    );
    expect(
      askFormula.formulaTables?.find((item) => item.id === 'profile:' + childId)
        ?.fields,
    ).toContainEqual(
      expect.objectContaining({ id: childCount.id, type: 'Ganzzahl' }),
    );
    expect(JSON.stringify(askFormula)).not.toContain(storedCount);
    expect(
      formulaTable?.fields.find(({ id }) => id === moneyField.id)?.options,
    ).toMatchObject({ currency: 'EUR', initial: '', recordValue: '' });
    expect(JSON.stringify(askFormula)).not.toContain(
      moneyField.options.recordValue,
    );
    const rule = {
      version: 1,
      operator: 'add',
      left: cartons.id,
      right: pallets.id,
      result: 'decimal',
      unit: 'scalar',
      precision: 0,
      rounding: 'halfAwayFromZero',
    } satisfies Formula;
    const formulaChanges = {
      kind: 'field',
      table: target,
      name: 'Gesamtanzahl',
      type: 'Formel',
      criteria: 'Kartons und Paletten pro Wareneingang addieren',
    };
    const formulaPreview = {
      action: 'preview',
      questionId: askFormula.questionId,
      changes: { ...formulaChanges, formula: rule },
    };
    const proposeFormula = (changes: object) =>
      post(develop, {
        ...newFormula,
        prepare: { ...formulaPreview, changes },
      });
    expect((await proposeFormula(formulaChanges)).status).toBe(400);
    const moneyRule: Formula = {
      ...rule,
      operator: 'multiply',
      left: moneyField.id,
      unit: 'EUR',
      precision: 2,
    };
    expect(
      (
        await run({
          ...newFormula,
          prepare: {
            ...formulaPreview,
            changes: { ...formulaChanges, formula: moneyRule },
          },
        })
      ).preparation,
    ).toMatchObject({
      phase: 'preview',
      active: false,
      draft: { field: { options: { formula: moneyRule } } },
    });
    expect(
      (
        await proposeFormula({
          ...formulaChanges,
          formula: { ...moneyRule, unit: 'USD' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await proposeFormula({
          ...formulaChanges,
          formula: { ...rule, unit: 'kg' },
        })
      ).status,
    ).toBe(400);
    for (const invalidOperand of [
      randomUUID(),
      hiddenCount.id,
      childCount.id,
      'crm:companies.annualRevenue',
    ]) {
      const refused = await proposeFormula({
        ...formulaChanges,
        formula: { ...rule, right: invalidOperand },
      });
      expect(refused.status).toBe(403);
    }
    const storedProfile = () =>
      db
        .selectFrom('officeProfileData')
        .select(['model', 'revision'])
        .where('profileId', '=', profileId)
        .where('ownerId', '=', session.user.id)
        .executeTakeFirstOrThrow();
    const beforeFormula = await storedProfile();
    const checkedFormula = (
      await run({ ...newFormula, prepare: formulaPreview })
    ).preparation;
    if (checkedFormula?.phase !== 'preview')
      throw Error('Missing formula preview');
    expect(checkedFormula).toMatchObject({
      active: false,
      draft: {
        kind: 'field',
        table: { id: target },
        field: {
          name: formulaChanges.name,
          type: 'Formel',
          read: true,
          write: false,
          options: { formula: rule },
        },
      },
    });
    expect(JSON.stringify(checkedFormula)).not.toContain(storedCount);
    const acceptedFormula = (
      await run({
        ...newFormula,
        prepare: {
          ...formulaPreview,
          action: 'accept',
          proof: checkedFormula.proof,
          confirm: true,
        },
      })
    ).preparation;
    if (acceptedFormula?.phase !== 'accepted' || !acceptedFormula.receipt)
      throw Error('Missing accepted formula receipt');
    expect(acceptedFormula).toMatchObject({
      active: false,
      draft: checkedFormula.draft,
    });
    expect(
      (
        await run({
          ...newFormula,
          operationId: randomUUID(),
          prepare: {
            action: 'open',
            kind: 'field',
            revision: acceptedFormula.receipt.revision,
          },
        })
      ).preparation,
    ).toEqual(acceptedFormula);

    const preferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const profileActions = 'Tabelle lesen, Tabelle ändern, Anhänge';
    const grantPrices = (allowed: boolean) =>
      preferences.set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': allowed
          ? profileActions + ', Preis'
          : profileActions,
      });
    const nativeQuestion = async () => {
      const request = {
        ...newFormula,
        context: (await run(draft)).context,
        operationId: randomUUID(),
      };
      const question = (
        await run({ ...request, prepare: { action: 'ask', kind: 'field' } })
      ).preparation;
      if (question?.phase !== 'question')
        throw Error('Missing native formula question');
      const table = question.formulaTables?.find(({ id }) => id === target);
      if (!table) throw Error('Missing formula table');
      return { request, questionId: question.questionId, table };
    };
    await grantPrices(true);
    expect((await nativeQuestion()).table.native).toBeUndefined();

    const mandateId = randomUUID().replaceAll('-', '').repeat(2);
    await db
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        slug: 'developer-formula-' + profileId,
        ownerId: session.user.id,
        label: 'Synthetische Betragsprüfung',
        programIndustries: '[]',
      })
      .execute();
    await db
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        ownerId: session.user.id,
        scope: mandateId,
        revision: 1,
        config: JSON.stringify({
          id: profileId,
          scope: mandateId,
          draft: false,
        }),
      })
      .execute();
    await grantPrices(false);
    expect((await nativeQuestion()).table.native).toBeUndefined();

    await grantPrices(true);
    const licensed = await nativeQuestion();
    const companyRevenue = 'crm:companies.annualRevenue';
    const opportunityAmount = 'crm:opportunities.amount';
    expect(licensed.table.native).toEqual([companyRevenue, opportunityAmount]);
    const money = {
      ...rule,
      operator: 'multiply',
      left: companyRevenue,
      right: cartons.id,
      unit: 'EUR',
      precision: 2,
    } satisfies Formula;
    const nativePreview = (
      scope: Awaited<ReturnType<typeof nativeQuestion>>,
      formula: Formula = money,
    ) => ({
      ...scope.request,
      prepare: {
        ...formulaPreview,
        questionId: scope.questionId,
        changes: { ...formulaChanges, name: 'Umsatzsumme', formula },
      },
    });
    expect(
      (
        await post(
          develop,
          nativePreview(licensed, {
            ...money,
            operator: 'add',
            right: opportunityAmount,
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await post(
          develop,
          nativePreview(licensed, { ...money, unit: 'scalar' }),
        )
      ).status,
    ).toBe(400);

    const nativeInput = nativePreview(licensed);
    const checkedNative = (await run(nativeInput)).preparation;
    if (checkedNative?.phase !== 'preview')
      throw Error('Missing native formula preview');
    expect(checkedNative).toMatchObject({
      active: false,
      draft: {
        kind: 'field',
        table: { id: target },
        field: {
          type: 'Formel',
          read: true,
          write: false,
          options: { formula: money },
        },
      },
    });
    const header = {
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
      Origin: origin,
    };
    const acceptNative = () =>
      session.fetch(develop, {
        method: 'POST',
        headers: header,
        body: JSON.stringify({
          ...nativeInput,
          prepare: {
            ...nativeInput.prepare,
            action: 'accept',
            proof: checkedNative.proof,
            confirm: true,
          },
        }),
      });
    const acceptedNative = developerResult.parse(
      await data(acceptNative()),
    ).preparation;
    if (acceptedNative?.phase !== 'accepted' || !acceptedNative.receipt)
      throw Error('Missing accepted native formula receipt');
    expect(acceptedNative).toMatchObject({
      active: false,
      draft: checkedNative.draft,
    });
    const openNative = {
      action: 'open',
      kind: 'field',
      revision: acceptedNative.receipt.revision,
    };
    expect(
      (await run({ ...licensed.request, prepare: openNative })).preparation,
    ).toEqual(acceptedNative);
    expect(
      developerResult.parse(await data(acceptNative())).preparation,
    ).toEqual(acceptedNative);

    await grantPrices(false);
    const revoked = await nativeQuestion();
    expect(revoked.table.native).toBeUndefined();
    expect((await post(develop, nativePreview(revoked))).status).toBe(403);
    expect((await acceptNative()).status).toBe(409);
    expect(
      (await post(develop, { ...revoked.request, prepare: openNative })).status,
    ).toBe(409);
    expect(await storedProfile()).toEqual(beforeFormula);
    expect(await data(session.fetch(flows))).toEqual(beforeHint);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    offline.mockRestore();
    await app.close();
  }
}, 60_000);

it('reopens a renamed profile and withdraws formula bindings when a transitive price grant is revoked', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) => mutate(session, path, value);
    const directory = '/systemSettings/officeDirectory';
    const name = 'Synthetische Prüfung';
    const { profileId } = await data(
      post(directory, {
        action: 'new',
        name,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const profilePath = '/systemSettings/officeProfile?profileId=' + profileId;
    const profile = await data(session.fetch(profilePath));
    const tableId = randomUUID();
    const settings = {
      fieldEN: '',
      choices: '',
      currency: '',
      relation: '',
      mandatory: false,
      initial: '',
      recordValue: '',
      visible: ['Leitung'],
      legacy: false,
    };
    const numberField = (name: string, fieldEN = '') => ({
      id: randomUUID(),
      name,
      type: 'Ganzzahl',
      read: true,
      write: true,
      options: { ...settings, fieldEN, recordValue: fieldEN ? '7' : '2' },
    });
    const quantity = numberField('Menge');
    const price = numberField('Vertraulicher Preis', 'case.minor');
    const formula = (name: string, left: string) => ({
      id: randomUUID(),
      name,
      type: 'Formel',
      read: true,
      write: false,
      options: {
        ...settings,
        formula: {
          version: 1,
          operator: 'add',
          left,
          right: quantity.id,
          result: 'decimal',
          unit: 'scalar',
          precision: 0,
          rounding: 'halfAwayFromZero',
        } satisfies Formula,
      },
    });
    const subtotal = formula('Zwischensumme', price.id);
    const total = formula('Gesamtsumme', subtotal.id);
    const independent = formula('Mengenprüfung', quantity.id);
    const missingRule = {
      ...formula('Altformel', quantity.id),
      options: settings,
    };
    const usesMissingRule = formula('Ergebnis mit Altformel', missingRule.id);
    const unrelated = numberField('Menge in anderer Tabelle');
    const usesUnrelated = formula('Ergebnis mit Fremdwert', unrelated.id);
    const q = app.database.query();
    await q
      .updateTable('officeProfileData')
      .set({
        revision: profile.revision + 1,
        model: JSON.stringify({
          ...profile.model,
          tables: [
            {
              id: tableId,
              name: 'Lieferungen',
              kind: 'Eigene Tabelle',
              fields: [
                quantity,
                price,
                subtotal,
                total,
                independent,
                missingRule,
                usesMissingRule,
                usesUnrelated,
              ],
            },
            {
              id: randomUUID(),
              name: 'Fremdtabelle',
              kind: 'Eigene Tabelle',
              fields: [unrelated],
            },
          ],
        }),
      })
      .where('ownerId', '=', session.user.id)
      .where('profileId', '=', profileId)
      .execute();
    const preferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const grantPrices = (prices: boolean) =>
      preferences.set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil':
          'Tabelle lesen, Tabelle ändern, Anhänge' + (prices ? ', Preis' : ''),
      });
    await grantPrices(true);
    const definition = {
      profileId,
      profileName: name,
      name: 'Mengenkontrolle',
      kind: 'automation',
      start: 'manual',
      event: '',
      goals: ['O1'],
      mapping: [],
      instructions: 'Berechne die Summe.',
      sourceSettings: {
        ...sourceDefaults,
        akView: '9',
        akChat: false,
        origin: 'Tabelle',
        view: 'Auswahl',
        parts: [],
        secondary: false,
        readTables: ['crm:crmCompanies'],
      },
    };
    const withFormula = (fieldId: string) => ({
      ...definition,
      sourceSettings: {
        ...definition.sourceSettings,
        formulaFields: [{ tableId, fieldId }],
      },
    });
    const save = (fieldId: string) => ({
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: withFormula(fieldId),
    });
    const protectedFlow = save(total.id);
    const saved = flowVersion.parse(await data(post(flows, protectedFlow)));
    const develop = flows + '/proposal/develop';
    const base = {
      flowId: saved.flowId,
      expectedRevision: saved.revision,
      definition: saved.definition,
    };
    const catalog = async (input: unknown) =>
      developerResult.parse(await data(post(develop, input)));
    const before = await catalog(base);
    const token = (fieldId: string) => 'profile:' + tableId + ':' + fieldId;
    expect(before.options.map(({ id }) => id)).toEqual(
      expect.arrayContaining([token(price.id), token(total.id)]),
    );

    const preview = (input: typeof protectedFlow | typeof base) =>
      data(post(flows + '/proposal', { ...input, changes: null }));
    for (const field of [missingRule, usesMissingRule, usesUnrelated]) {
      expect(before.options.map(({ id }) => id)).not.toContain(token(field.id));
      expect((await preview(save(field.id))).proof).toBeNull();
    }
    const authorized = await preview(save(total.id));
    expect(authorized.proof).toEqual(expect.any(String));

    const renamed = 'Geänderte Profilbezeichnung';
    await data(
      post(directory, {
        action: 'edit',
        profileId,
        revision: profile.revision + 1,
        name: renamed,
        private: true,
      }),
    );
    const latest = await data(session.fetch(profilePath));
    const reopened = await catalog({
      ...base,
      controlProfileRevision: latest.revision,
    });
    expect(reopened.status).toBe('catalog');
    expect(reopened.context).not.toBe(before.context);
    expect(
      (
        await post(develop, {
          ...base,
          context: before.context,
          goal: 'Zeige die Prüfung.',
          operationId: randomUUID(),
        })
      ).status,
    ).toBe(409);

    // Reconfirm the current profile before simulating a price-only revocation.
    const other = save(total.id);
    other.definition.profileName = renamed;
    const ready = await preview(other);
    expect(ready.proof).toEqual(expect.any(String));
    const history =
      flows +
      '/trial?' +
      new URLSearchParams({
        profileId,
        flowId: saved.flowId,
        revision: String(saved.revision),
      });
    // A profile-only draft does not grant access to mandate-backed history.
    expect((await session.fetch(history)).status).toBe(403);
    const db = app.database.query();
    const mandateId = randomUUID().replaceAll('-', '').repeat(2);
    await db
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        slug: 'developer-formula-' + profileId,
        ownerId: session.user.id,
        label: 'Synthetische Betragsprüfung',
        programIndustries: '[]',
      })
      .execute();
    await db
      .insertInto('officeProfileBindings')
      .values({
        id: profileId,
        ownerId: session.user.id,
        scope: mandateId,
        revision: 1,
        config: JSON.stringify({
          id: profileId,
          scope: mandateId,
          draft: false,
        }),
      })
      .execute();
    expect(await data(session.fetch(history))).toEqual([]);
    await grantPrices(false);
    const revoked = await catalog({
      ...base,
      controlProfileRevision: latest.revision,
    });
    expect(revoked.options.map(({ id }) => id)).toContain(
      token(independent.id),
    );
    for (const field of [price, subtotal, total])
      expect(revoked.options.map(({ id }) => id)).not.toContain(
        token(field.id),
      );
    if (revoked.status !== 'catalog') throw Error('Missing current catalog');
    expect(revoked.control?.saved.limitations).toContain('sourceAccess');
    expect((await preview(base)).proof).toBeNull();
    expect((await session.fetch(history)).status).toBe(403);
    expect(
      (
        await post(flows + '/proposal/save', {
          ...other,
          changes: null,
          proof: ready.proof,
          confirm: true,
        })
      ).status,
    ).toBe(409);
    expect((await post(flows, save(total.id))).status).toBe(409);
    const allowed = await preview(save(independent.id));
    expect(allowed.proof).toEqual(expect.any(String));
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 60_000);
