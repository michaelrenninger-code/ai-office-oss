// @vitest-environment node
import { isolatedCheckpoints } from '../../server/providers/crm/office-report-trial.js';
import { randomUUID } from 'node:crypto';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import type {
  GraphCheckpoint,
  GraphResult,
} from '../../server/providers/crm/office-b7-graph.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import {
  runTrial,
  trialEntry,
} from '../../server/providers/crm/office-trials.js';
import {
  agents,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';

register();

async function data(pending: Promise<Response>) {
  const response = await pending;
  const payload = await response.json();
  expect(response.status === 200 ? response.status : payload).toBe(200);
  return payload.data;
}

it('E09.06 saves a new maintenance workflow, asks for the missing report and blocks revoked attachment access', async () => {
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) => mutate(session, path, value);
    const container = app.application.container;
    const profileName = 'Synthetische Wartungswerkstatt';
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
    const slot = '9c2300060001';
    const reader = 'Werkstattprüfung';
    await data(
      post(agents, {
        action: 'save',
        profileId,
        slot,
        expectedUserId: personId,
        expected: null,
        value: {
          Name: reader,
          Aufgabe: 'Wartungsberichte abgleichen.',
          Anweisung: 'Nur die bereitgestellten Belege lesen.',
          Modell: 'Lokal',
          Werkzeuge: 'Postfach',
          Skills: 'Abgleich',
          Aktionen: 'lesen',
        },
      }),
    );
    const preferences = container.resolve(userPreferencesServiceToken);
    const setRights = (attachments: boolean) =>
      preferences.set(personId, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': attachments
          ? 'Tabelle lesen, Anhänge'
          : 'Tabelle lesen',
      });
    await setRights(true);

    const draft = {
      flowId: randomUUID(),
      expectedRevision: 0,
      definition: {
        name: 'Neuer Ablauf',
        profileId,
        profileName,
        kind: 'workflow',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Eingaben der isolierten Probe lesen.',
      },
    };
    const develop = async (value: unknown) =>
      developerResult.parse(
        await data(post(flows + '/proposal/develop', value)),
      );
    const catalog = await develop(draft);
    expect(catalog.status).toBe('catalog');
    const goal =
      'Wenn unser Montageteam vom Service zurückkommt, gleiche die Seriennummer am Gerät mit dem Prüfbericht im Anhang ab. Frag nach der Anlage, wenn der passende Bericht fehlt. Zeig das Ergebnis intern an.';
    const command = {
      ...draft,
      goal,
      operationId: randomUUID(),
      context: catalog.context,
    };

    const modelId = 'local/maintenance-fixture';
    const identity = {
      personId,
      profileId,
      mandateId: 'personal:' + personId,
      operationId: command.operationId,
      runId: 'developer:' + draft.flowId,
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

    const planReply = {
      name: 'Prüfbericht zum Gerät',
      instructions:
        'Nur den zugänglichen Anhang zum Gerät anhand der Seriennummer prüfen.',
      append: [
        {
          key: 'compare',
          type: 'Agent',
          scope: ['Schlüssel', 'Beleg', 'Anhang'],
          instruction:
            'Vergleiche die Seriennummer des Geräts mit der Seriennummer im Prüfbericht des Anhangs.',
          to: { next: 'decide' },
        },
        {
          key: 'decide',
          type: 'Entscheidung',
          rule: 'Eindeutiger Treffer',
          instruction: 'Liegt genau ein Prüfbericht zur Seriennummer vor?',
          yes: 'Weiter',
          no: 'Weiter',
          many: 'Weiter',
          unknown: 'Rückfrage',
          to: { yes: 'show', no: 'ask', many: 'ask' },
        },
        {
          key: 'ask',
          type: 'Rückfrage',
          instruction:
            'Kannst du die fehlende Anlage mit dem Prüfbericht zur Seriennummer nachreichen?',
          to: { next: 'show' },
        },
        {
          key: 'show',
          type: 'Zielaktion',
          instruction: 'Zeige nur den belegten Abgleich intern an.',
        },
      ],
    };
    const gateway = container.resolve(agentsToken).models.gateway;
    vi.spyOn(gateway, 'catalog').mockResolvedValue({
      services: [
        {
          name: 'local',
          title: 'Fixture',
          provider: 'local',
          models: [
            {
              value: 'maintenance-fixture',
              label: 'Fixture',
              kind: 'chat',
              dimensions: null,
            },
          ],
        },
      ],
    });
    const answer = vi.fn(async ({ prompt }: ModelCall) => {
      expect(prompt).toContain(goal);
      return JSON.stringify(planReply);
    });
    vi.spyOn(gateway, 'languageModel').mockImplementation(async (reference) =>
      languageModelOf(reference, answer),
    );
    let plan = await develop(command);
    if (plan.status === 'question') {
      expect(plan.question.choices.map(({ id }) => id)).toContain(
        'agent:' + slot,
      );
      plan = await develop({
        ...command,
        answer: { questionId: plan.question.id, optionId: 'agent:' + slot },
      });
    }
    if (plan.status !== 'preview')
      throw Error('reason' in plan ? plan.reason : plan.status);
    expect(answer).toHaveBeenCalledOnce();
    expect(plan.review.preview.ok).toBe(true);
    const saved = flowVersion.parse(
      await data(
        post(flows + '/proposal/save', {
          ...draft,
          changes: plan.changes,
          proof: plan.review.proof,
          confirm: true,
        }),
      ),
    );
    expect(saved).toMatchObject({
      flowId: draft.flowId,
      revision: 1,
      definition: { name: planReply.name, goals: ['O1'] },
    });
    const readFlow = async () =>
      flowVersion
        .array()
        .parse(await data(session.fetch(flows)))
        .find(({ flowId }) => flowId === draft.flowId);
    const reopened = await readFlow();
    expect(reopened).toMatchObject({
      revision: 1,
      active: false,
      definition: saved.definition,
    });
    const [compare, decide, ask, show] = saved.definition.steps ?? [];
    expect(compare).toMatchObject({
      agentSlot: slot,
      action: 'Lesen',
      scope: ['Schlüssel', 'Beleg', 'Anhang'],
      routes: { next: decide.id },
      instruction: expect.stringMatching(/Seriennummer.*Prüfbericht/),
    });
    expect(decide.routes).toEqual({ yes: show.id, no: ask.id, many: ask.id });
    expect(ask).toMatchObject({
      type: 'Rückfrage',
      instruction: expect.stringContaining('fehlende Anlage'),
    });

    const serial = 'WS-317';
    const intake = 'Wartungsauftrag zur Seriennummer ' + serial;
    const wrongReport = 'Prüfbericht R-10: Seriennummer WS-371.';
    const rightReport = 'Prüfbericht R-11: Seriennummer ' + serial + '.';
    const actor = crmActor(container.resolve(authorizationToken), session.user);
    const trialQuery = new URLSearchParams({
      profileId,
      flowId: saved.flowId,
      revision: String(saved.revision),
    });
    const readHistory = () => session.fetch(flows + '/trial?' + trialQuery);
    // Unstructured text cannot select a reviewer.
    const rejectedGraph = await post(flows + '/trial', {
      profileId,
      flowId: saved.flowId,
      revision: saved.revision,
      eventId: randomUUID(),
      trigger: 'manual',
      source: rightReport,
    });
    expect(rejectedGraph.status).toBe(409);

    const structured = (serials: string[], eventId = randomUUID()) => ({
      profileId,
      flowId: saved.flowId,
      revision: saved.revision,
      eventId,
      trigger: 'manual',
      source: JSON.stringify({
        kind: 'serial-report',
        serial,
        attachments: serials.map((key, i) => ({
          id: randomUUID(),
          name: 'Bericht-' + i + '.txt',
          content: 'Prüfbericht R-' + (10 + i) + '\nSeriennummer: ' + key,
        })),
      }),
    });
    const checkReport = (request: ReturnType<typeof structured>) =>
      data(post(flows + '/trial', request));
    const present = structured(['WS-371', serial]);
    expect(await checkReport(present)).toMatchObject({
      status: 'completed',
      outputs: [{ text: 'Prüfbericht R-11\nSeriennummer: WS-317' }],
    });
    const missing = structured(['WS-371']);
    const open = { status: 'blocked', reason: ask.instruction, outputs: [] };
    expect(await checkReport(missing)).toMatchObject(open);
    expect(await checkReport(missing)).toMatchObject(open);
    expect(
      (await post(flows + '/trial', structured([serial], missing.eventId)))
        .status,
    ).toBe(409);
    expect(await checkReport(structured([serial, serial]))).toMatchObject(open);
    expect(await checkReport(structured([]))).toMatchObject(open);
    expect(
      await checkReport({
        ...structured([]),
        source: JSON.stringify({
          kind: 'serial-report',
          serial,
          attachments: [],
          matches: 1,
        }),
      }),
    ).toMatchObject({ status: 'blocked', outputs: [] });
    const ledger = isolatedCheckpoints(app.database);
    const graphIdentity = {
      ownerId: personId,
      profileId,
      flowId: saved.flowId,
      revision: saved.revision,
      eventId: missing.eventId,
    };
    const pending = await ledger.load(graphIdentity);
    expect(pending).toMatchObject({ status: 'question', cursor: ask.id });
    if (!pending) throw Error('Missing checkpoint');
    expect(
      await ledger.save(graphIdentity, pending.sequence - 1, pending),
    ).toBe(false);
    expect(await ledger.load(graphIdentity)).toEqual(pending);
    expect(
      await ledger.load({ ...graphIdentity, ownerId: randomUUID() }),
    ).toBeUndefined();
    expect(
      (await data(readHistory())).find(
        (r: { eventId: string }) => r.eventId === present.eventId,
      ),
    ).toMatchObject({ status: 'completed' });
    // Answers and match counts here stand in for the model. The real graph
    // consumes them to exercise routing. This supplies no source lookup.
    const run = async (reports: string[], matches: number) => {
      const source = [intake, ...reports].join('\n');
      const eventId = randomUUID();
      const replies = vi.fn(
        async (brief: { stepId: string; source: { content: string } }) => {
          expect(brief.stepId).toBe(compare.id);
          expect(brief.source.content).toBe(source);
          return {
            stepId: brief.stepId,
            matches,
            text: matches ? rightReport : intake,
          };
        },
      );
      const checkpointId = 'test:maintenance-graph:' + eventId;
      const readCheckpoint = async (query = app.database.query()) => {
        const row = await query
          .selectFrom('crmSettings')
          .select('value')
          .where('id', '=', checkpointId)
          .executeTakeFirst();
        return row
          ? (JSON.parse(String(row.value)) as GraphCheckpoint)
          : undefined;
      };
      let graph: GraphResult | undefined;
      const report = await runTrial(
        app.database,
        actor,
        {
          profileId,
          flowId: saved.flowId,
          revision: saved.revision,
          eventId,
          trigger: 'manual',
          source,
        },
        undefined,
        undefined,
        replies,
        {
          event: { type: 'start' },
          now: 0,
          load: () => readCheckpoint(),
          save: (_, sequence, next) =>
            app.database.transaction(async ({ query }) => {
              const checkpoint = await readCheckpoint(query);
              if ((checkpoint?.sequence ?? null) !== sequence) return false;
              const value = {
                value: JSON.stringify(next),
                updatedAt: new Date().toISOString(),
              };
              if (checkpoint)
                await query
                  .updateTable('crmSettings')
                  .set(value)
                  .where('id', '=', checkpointId)
                  .execute();
              else
                await query
                  .insertInto('crmSettings')
                  .values({ id: checkpointId, ...value })
                  .execute();
              return true;
            }),
          observe: (result) => {
            graph = result;
          },
        },
      );
      return {
        eventId,
        replies,
        graph,
        report,
        checkpoint: await readCheckpoint(),
      };
    };

    const complete = await run([wrongReport, rightReport], 1);
    expect(complete.replies).toHaveBeenCalledOnce();
    expect(complete.graph?.status).toBe('completed');
    expect(complete.report).toMatchObject({
      status: 'completed',
      outputs: [{ goal: 'O1', text: rightReport }],
    });
    const absent = await run([wrongReport], 0);
    expect(absent.replies).toHaveBeenCalledOnce();
    expect(absent.graph).toMatchObject({
      status: 'question',
      cursor: ask.id,
      reason: ask.instruction,
    });
    expect(absent.report).toMatchObject({ status: 'blocked', outputs: [] });

    expect(absent.checkpoint).toMatchObject({
      status: 'question',
      cursor: ask.id,
    });
    const history = trialEntry.array().parse(await data(readHistory()));
    expect(
      history.find(({ eventId }) => eventId === complete.eventId),
    ).toMatchObject({ status: 'completed', outputs: [{ text: rightReport }] });
    expect(history.some(({ eventId }) => eventId === absent.eventId)).toBe(
      false,
    );

    await setRights(false);
    const denied = structured([serial]);
    expect(await checkReport(denied)).toMatchObject({
      status: 'blocked',
      outputs: [],
    });
    expect(
      await ledger.load({ ...graphIdentity, eventId: denied.eventId }),
    ).toBeUndefined();
    const revoked = await run([rightReport], 1);
    expect(revoked.replies).not.toHaveBeenCalled();
    expect(revoked.graph).toBeUndefined();
    expect(revoked.report).toMatchObject({
      status: 'blocked',
      reason: 'Rolle oder Quellenzugriff im Fachprofil gesperrt.',
      outputs: [],
    });
    expect(revoked.checkpoint).toBeUndefined();
    expect((await readHistory()).status).toBe(403);
    expect(await readFlow()).toEqual(reopened);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    await app.close();
    vi.restoreAllMocks();
  }
}, 60000);
