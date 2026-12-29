// @vitest-environment node
import { planModel } from './helpers/coding06-plan-model.js';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { databaseManagerToken } from '@nocobase/db';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { CrmService } from '../../server/providers/crm/service.js';
import { processOfferSample } from '../../server/providers/crm/office-offer-target.js';
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import {
  outputDefaults,
  sourceDefaults,
} from '../../server/providers/crm/office-flow-defaults.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import {
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

register();

async function data(pending: Promise<Response>) {
  const response = await pending;
  const payload = await response.json();
  expect(response.status === 200 ? response.status : payload).toBe(200);
  return payload.data;
}

const threshold = 'Nur Angebote ab einschließlich 950 Euro berücksichtigen.';
const task = 'Angebot ohne Antwort prüfen';
const goal = 'Erinnere mich an Angebote ohne Antwort.';
const initialAnswer = '14. Nur ab 950 Euro.';
const correction =
  'Korrektur: 21 Kalendertage ab Angebotsdatum. Weiterhin nur ab einschließlich 950 Euro. Nur eine persönliche Aufgabe, keine Mail.';

function modelPlan(days: number) {
  return {
    name: task,
    start: 'event',
    event: 'Antwort fehlt',
    instructions: `${threshold} Prüfe nach ${days} Kalendertagen ab Angebotsdatum, ob eine fachliche Antwort fehlt. Plane eine persönliche Aufgabe. Keine Mail versenden.`,
    sourceSettings: {
      offerMinimumCents: 95000,
      wait: days,
      parts: ['Mailtext'],
    },
    goals: ['O5'],
    outputSettings: { owner: 'Ich', task },
  };
}

function checkOfferDraft(
  definition: ReturnType<typeof flowVersion.parse>['definition'],
  days: number,
) {
  expect(definition).toMatchObject({
    kind: 'automation',
    start: 'event',
    event: 'Antwort fehlt',
    goals: ['O5'],
    sourceSettings: {
      offerMinimumCents: 95000,
      wait: days,
      parts: ['Mailtext'],
    },
    outputSettings: { owner: 'Ich', task },
    instructions: modelPlan(days).instructions,
  });
  expect(definition.sourceSettings?.trigger).toBeUndefined();
  expect(definition.steps).toBeUndefined();
  expect(definition.agentSlot).toBeUndefined();
}

it('E06 admits only a safe integer threshold on an event-driven personal task and retains legacy reminders', () => {
  const planned = modelPlan(21);
  const reminder = {
    ...planned,
    kind: 'automation',
    profileId: randomUUID(),
    profileName: 'Angebote',
    mapping: [],
    sourceSettings: { ...sourceDefaults, ...planned.sourceSettings },
    outputSettings: { ...outputDefaults, ...planned.outputSettings },
  };
  const trigger = {
    event: 'Antwort fehlt',
    sourceId: 'legacy-account',
    owner: 'legacy-owner',
    zone: 'Europe/Berlin',
  };
  for (const offerMinimumCents of [0, Number.MAX_SAFE_INTEGER]) {
    expect(
      flowDefinition.safeParse({
        ...reminder,
        sourceSettings: { ...reminder.sourceSettings, offerMinimumCents },
      }).success,
    ).toBe(true);
  }
  for (const offerMinimumCents of [
    -1,
    0.1,
    Number.MAX_SAFE_INTEGER + 1,
    '95000',
    null,
  ]) {
    expect(
      flowDefinition.safeParse({
        ...reminder,
        sourceSettings: { ...reminder.sourceSettings, offerMinimumCents },
      }).success,
    ).toBe(false);
  }
  const action = {
    ...officeStepDefaults(),
    id: randomUUID(),
    instruction: task,
    type: 'Zielaktion',
  };
  const invalid = [
    { start: 'manual', event: '' },
    { start: 'both' },
    { event: 'Zeitplan' },
    { kind: 'workflow' },
    { goals: ['O1', 'O5'] },
    { goals: ['O4'] },
    { outputSettings: { ...reminder.outputSettings, owner: 'Team' } },
    { outputSettings: { ...reminder.outputSettings, task: '' } },
    { sourceSettings: { ...reminder.sourceSettings, trigger } },
    { steps: [action] },
    { agent: 'Legacy specialist' },
    { agentSlot: 'abc100000001' },
  ];
  for (const change of invalid) {
    expect(flowDefinition.safeParse({ ...reminder, ...change }).success).toBe(
      false,
    );
  }
  expect(
    flowDefinition.safeParse({
      ...reminder,
      sourceSettings: { ...sourceDefaults, trigger },
      steps: [action],
    }).success,
  ).toBe(true);
});

