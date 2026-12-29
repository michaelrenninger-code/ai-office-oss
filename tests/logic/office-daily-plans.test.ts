// @vitest-environment node
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { officeAgentProposalResult } from '../../server/providers/crm/office-editor-store-agent-proposal.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { it, expect, vi } from 'vitest';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { dailyCatalog } from '../../server/providers/crm/office-daily-setup.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import {
  agents,
  flows,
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

import { bundles, dailyPlans } from '../fixtures/office-daily-plans.js';
it('previews and reopens profile-bound daily requests with an offline developer model', async () => {
  const app = await startEditorTestApp();
  const offline = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('offline'));
  try {
    const session = await editorSession(app);
    const post = (path: string, value: unknown) => mutate(session, path, value);

    const personId = session.user.id;
    const savedIds = new Map<string, string>();
    const catalogNames = ['DEMOMETAL', 'DEMOPOLY'] as const;
    let operation = '';
    let responseBody = '';
    const answer = vi.fn(async (call: ModelCall) => {
      expect(call.prompt).toContain(operation);
      return responseBody;
    });
    const container = app.application.container;
    const gateway = container.resolve(agentsToken).models.gateway;
    const modelId = 'local/test';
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

    for (const profileName of catalogNames) {
      const { profileId } = await data(
        post('/systemSettings/officeDirectory', {
          action: 'new',
          name: profileName,
          kind: 0,
          private: false,
          blank: true,
        }),
      );

      const library = dailyCatalog.parse(
        await data(
          session.fetch(flows + '/proposal/daily?profileId=' + profileId),
        ),
      );
      expect(
        library.plans.filter((p) => p.moduleKey === 'acquisition'),
      ).toHaveLength(profileName === 'DEMOMETAL' ? 8 : 2);
      await container
        .resolve(userPreferencesServiceToken)
        .set(personId, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Tabelle lesen, Mailtext, Anhänge, Aufgabe',
        });
      const identity = {
        personId,
        mandateId: 'personal:' + personId,
        profileId,
        runId: randomUUID(),
        operationId: randomUUID(),
      };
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

      await write(modelAuthorizationId(identity, 'developer-plan'), grant);

      const subject = {
        profileId,
        slot: profileName === 'DEMOMETAL' ? 'a01100000001' : 'b01100000001',
        expectedUserId: personId,
        expected: null,
      };
      // The authorized operator chooses read-only access. The model cannot grant it.
      const draft = { Werkzeuge: 'Postfach', Aktionen: 'lesen' };
      operation =
        'Erstelle für ' +
        profileName +
        ' einen Fachagenten zur Belegprüfung. Frage nach den Fähigkeiten.';
      const changes = {
        name: profileName + ' Belegprüfung',
        task:
          profileName === 'DEMOMETAL'
            ? 'Prüfe Hersteller und Bauteilbedarf.'
            : 'Prüfe Tagesvorgänge und offene Belege.',
        instruction: 'Nur im aktuellen Profil zugeordnete Originale prüfen.',
        model: 'local',
        skills: ['extract', 'reconcile'],
      };
      responseBody = JSON.stringify({
        question: 'Welche Fähigkeiten soll der Agent einsetzen?',
        reason:
          'Nur die ausgewählten Fähigkeiten stehen den Abläufen zur Verfügung.',
        recommended: 1,
        choices: [
          {
            label: 'Belege',
            consequence: 'Nur auslesen und abgleichen.',
            changes,
          },
          {
            label: 'Belege und Recherche',
            consequence: 'Auch recherchieren und formulieren.',
            changes: {
              ...changes,
              skills: [...changes.skills, 'research', 'compose'],
            },
          },
        ],
      });
      const propose = async (input: unknown) =>
        officeAgentProposalResult.parse(
          await data(post(agents + '/proposal', input)),
        );
      const proposal = await propose({
        action: 'develop',
        subject,
        draft,
        goal: operation,
        operationId: randomUUID(),
      });
      if (proposal.status !== 'developed') throw Error(proposal.status);
      const selected = proposal.choices[1];
      const accepted = await propose({
        action: 'accept',
        subject,
        draft,
        changes: selected.changes,
        reviewId: selected.review.reviewId,
        context: proposal.context,
        confirm: true,
      });
      if (accepted.status !== 'accepted') throw Error(accepted.status);
      expect(accepted.patch).toMatchObject({
        Name: changes.name,
        Aufgabe: changes.task,
      });
      await data(
        post(agents, {
          action: 'save',
          ...subject,
          value: { ...draft, ...accepted.patch },
        }),
      );
      const savedAgents = await data(
        session.fetch(agents + '?profileId=' + profileId),
      );
      expect(savedAgents).toHaveLength(1);
      expect(savedAgents[0].value).toMatchObject({
        ...draft,
        Name: changes.name,
      });
      const assigned = bundles[profileName].flatMap((b) => b[2].split(' '));
      expect(assigned.sort()).toEqual(
        dailyPlans[profileName].map((p) => p[0]).sort(),
      );
      for (const [kind, title, ids] of bundles[profileName]) {
        const key = profileName + ' ' + ids;
        const plan = library.plans.find(
          (p) => p.kind === kind && p.name === title,
        );
        if (!plan) throw Error(key);
        const moduleKey = plan.moduleKey;
        const rule = ids
          .split(' ')
          .map((id) => dailyPlans[profileName].find((p) => p[0] === id)![2])
          .join(' ');
        const base = {
          flowId: randomUUID(),
          expectedRevision: 0,
          definition: {
            name: 'Prüfung',
            profileId,
            profileName,
            kind,
            start:
              kind === 'chat'
                ? 'dialog'
                : kind === 'automation'
                  ? 'both'
                  : 'manual',
            event:
              kind === 'automation'
                ? ids === 'TS'
                  ? 'Lieferprüfung um 07.30 Uhr'
                  : ids === '43'
                    ? 'Neue Quellfassung'
                    : 'CRM-Änderung'
                : '',
            goals: ['O1'],
            mapping: [],
            instructions: 'Vertraulicher Mustertext',
          },
        };
        const develop = flows + '/proposal/develop';
        const run = async (body: unknown) =>
          developerResult.parse(await data(post(develop, body)));
        const catalog = await run(base);

        operation =
          'Richte im aktiven Profil den Ablauf „' +
          title +
          '“ ein. ' +
          rule +
          ' Nur zur Prüfung vorlegen.';
        const cmd = {
          ...base,
          goal: operation,
          operationId: randomUUID(),
          context: catalog.context,
        };
        responseBody = JSON.stringify({
          name: title,
          isTemplate: true,
          moduleKey,
          instructions: rule,
          append: [
            {
              type: kind === 'automation' ? 'Regel' : 'Agent',
              ...(kind !== 'automation' && {
                skills: [plan.skill],
              }),
              instruction: rule,
            },
            {
              type: 'Zielaktion',
              instruction:
                'Zeige das Ergebnis mit Fundstelle und offenen Fragen. Keine Außenwirkung.',
            },
          ],
          decision: {
            kind: 'goal',
            optionIds: ['O1', 'O5'],
            recommendedId: 'O1',
          },
        });
        const choice = await run(cmd);
        if (choice.status !== 'question')
          throw Error(key + JSON.stringify(choice).slice(-600));
        expect(choice.question.choices.map((c) => c.id)).toEqual([
          'O1',
          'O5',
          'later',
        ]);
        const result = await run({
          ...cmd,
          answer: { questionId: choice.question.id, optionId: 'O1' },
        });
        if (result.status !== 'preview')
          throw Error(key + JSON.stringify(result).slice(-600));
        expect(result.review.preview.ok).toBe(true);
        const saved = flowVersion.parse(
          await data(
            post(flows + '/proposal/save', {
              ...base,
              changes: result.changes,
              proof: result.review.proof,
              confirm: true,
            }),
          ),
        );
        expect(saved.active).not.toBe(true);
        expect(saved.definition).toMatchObject({
          name: title,
          isTemplate: true,
          moduleKey,
          profileId,
          kind,
          instructions: rule,
        });
        if (kind !== 'automation') {
          expect(saved.definition.steps?.[0].agentSlot).toBe(subject.slot);
          expect(saved.definition.steps?.[0].skills).toContain(plan.skill);
        }
        savedIds.set(saved.flowId, profileId);
      }
    }
    const reopened = flowVersion
      .array()
      .parse(await data(session.fetch(flows)))
      .filter((f) => savedIds.has(f.flowId));
    expect(reopened).toHaveLength(27);
    for (const f of reopened) {
      const d = f.definition;
      expect(d.profileId).toBe(savedIds.get(f.flowId));
      const foreign = reopened.find(
        (x) => x.definition.profileId !== d.profileId,
      )!.definition.profileId;
      const source = 'Synthetische Prüfung · ' + d.name;
      const trial = {
        profileId: d.profileId,
        flowId: f.flowId,
        revision: f.revision,
        eventId: randomUUID(),
        trigger: d.kind === 'chat' ? 'dialog' : d.event || 'manual',
        source,
        ...(d.kind !== 'automation' && {
          modelReply: JSON.stringify({ text: source }),
        }),
      };
      const review = await data(post(flows + '/trial', trial));
      expect(review).toMatchObject({
        status: 'completed',
        outputs: [
          { channel: d.kind === 'chat' ? 'Fachchat' : 'Anzeige', text: source },
        ],
      });
      const blocked = await post(flows + '/trial', {
        ...trial,
        eventId: randomUUID(),
        profileId: foreign,
      });
      if (blocked.status === 200)
        expect((await blocked.json()).data).toMatchObject({
          status: 'blocked',
          outputs: [],
        });
      else expect([403, 404, 409]).toContain(blocked.status);
    }

    for (const name of catalogNames) {
      const initial = reopened.find(
        (f) =>
          f.definition.profileName === name && f.definition.kind === 'workflow',
      )!;
      let current = initial;
      for (const title of [
        initial.definition.name + ' geprüft',
        initial.definition.name,
      ]) {
        const base = {
          flowId: current.flowId,
          expectedRevision: current.revision,
          definition: current.definition,
        };
        const develop = flows + '/proposal/develop';
        const { context } = developerResult.parse(
          await data(post(develop, base)),
        );
        operation = 'Ändere ausschließlich den Namen zu „' + title + '“.';
        responseBody = JSON.stringify({ name: title });
        const result = developerResult.parse(
          await data(
            post(develop, {
              ...base,
              goal: operation,
              operationId: randomUUID(),
              context,
            }),
          ),
        );
        if (result.status !== 'preview')
          throw Error('Missing rename review ' + result.status);
        current = flowVersion.parse(
          await data(
            post(flows + '/proposal/save', {
              ...base,
              changes: result.changes,
              proof: result.review.proof,
              confirm: true,
            }),
          ),
        );
        expect(current.flowId).toBe(initial.flowId);
        expect(current.definition).toEqual({
          ...initial.definition,
          name: title,
        });
      }
      expect(current.revision).toBe(3);
    }
    expect(answer).toHaveBeenCalledTimes(33);
    expect(offline).not.toHaveBeenCalled();
  } finally {
    await app.close();
    vi.restoreAllMocks();
  }
}, 240000);
