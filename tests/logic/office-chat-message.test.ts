import { provisionSyntheticSeller } from './acquisition-owner.js';
import { z } from 'zod';
import { crmToken } from '../../server/providers/crm/index.js';
import { processSchema } from '../../server/providers/crm/acquisition-process.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { officeModelSetup } from '../../server/providers/crm/office-model-setup.js';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { DEFAULT_ADMIN_CREDENTIALS } from '@nocobase/app-plugin-authentication/testing';
import { jsonValue } from '../../server/providers/crm/values.js';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { editorRevision } from '../../server/providers/crm/office-editor-check.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { officeStepDefaults } from '../../server/providers/crm/office-steps.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { expect, it, vi } from 'vitest';
import {
  origin,
  editorSession,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { profileDraft } from './helpers/coding06-mail-context.js';
import { chatList } from '../../server/providers/crm/office-chat.js';
import { chatHistory } from '../../server/providers/crm/office-chat-history.js';
register();

it.each(['general', 'specialist', 'project', 'configured project'] as const)(
  'uses only an explicit text chat grant for %s and rechecks access',
  async (kind) => {
    const configuredProject = kind === 'configured project';
    const projectChat = kind === 'project' || configuredProject;
    const app = await startEditorTestApp();
    let unregister: (() => void) | undefined;
    try {
      const q = app.database.query();
      let cookie = '';
      // Direct application requests bypass the fixture's desktop signer.
      const api = async (path: string, body?: unknown, signal?: AbortSignal) =>
        app.application.fetch(
          new Request(origin + '/api' + path, {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              origin,
              ...(cookie ? { cookie } : {}),
              ...(body === undefined
                ? {}
                : {
                    'content-type': 'application/json',
                    'Idempotency-Key': randomUUID(),
                  }),
            },
            body: JSON.stringify(body),
            signal,
          }),
        );
      expect(await (await api('/officeSurface')).json()).toEqual({
        data: { surface: 'chat' },
      });
      expect((await api('/officeChat')).status).toBe(401);
      const signed = await api(
        '/auth/sign-in/email',
        DEFAULT_ADMIN_CREDENTIALS,
      );
      expect(signed.status).toBe(200);
      cookie = signed.headers
        .getSetCookie()
        .map((v) => v.split(';', 1)[0])
        .join('; ');
      expect(cookie).toBeTruthy();
      const [person] = await q
        .selectFrom('user')
        .select('id')
        .where('email', '=', DEFAULT_ADMIN_CREDENTIALS.email)
        .execute();
      const ownerId = String(person.id);
      expect((await api('/systemSettings/officeFlows')).status).toBe(403);
      expect((await api('/workspace/acquisition/projects')).status).toBe(403);
      expect((await api('/workspace/acquisition')).status).toBe(403);
      expect(
        (await api('/officeSurface')).headers.get('cache-control'),
      ).toContain('no-store');
      const scope = randomUUID().replaceAll('-', '').repeat(2);
      const profileId = randomUUID();
      const name = 'Nord';
      const originalAccount = randomUUID();
      const originalMessage = randomUUID();
      const gmailId = '1122334455667788';
      const acqIds = [
        'a'.repeat(64),
        'b'.repeat(64),
        'c'.repeat(64),
        'd'.repeat(64),
      ];
      const eventAt = '2026-12-29T10:00:00Z';
      const crm = app.application.container.resolve(crmToken);
      const admin = crmActor(
        app.application.container.resolve(authorizationToken),
        { id: ownerId },
      );
      if (configuredProject)
        await provisionSyntheticSeller(await editorSession(app));
      const companyId = configuredProject
        ? (
            await crm.save(admin, 'companies', {
              name: 'Synthetische Originalfirma',
            })
          ).id
        : '';
      const addEvent = (id: string, revision: number, providerId = '') =>
        q
          .insertInto('officeAcqEvents')
          .values({
            id: id.slice(1) + String(revision),
            eventKey: id,
            mandateId: scope,
            companyId,
            revision,
            at: eventAt,
            payload: JSON.stringify({
              at: eventAt,
              kind: providerId ? 'EIN' : 'CRM',
              proof: providerId ? 'ORIGINAL' : 'CRM_AUSZUG',
              gmailId: providerId,
              threadId: providerId ? 'Privater Thread' : '',
              title: 'Ungeprüfter Betreff',
              summary: 'Ungeprüfte Zusammenfassung',
              detail: 'Ungeprüfter Mailtext',
              source: 'Ungeprüfter Quelltext',
              labels: ['HVT'],
              people: [],
              hints: [{ detail: 'Ungeprüfter Hinweis' }],
            }),
          })
          .execute();
      await q
        .insertInto('officeAcqMandates')
        .values({
          id: scope,
          slug: 'chat',
          ownerId,
          label: 'Chat Test',
          programIndustries: '[]',
        })
        .execute();
      if (configuredProject) {
        await q
          .insertInto('officeAcqMembers')
          .values({
            id: randomUUID(),
            mandateId: scope,
            companyId,
            externalId: 'original-firm',
            industry: '',
          })
          .execute();
        await q
          .insertInto('mailAccounts')
          .values({
            id: originalAccount,
            userId: ownerId,
            providerType: 'office-gmail',
            providerName: 'Synthetic Gmail',
            credentialReference: 'fixture-no-credential',
            address: 'synthetic@example.test',
            scopes: '[]',
            status: 'active',
            createdAt: eventAt,
            updatedAt: eventAt,
          })
          .execute();
        await q
          .insertInto('mailMessages')
          .values({
            id: originalMessage,
            accountId: originalAccount,
            providerMessageId: gmailId,
            internetMessageId: '<message@example.test>',
            providerConversationId: 'synthetic-thread',
            subject: 'Ungeprüfter Betreff',
            sender: '{"address":"external@example.test"}',
            recipients: '{"to":[],"cc":[],"bcc":[]}',
            replyTo: '[]',
            references: '[]',
            attachments: '[]',
            draft: false,
            receivedAt: eventAt,
            sortAt: eventAt,
            createdAt: eventAt,
            updatedAt: eventAt,
          })
          .execute();
        await addEvent(acqIds[0], 1);
        await addEvent(acqIds[1], 1);
        await addEvent(acqIds[2], 1, gmailId);
        await addEvent(acqIds[3], 1, '0123456789abcdef');
      }
      await q
        .insertInto('officeProfileBindings')
        .values({
          id: profileId,
          ownerId,
          scope,
          revision: 1,
          config: JSON.stringify({
            ...profileDraft(configuredProject ? originalAccount : 'mail', name),
            ...(configuredProject ? { companies: [companyId] } : {}),
            id: profileId,
            scope,
          }),
        })
        .execute();
      await q
        .insertInto('officeProfileData')
        .values({
          ownerId,
          profileId,
          revision: 1,
          model: JSON.stringify({
            info: { name, private: false, kind: 1 },
            tables: [],
            receipts: [],
          }),
        })
        .execute();

      const flowId = randomUUID();
      if (kind !== 'general') {
        const agentSlot = '111111111111';
        const agent = 'Angebotsfragen';
        await q
          .insertInto('userPreferences')
          .values({
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            userId: ownerId,
            key: 'office.r14.' + profileId + '.1.0.' + agentSlot,
            value: JSON.stringify({
              Name: agent,
              Anweisung: 'Nur im Gespräch antworten.',
              Modell: 'Lokal',
              Aktionen: 'lesen',
              Skills: 'Abgleich',
              Werkzeuge: '',
            }),
          })
          .execute();
        const definition = flowDefinition.parse({
          profileId,
          profileName: name,
          name: 'Fachchat Angebot',
          kind: 'chat',
          start: 'dialog',
          event: '',
          goals: ['O1'],
          mapping: [],
          instructions: 'Vergleiche die eingegebenen Angaben.',
          agent,
          agentSlot,
          steps: [
            {
              ...officeStepDefaults(),
              id: randomUUID(),
              type: 'Agent',
              action: 'Lesen',
              agent,
              agentSlot,
              instruction: 'Vergleiche die Angaben.',
            },
            {
              ...officeStepDefaults(),
              id: randomUUID(),
              type: 'Zielaktion',
              instruction: 'Ergebnis im Gespräch anzeigen.',
            },
          ],
        });
        const actor = crmActor(
          app.application.container.resolve(authorizationToken),
          { id: ownerId },
        );
        const check = await editorRevision(
          app.database,
          actor,
          definition,
          false,
        );
        expect(check.issue).toBe('');
        const saved = { ...definition, agentStamp: check.stamp };
        const [first, second] = definition.steps!;
        for (const [key, d] of [
          [flowId, saved],
          [randomUUID(), { ...saved, name: 'Entwickleragent' }],
          [randomUUID(), { ...saved, name: 'A u d i t o r' }],
          [
            randomUUID(),
            {
              ...saved,
              steps: [first, { ...first, id: randomUUID() }, second],
            },
          ],
          [
            randomUUID(),
            { ...saved, steps: [first, { ...second, agent: 'Administrator' }] },
          ],
          [randomUUID(), { ...saved, goals: ['O1', 'O2'] }],
        ] as const) {
          await q
            .insertInto('officeFlowVersions')
            .values({
              id: randomUUID(),
              ownerId,
              flowId: key,
              revision: 1,
              definition: JSON.stringify(d),
              savedAt: new Date().toISOString(),
            })
            .execute();
          await q
            .insertInto('officeFlowStates')
            .values({
              ownerId,
              flowId: key,
              revision: 1,
              sequence: 1,
              state: 'active',
              changedAt: new Date().toISOString(),
            })
            .execute();
        }
      }
      const projects = projectChat ? [randomUUID(), randomUUID()] : [];
      const contexts = [
        {
          offer: 'Pressteile',
          fact: 'Zeichnung und Toleranz prüfen',
          skill: 'Fertigungsweg vergleichen',
        },
        {
          offer: 'PET-Granulat',
          fact: 'IV und Anwendung prüfen',
          skill: 'Materialqualität erfragen',
        },
      ];
      for (const [index, id] of projects.entries()) {
        await q
          .insertInto('officeAcqProjects')
          .values({
            id,
            ownerId,
            profileId,
            mandateId: scope,
            nameKey: 'project-' + index,
            status: 'active',
            revision: 1,
            definition: JSON.stringify({
              name: 'Vertrieb ' + index,
              description: '',
              goal: '',
              filter: { industry: '', country: '', search: '' },
              chats: [flowId],
              ...(configuredProject
                ? {
                    companies: [companyId],
                    classifications: ['company'],
                    events: [acqIds[index], acqIds[index + 2]],
                    process: {
                      principal: 'Synthetisches Unternehmen ' + index,
                      offer: contexts[index].offer,
                      territory: 'Testmarkt',
                      roles: 'Fachprüfung',
                      limits: 'Keine unbelegte Zusage',
                      knowledge: [
                        {
                          name: 'Fachwissen',
                          content: contexts[index].fact,
                          source: 'Testbeleg',
                          validUntil: '',
                          active: true,
                        },
                        {
                          name: 'Veraltet',
                          content: 'Abgelaufener Kontext',
                          source: 'Altbeleg',
                          validUntil: '2020-12-29',
                          active: true,
                        },
                        {
                          name: 'Inaktiv',
                          content: 'Inaktivierter Kontext',
                          source: 'Altbeleg',
                          validUntil: '',
                          active: false,
                        },
                      ],
                      skills: [
                        {
                          name: 'Fachprüfung',
                          instruction: contexts[index].skill,
                          active: true,
                        },
                        {
                          name: 'Fremder Skill',
                          instruction: 'Andere Aufgabe',
                          active: true,
                        },
                      ],
                      steps: [
                        {
                          name: 'Kundenfrage',
                          kind: 'chat',
                          skill: 'Fachprüfung',
                          source: 'events',
                          target: 'replyBrief',
                          trigger: 'manual',
                          active: true,
                        },
                      ],
                    },
                  }
                : {}),
            }),
            history: '[]',
          })
          .execute();
      }
      const list = await api('/officeChat');
      expect(list.status).toBe(200);
      const { chats } = chatList.parse((await list.json()).data);
      expect(chats.map((c) => c.kind)).toEqual([
        'general',
        ...(kind === 'general' ? [] : ['specialist']),
        ...(projectChat ? ['specialist'] : []),
      ]);
      const id = chats.find((t) =>
        projectChat ? t.projectId === projects[0] : t.kind === kind,
      )!.id;
      const question = {
        id,
        text: 'Wie formuliere ich eine Nachfrage?',
        requestId: randomUUID(),
      };
      const post = () => api('/officeChat/message', question);
      const history = () => api('/officeChat/history', { id });
      for (const forbidden of [
        { delegate: 'developer' },
        { agent: 'auditor' },
        { configuration: { change: true } },
        { proxy: { target: 'settings' } },
      ]) {
        expect(
          (
            await api('/officeChat/message', {
              ...question,
              ...forbidden,
            })
          ).status,
        ).toBe(400);
      }
      const agents = app.application.container.resolve(agentsToken);
      const provider = 'synthetic';
      const answer = vi.fn<(call: ModelCall) => Promise<string>>();
      unregister = agents.models.providers.register({
        type: provider,
        title: 'Synthetic',
        kinds: ['chat'],
        defaultBaseUrl: 'http://127.0.0.1:1',
        create: () => ({
          language: (modelId) => languageModelOf({ provider, modelId }, answer),
        }),
      });
      const service = await agents.models.services.create({
        title: 'Synthetic Chat',
        provider,
        enabled: true,
        models: [{ value: 'text', kind: 'chat' }],
      });
      const context = {
        db: app.database,
        authorization: app.application.container.resolve(authorizationToken),
        agents,
        targetDatabase: ['in-memory'],
      };
      const target = { personId: ownerId, profileId, mandateId: scope };
      const plan = {
        version: 1,
        action: 'set',
        purpose: 'office-chat',
        destination: { provider, region: 'test' },
        authorization: {
          ...target,
          enabled: true,
          price: {
            modelId: service.name + '/text',
            version: 'v1',
            input: '1',
            output: '1',
            tools: '0',
          },
          limits: {
            day: '900000',
            mandate: '900000',
            profile: '900000',
            person: '900000',
            run: '900000',
          },
          maximum: { input: 40000, output: 2000 },
          timeoutMs: 10000,
        },
      };
      const apply = async (cmd: unknown) => {
        const preview = await officeModelSetup(context, cmd);
        expect(preview.status).toBe('preview');
        const applied = await officeModelSetup(context, cmd, preview.approval);
        expect(applied.status).toBe('applied');
        expect(
          (await officeModelSetup(context, cmd, preview.approval)).status,
        ).toBe('unchanged');
        return applied;
      };
      await apply({ ...plan, purpose: 'developer-plan' });
      expect((await post()).status).toBe(403);
      expect(answer).not.toHaveBeenCalled();
      await expect(
        officeModelSetup(context, { ...plan, textAttachment: true }),
      ).rejects.toMatchObject({ code: 'SUBJECT_UNAVAILABLE' });
      expect((await apply(plan)).effects.editorPolicy).toBe('unchanged');
      expect(answer).not.toHaveBeenCalled();
      const assistantPolicy = (mail = false) => {
        const key = plan.authorization.price.modelId;
        return {
          version: 1,
          primary: key,
          fallbacks: [],
          regions: ['test'],
          grants: [
            {
              key,
              provider,
              region: 'test',
              contexts: ['office-chat'],
              dataTypes: mail ? ['text', 'crm', 'mail'] : ['text', 'crm'],
              tools: [],
            },
          ],
        };
      };
      if (configuredProject) {
        expect(
          chats.filter(({ workspaceRevision }) => workspaceRevision === 1),
        ).toHaveLength(2);
        // A text-only approval is insufficient for the project knowledge.
        expect((await post()).status).toBe(403);
        expect(answer).not.toHaveBeenCalled();
        await q
          .insertInto('crmSettings')
          .values({
            id: officeModelPolicyId('assistant'),
            updatedAt: new Date().toISOString(),
            value: JSON.stringify(assistantPolicy()),
          })
          .execute();
      }
      const underway = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<string>();
      answer.mockImplementationOnce(async () => {
        underway.resolve();
        return resume.promise;
      });
      const sending = post();
      await Promise.race([
        underway.promise,
        sending.then(() => {
          throw Error('No dispatch');
        }),
      ]);
      try {
        expect((await post()).status).toBe(409);
        for (const second of [
          { ...question, text: 'Geändert' },
          { ...question, requestId: randomUUID() },
        ])
          expect((await api('/officeChat/message', second)).status).toBe(409);
        expect(answer).toHaveBeenCalledTimes(1);
        expect((await (await history()).json()).data.messages).toEqual([]);
      } finally {
        resume.resolve('Wann passt es Ihnen?');
      }
      const first = await sending;
      expect(first.status).toBe(200);
      const result = chatHistory.parse((await first.json()).data);
      expect(result.messages.map((m) => m.text)).toEqual([
        question.text,
        'Wann passt es Ihnen?',
      ]);
      expect((await (await post()).json()).data).toEqual(result);
      expect(answer).toHaveBeenCalledTimes(1);
      expect((await (await history()).json()).data).toEqual(result);
      if (projectChat) {
        const other = chats.find((t) => t.projectId === projects[1])!;
        if (configuredProject) {
          const prompt = answer.mock.calls[0][0].prompt;
          const input = JSON.parse(prompt);
          expect(input.projectKnowledge.offer).toBe(contexts[0].offer);
          expect(input.projectEvidence.activity).toEqual({
            status: 'partial',
            events: [
              {
                id: acqIds[0],
                revision: 1,
                at: eventAt,
                companyId,
                kind: 'crmRecord',
              },
            ],
          });
          expect(prompt).not.toContain('Ungeprüft');
          expect(prompt).not.toContain(gmailId);
          expect(input.projectKnowledge.knowledge).toEqual([
            {
              name: 'Fachwissen',
              content: contexts[0].fact,
              source: 'Testbeleg',
            },
          ]);
          expect(input.reviewedSpecialistProcedure).toEqual({
            name: 'Fachprüfung',
            instruction: contexts[0].skill,
          });
          expect(prompt).not.toContain(contexts[1].offer);
          expect(prompt).not.toContain(contexts[1].skill);
          expect(prompt).not.toContain('Andere Aufgabe');
          expect(prompt).not.toContain('Abgelaufener Kontext');
          expect(prompt).not.toContain('Inaktivierter Kontext');
        }
        expect(other.id).not.toBe(id);
        expect(
          (await (await api('/officeChat/history', { id: other.id })).json())
            .data,
        ).toEqual({ messages: [] });
        await q
          .updateTable('officeAcqProjects')
          .set({ status: 'archived' })
          .where('id', '=', projects[0])
          .execute();
        expect((await history()).status).toBe(403);
        expect(
          (await api('/officeChat/history', { id: other.id })).status,
        ).toBe(200);
        await q
          .updateTable('officeAcqProjects')
          .set({ status: 'active' })
          .where('id', '=', projects[0])
          .execute();
        expect((await (await history()).json()).data).toEqual(result);
        expect(
          (
            await api('/officeChat/message', {
              ...question,
              requestId: randomUUID(),
              attachment: {
                name: 'projectless.txt',
                text: 'Not bound to this project',
                confirmed: true,
              },
            })
          ).status,
        ).toBe(403);
        const underway = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<string>();
        answer.mockImplementationOnce(async () => {
          underway.resolve();
          return resume.promise;
        });
        const late = api('/officeChat/message', {
          ...question,
          id: other.id,
          requestId: randomUUID(),
        });
        await Promise.race([
          underway.promise,
          late.then(() => {
            throw Error('No project chat dispatch');
          }),
        ]);
        try {
          if (configuredProject) {
            const prompt = answer.mock.calls.at(-1)![0].prompt;
            expect(JSON.parse(prompt).projectKnowledge.offer).toBe(
              contexts[1].offer,
            );
            expect(prompt).toContain(contexts[1].fact);
            expect(prompt).toContain(contexts[1].skill);
            expect(JSON.parse(prompt).projectEvidence.activity).toEqual({
              status: 'partial',
              events: [
                {
                  id: acqIds[1],
                  revision: 1,
                  at: eventAt,
                  companyId,
                  kind: 'crmRecord',
                },
              ],
            });
            expect(prompt).not.toContain(contexts[0].offer);
            expect(prompt).not.toContain(contexts[0].skill);
            expect(prompt).not.toContain('Wann passt es Ihnen?');
          }
          if (configuredProject) await addEvent(acqIds[1], 2);
          else
            await q
              .updateTable('officeAcqProjects')
              .set({ status: 'archived' })
              .where('id', '=', projects[1])
              .execute();
        } finally {
          resume.resolve('Veraltete Antwort');
        }
        expect([403, 409]).toContain((await late).status);
        expect((await (await history()).json()).data).toEqual(result);
        if (configuredProject) {
          expect(
            (await (await api('/officeChat/history', { id: other.id })).json())
              .data,
          ).toEqual({ messages: [] });
          await q
            .updateTable('officeAcqProjects')
            .set({ revision: 2 })
            .where('id', '=', projects[1])
            .execute();
          expect(
            (await api('/officeChat/history', { id: other.id })).status,
          ).toBe(403);
          const fresh = chatList
            .parse((await (await api('/officeChat')).json()).data)
            .chats.find(({ projectId }) => projectId === projects[1])!;
          expect(fresh.workspaceRevision).toBe(2);
          expect(fresh.id).not.toBe(other.id);
          expect(
            (await (await api('/officeChat/history', { id: fresh.id })).json())
              .data,
          ).toEqual({ messages: [] });
          answer.mockResolvedValueOnce('Bitte IV und Anwendung bestätigen.');
          const renewed = await api('/officeChat/message', {
            ...question,
            id: fresh.id,
            requestId: randomUUID(),
          });
          expect(renewed.status).toBe(200);
          expect(
            chatHistory.parse((await renewed.json()).data).messages.at(-1)
              ?.text,
          ).toBe('Bitte IV und Anwendung bestätigen.');
          await addEvent(acqIds[1], 3);
          expect(
            (await (await api('/officeChat/history', { id: fresh.id })).json())
              .data,
          ).toEqual({ messages: [] });
          answer.mockResolvedValueOnce('Beleg der neuen Fassung.');
          expect(
            (
              await api('/officeChat/message', {
                ...question,
                id: fresh.id,
                requestId: randomUUID(),
              })
            ).status,
          ).toBe(200);
          expect(
            JSON.parse(answer.mock.calls.at(-1)![0].prompt).projectEvidence
              .activity.events,
          ).toEqual([
            {
              id: acqIds[1],
              revision: 3,
              at: eventAt,
              companyId,
              kind: 'crmRecord',
            },
          ]);

          await q
            .updateTable('crmSettings')
            .set({ value: JSON.stringify(assistantPolicy(true)) })
            .where('id', '=', officeModelPolicyId('assistant'))
            .execute();
          answer.mockResolvedValueOnce('Zugeordnetes Original vorhanden.');
          expect(
            (
              await api('/officeChat/message', {
                ...question,
                requestId: randomUUID(),
              })
            ).status,
          ).toBe(200);
          const prompt = answer.mock.calls.at(-1)![0].prompt;
          expect(JSON.parse(prompt).projectEvidence.activity).toEqual({
            status: 'available',
            events: expect.arrayContaining([
              {
                id: acqIds[0],
                revision: 1,
                at: eventAt,
                companyId,
                kind: 'crmRecord',
              },
              {
                id: acqIds[2],
                revision: 1,
                at: eventAt,
                companyId,
                kind: 'mailOriginal',
              },
            ]),
          });
          for (const hidden of [
            'Ungeprüft',
            gmailId,
            originalAccount,
            originalMessage,
            acqIds[3],
          ])
            expect(prompt).not.toContain(hidden);
          await q
            .updateTable('mailAccounts')
            .set({ status: 'inactive' })
            .where('id', '=', originalAccount)
            .execute();
          const afterMailRevocation = await (await history()).json();
          expect(JSON.stringify(afterMailRevocation)).not.toContain(
            'Zugeordnetes Original vorhanden.',
          );
          answer.mockResolvedValueOnce(
            'Das Original fehlt oder ist nicht freigegeben.',
          );
          expect(
            (
              await api('/officeChat/message', {
                ...question,
                requestId: randomUUID(),
              })
            ).status,
          ).toBe(200);
          expect(
            JSON.parse(answer.mock.calls.at(-1)![0].prompt).projectEvidence
              .activity,
          ).toEqual({
            status: 'partial',
            events: [
              {
                id: acqIds[0],
                revision: 1,
                at: eventAt,
                companyId,
                kind: 'crmRecord',
              },
            ],
          });

          const saved = await q
            .selectFrom('officeAcqProjects')
            .select('definition')
            .where('id', '=', projects[1])
            .executeTakeFirstOrThrow();
          const definition = saved.definition as string;
          const previous = z
            .object({ process: processSchema })
            .parse(JSON.parse(definition)).process;
          await q
            .updateTable('officeAcqProjects')
            .set({
              revision: 3,
              definition: JSON.stringify({
                ...(JSON.parse(definition) as Record<string, unknown>),
                process: {
                  ...previous,
                  knowledge: previous.knowledge.map((item) => ({
                    ...item,
                    validUntil: '2020-12-29',
                  })),
                },
              }),
            })
            .where('id', '=', projects[1])
            .execute();
          const expired = chatList.parse(
            (await (await api('/officeChat')).json()).data,
          ).chats;
          const expiredRoom = expired.find(
            ({ projectId }) => projectId === projects[1],
          );
          expect(expiredRoom?.workspaceRevision).toBe(3);
          expect(
            expired
              .filter(({ kind }) => kind === 'specialist')
              .every(({ projectId }) => projectId),
          ).toBe(true);
          const count = answer.mock.calls.length;
          expect(
            (
              await api('/officeChat/message', {
                ...question,
                id: expiredRoom?.id,
                requestId: randomUUID(),
              })
            ).status,
          ).toBe(409);
          expect(answer.mock.calls).toHaveLength(count);
          return;
        }
        await q
          .updateTable('officeAcqProjects')
          .set({ status: 'active' })
          .where('id', '=', projects[1])
          .execute();
        expect(
          (await (await api('/officeChat/history', { id: other.id })).json())
            .data,
        ).toEqual({ messages: [] });
        return;
      }
      expect(
        (
          await api('/officeChat/message', {
            ...question,
            text: 'Geändert',
          })
        ).status,
      ).toBe(409);
      const receipts = async () =>
        (
          await q
            .selectFrom('officeEditorLedger')
            .select('entry')
            .where('kind', '=', 'cost-receipt')
            .orderBy('createdAt')
            .execute()
        ).map((r) => jsonValue(r.entry));
      expect(await receipts()).toMatchObject([
        { result: { status: 'reserved' } },
        {
          result: {
            status: 'settled',
            attempts: [{ input: 1, output: 1, tools: 0 }],
          },
        },
      ]);
      const failed = { ...question, requestId: randomUUID(), text: 'Ausfall' };
      answer.mockRejectedValueOnce(new Error('no service'));
      for (let i = 0; i < 2; i++)
        expect((await api('/officeChat/message', failed)).status).toBe(409);
      expect(answer).toHaveBeenCalledTimes(2);
      expect((await receipts()).at(-1)).toMatchObject({
        result: { status: 'pending' },
      });
      const controller = new AbortController();
      answer.mockImplementationOnce(async () => {
        controller.abort();
        return 'Veraltet';
      });
      const interrupted = () =>
        api(
          '/officeChat/message',
          { ...question, requestId: randomUUID() },
          controller.signal,
        );
      expect((await interrupted()).status).toBe(409);
      expect((await interrupted()).status).toBe(409);
      expect(answer).toHaveBeenCalledTimes(3);
      expect((await (await history()).json()).data).toEqual(result);

      const attachment = {
        name: 'Vergleich.txt',
        text: 'Menge 12 Stück',
        confirmed: true,
      };
      const withFile = { ...question, requestId: randomUUID(), attachment };
      const attach = () => api('/officeChat/message', withFile);
      const available = async () =>
        chatList
          .parse((await (await api('/officeChat')).json()).data)
          .chats.find((t) => t.id === id)?.textAttachment;
      expect(await available()).toBe(false);
      expect((await attach()).status).toBe(403);
      const grantId = randomUUID();
      const grant = (actions: string) =>
        JSON.stringify({
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': actions,
        });
      await q
        .insertInto('userPreferences')
        .values({
          id: grantId,
          userId: ownerId,
          key: profileRightsKey(profileId),
          value: grant('Anhänge'),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .execute();
      expect(await available()).toBe(false);
      expect((await attach()).status).toBe(403);
      const changeData = (dataTypes: string[]) =>
        apply(
          dataTypes.includes('document')
            ? { ...plan, textAttachment: true }
            : plan,
        );
      await changeData(['text', 'document']);
      expect(await available()).toBe(true);
      for (const patch of [
        { confirmed: false },
        { confirmed: undefined },
        { name: '../datei.txt' },
        { name: 'verboten.pdf' },
        { text: 'a'.repeat(8193) },
        { text: 'ü'.repeat(4097) },
        { text: '\u0000' },
        { text: '\uFFFD' },
        { path: 'file://secret' },
      ]) {
        const response = await api('/officeChat/message', {
          ...withFile,
          attachment: { ...attachment, ...patch },
        });
        expect(response.status).toBe(400);
        expect(await response.text()).not.toContain('Menge 12 Stück');
      }
      answer.mockResolvedValueOnce('Zwölf Stück');
      const sent = await attach();
      expect(sent.status).toBe(200);
      const visible = chatHistory.parse((await sent.json()).data);
      expect(visible.messages.at(-2)?.attachmentName).toBe(attachment.name);
      expect(visible.messages.at(-1)?.text).toBe('Zwölf Stück');
      expect(JSON.stringify(visible)).not.toContain(attachment.text);
      expect(answer.mock.calls.at(-1)?.[0].prompt).toContain(attachment.text);
      expect((await (await attach()).json()).data).toEqual(visible);
      for (const patch of [{ text: 'other' }, { name: 'changed.txt' }])
        expect(
          (
            await api('/officeChat/message', {
              ...withFile,
              attachment: { ...attachment, ...patch },
            })
          ).status,
        ).toBe(409);
      expect(
        (
          await api('/officeChat/message', {
            ...question,
            requestId: withFile.requestId,
          })
        ).status,
      ).toBe(409);
      expect(answer).toHaveBeenCalledTimes(4);

      const another = () =>
        api('/officeChat/message', {
          ...question,
          text: 'Und weiter?',
          requestId: randomUUID(),
        });
      answer.mockResolvedValueOnce('Bitte nennen Sie ein Ziel.');
      const follow = await another();
      expect(follow.status).toBe(200);
      const after = chatHistory.parse((await follow.json()).data);
      const prompt = answer.mock.calls.at(-1)?.[0].prompt;
      expect(prompt).not.toContain('Zwölf Stück');
      expect(prompt).not.toContain(attachment.text);
      expect(prompt).not.toContain(attachment.name);
      const sendFile = () =>
        api('/officeChat/message', {
          ...withFile,
          requestId: randomUUID(),
        });
      answer.mockResolvedValueOnce('Zitat ' + attachment.text);
      expect((await sendFile()).status).toBe(409);
      const setRights = (value: string) =>
        q
          .updateTable('userPreferences')
          .set({ value: grant(value) })
          .where('id', '=', grantId)
          .execute();
      answer.mockImplementationOnce(async () => {
        await setRights('');
        return 'Nicht mehr berechtigt';
      });
      const stale = await sendFile();
      expect([403, 409]).toContain(stale.status);
      expect(await stale.text()).not.toContain('Nicht mehr berechtigt');
      expect((await history()).status).toBe(403);
      await setRights('Anhänge');
      expect((await (await history()).json()).data).toEqual(after);
      const saved = await q
        .selectFrom('officeProfileBindings')
        .select(['scope', 'config'])
        .where('id', '=', profileId)
        .executeTakeFirst();
      if (!saved) throw Error('missing binding');
      const foreign = randomUUID().replaceAll('-', '').repeat(2);
      await q
        .insertInto('officeAcqMandates')
        .values({
          id: foreign,
          slug: 'other',
          ownerId: randomUUID(),
          label: 'Foreign',
          programIndustries: '[]',
        })
        .execute();
      answer.mockImplementationOnce(async () => {
        await q
          .updateTable('officeProfileBindings')
          .set({
            scope: foreign,
            config: JSON.stringify({
              ...profileDraft('mail', name),
              id: profileId,
              scope: foreign,
            }),
          })
          .where('id', '=', profileId)
          .execute();
        return 'Andere Firma';
      });
      const switched = await another();
      expect([403, 409]).toContain(switched.status);
      expect(await switched.text()).not.toContain('Andere Firma');
      expect((await history()).status).toBe(403);
      expect((await post()).status).toBe(403);
      expect((await (await api('/officeChat')).json()).data.chats).toEqual([]);
      await q
        .updateTable('officeProfileBindings')
        .set(saved)
        .where('id', '=', profileId)
        .execute();
      expect((await (await history()).json()).data).toEqual(after);
      const stored = await q
        .selectFrom('officeEditorLedger')
        .select('entry')
        .where('kind', 'in', ['officeChatTurn', 'officeChatAttachment'])
        .execute();
      expect(stored).toHaveLength(3);
      expect(JSON.stringify(stored)).not.toMatch(
        /Menge 12 Stück|Nicht mehr berechtigt|Andere Firma|Werkzeuge|agentSlot/u,
      );
      await changeData(['text']);
      expect((await history()).status).toBe(403);
      await changeData(['text', 'document']);
      expect((await history()).status).toBe(200);
      const revoke = {
        action: 'revoke',
        purpose: 'office-chat',
        target,
        version: 1,
      };
      expect((await apply(revoke)).effects.authorization).toBe('revoke');
      expect((await another()).status).toBe(403);
      expect((await history()).status).toBe(403);
      await changeData(['text', 'document']);
      expect((await history()).status).toBe(200);
      await q
        .updateTable('userPreferences')
        .set({ value: grant('') })
        .where('id', '=', grantId)
        .execute();
      expect(await available()).toBe(false);
      expect((await history()).status).toBe(403);
      expect((await attach()).status).toBe(403);
      expect((await post()).status).toBe(403);
      expect(answer).toHaveBeenCalledTimes(8);
      if (kind === 'specialist') {
        expect(answer.mock.calls[0][0].prompt).toContain(
          'Vergleiche die Angaben.',
        );
        const general = await api('/officeChat/history', {
          id: chats[0].id,
        });
        expect((await general.json()).data.messages).toEqual([]);
        await q
          .insertInto('officeFlowStates')
          .values({
            ownerId,
            flowId,
            revision: 1,
            sequence: 2,
            state: 'paused',
            changedAt: new Date().toISOString(),
          })
          .execute();
        expect((await history()).status).toBe(403);
        expect((await post()).status).toBe(403);
      }
      await q
        .updateTable('officeProfileBindings')
        .set({ revision: 2 })
        .where('id', '=', profileId)
        .execute();
      expect((await history()).status).toBe(403);
      expect((await post()).status).toBe(403);
      expect(answer).toHaveBeenCalledTimes(8);
      expect((await api('/auth/sign-out', {})).status).toBe(200);
      expect((await history()).status).toBe(401);
      expect((await post()).status).toBe(401);
    } finally {
      vi.restoreAllMocks();
      unregister?.();
      await app.close();
    }
  },
  60000,
);