it(
  'E06 asks for the offer criteria and activates only the corrected draft and creates one personal task across concurrent signals',
  async () => {
    const offline = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('offline'));
    const app = await startEditorTestApp();
    try {
      vi.stubEnv('OFFICE_ISOLATED_OFFERS', '1');
      const admin = await editorSession(app);
      const credentials = {
        email: 'offer@example.invalid',
        password: randomUUID(),
      };
      expect(
        (
          await mutate(admin, '/users', {
            name: 'Angebot',
            ...credentials,
            roleScopes: { app: ['root', 'crm-sales-representative'] },
          })
        ).status,
      ).toBe(201);
      const session = await editorSession(app, credentials);

      const post = (path: string, value: unknown) =>
        mutate(session, path, value);
      const db = app.database.query();
      const profileName = 'Synthetische Angebotsprüfung';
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
      await container
        .resolve(userPreferencesServiceToken)
        .set(personId, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Preis, Mailtext, Tabelle lesen, Aufgabe',
        });

      const draft = {
        flowId: randomUUID(),
        expectedRevision: 0,
        definition: {
          name: 'Neuer Entwurf',
          profileId,
          profileName,
          kind: 'automation',
          start: 'manual',
          event: '',
          goals: ['O1'],
          mapping: [],
          instructions: 'Entwurf zur Angebotsprüfung.',
        },
      };
      const develop = async (value: unknown) =>
        developerResult.parse(
          await data(post(flows + '/proposal/develop', value)),
        );
      const catalog = await develop(draft);
      expect(catalog.status).toBe('catalog');
      const command = {
        ...draft,
        goal,
        context: catalog.context,
        operationId: randomUUID(),
      };

      const answer = await planModel(
        app,
        personId,
        profileId,
        draft.flowId,
        command.operationId,
      );
      answer.mockImplementationOnce(async ({ prompt }) => {
        expect(prompt).toContain(goal);
        return JSON.stringify({ clarify: 'period' });
      });
      answer.mockImplementationOnce(async ({ prompt }) => {
        expect(prompt).toContain(goal);
        expect(prompt).toContain(initialAnswer);
        return JSON.stringify(modelPlan(14));
      });
      answer.mockImplementationOnce(async ({ prompt }) => {
        expect(prompt).toContain(goal);
        expect(prompt).toContain(correction);
        return JSON.stringify(modelPlan(21));
      });

      const versions = () =>
        db
          .selectFrom('officeFlowVersions')
          .select('revision')
          .where('flowId', '=', draft.flowId)
          .orderBy('revision')
          .execute();
      const taskIds = () =>
        db.selectFrom('crmTasks').select('id').orderBy('id').execute();
      const tasksBefore = await taskIds();
      const question = await develop(command);
      if (question.status !== 'blocked' || !question.clarification)
        throw Error('Missing period question.');
      expect(question.clarification.kind).toBe('period');
      expect(question.reason).toMatch(/Zeitraum.*Bezugsdatum/);
      expect(question).not.toHaveProperty('changes');

      const propose = async (text: string) => {
        const result = await develop({
          ...command,
          operationId: randomUUID(),
          resolution: { ...question.clarification, text },
        });
        if (result.status !== 'preview')
          throw Error('reason' in result ? result.reason : result.status);
        expect(result.review.preview.ok).toBe(true);
        expect(result.review.proof).toMatch(/^[a-f0-9]{64}$/u);
        return result;
      };
      const first = await propose(initialAnswer);
      checkOfferDraft(first.review.definition, 14);
      const corrected = await propose(correction);
      expect(corrected.changes.sourceSettings).toMatchObject({
        offerMinimumCents: 95000,
        wait: 21,
      });
      checkOfferDraft(corrected.review.definition, 21);
      expect(corrected.review.proof).not.toBe(first.review.proof);
      expect(await versions()).toEqual([]);

      const save = (changes: typeof corrected.changes, proof: string | null) =>
        post(flows + '/proposal/save', {
          ...draft,
          changes,
          proof,
          confirm: true,
        });
      expect((await save(corrected.changes, first.review.proof)).status).toBe(
        409,
      );
      expect(await versions()).toEqual([]);
      const saved = flowVersion.parse(
        await data(save(corrected.changes, corrected.review.proof)),
      );
      expect(saved).toMatchObject({
        flowId: draft.flowId,
        revision: 1,
        definition: corrected.review.definition,
      });
      const reopened = flowVersion
        .array()
        .parse(await data(session.fetch(flows)))
        .find(({ flowId }) => flowId === draft.flowId);
      expect(reopened).toMatchObject({
        revision: 1,
        active: false,
        definition: saved.definition,
      });
      checkOfferDraft(saved.definition, 21);
      const savedBase = {
        flowId: saved.flowId,
        expectedRevision: saved.revision,
        definition: saved.definition,
      };
      const manual = { start: 'manual', event: '' };
      expect(
        (await post(flows + '/proposal', { ...savedBase, changes: manual }))
          .status,
      ).toBe(400);
      const cleared = flowProposalResult.parse(
        await data(
          post(flows + '/proposal', {
            ...savedBase,
            changes: { ...manual, sourceSettings: { offerMinimumCents: null } },
          }),
        ),
      );
      expect(cleared.proof).toMatch(/^[a-f0-9]{64}$/u);
      expect(cleared.definition).toMatchObject({ start: 'manual', event: '' });
      expect(
        cleared.definition.sourceSettings?.offerMinimumCents,
      ).toBeUndefined();
      expect(await versions()).toEqual([{ revision: 1 }]);
      expect(await taskIds()).toEqual(tasksBefore);
      expect(answer).toHaveBeenCalledTimes(3);
      const auth = container.resolve(authorizationToken);
      const manager = container.resolve(databaseManagerToken);
      const actor = crmActor(auth, session.user);
      const service = new CrmService(manager, auth);
      const rights = (actions: string) =>
        container
          .resolve(userPreferencesServiceToken)
          .set(actor.id, profileRightsKey(profileId), {
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': actions,
          });
      await rights('Tabelle lesen, Mailtext, Preis, Aufgabe, Freigeben');
      const flowId = saved.flowId;
      const send = async (path: string, input: unknown) =>
        data(post(path, input));
      const ref = { profileId, flowId, revision: 1, sequence: 0 };
      const proof = await send(flows + '/checkRevision', ref);
      expect(proof.passed ? true : proof.cases).toBe(true);
      const state = await send(flows + '/state', {
        ...ref,
        state: 'active',
        confirm: true,
        proofId: proof.proofId,
      });
      const offer = {
        documentId: 'A-1',
        messageId: 'M-1',
        threadId: 'T-1',
        amountCents: 95000,
        currency: 'EUR',
        date: '2026-03-20',
        zone: 'Europe/Berlin',
        observedDay: '2026-04-10',
        replies: [],
      };
      const run = (patch: Record<string, unknown>, eventId = randomUUID()) =>
        processOfferSample(service, actor, {
          ...ref,
          sequence: state.sequence,
          eventId,
          offer: { ...offer, ...patch },
        });
      const reply = {
        threadId: 'T-1',
        day: '2026-03-22',
        kind: 'answer',
        inReplyTo: 'M-1',
      };
      const dispatch = {
        ...ref,
        sequence: state.sequence,
        eventId: randomUUID(),
        trigger: saved.definition.event,
        source: offer.documentId,
        offer,
      };
      const trial = await send(flows + '/dispatch', dispatch);
      expect(trial).toMatchObject({
        status: 'completed',
        triggerCheck: { dueAt: '2026-04-10T07:00:00.000Z' },
        outputs: [{ goal: 'O5' }],
      });
      expect(await send(flows + '/dispatch', dispatch)).toEqual(trial);
      expect(
        (
          await post(flows + '/dispatch', {
            ...dispatch,
            offer: { ...offer, amountCents: 94999 },
          })
        ).status,
      ).toBe(409);
      expect(
        await send(flows + '/dispatch', {
          ...dispatch,
          eventId: randomUUID(),
          offer: { ...offer, replies: [reply] },
        }),
      ).toMatchObject({ status: 'ignored', outputs: [] });
      expect(
        await send(flows + '/dispatch', {
          ...dispatch,
          eventId: randomUUID(),
          offer: undefined,
        }),
      ).toMatchObject({ status: 'blocked', outputs: [] });
      expect(await run({ observedDay: '2026-04-09' })).toMatchObject({
        status: 'ignored',
      });
      const awaiting = {
        documentId: 'A-5',
        messageId: 'M-5',
        threadId: 'T-5',
      };
      expect(
        await run({ ...awaiting, observedDay: '2026-04-09' }),
      ).toMatchObject({ status: 'ignored' });
      expect(
        await run({ documentId: 'A-2', amountCents: 94999 }),
      ).toMatchObject({
        status: 'ignored',
      });
      expect(await run({ documentId: 'A-3', replies: [reply] })).toMatchObject({
        status: 'ignored',
      });
      expect(
        await run({
          documentId: 'A-4',
          replies: [{ ...reply, inReplyTo: undefined }],
        }),
      ).toMatchObject({ status: 'review' });
      const tasks = () =>
        manager
          .query()
          .selectFrom('crmTasks')
          .select(['id', 'ownerId', 'name', 'description', 'dueAt'])
          .where('ownerId', '=', actor.id)
          .execute();
      expect(await tasks()).toHaveLength(0);
      // K03.06: Editing a draft cannot change which revision handles the due signal.
      const draftV2 = flowVersion.parse(
        await send(flows, {
          flowId,
          expectedRevision: 1,
          definition: {
            ...saved.definition,
            name: 'Angebote ab Fassung zwei',
            sourceSettings: { ...saved.definition.sourceSettings, wait: 60 },
            outputSettings: {
              ...saved.definition.outputSettings,
              task: 'Aufgabe aus dem neuen Entwurf',
            },
          },
        }),
      );
      expect(draftV2.revision).toBe(2);
      const current = async () =>
        flowVersion
          .array()
          .parse(await data(session.fetch(flows)))
          .filter((version) => version.flowId === flowId);
      expect(await current()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            revision: 1,
            active: true,
            sequence: state.sequence,
            launchBlocked: false,
            definition: saved.definition,
          }),
          expect.objectContaining({
            revision: 2,
            active: false,
            definition: draftV2.definition,
          }),
        ]),
      );
      const both = await Promise.all([run({}), run({})]);
      expect(both[0].status).toBe('created');
      expect(both[1]).toEqual(both[0]);
      expect(await tasks()).toEqual([
        expect.objectContaining({
          id: both[0].taskId,
          name: task,
          description: '[Test] · AI OFFICE',
          dueAt: '2026-04-10T07:00:00.000Z',
        }),
      ]);
      if (process.env.OFFICE_BROWSER_OFFER === '1') {
        const { inspectOfferTask } =
          await import('../playwright/coding06-offer.js');
        await inspectOfferTask(app, session, both[0].taskId!);
      }
      expect(await run({})).toEqual(both[0]);
      const path = flows + '/offerEvidence?taskId=' + both[0].taskId;
      expect(await data(session.fetch(path))).toMatchObject({
        documentId: 'A-1',
        amountCents: 95000,
        days: 21,
        revision: 1,
        minimumCents: 95000,
        task,
      });
      expect((await admin.fetch(path)).status).toBe(403);
      expect(
        (
          await app.fetch(
            new Request(
              'http://localhost' + app.publicBasePath + '/api' + path,
            ),
          )
        ).status,
      ).toBe(401);
      const offerLedger = () =>
        db
          .selectFrom('officeEditorLedger')
          .select(['stream', 'revision', 'kind'])
          .where('kind', 'in', ['offer', 'offerTask'])
          .orderBy('stream')
          .orderBy('revision')
          .execute();
      const beforeRevoke = await offerLedger();
      const dueEventId = randomUUID();
      const dueDispatch = {
        ...dispatch,
        eventId: dueEventId,
        source: awaiting.documentId,
        offer: { ...offer, ...awaiting },
      };
      await rights('Tabelle lesen, Mailtext, Aufgabe, Freigeben');
      expect((await session.fetch(path)).status).toBe(403);
      expect((await current()).find((v) => v.active)).toMatchObject({
        revision: 1,
        sequence: state.sequence,
        launchBlocked: true,
      });
      expect((await post(flows + '/dispatch', dueDispatch)).status).toBe(403);
      await expect(run(awaiting, dueEventId)).rejects.toMatchObject({
        status: 403,
      });
      await expect(run({})).rejects.toMatchObject({ status: 403 });
      expect(await tasks()).toHaveLength(1);
      expect(await offerLedger()).toEqual(beforeRevoke);

      // A new grant does not renew the old activation receipt.
      await rights('Tabelle lesen, Mailtext, Preis, Aufgabe, Freigeben');
      expect((await post(flows + '/dispatch', dueDispatch)).status).toBe(403);
      await expect(run(awaiting, dueEventId)).rejects.toMatchObject({
        status: 403,
      });
      expect(await tasks()).toHaveLength(1);
      expect(await offerLedger()).toEqual(beforeRevoke);

      expect(answer).toHaveBeenCalledTimes(3);
      expect(offline).not.toHaveBeenCalled();
    } finally {
      await app.close();
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  },
  process.env.OFFICE_BROWSER_OFFER === '1' ? 180000 : 60000,
);
