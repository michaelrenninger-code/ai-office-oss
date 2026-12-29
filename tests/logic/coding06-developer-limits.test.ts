// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import {
  developerInput,
  developerResult,
} from '../../server/providers/crm/office-developer.js';
import {
  fitsModelInput,
  officeModelEnvelope,
} from '../../server/providers/crm/office-model-turn.js';
import {
  flows,
  mutate,
  editorSession,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();
const profileName = 'Synthetische Prüfung';
const flow = (profileId: string) => ({
  flowId: randomUUID(),
  expectedRevision: 0,
  definition: {
    name: 'Prüfung',
    profileId,
    profileName,
    kind: 'chat',
    start: 'dialog',
    event: '',
    goals: ['O1'],
    mapping: [],
    instructions: 'Fachliche Prüfung',
  },
});
it('E-3.05 counts the goal and all clarification replies together in UTF-16', () => {
  const request = {
    ...flow(randomUUID()),
    context: 'b'.repeat(64),
    operationId: randomUUID(),
    goal: '😀'.repeat(3400),
    resolution: {
      id: 'a'.repeat(64),
      kind: 'period',
      text: '月'.repeat(600),
      previous: [{ criterion: 'threshold', answer: 'ä'.repeat(600) }],
    },
  };
  expect(developerInput.safeParse(request).success).toBe(true);
  expect(
    developerInput.safeParse({ ...request, goal: request.goal + '!' }).success,
  ).toBe(false);
});
it('E-3.05 checks both individual limits and the UTF-8 bytes of the actual serialized envelope', () => {
  const context = { input: '😀'.repeat(16000), instruction: '月'.repeat(8000) };
  const docs = [{ note: 'Öl "Probe"\n' }];
  const { prompt, system } = officeModelEnvelope(context, docs);
  const exact = new TextEncoder().encode(prompt + system).length + 256;
  expect(fitsModelInput(context, docs, exact)).toBe(true);
  expect(fitsModelInput(context, docs, exact - 1)).toBe(false);
  for (const key of ['input', 'instruction'] as const)
    expect(
      fitsModelInput(
        { ...context, [key]: context[key] + '!' },
        docs,
        exact + 100,
      ),
    ).toBe(false);
});
it('E-3.06 permits opening a 51st authorized draft and rejects skill five', async () => {
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const created = await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: profileName,
      kind: 0,
      private: true,
      blank: true,
    });
    expect(created.status).toBe(200);
    const base = flow((await created.json()).data.profileId);
    const post = (body: unknown) =>
      mutate(session, flows + '/proposal/develop', body);
    const read = async (body: unknown) => {
      const r = await post(body);
      const payload = await r.json();
      expect(r.status).toBe(200);
      return developerResult.parse(payload.data);
    };
    const { context } = await read(base);
    const request = {
      ...base,
      goal: 'Fehlende Positionen abgleichen',
      context,
    };
    const ask = { action: 'ask', kind: 'agent' };
    const lookup = { ...request, operationId: randomUUID() };
    for (let i = 1; i <= 51; i++) {
      const current = { ...request, operationId: randomUUID() };
      const question = (await read({ ...current, prepare: ask })).preparation;
      if (question?.phase !== 'question') throw Error('Missing question');
      const changes = {
        kind: 'agent',
        name: 'Probe ' + i,
        model: 'local',
        skill: 'reconcile',
        criteria: 'Fehlende Nummern ausgeben.',
      };
      const preview = {
        action: 'preview',
        questionId: question.questionId,
        changes,
      };
      if (i === 1)
        expect(
          (
            await post({
              ...current,
              prepare: {
                ...preview,
                changes: {
                  ...changes,
                  additionalSkills: ['extract', 'compose', 'compare', 'review'],
                },
              },
            })
          ).status,
        ).toBe(400);
      const ready = (await read({ ...current, prepare: preview })).preparation;
      if (ready?.phase !== 'preview') throw Error('Missing preview');
      expect(
        (
          await read({
            ...current,
            prepare: {
              ...preview,
              action: 'accept',
              proof: ready.proof,
              confirm: true,
            },
          })
        ).preparation?.phase,
      ).toBe('accepted');
    }
    const first = (await read({ ...lookup, prepare: ask })).preparation;
    if (first?.phase !== 'question') throw Error('No first page');
    expect(first.saved.map((item) => item.revision)).toEqual(
      Array.from({ length: 50 }, (_, i) => 51 - i),
    );
    expect(first.nextBefore).toBe(2);
    const second = (
      await read({
        ...lookup,
        prepare: { ...ask, beforeRevision: first.nextBefore },
      })
    ).preparation;
    if (second?.phase !== 'question') throw Error('No second page');
    expect(second.questionId).toBe(first.questionId);
    expect(second.saved).toEqual([{ name: 'Probe 1', revision: 1 }]);
    expect(second.nextBefore).toBeUndefined();
    expect(
      (
        await read({
          ...lookup,
          prepare: { action: 'open', kind: 'agent', revision: 1 },
        })
      ).preparation,
    ).toMatchObject({
      phase: 'accepted',
      active: false,
      draft: { value: { Name: 'Probe 1' } },
    });
  } finally {
    await app.close();
  }
}, 120000);
