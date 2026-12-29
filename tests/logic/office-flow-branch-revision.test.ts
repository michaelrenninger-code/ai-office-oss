// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it } from 'vitest';
import { reviewedFlowProposal } from '../../client/pages/settings/office-flow-changes.js';
import { flowProposalResult } from '../../server/providers/crm/office-flow-proposal.js';
import {
  flowDefinition,
  flowVersion,
} from '../../server/providers/crm/office-flows.js';
import { insertionScope } from '../../server/providers/crm/office-insert-plan.js';
import {
  officeStep,
  officeStepDefaults,
} from '../../server/providers/crm/office-steps.js';
import {
  data,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';

register();

it('T06 reviews a branch insertion, saves a correction and restores the original as a new inactive revision', async () => {
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) =>
      mutate(session, flows + path, value);
    const read = async (result: Promise<Response>) => data(await result);
    const review = async (input: unknown) =>
      flowProposalResult.parse(await read(post('/proposal', input)));
    const confirm = (input: object, proof: string | null) =>
      post('/proposal/save', { ...input, proof, confirm: true });

    const profileId = randomUUID();
    const flowId = randomUUID();
    const name = 'Synthetische Leserin';
    const slot = '012345abcdef';
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, 'office.r14.' + profileId + '.1.0.' + slot, {
        Name: name,
        Modell: 'Lokal',
        Aktionen: 'lesen',
        Skills: 'Abgleich',
        Anweisung: 'Nur synthetische Positionsnummern abgleichen',
      });

    const make = (
      type: ReturnType<typeof officeStep.parse>['type'],
      instruction: string,
    ) => ({ ...officeStepDefaults(), id: randomUUID(), type, instruction });
    const output = make('Zielaktion', 'Prüfbericht anzeigen');
    const question = {
      ...make('Rückfrage', 'Welche Positionsnummer wurde freigegeben?'),
      routes: { next: output.id },
    };
    const wait = {
      ...make('Warten', 'Auf Freigabenummer warten'),
      days: 2,
      routes: { next: output.id, onSignal: question.id },
    };
    const compare = {
      ...make('Regel', 'Belegte Mengen vergleichen'),
      routes: { next: output.id },
    };
    const decision = {
      ...make('Entscheidung', 'Wie viele Lieferpositionen passen?'),
      no: 'Weiter',
      many: 'Weiter',
      routes: { yes: compare.id, no: question.id, many: wait.id },
    };
    const agent = {
      ...make('Agent', 'Positionsnummer aus dem Musterbeleg lesen'),
      agent: name,
      agentSlot: slot,
      action: 'Lesen',
      routes: { next: decision.id },
    };
    const definition = flowDefinition.parse({
      name: 'Synthetische Positionsprüfung',
      instructions: 'Belege nach Lieferposition prüfen',
      profileId,
      profileName: 'Prüfprofil',
      kind: 'workflow',
      start: 'manual',
      event: '',
      goals: ['O1'],
      mapping: [],
      steps: [agent, decision, compare, wait, question, output],
    });
    const original = flowVersion.parse(
      await read(post('', { flowId, expectedRevision: 0, definition })),
    );
    const forRevision = ({ revision, definition }: typeof original) => ({
      flowId,
      expectedRevision: revision,
      definition,
    });

    const steps = original.definition.steps!;
    const insertion = insertionScope(steps, new Set(steps.map(({ id }) => id)));
    const changes = insertion?.compile({
      from: 2,
      via: 'many',
      to: 4,
      insert: [
        { type: 'Rückfrage', instruction: 'Welche Freigabenummer gilt?' },
        { type: 'Warten', instruction: 'Freigabenummer prüfen', days: 3 },
      ],
    });
    if (!changes) throw new Error('Expected a proposal for the many branch');
    expect(changes.addSteps).toHaveLength(2);
    const [newQuestion, newWait] = changes.addSteps;
    const proposal = { ...forRevision(original), changes };
    const invalid = {
      ...proposal,
      changes: {
        ...changes,
        addSteps: [
          newQuestion,
          {
            ...newWait,
            changes: { ...newWait.changes, routes: { next: decision.id } },
          },
        ],
      },
    };
    expect((await post('/proposal', invalid)).status).toBe(400);

    const reviewed = await review(proposal);
    expect(reviewed.preview.ok).toBe(true);
    expect(
      reviewed.definition.steps?.map(({ id, routes }) => [id, routes]),
    ).toEqual([
      [agent.id, agent.routes],
      [decision.id, { ...decision.routes, many: newQuestion.id }],
      [compare.id, compare.routes],
      [newQuestion.id, { next: newWait.id }],
      [newWait.id, { next: wait.id }],
      [wait.id, wait.routes],
      [question.id, question.routes],
      [output.id, undefined],
    ]);
    expect((await confirm(invalid, reviewed.proof)).status).toBe(400);
    const extended = flowVersion.parse(
      await read(confirm(proposal, reviewed.proof)),
    );
    expect(extended.revision).toBe(2);
    expect(extended.definition.steps).toEqual(reviewed.definition.steps);

    const proposedCorrection = {
      ...extended.definition,
      steps: [
        steps[0],
        steps[1],
        {
          ...steps[3],
          days: 4,
          stop: 'Nie' as const,
          routes: { next: output.id },
        },
        steps[2],
        {
          ...steps[4],
          instruction: 'Welche Auftragsposition wurde freigegeben?',
        },
        steps[5],
      ],
    };
    const correction = reviewedFlowProposal(
      extended.definition,
      extended,
      proposedCorrection,
    );
    expect(correction.changes).toMatchObject({
      moveSteps: [{ id: wait.id, beforeId: compare.id }],
      removeSteps: [newQuestion.id, newWait.id],
      steps: expect.arrayContaining([
        { id: decision.id, changes: { routes: decision.routes } },
        {
          id: wait.id,
          changes: { days: 4, stop: 'Nie', routes: { next: output.id } },
        },
      ]),
    });
    const correctedReview = await review(correction);
    expect(correctedReview.preview.ok).toBe(true);
    expect(correctedReview.definition.steps).toEqual(proposedCorrection.steps);
    expect((await confirm(correction, reviewed.proof)).status).toBe(409);
    const corrected = flowVersion.parse(
      await read(confirm(correction, correctedReview.proof)),
    );
    expect(corrected.revision).toBe(3);
    expect((await post('/proposal', correction)).status).toBe(409);

    // The History action opens the original definition and submits it
    // through the normal form with the latest revision as its basis.
    const history = async () =>
      flowVersion
        .array()
        .parse(await data(await session.fetch(flows)))
        .filter((entry) => entry.flowId === flowId);
    const revisions = await history();
    expect(revisions.map(({ revision }) => revision)).toEqual([3, 2, 1]);
    expect(revisions.map(({ definition }) => definition.steps)).toEqual([
      proposedCorrection.steps,
      extended.definition.steps,
      original.definition.steps,
    ]);
    const restore = await read(
      post('', {
        flowId,
        expectedRevision: revisions[0].revision,
        definition: revisions[2].definition,
      }),
    );
    expect(flowVersion.parse(restore)).toMatchObject({
      revision: 4,
      definition: original.definition,
    });
    const restored = await history();
    expect(restored.map(({ revision, active }) => [revision, active])).toEqual([
      [4, false],
      [3, false],
      [2, false],
      [1, false],
    ]);
    expect(restored[0].definition).toEqual(original.definition);
    expect(restored.slice(1)).toEqual(revisions);
    expect(
      await app.database
        .query()
        .selectFrom('officeFlowStates')
        .select('state')
        .where('flowId', '=', flowId)
        .execute(),
    ).toEqual([]);
  } finally {
    await app.close();
  }
}, 30_000);
