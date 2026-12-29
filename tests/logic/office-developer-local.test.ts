// @vitest-environment node
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { databaseManagerToken } from '@nocobase/db';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import { storedGraph } from '../../server/providers/crm/office-routing.js';
import {
  advanceOfficeGraph,
  type GraphCheckpoint,
  type GraphEvent,
  type GraphPorts,
} from '../../server/providers/crm/office-b7-graph.js';
import { randomUUID } from 'node:crypto';
import { register } from 'tsx/esm/api';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';

import { it, expect, vi } from 'vitest';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { developerResult } from '../../server/providers/crm/office-developer.js';

import { flowVersion } from '../../server/providers/crm/office-flows.js';
import { localDeveloperModel } from '../setup/office-local-model.js';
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

const scenarios = [
  {
    kind: 'automation',
    domain: 'Zuordnung-Signatur',
    name: /Kontaktprüfung/i,
    conditions: [
      /Signatur/i,
      /E-Mail/i,
      /Profil/i,
      /Firmenart/i,
      /Kontaktart/i,
      /frag|kläre/i,
    ],
    goal: 'Entwirf eine manuelle Automatisierung namens Kontaktprüfung. Ein Regelschritt und eine abschließende Zielaktion. Verankere in der Regel alle Bedingungen. Beim Ablegen auf ein Arbeitsprofil frage bei mehreren Kontaktarten und Firmenarten einzeln nach und prüfe die E-Mail-Adresse über alle berechtigten Profile. Bekannte Kontakte überspringen. Bei unbekannten Kontakten nur fehlende Daten aus der Signatur vorschlagen und Konflikte zur Prüfung zeigen. Keine Änderungen oder Sendungen, nur Vorschau.',
  },
  {
    kind: 'automation',
    domain: 'Privat-Zeitfenster',
    name: /Ausgabenprüfung/i,
    conditions: [
      /Betrag/i,
      /85/,
      /Euro/i,
      /mindestens/i,
      /30/,
      /Tag/i,
      /Belegdatum/i,
    ],
    goal: 'Entwirf für Privat die manuelle Ausgabenprüfung. Prüfe je Beleg den Betrag und zeige nur hohe Werte in der Vorschau. Die genaue Wertgrenze fehlt noch, frage mich vor der Planung danach. Nichts ändern oder senden.',
    clarification:
      'Ein hoher Wert bedeutet ein Betrag von mindestens 85 Euro. Der Zeitraum fehlt noch. Frage mich vor der Planung nach dem Zeitraum.',
    period:
      'Berücksichtige nur die letzten 30 Tage nach Belegdatum. Ein Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'automation',
    domain: 'DEMOMETAL-Zeitfenster',
    name: /Angebotsprüfung/i,
    conditions: [
      /Angebotswert/i,
      /950/,
      /Euro/i,
      /mindestens/i,
      /21/,
      /Tag/i,
      /Angebotsdatum/i,
    ],
    goal: 'Entwirf für DEMOMETAL die manuelle Angebotsprüfung. Prüfe je Beleg den Angebotswert und zeige nur hohe Werte in der Vorschau. Die genaue Wertgrenze fehlt noch, frage mich vor der Planung danach. Nichts ändern oder senden.',
    clarification:
      'Ein hoher Wert bedeutet ein Angebotswert von mindestens 950 Euro. Der Zeitraum fehlt noch. Frage mich vor der Planung nach dem Zeitraum.',
    period:
      'Berücksichtige nur die letzten 21 Tage nach Angebotsdatum. Ein Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'automation',
    domain: 'DEMOPOLY-Zeitfenster',
    name: /Eingangskontrolle/i,
    conditions: [
      /Bestellmenge/i,
      /420/,
      /kg/i,
      /mindestens/i,
      /14/,
      /Tag/i,
      /Eingangsdatum/i,
    ],
    goal: 'Erstelle die manuelle Prüfung Eingangskontrolle. Prüfe jede Bestellmenge. Zeige nur große Bestellungen in der Vorschau. Die genaue Mengengrenze fehlt noch, frage mich vor der Planung danach. Nichts ändern oder senden.',
    clarification:
      'Eine große Bestellung hat eine Bestellmenge von mindestens 420 kg. Der Zeitraum fehlt noch. Frage mich vor der Planung nach dem Zeitraum.',
    period:
      'Berücksichtige nur die letzten 14 Tage nach Eingangsdatum. Ein Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'automation',
    domain: 'DEMOPOLY-Grenzwert',
    name: /Mengengrenze/i,
    conditions: [/Bestellmenge/i, /350/, /kg/i, /mindestens/i],
    goal: 'Erstelle die manuelle Prüfung Mengengrenze. Prüfe jede Bestellmenge. Zeige nur große Bestellungen in der Vorschau. Die genaue Mengengrenze fehlt noch, frage mich vor der Planung danach. Nichts ändern oder senden.',
    clarification:
      'Große Bestellungen sind Bestellungen mit einer Bestellmenge von mindestens 350 kg. Ein Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'automation',
    domain: 'Werkstatt',
    name: /Leihgerät/i,
    conditions: [/Seriennummer/i],
    goal: 'Erstelle für meine Werkstatt einen manuellen Prüfablauf namens Leihgeräte. Vergleiche je Seriennummer die ausgegebenen und zurückgegebenen Geräte. Zeige mir nur fehlende Rückgaben in der Vorschau. Nichts senden oder ändern. Verwende einen Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'automation',
    domain: 'DEMOMETAL',
    name: /Kontaktwechsel/i,
    conditions: [/Arbeitgeber/i, /Widerspruch/i, /Kontakt.?ID/i],
    goal: 'Entwirf eine manuelle Prüfung namens Kontaktwechsel für DEMOMETAL. Vergleiche je Kontakt-ID den früheren und aktuellen Arbeitgeber. Bei Widerspruch jede Ansprache ausschließen, sonst Wechsel mit Beleg in der Vorschau zeigen. Nichts senden oder ändern. Ein Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'automation',
    domain: 'DEMOPOLY',
    name: /Abrufkontrolle/i,
    conditions: [/Position/i, /Avis/i, /Wareneingang/i, /Beleg/i],
    goal: 'Erstelle für DEMOPOLY eine manuelle Prüfung namens Abrufkontrolle. Vergleiche je Position die bestätigte Menge mit dem Wareneingang. Zähle jeden Beleg nur einmal und kein Avis als Wareneingang. Zeige offene Mengen in der Vorschau. Nichts buchen oder senden. Ein Regelschritt und eine abschließende Zielaktion.',
  },
  {
    kind: 'chat',
    domain: 'DEMOMETAL-Fachchat',
    name: /Kontaktprüfung/i,
    conditions: [/Kontakt/i, /Widerspruch/i, /Beleg/i],
    goal: 'Entwirf den DEMOMETAL-Fachchat Kontaktprüfung. Ein lesender Agent prüft beim ausgewählten Kontakt den letzten Widerspruch mit Datum und Beleg. Die abschließende Zielaktion zeigt die Antwort im Dialog. Keine Ansprache oder Änderung.',
  },
  {
    kind: 'workflow',
    domain: 'DEMOPOLY-Besuchsablauf',
    name: /Tourprüfung/i,
    conditions: [/Fahrzeit/i, /Termin/i, /Puffer/i],
    goal: 'Entwirf einen manuellen DEMOPOLY-Workflow namens Tourprüfung. Ein lesender Agent vergleicht die bestätigten Termine unter Berücksichtigung von Fahrzeiten und Puffern. Die abschließende Zielaktion zeigt die Konflikte zur Prüfung. Keine Umbuchung und kein Versand.',
  },
  {
    kind: 'workflow',
    domain: 'DEMOMETAL-Zeichnungsabgleich',
    name: /Zeichnungsabgleich/i,
    conditions: [/Zeichnungsnummer/i, /Firma/i],
    goal: 'Entwirf den manuellen Workflow Zeichnungsabgleich. Zähle für die ausgewählte Firma offene Vorgänge mit derselben Zeichnungsnummer. Ohne Treffer frage mich nach dem Projekt. Bei genau einem Treffer vergleiche den Änderungsindex. Bei mehreren Treffern frage nach der Vorgangsnummer. Zeige das Ergebnis nur als Vorschau. Keine Änderung oder Terminbestätigung.',
    branch: true,
  },
];
it.runIf(process.env.OFFICE_SYNTHETIC_QWEN === '1').each(scenarios)(
  'T06 $domain plans an unseen task with a local model and reopens its inactive revision',
  async ({ goal, name, conditions, kind, branch, clarification, period }) => {
    const app = await startEditorTestApp();
    const offline = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('offline'));
    try {
      const admin = await editorSession(app);
      let session = admin;
      if (period && process.env.OFFICE_DEVELOPER_BROWSER === '1') {
        const credentials = {
          email: 'flow-reviewer@example.test',
          password: 'Example-' + randomUUID() + '!A9',
        };
        const created = await mutate(admin, '/users', {
          ...credentials,
          name: 'Flow reviewer',
          roleScopes: { app: ['crm-sales-representative'] },
        });
        expect(created.status).toBe(201);
        session = await editorSession(app, credentials);
        expect((await session.fetch(flows)).status).toBe(403);
        const permissions =
          app.application.container.resolve(authorizationToken).permissionSets;
        const key = 'synthetic-flow-reviewer';
        const grants = ['crm', 'settings'].map((type, i) => ({
          resource: { type, id: i ? 'crm' : 'settings' },
          actions: [{ action: 'manage' }],
        }));
        await permissions.create({
          key,
          title: 'Synthetic flow reviewer',
          grants,
        });
        await permissions.assign({
          permissionSet: key,
          subject: { type: 'user', id: session.user.id },
        });
        expect((await session.fetch(flows)).status).toBe(200);
        expect((await session.fetch('/scheduler/schedules')).status).toBe(403);
      }
      const post = (path: string, value: unknown) =>
        mutate(session, path, value);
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
      await app.application.container
        .resolve(userPreferencesServiceToken)
        .set(personId, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Tabelle lesen',
        });
      const specialist = kind !== 'automation';
      if (specialist) {
        for (const slot of ['abc100000001', 'abc100000002']) {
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
      }
      const base = {
        flowId: randomUUID(),
        expectedRevision: 0,
        definition: {
          name: 'Prüfung',
          profileId,
          profileName,
          kind,
          start: kind === 'chat' ? 'dialog' : 'manual',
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
      const command = {
        ...base,
        goal,
        operationId: randomUUID(),
        context: catalog.context,
      };
      const container = app.application.container;
      const gateway = container.resolve(agentsToken).models.gateway;
      const modelId = 'local/qwen3-8b-test';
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
      vi.spyOn(gateway, 'catalog').mockResolvedValue({
        services: [
          {
            name: 'local',
            title: 'Test',
            provider: 'local',
            models: [
              {
                value: 'qwen3-8b-test',
                label: 'Test',
                kind: 'chat',
                dimensions: null,
              },
            ],
          },
        ],
      });

      const model = vi
        .spyOn(gateway, 'languageModel')
        .mockImplementation(async () => localDeveloperModel());
      let choice;
      if (specialist) {
        const response = await run(command);
        if (response.status !== 'question')
          throw Error('Expected agent selection: ' + response.status);
        const optionId = 'agent:abc100000002';
        expect(response.question.choices.map((o) => o.id)).toContain(optionId);
        choice = { questionId: response.question.id, optionId };
      }
      const selected = choice ? { ...command, answer: choice } : command;
      expect((await run(selected)).status).toBe('blocked');
      expect(model).not.toHaveBeenCalled();
      await write(modelAuthorizationId(identity, 'developer-plan'), grant);
      if (
        period &&
        clarification &&
        process.env.OFFICE_DEVELOPER_BROWSER === '1'
      ) {
        const { planInShell } =
          await import('../playwright/office-developer-browser.js');
        await planInShell(
          app,
          session,
          profileId,
          { goal, name, conditions, clarification, period },
          async () => {
            await app.database
              .query()
              .updateTable('crmSettings')
              .set({ value: JSON.stringify({ ...grant, enabled: false }) })
              .where(
                'id',
                '=',
                modelAuthorizationId(identity, 'developer-plan'),
              )
              .execute();
          },
        );
        expect(model).toHaveBeenCalledTimes(4);
        return;
      }
      let result = await run(selected);
      if (clarification) {
        expect(result).toMatchObject({
          status: 'blocked',
          reason: expect.stringMatching(/Grenzwert.*Einheit/),
        });
        expect(result).not.toHaveProperty('changes');
        expect(model).toHaveBeenCalledOnce();
        if (result.status !== 'blocked' || !result.clarification)
          throw Error('Missing business question');
        result = await run({
          ...command,
          resolution: { ...result.clarification, text: clarification },
          operationId: randomUUID(),
        });
      }
      if (period) {
        if (
          result.status !== 'blocked' ||
          result.clarification?.kind !== 'period'
        )
          throw Error('Missing second question: ' + result.status);
        expect(result).not.toHaveProperty('changes');
        expect(result.clarification.previous).toEqual([
          { criterion: 'threshold', answer: clarification },
        ]);
        const invalid = await post(develop, {
          ...command,
          resolution: {
            ...result.clarification,
            previous: [
              { criterion: 'threshold', answer: 'Keine Grenze mehr.' },
            ],
            text: period,
          },
          operationId: randomUUID(),
        });
        expect(invalid.status).toBe(409);
        expect(model).toHaveBeenCalledTimes(2);
        result = await run({
          ...command,
          resolution: { ...result.clarification, text: period },
          operationId: randomUUID(),
        });
      }
      if (branch) {
        if (result.status !== 'question')
          throw Error(
            'Expected local reader choice, got ' +
              (result.status === 'blocked' ? result.reason : result.status),
          );
        expect(result.question.local).toBe(true);
        expect(result.question.text).toMatch(/Schritt 4/);
        const optionId = 'agent:abc100000001';
        expect(result.question.choices.map((o) => o.id)).toContain(optionId);
        result = await run({
          ...command,
          answer: { questionId: result.question.id, optionId },
        });
      }
      if (result.status !== 'preview')
        throw Error(
          'Expected preview: ' +
            result.status +
            ('reason' in result ? result.reason : ''),
        );
      expect(result.review.preview.ok).toBe(true);
      const def = result.review.definition;
      expect(def.name).toMatch(name);
      if (branch) {
        const steps = def.steps!;
        expect(steps).toHaveLength(6);
        const decision = steps.find((s) => s.type === 'Entscheidung')!;
        expect(steps[0].routes?.next).toBe(decision.id);
        const end = steps.at(-1)!;
        expect(end.type).toBe('Zielaktion');
        for (const [path, type, content] of [
          ['no', 'Rückfrage', /Projekt/i],
          ['yes', 'Agent', /Index/i],
          ['many', 'Rückfrage', /Vorgangsnummer/i],
        ] as const) {
          const step = steps.find((s) => s.id === decision.routes?.[path]);
          expect(step).toMatchObject({
            type,
            instruction: expect.stringMatching(content),
            routes: { next: end.id },
          });
          if (type === 'Agent')
            expect(step).toMatchObject({
              agentSlot: 'abc100000001',
              action: 'Lesen',
            });
        }
      } else {
        expect(def.steps?.map((step) => step.type)).toEqual([
          specialist ? 'Agent' : 'Regel',
          'Zielaktion',
        ]);
      }
      for (const condition of conditions)
        expect(def.steps?.[0].instruction).toMatch(condition);
      if (specialist)
        expect(def.steps?.[0]).toMatchObject({
          agentSlot: 'abc100000002',
          action: 'Lesen',
        });
      expect(def.kind).toBe(kind);
      expect(def.start).toBe(base.definition.start);
      expect(def.goals).toEqual(['O1']);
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
      expect(saved.revision).toBe(1);
      expect(saved.active).not.toBe(true);
      if (specialist) {
        expect(saved.definition.agentStamp).toMatch(/^[a-f0-9]{64}$/);
        expect(saved.definition).toEqual({
          ...def,
          agentStamp: saved.definition.agentStamp,
        });
      } else expect(saved.definition).toEqual(def);
      const readFlow = async () =>
        flowVersion
          .array()
          .parse(await data(session.fetch(flows)))
          .find((f) => f.flowId === base.flowId);
      const beforeWithdrawal = await readFlow();
      expect(beforeWithdrawal?.definition).toEqual(saved.definition);
      if (period) {
        expect(beforeWithdrawal?.revision).toBe(saved.revision);
        expect(beforeWithdrawal?.active).not.toBe(true);
        const reopened = {
          ...base,
          definition: saved.definition,
          expectedRevision: saved.revision,
        };
        const context = (await run(reopened)).context;
        await app.database
          .query()
          .updateTable('crmSettings')
          .set({ value: JSON.stringify({ ...grant, enabled: false }) })
          .where('id', '=', modelAuthorizationId(identity, 'developer-plan'))
          .execute();
        const denied = await run({
          ...reopened,
          context,
          operationId: randomUUID(),
          goal: 'Ändere den Zeitraum auf sieben Tage.',
        });
        expect(denied.status).toBe('blocked');
        expect(denied).not.toHaveProperty('changes');
        expect(model).toHaveBeenCalledTimes(3);
        expect(await readFlow()).toEqual(beforeWithdrawal);
      }
      // Run the actual stored routes with isolated, deterministic evidence.
      if (branch) {
        const definition = saved.definition;
        const graph = storedGraph(definition.steps)!;
        for (const matches of [0, 1, 2]) {
          const identity = {
            ownerId: String(personId),
            profileId,
            flowId: base.flowId,
            revision: saved.revision,
            eventId: randomUUID(),
          };
          let checkpoint: GraphCheckpoint | undefined;
          const readers: string[] = [];
          const ports: GraphPorts = {
            async load() {
              return structuredClone(checkpoint);
            },
            async save(_, previous, next) {
              if ((checkpoint?.sequence ?? null) !== previous) return false;
              checkpoint = structuredClone(next);
              return true;
            },
            async checkCurrent() {
              return true;
            },
            brief(step, source) {
              return {
                stepId: step.id,
                slot: step.agentSlot!,
                skills: ['Abgleich'],
                role: 'isoliert',
                task: step.instruction,
                goal: 'Vorschau',
                action: 'Lesen',
                source,
              };
            },
            async review(brief) {
              readers.push(brief.slot);
              return {
                stepId: brief.stepId,
                text: 'Zeichnung Z42',
                ...(readers.length === 1 ? { matches } : {}),
              };
            },
          };
          const advance = (event: GraphEvent) =>
            advanceOfficeGraph(
              {
                identity,
                definition,
                graph,
                event,
                now: 0,
                evidence: 'Zeichnung Z42',
              },
              ports,
            );
          let outcome = await advance({ type: 'start' });
          if (matches !== 1) {
            expect(outcome).toMatchObject({
              status: 'question',
              cursor: definition.steps![matches === 0 ? 2 : 4].id,
            });
            outcome = await advance({
              type: 'answer',
              sequence: outcome.sequence,
              text: matches === 0 ? 'Projekt Nord' : 'Vorgang 42',
            });
          }
          expect(outcome.status).toBe('completed');
          expect(readers).toEqual(
            matches === 1 ? ['abc100000002', 'abc100000001'] : ['abc100000002'],
          );
        }
      }
      expect((await post(develop, command)).status).toBe(409);
      expect(model).toHaveBeenCalledTimes(period ? 3 : clarification ? 2 : 1);
      if (branch) {
        const prior = {
          ...base,
          definition: saved.definition,
          expectedRevision: saved.revision,
        };
        const update = await run({
          ...prior,
          operationId: randomUUID(),
          context: (await run(prior)).context,
          goal: 'Ergänze ausschließlich für den vierten Schritt, den zweiten lesenden Agenten, folgende strukturierte Ergebnisvorgaben. Kategorien: Gleich, Abweichend. Pflichtfelder: Zeichnungsnummer, Index. Den Anweisungstext und alle anderen Einstellungen beibehalten.',
        });
        if (update.status !== 'preview')
          throw Error(
            'Missing evidence contract: ' +
              ('reason' in update ? update.reason : update.status),
          );
        const resultRules = {
          categories: ['Gleich', 'Abweichend'],
          fields: ['Zeichnungsnummer', 'Index'],
        };
        const expected = saved.definition.steps!.map((step, i) =>
          i === 3 ? { ...step, resultRules } : step,
        );
        expect(update.review.definition.steps).toEqual(expected);
        const second = flowVersion.parse(
          await data(
            post(flows + '/proposal/save', {
              ...prior,
              changes: update.changes,
              proof: update.review.proof,
              confirm: true,
            }),
          ),
        );
        expect(second.revision).toBe(2);
        expect(second.active).not.toBe(true);
        const reopened = flowVersion
          .array()
          .parse(await data(session.fetch(flows)))
          .find((f) => f.flowId === base.flowId);
        expect(reopened?.definition.steps).toEqual(expected);
        // Read revision two through the trial service. The developer planned
        // both revisions offline. Specialist evidence here is scripted.
        const actor = crmActor(
          container.resolve(authorizationToken),
          session.user,
        );
        const db = container.resolve(databaseManagerToken);
        for (const sample of ['missing', 'unsupported', 'complete']) {
          const complete = sample === 'complete';
          let checkpoint: GraphCheckpoint | undefined;
          const slots: string[] = [];
          const report = await runTrial(
            db,
            actor,
            {
              eventId: randomUUID(),
              profileId,
              flowId: base.flowId,
              revision: second.revision,
              trigger: 'manual',
              source:
                'Firma Nord. Ein offener Vorgang. Zeichnungsnummer Z42, Index C. Anfrage Index C.',
            },
            undefined,
            undefined,
            async (brief) => {
              slots.push(brief.slot);
              if (slots.length === 1)
                return {
                  stepId: brief.stepId,
                  matches: 1,
                  text: brief.source.content,
                };
              return {
                stepId: brief.stepId,
                text: JSON.stringify({
                  category: 'Gleich',
                  evidence: 'Index C. Anfrage Index C.',
                  values: [
                    {
                      field: 'Zeichnungsnummer',
                      value: 'Z42',
                      quote: 'Zeichnungsnummer Z42',
                    },
                    ...(sample === 'missing'
                      ? []
                      : [
                          {
                            field: 'Index',
                            value: 'C',
                            quote: complete ? 'Index C' : 'Index C laut Archiv',
                          },
                        ]),
                  ],
                }),
              };
            },
            {
              event: { type: 'start' },
              now: 0,
              load: async () => structuredClone(checkpoint),
              save: async (_, sequence, next) => {
                if ((checkpoint?.sequence ?? null) !== sequence) return false;
                checkpoint = structuredClone(next);
                return true;
              },
              observe(result) {
                expect({
                  status: result.status,
                  reason: result.reason,
                }).toMatchObject(
                  complete
                    ? { status: 'completed' }
                    : {
                        status: 'blocked',
                        reason: 'Kategorie, Pflichtfeld oder Beleg fehlt.',
                      },
                );
              },
            },
          );
          expect({
            status: report.status,
            reason: report.reason,
          }).toMatchObject(
            complete
              ? { status: 'completed' }
              : {
                  status: 'blocked',
                  reason: 'Kategorie, Pflichtfeld oder Beleg fehlt.',
                },
          );
          expect(slots).toEqual(['abc100000002', 'abc100000001']);
        }

        expect(model).toHaveBeenCalledTimes(2);
        const current = {
          ...base,
          definition: second.definition,
          expectedRevision: second.revision,
        };
        const extra = await run({
          ...current,
          operationId: randomUUID(),
          context: (await run(current)).context,
          goal: 'Ergänze nur im vierten Schritt das zusätzliche Pflichtfeld Freigabedatum. Bestehende Felder und Kategorien bleiben unverändert.',
        });
        if (extra.status !== 'preview')
          throw Error(
            'Missing contract extension: ' +
              ('reason' in extra ? extra.reason : extra.status),
          );
        const expanded = expected.map((step, i) =>
          i === 3
            ? {
                ...step,
                resultRules: {
                  ...resultRules,
                  fields: [...resultRules.fields, 'Freigabedatum'],
                },
              }
            : step,
        );
        expect(extra.review.definition.steps).toEqual(expanded);
        const third = flowVersion.parse(
          await data(
            post(flows + '/proposal/save', {
              ...current,
              changes: extra.changes,
              proof: extra.review.proof,
              confirm: true,
            }),
          ),
        );
        expect(third.revision).toBe(3);
        expect(third.active).not.toBe(true);
        const latest = flowVersion
          .array()
          .parse(await data(session.fetch(flows)))
          .find((f) => f.flowId === base.flowId);
        expect(latest?.definition.steps).toEqual(expanded);
        expect(model).toHaveBeenCalledTimes(3);
        const revised = {
          ...base,
          definition: third.definition,
          expectedRevision: third.revision,
        };
        const inserted = await run({
          ...revised,
          operationId: randomUUID(),
          context: (await run(revised)).context,
          goal: 'Füge zwischen Schritt 4 und Schritt 6 nur auf diesem direkten Pfad eine Rückfrage ein. Frage nach der Freigabenummer. Keine andere Änderung.',
        });
        if (inserted.status !== 'preview')
          throw Error(
            'Missing path extension ' +
              ('reason' in inserted ? inserted.reason : inserted.status),
          );
        const additions = inserted.review.definition.steps!;
        expect(additions).toHaveLength(7);
        expect(additions[5]).toMatchObject({
          type: 'Rückfrage',
          instruction: expect.stringMatching(/Freigabenummer/i),
          routes: { next: expanded[5].id },
        });
        expect(additions.slice(0, 5)).toEqual(
          expanded
            .slice(0, 5)
            .map((step, i) =>
              i === 3 ? { ...step, routes: { next: additions[5].id } } : step,
            ),
        );
        expect(additions[6]).toEqual(expanded[5]);
        const fourth = flowVersion.parse(
          await data(
            post(flows + '/proposal/save', {
              ...revised,
              changes: inserted.changes,
              proof: inserted.review.proof,
              confirm: true,
            }),
          ),
        );
        expect(fourth.revision).toBe(4);
        expect(fourth.active).not.toBe(true);
        expect(
          flowVersion
            .array()
            .parse(await data(session.fetch(flows)))
            .find((f) => f.flowId === base.flowId)?.definition.steps,
        ).toEqual(additions);
        expect(model).toHaveBeenCalledTimes(4);
        const opened = {
          ...base,
          definition: fourth.definition,
          expectedRevision: fourth.revision,
        };
        const both = await run({
          ...opened,
          context: (await run(opened)).context,
          operationId: randomUUID(),
          goal: 'Füge zwei Rückfragen auf getrennten Pfaden ein. Zwischen Schritt 5 und Schritt 7 frage nach der Auftragsnummer. Zwischen Schritt 3 und Schritt 7 frage nach dem Projektnamen. Sonst alles beibehalten.',
        });
        if (both.status !== 'preview')
          throw Error('Expected two paths: ' + both.status);
        const changed = both.review.definition.steps!;
        expect(changed).toHaveLength(9);
        const original = new Set(additions.map((step) => step.id));
        const retained = changed.filter((step) => original.has(step.id));
        expect(retained.map((step) => step.id)).toEqual(
          additions.map((step) => step.id),
        );
        for (const [index, step] of retained.entries()) {
          if (index !== 2 && index !== 4) {
            expect(step).toEqual(additions[index]);
            continue;
          }
          const question = changed.find(
            (item) => item.id === step.routes?.next,
          );
          expect(question).toMatchObject({
            type: 'Rückfrage',
            instruction: expect.stringMatching(
              index === 2 ? /Projektname/i : /Auftragsnummer/i,
            ),
            routes: { next: additions[6].id },
          });
          expect(original.has(question!.id)).toBe(false);
          expect(step).toEqual({
            ...additions[index],
            routes: { next: question!.id },
          });
        }
        expect(retained[2].routes?.next).not.toEqual(retained[4].routes?.next);
        expect((await readFlow())?.revision).toBe(4);
        const fifth = flowVersion.parse(
          await data(
            post(flows + '/proposal/save', {
              ...opened,
              changes: both.changes,
              proof: both.review.proof,
              confirm: true,
            }),
          ),
        );
        expect(fifth.revision).toBe(5);
        expect(fifth.active).not.toBe(true);
        expect((await readFlow())?.definition.steps).toEqual(changed);
        expect(model).toHaveBeenCalledTimes(5);
      }
      expect(offline).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      await app.close();
    }
  },
  300000,
);
