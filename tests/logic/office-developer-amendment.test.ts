// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { expect, it, vi } from 'vitest';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import {
  flowVersion,
  saveFlow,
} from '../../server/providers/crm/office-flows.js';
import { sourceDefaults } from '../../server/providers/crm/office-flow-defaults.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import {
  agents,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';

register();

async function data(response: Promise<Response>) {
  const result = await response;
  const payload = await result.json();
  expect({ status: result.status, payload }).toMatchObject({ status: 200 });
  return payload.data;
}

it('checks structural amendments, scoped reader changes and start mode transitions on saved drafts', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) => mutate(session, path, value);
    const develop = flows + '/proposal/develop';
    const run = async (value: unknown) =>
      developerResult.parse(await data(post(develop, value)));
    const profileName = 'Planungswerkstatt';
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
    const slots = ['abc100000011', 'abc100000012', 'abc100000013'];
    for (const [index, slot] of slots.entries())
      await data(
        post(agents, {
          action: 'save',
          profileId,
          slot,
          expectedUserId: personId,
          expected: null,
          value: {
            Name: 'Prüfer ' + index,
            Aufgabe: 'Belege prüfen.',
            Anweisung: 'Nur lesen.',
            Modell: 'Lokal',
            Skills: 'Abgleich',
            Aktionen: 'lesen',
          },
        }),
      );
    const modelId = 'local/test';
    const price = {
      version: 'v1',
      modelId,
      input: '1',
      output: '1',
      tools: '0',
    };
    const amount = '900000';
    const grant = {
      enabled: true,
      personId,
      profileId,
      mandateId: 'personal:' + personId,
      price,
      limits: {
        day: amount,
        mandate: amount,
        profile: amount,
        person: amount,
        run: amount,
      },
      maximum: { input: 40000, output: 2000 },
      timeoutMs: 10000,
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
    await write(
      modelAuthorizationId(
        { ...grant, runId: randomUUID(), operationId: randomUUID() },
        'developer-plan',
      ),
      grant,
    );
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
    const answer = vi.fn<(call: ModelCall) => Promise<string>>();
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

    const base = {
      name: 'Beleg prüfen',
      profileId,
      profileName,
      start: 'manual',
      event: '',
      instructions: 'Nur synthetische Belege prüfen.',
      goals: ['O1'],
      mapping: [],
    };
    const step = (type: string, instruction: string, extra: object = {}) => ({
      ...officeStepDefaults(),
      id: randomUUID(),
      type,
      instruction,
      ...extra,
    });
    const reader = step('Agent', 'Prüfe die Vorlage.', {
      agent: 'Prüfer 0',
      action: 'Lesen',
    });
    const result = step('Zielaktion', 'Zeige das Ergebnis.');
    const left = step('Regel', 'Prüfe die Mengen.', {
      routes: { next: result.id },
    });
    const right = step('Rückfrage', 'Welcher Beleg gilt?', {
      routes: { next: result.id },
    });
    const split = step('Entscheidung', 'Wie viele Belege passen?', {
      routes: { yes: left.id, no: right.id, many: right.id },
    });
    type Draft = ReturnType<typeof saveFlow.parse>;
    const initial = (definition: object) =>
      saveFlow.parse({
        flowId: randomUUID(),
        expectedRevision: 0,
        definition: { ...base, ...definition },
      });
    const save = async (
      draft: Draft,
      changes: unknown,
      proof: string | null,
    ) => {
      expect(proof).toMatch(/^[a-f0-9]{64}$/);
      return flowVersion.parse(
        await data(
          post(flows + '/proposal/save', {
            ...draft,
            changes,
            proof,
            confirm: true,
          }),
        ),
      );
    };
    const open = async (draft: Draft) => {
      const saved = flowVersion
        .array()
        .parse(await data(session.fetch(flows)))
        .find((row) => row.flowId === draft.flowId);
      if (!saved) throw Error('Missing saved draft');
      expect(saved.active).toBe(false);
      return {
        ...draft,
        expectedRevision: saved.revision,
        definition: saved.definition,
      };
    };
    const seed = async (draft: Draft, otherChanges?: object) => {
      const readers = draft.definition.steps?.filter(
        (item) => item.type === 'Agent',
      );
      const changes =
        otherChanges ??
        (readers?.length
          ? {
              steps: readers.map(({ id }) => ({
                id,
                changes: { agent: 'agent:' + slots[0] },
              })),
            }
          : null);
      const review = await data(
        post(flows + '/proposal', { ...draft, changes }),
      );
      await save(draft, changes, review.proof);
      return open(draft);
    };
    const command = async (draft: Draft, goal: string) => ({
      ...draft,
      goal,
      operationId: randomUUID(),
      context: (await run(draft)).context,
    });
    const plan = async (draft: Draft, goal: string, changes: object) => {
      answer.mockResolvedValueOnce(JSON.stringify(changes));
      return run(await command(draft, goal));
    };
    const tableId = randomUUID();
    const fields = ['Menge', 'Bericht', 'Kontrollwert'].map((name, index) => ({
      id: randomUUID(),
      name,
      type: 'Text',
      read: true,
      write: index > 0,
    }));
    const tableRef = 'profile:' + tableId;
    const ref = (index: number) => tableRef + ':' + fields[index].id;
    const database = app.database.query();
    const currentProfile = await database
      .selectFrom('officeProfileData')
      .select(['revision', 'model'])
      .where('profileId', '=', profileId)
      .where('ownerId', '=', personId)
      .executeTakeFirstOrThrow();
    await database
      .updateTable('officeProfileData')
      .set({
        revision: Number(currentProfile.revision) + 1,
        model: JSON.stringify({
          ...JSON.parse(String(currentProfile.model)),
          tables: [
            {
              id: tableId,
              name: 'Synthetische Mengen',
              kind: 'Tabelle',
              fields,
            },
          ],
        }),
      })
      .where('profileId', '=', profileId)
      .where('ownerId', '=', personId)
      .execute();

    const workflow = await seed(
      initial({
        kind: 'workflow',
        steps: [
          { ...reader, routes: { next: split.id } },
          split,
          left,
          right,
          result,
        ],
      }),
    );
    const catalog = await run(workflow);
    for (const field of [
      'moveSteps',
      'removeSteps',
      'steps.' + left.id + '.type',
    ])
      expect(
        catalog.options.find((item) => item.id === 'office.flow.' + field)
          ?.binding,
      ).toMatchObject({
        revision: 1,
        plannerKey: field.startsWith('steps.') ? 'edit[].type' : field,
        effect: 'draft',
      });
    for (const payload of [
      { removeSteps: ['p2'] }, // dangling yes edge
      { removeSteps: ['p4'] }, // final action
      { moveSteps: [{ id: 'p3', beforeId: 'p1' }] }, // backwards edge
      { edit: [{ id: 'p1', routes: { yes: 'p2', no: 'p3', many: 'p9' } }] },
      { edit: [{ id: 'p2', type: 'Agent', agent: 'agent:ffffffffffff' }] },
    ]) {
      expect(
        await plan(
          workflow,
          'Ändere ausschließlich die genannten Schritte.',
          payload,
        ),
      ).toMatchObject({ status: 'blocked' });
      expect(await open(workflow)).toEqual(workflow);
    }
    const moved = await plan(
      workflow,
      'Ordne die Rückfrage vor der Mengenprüfung an und ändere sie in eine Wartezeit von vier Tagen.',
      {
        moveSteps: [{ id: 'p3', beforeId: 'p2' }],
        edit: [
          {
            id: 'p3',
            type: 'Warten',
            instruction: 'Warte vier Tage.',
            days: 4,
            stop: 'Nie',
            routes: { next: 'p4' },
          },
        ],
      },
    );
    if (moved.status !== 'preview') throw Error(JSON.stringify(moved));
    expect(moved.review.preview.ok).toBe(true);
    expect(moved.review.definition.steps!.map((item) => item.id)).toEqual([
      reader.id,
      split.id,
      right.id,
      left.id,
      result.id,
    ]);
    expect(moved.review.definition.steps![2]).toMatchObject({
      id: right.id,
      type: 'Warten',
      days: 4,
      routes: { next: result.id },
    });
    await save(workflow, moved.changes, moved.review.proof);
    const revised = await open(workflow);
    expect(revised.definition).toEqual(moved.review.definition);
    expect(
      (
        await post(develop, {
          ...workflow,
          goal: 'Überholt',
          context: catalog.context,
          operationId: randomUUID(),
        })
      ).status,
    ).toBe(409);
    const removed = await plan(
      revised,
      'Entferne die Mengenprüfung und leite eindeutige Treffer direkt zum Ergebnis.',
      {
        removeSteps: ['p3'],
        edit: [{ id: 'p1', routes: { yes: 'p4', no: 'p2', many: 'p2' } }],
      },
    );
    if (removed.status !== 'preview') throw Error(JSON.stringify(removed));
    await save(revised, removed.changes, removed.review.proof);
    const reopenedWorkflow = await open(revised);
    expect(reopenedWorkflow.definition.steps!.map((item) => item.id)).toEqual([
      reader.id,
      split.id,
      right.id,
      result.id,
    ]);
    expect(reopenedWorkflow.definition.steps![1].routes).toEqual({
      yes: result.id,
      no: right.id,
      many: right.id,
    });

    const chat = await seed(
      initial({ kind: 'chat', start: 'dialog', steps: [reader, result] }),
    );
    expect(
      await plan(chat, 'Starte den Fachchat manuell ohne Dialog.', {
        start: 'manual',
        name: 'Falsche Teiländerung',
      }),
    ).toMatchObject({ status: 'blocked' });
    const ask = await command(
      chat,
      'Tausche den Prüfer des ersten Schritts. Prüfer 1 oder 2 kommen infrage.',
    );
    const byName = (await run(chat)).options.filter(
      (item) => item.type === 'agent',
    );
    const alias = (slot: string) =>
      'a' + byName.findIndex((item) => item.id === 'agent:' + slot);
    const choice = {
      kind: 'agent',
      fixedId: 'p0',
      optionIds: slots.slice(1).map(alias),
    };
    answer.mockResolvedValueOnce(JSON.stringify({ decision: choice }));
    const question = await run(ask);
    if (question.status !== 'question') throw Error(JSON.stringify(question));
    expect(question.question.text).toBe(
      'Welcher Fachagent soll Schritt 1 übernehmen?',
    );
    expect(answer.mock.calls.at(-1)?.[0].prompt).toContain('selectedReaders');
    const select = (slot: string) => ({
      ...ask,
      answer: { questionId: question.question.id, optionId: slot },
    });
    const old = await run(select('agent:' + slots[1]));
    const corrected = await run(select('agent:' + slots[2]));
    if (old.status !== 'preview' || corrected.status !== 'preview')
      throw Error('Missing reader previews');
    expect(old.review.definition.steps![0].agentSlot).toBe(slots[1]);
    expect(corrected.review.definition.steps![0]).toMatchObject({
      id: reader.id,
      agentSlot: slots[2],
      agent: 'Prüfer 2',
    });
    expect(answer.mock.calls.at(-1)?.[0].prompt).not.toContain(
      'agent:' + slots[1],
    );
    expect(await run(select('later'))).toMatchObject({ status: 'deferred' });
    expect((await post(develop, select('agent:' + slots[2]))).status).toBe(409);
    expect(await open(chat)).toEqual(chat);
    const selected = await plan(chat, 'Weise die Belegprüfung Prüfer 2 zu.', {
      edit: [{ id: 'p0', agent: alias(slots[2]) }],
    });
    if (selected.status !== 'preview') throw Error(JSON.stringify(selected));
    const savedChat = await save(chat, selected.changes, selected.review.proof);
    const reopenedChat = await open(chat);
    expect(reopenedChat.definition).toEqual(savedChat.definition);
    expect(reopenedChat.definition.steps).toEqual(
      selected.review.definition.steps,
    );
    expect(reopenedChat.definition.agentStamp).not.toBe(
      chat.definition.agentStamp,
    );

    const transferPlan = {
      goals: ['O1', 'O6'],
      outputSettings: { payload: ['Schlüssel'], subset: 'Nur Abweichung' },
      handoff: true,
    };
    expect(
      await plan(reopenedWorkflow, 'Bereite eine Übergabe vor.', transferPlan),
    ).toMatchObject({ status: 'blocked' });
    const linear = await seed(
      initial({ kind: 'workflow', steps: [reader, result] }),
    );
    const newReader = {
      type: 'Agent',
      instruction: 'Lies den Artikel.',
      scope: ['Wert', 'Beleg'],
      skills: ['Abgleich'],
      model: 'Lokal',
      resultRules: { categories: [], fields: ['Artikel'] },
    };
    for (const incompatible of [
      { scope: ['Anhang'] },
      { pdf: true },
      { model: 'Analyse' },
      { skills: ['Extraktion'] },
      { resultRules: { fields: ['NichtGefordert'], categories: [] } },
    ]) {
      expect(
        await plan(linear, 'Ergänze die Leseregel für Artikel.', {
          append: [{ ...newReader, ...incompatible }],
        }),
      ).toMatchObject({ status: 'blocked' });
    }
    const add = await command(
      linear,
      'Lies Artikel mit Abgleich lokal aus Wert und Beleg.',
    );
    answer.mockResolvedValueOnce(JSON.stringify({ append: [newReader] }));
    const requested = await run(add);
    if (requested.status !== 'question') throw Error('Missing second reader');
    const chosenReader = await run({
      ...add,
      answer: {
        questionId: requested.question.id,
        optionId: 'agent:' + slots[1],
      },
    });
    if (chosenReader.status !== 'preview') throw Error('Missing reader');
    expect(chosenReader.review.proof).toBeTruthy();
    expect(chosenReader.review.definition.steps?.[1]).toMatchObject({
      ...newReader,
      action: 'Lesen',
      agentSlot: slots[1],
    });
    expect(
      await run({
        ...add,
        answer: { questionId: requested.question.id, optionId: 'later' },
      }),
    ).toMatchObject({ status: 'deferred' });
    expect(await open(linear)).toEqual(linear);
    expect(
      await plan(linear, 'Frage nach dem Übergabeziel.', transferPlan),
    ).toMatchObject({ status: 'blocked' });
    expect((await run(linear)).options.some((o) => o.type === 'transfer')).toBe(
      false,
    );
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(personId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil':
          'Weitergabe, Datei ablegen, Tabelle lesen, Tabelle ändern, Mailtext, Anhänge',
      });
    const transfer = await command(
      linear,
      'Bereite eine Übergabe nur des Schlüssels vor. Frage mich nach dem Ziel.',
    );
    const offer = async () => {
      answer.mockResolvedValueOnce(JSON.stringify(transferPlan));
      const response = await run(transfer);
      if (response.status !== 'question')
        throw Error(
          JSON.stringify({
            status: response.status,
            reason: 'reason' in response && response.reason,
          }),
        );
      expect(response.question.choices.map((o) => o.id)).toEqual([
        'agent:' + slots[1],
        'agent:' + slots[2],
        'later',
      ]);
      expect(response.question.choices[0].consequence).toContain('Schlüssel');
      return (optionId: string) => ({
        ...transfer,
        answer: { questionId: response.question.id, optionId },
      });
    };
    const deferred = await offer();
    expect((await post(develop, deferred('agent:' + slots[0]))).status).toBe(
      403,
    );
    expect(await run(deferred('later'))).toMatchObject({ status: 'deferred' });
    expect((await post(develop, deferred('agent:' + slots[2]))).status).toBe(
      409,
    );
    expect(await open(linear)).toEqual(linear);
    transfer.operationId = randomUUID();
    const choose = await offer();
    const count = answer.mock.calls.length;
    const firstTarget = await run(choose('agent:' + slots[1]));
    const otherTarget = await run(choose('agent:' + slots[2]));
    if (firstTarget.status !== 'preview' || otherTarget.status !== 'preview')
      throw Error('Missing handoff review');
    expect(answer.mock.calls.length).toBe(count);
    expect(firstTarget.review.definition.outputSettings?.transferSlot).toBe(
      slots[1],
    );
    expect(otherTarget.review.definition.outputSettings).toMatchObject({
      transferSlot: slots[2],
      transfer: 'Prüfer 2',
      payload: ['Schlüssel'],
    });
    const savedHandoff = await save(
      linear,
      otherTarget.changes,
      otherTarget.review.proof,
    );
    const handed = await open(linear);
    expect(handed.definition).toEqual(savedHandoff.definition);
    expect(handed.definition.agentStamp).not.toBe(linear.definition.agentStamp);
    expect(handed.definition).toEqual({
      ...otherTarget.review.definition,
      agentStamp: savedHandoff.definition.agentStamp,
    });
    const replaceTarget = await plan(
      handed,
      'Bitte frage nach einem anderen Übergabeziel.',
      { handoff: true },
    );
    expect(replaceTarget.status).toBe('question');
    expect((await post(develop, choose('agent:' + slots[1]))).status).toBe(409);
    expect(
      await plan(handed, 'Ändere das Ziel.', {
        outputSettings: { transfer: alias(slots[1]) },
      }),
    ).toMatchObject({ status: 'blocked' });

    const fileDraft = await seed(
      initial({
        kind: 'automation',
        steps: [step('Regel', 'Prüfe die Nummer.'), result],
      }),
    );
    const filePlan = {
      goals: ['O1', 'O3'],
      folderChoice: true,
      outputSettings: { file: 'Bericht' },
    };
    for (const [goal, payload] of [
      ['Ordner „Privat“ oder Ordner „../Fremd“', filePlan],
      ['Wähle einen Ordner.', filePlan],
      ['Ordner „Privat“', { ...filePlan, outputSettings: { folder: 'Fremd' } }],
      ['Ordner „Privat“', { ...filePlan, goals: ['O1'] }],
    ] as const)
      expect(await plan(fileDraft, goal, payload)).toMatchObject({
        status: 'blocked',
      });
    const files = await command(
      fileDraft,
      'Bereite einen Bericht im Ordner „Privat/{id}“ oder Ordner „Team/{datum}“ vor.',
    );
    answer.mockResolvedValueOnce(JSON.stringify(filePlan));
    const paths = await run(files);
    if (paths.status !== 'question')
      throw Error('Missing folder question ' + paths.status);
    expect(paths.question.reason).toContain('unbekannt');
    expect(paths.question.choices.map((c) => c.label)).toEqual([
      'Privat/{id}',
      'Team/{datum}',
      'Später entscheiden',
    ]);
    const chooseFolder = (optionId: string) => ({
      ...files,
      answer: { questionId: paths.question.id, optionId },
    });
    expect((await post(develop, chooseFolder('folder:Unbekannt'))).status).toBe(
      403,
    );
    const from = await run(chooseFolder(paths.question.choices[1].id));
    const to = await run(chooseFolder(paths.question.choices[0].id));
    if (from.status !== 'preview' || to.status !== 'preview')
      throw Error('Missing folder previews');
    expect(from.review.definition.outputSettings?.folder).toBe('Team/{datum}');
    expect(to.review.definition.outputSettings?.folder).toBe('Privat/{id}');
    await save(fileDraft, to.changes, to.review.proof);
    expect((await open(fileDraft)).definition.outputSettings).toEqual(
      to.review.definition.outputSettings,
    );

    const mapping = await seed(
      initial({
        kind: 'automation',
        sourceSettings: {
          ...sourceDefaults,
          origin: 'Tabelle',
          parts: [],
          readTables: [tableRef],
        },
      }),
      {
        goals: ['O1', 'O2'],
        mapping: [
          { sourceId: ref(0), targetId: ref(1) },
          { sourceId: ref(0), targetId: ref(2) },
        ],
      },
    );
    const mappingTargets = (await run(mapping)).options.filter(
      (item) => item.type === 'target' && !item.blocked,
    );
    const targetAlias = (index: number) =>
      'z' + mappingTargets.findIndex(({ id }) => id === ref(index));
    const remove = await plan(
      mapping,
      'Entferne nur die Zuordnung zum Kontrollwert.',
      { removeMappings: [targetAlias(2)] },
    );
    if (remove.status !== 'preview') throw Error(JSON.stringify(remove));
    expect(remove.review.definition.mapping).toEqual([
      mapping.definition.mapping[0],
    ]);
    await save(mapping, remove.changes, remove.review.proof);
    const reopenedMapping = await open(mapping);
    expect(reopenedMapping.definition.mapping).toEqual([
      mapping.definition.mapping[0],
    ]);
    expect(
      await plan(reopenedMapping, 'Entferne die verbliebene Zuordnung.', {
        goals: ['O1'],
        removeMappings: [targetAlias(1)],
      }),
    ).toMatchObject({ status: 'blocked' });
    expect(await open(mapping)).toEqual(reopenedMapping);

    const trigger = {
      event: 'Zeitplan',
      owner: 'synthetic-owner',
      tenantId: 'synthetic-tenant',
      date: '2031-02-11',
      zone: 'Europe/Berlin',
      dst: 'Verschieben',
    };
    const timer = await seed(
      initial({
        kind: 'automation',
        start: 'event',
        event: trigger.event,
        steps: [step('Regel', 'Prüfe den Wert.'), result],
        sourceSettings: {
          ...sourceDefaults,
          trigger,
          time: '07:15',
          repeat: 'Werktags',
        },
      }),
    );
    for (const schedule of [
      { zone: 'Unknown/Zone' },
      { owner: 'other' },
      { date: '2031-02-30' },
      {},
    ]) {
      expect(
        await plan(timer, 'Ändere den Zeitplan.', { schedule }),
      ).toMatchObject({ status: 'blocked' });
    }
    const schedule = {
      date: '2031-03-01',
      zone: 'Europe/London',
      dst: 'Auslassen',
    };
    const timed = await plan(
      timer,
      'Ab 1. März 2031 nach Londoner Zeit, Zeitlücken auslassen.',
      { schedule },
    );
    if (timed.status !== 'preview') throw Error(JSON.stringify(timed));
    expect(timed.changes).toEqual({
      sourceSettings: { trigger: { ...trigger, ...schedule } },
    });
    await save(timer, timed.changes, timed.review.proof);
    expect((await open(timer)).definition.sourceSettings).toMatchObject({
      trigger: { ...trigger, ...schedule },
      time: '07:15',
      repeat: 'Werktags',
    });

    const automation = await seed(
      initial({
        kind: 'automation',
        start: 'both',
        event: 'CRM-Änderung',
        steps: [step('Regel', 'Prüfe den Wert.'), result],
        sourceSettings: {
          ...sourceDefaults,
          origin: 'Tabelle',
          parts: [],
          trigger: { event: 'CRM-Änderung', sourceId: 'synthetic-source' },
        },
      }),
    );
    const manual = await plan(
      automation,
      'Entferne den Ereignisstart, die Vorschau soll nur bei manuellem Start verfügbar sein.',
      { start: 'manual' },
    );
    if (manual.status !== 'preview') throw Error(JSON.stringify(manual));
    expect(manual.changes).toEqual({
      start: 'manual',
      event: '',
      sourceSettings: { trigger: null },
    });
    expect(manual.review.definition.sourceSettings?.trigger).toBeUndefined();
    await save(automation, manual.changes, manual.review.proof);
    const reopenedAutomation = await open(automation);
    expect(reopenedAutomation.definition).toEqual(manual.review.definition);
    const trial = (trigger: string) =>
      data(
        post(flows + '/trial', {
          profileId,
          flowId: automation.flowId,
          revision: reopenedAutomation.expectedRevision,
          eventId: randomUUID(),
          trigger,
          source: 'Synthetische Prüfung.',
        }),
      );
    expect(await trial('manual')).toMatchObject({
      status: 'completed',
      outputs: [{ channel: 'Anzeige', text: 'Synthetische Prüfung.' }],
    });
    expect(await trial('CRM-Änderung')).toMatchObject({
      status: 'ignored',
      outputs: [],
    });
    expect(
      await plan(
        reopenedAutomation,
        'Richte einen Ereignisstart ohne Ereignis ein.',
        { start: 'event' },
      ),
    ).toMatchObject({ status: 'blocked' });
    const next = await plan(
      reopenedAutomation,
      'Bereite den CRM-Wechsel als Ereignisstart mit den angegebenen Werten vor.',
      {
        start: 'event',
        event: 'CRM-Änderung',
        sourceSettings: { before: 'Offen', after: 'Erledigt' },
      },
    );
    if (next.status !== 'preview') throw Error(JSON.stringify(next));
    expect(next.review.definition).toMatchObject({
      start: 'event',
      event: 'CRM-Änderung',
      sourceSettings: { before: 'Offen', after: 'Erledigt' },
    });
    const autoTransfer = await command(
      reopenedAutomation,
      'Frage nach einer Übergabe für den Schlüssel.',
    );
    answer.mockResolvedValueOnce(JSON.stringify(transferPlan));
    const autoQuestion = await run(autoTransfer);
    if (autoQuestion.status !== 'question')
      throw Error('Missing automation handoff');
    expect(autoQuestion.options.filter((o) => o.type === 'agent')).toEqual([]);
    const autoChoice = {
      ...autoTransfer,
      answer: {
        questionId: autoQuestion.question.id,
        optionId: 'agent:' + slots[1],
      },
    };
    const autoPreview = await run(autoChoice);
    if (autoPreview.status !== 'preview')
      throw Error('Missing automation preview');
    expect(autoPreview.review.definition.outputSettings?.transferSlot).toBe(
      slots[1],
    );
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(personId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': '',
      });
    expect([403, 409]).toContain((await post(develop, autoChoice)).status);
    expect([403, 409]).toContain(
      (
        await post(flows + '/proposal/save', {
          ...reopenedAutomation,
          changes: autoPreview.changes,
          proof: autoPreview.review.proof,
          confirm: true,
        })
      ).status,
    );
    expect([403, 409]).toContain(
      (
        await post(flows + '/proposal/save', {
          ...reopenedAutomation,
          changes: next.changes,
          proof: next.review.proof,
          confirm: true,
        })
      ).status,
    );
    expect(await open(automation)).toEqual(reopenedAutomation);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    await app.close();
  }
}, 120000);
