// @vitest-environment node
import {
  practiceCases,
  alternateIds,
  changedInputs,
  requiredEvidence,
} from './helpers/coding06-cases.js';
import { randomUUID } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { databaseManagerToken } from '@nocobase/db';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import { register } from 'tsx/esm/api';
import { it, expect, vi } from 'vitest';
import { officeBlueprints } from '../../client/pages/settings/office-blueprints.js';
import {
  activateCoding06Business,
  prepareCoding06Catalog,
} from './helpers/coding06-activated.js';
import {
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
register();

async function data(response: Promise<Response>) {
  const result = await response;
  const payload = await result.json();
  expect({ status: result.status, payload }).toMatchObject({ status: 200 });
  return payload.data;
}

it(
  'B11-L reviews, audits, stores and reopens every catalog draft with authorized agent slots',
  async () => {
    const app = await startEditorTestApp();
    const external = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Offline catalog fixture'));
    try {
      const session = await editorSession(app);
      const post = (path: string, value: unknown) =>
        mutate(session, path, value);
      const catalog = await prepareCoding06Catalog(app, session);
      const { profileId, savedIds, versions, setRights: rights } = catalog;
      // Exercise the real inactive trial and step bindings. Responses are
      // scripted to test handoff and source isolation, not model accuracy.
      const actor = crmActor(
        app.application.container.resolve(authorizationToken),
        session.user,
      );
      const db = app.application.container.resolve(databaseManagerToken);
      for (const [id, source, replies] of [
        [
          'demometal-follow-up',
          'K17 Firma Nord. Antwort W4 am 5. Juni widerspricht weiteren Nachrichten. W5 betrifft K71.',
          [
            'K17 Firma Nord, W4 am 5. Juni. W5 gehört nicht zu K17.',
            'K17 widerspricht in W4 vom 5. Juni. Keine Ansprache.',
            'Keine Kontaktaufnahme mit K17. Beleg W4 vom 5. Juni.',
          ],
        ],
        [
          'np-batch',
          'Position 2, Artikel A9, Charge C3. Z4 nennt A9 und C3. Z5 nennt A9 und C30.',
          [
            'A9, Position 2. Z4 für C3, Z5 für C30.',
            'Nur Z4 bezieht sich auf A9 und C3, Position 2.',
            'Position 2, A9, C3 gehört zu Z4. Keine Qualitätsfreigabe.',
          ],
        ],
        [
          'np-visit-change',
          'V1 endet nach Verschiebung um 14 Uhr. V2 beginnt um 14:15 Uhr. Fahrt 40 Minuten.',
          [
            'V1 Ende 14 Uhr, V2 Beginn 14:15 Uhr, Fahrzeit 40 Minuten.',
            'Früheste Ankunft 14:40 Uhr. V2 beginnt 25 Minuten zu früh.',
            'V2 um 14:40 Uhr anfragen. Konflikt von 25 Minuten. Keine Umbuchung.',
          ],
        ],
      ] as const) {
        const b = officeBlueprints.find((row) => row.id === id)!;
        const v = versions.find((row) => row.definition.name === b.title)!;
        const steps = v.definition.steps!.filter((s) => s.type === 'Agent');
        let index = 0;
        const report = await runTrial(
          db,
          actor,
          {
            eventId: randomUUID(),
            flowId: v.flowId,
            profileId,
            revision: v.revision,
            trigger: b.kind === 'chat' ? 'dialog' : 'manual',
            source,
          },
          undefined,
          undefined,
          async (brief) => {
            expect(brief.stepId).toBe(steps[index].id);
            expect(brief.task).toBe(steps[index].instruction);
            expect(brief.source).toEqual(
              index === 0
                ? { kind: 'Beleg', content: source }
                : { kind: 'Wert', content: replies[index - 1] },
            );
            return { stepId: brief.stepId, text: replies[index++] };
          },
        );
        expect({ id, status: report.status }).toEqual({
          id,
          status: 'completed',
        });
        expect(index).toBe(replies.length);
        expect(report.outputs[0].text).toBe(replies.at(-1));
      }
      // A specialist supplied these judgments. This tests the real inactive
      // handoff and evidence contract, not classifier accuracy or a mailbox.
      const senderBrief = officeBlueprints.find(
        (b) => b.id === 'private-sender-review',
      )!;
      const sender = versions.find(
        (v) => v.definition.name === senderBrief.title,
      )!;
      expect(sender.definition.sourceSettings?.parts).toEqual([]);
      expect(sender.definition.start).toBe('manual');
      expect(sender.definition.goals).toEqual(['O1']);
      for (const [key, evidence, category, summary] of [
        [
          'A',
          'A1 Newsletter Rabatt 10, A2 Newsletter Rabatt 20, A1 identische Kopie',
          'ADRESSVORSCHLAG',
          'A1 und A2 einmal je Beleg zur Einzelprüfung.',
        ],
        [
          'B',
          'B1 Angebot, B2 Angebot, B3 Rechnung 88',
          'NUR_NACHRICHT',
          'Nur B1 und B2 prüfen. Rechnung B3 schützen.',
        ],
        [
          'C',
          'C1 Sicherheitswarnung, C2 Rechnung 41',
          'SCHÜTZEN',
          'C1 und C2 schützen.',
        ],
        [
          'D',
          'D1 Angebot, D2 Angebot, D3 persönliche Ausnahme',
          'SCHÜTZEN',
          'Ausnahme D3 hat Vorrang.',
        ],
        [
          'E',
          'E1 Angebot, E2 Angebot, E3 Rechnung mit widersprüchlicher Richtung',
          'OFFEN',
          'Richtung E3 klären. Keine Adressentscheidung.',
        ],
        [
          'F',
          'F1 Casino Bonus mit Spam-Markierung, F2 anderer Casino Bonus mit Spam-Markierung',
          'ADRESSVORSCHLAG',
          'F1 und F2 getrennt belegt. Persönlich prüfen.',
        ],
        ['G', 'Keine Belege', 'OFFEN', 'Welche Belege liegen vor?'],
        ['H', 'H1 Angebot', 'SPERREN', ''],
        ['I', 'I1 Angebot', 'NUR_NACHRICHT', ''],
      ] as const) {
        const source = 'Absenderkennung ' + key + '. Beleglage ' + evidence;
        let calls = 0;
        const report = await runTrial(
          db,
          actor,
          {
            eventId: randomUUID(),
            profileId,
            flowId: sender.flowId,
            revision: sender.revision,
            trigger: 'manual',
            source,
          },
          undefined,
          undefined,
          async (brief) => {
            calls++;
            if (calls === 1) {
              expect(brief.source).toEqual({ kind: 'Beleg', content: source });
              return { stepId: brief.stepId, text: source };
            }
            if (calls === 2) {
              expect(brief.source).toEqual({ kind: 'Wert', content: source });
              expect(brief.contract).toMatchObject({
                categories: [
                  'ADRESSVORSCHLAG',
                  'NUR_NACHRICHT',
                  'SCHÜTZEN',
                  'OFFEN',
                ],
                fields: ['Absenderkennung', 'Beleglage'],
              });
              return {
                stepId: brief.stepId,
                text: JSON.stringify({
                  category,
                  evidence,
                  values: [
                    {
                      field: 'Absenderkennung',
                      quote: 'Absenderkennung ' + key,
                      value: key,
                    },
                    {
                      field: 'Beleglage',
                      quote: key === 'I' ? 'Fremdbeleg' : evidence,
                      value: evidence,
                    },
                  ],
                }),
              };
            }
            expect(JSON.parse(brief.source.content)).toMatchObject({
              category,
              evidence,
            });
            return { stepId: brief.stepId, text: summary };
          },
        );
        expect({ key, status: report.status, calls }).toEqual({
          key,
          status: summary ? 'completed' : 'blocked',
          calls: summary ? 3 : 2,
        });
        if (summary) expect(report.outputs[0].text).toBe(summary);
        else expect(report.outputs).toEqual([]);
      }
      const run = process.env.B11_REVIEW_ID;
      if (run) {
        if (!/^[a-z0-9-]{1,48}$/u.test(run)) throw Error('Invalid run ID');
        if (process.env.B11_REVIEW_CASE)
          expect(['np-status', 'ak-reply', 'ak-contact']).toContain(
            process.env.B11_REVIEW_CASE,
          );
        for (const [id, source, patterns] of [
          [
            'ak-contact',
            'Fall P5. Aktive Zuordnung von Lina Dorn, Arbeit-ID N48, bei Fluss. Bestätigung Q6 zum 3. Juni nennt Lina Dorn, N48, bei Berg. Kopie von Q6. Mitteilung B3 betrifft Lina Dorn mit ID N84 bei Tal. Die geprüfte Funktion und die geschützte Mail nicht ändern.',
            [/N48/, /Q6/, /Berg/, /Fluss/, /Funktion/, /Mail/i],
          ],
          [
            'np-status',
            'Frage zu Falk, Auftrag 718, Position 20. Wie viel fehlt? AB-1: ursprünglich 40 t zum 10. Mai. AB-2 vom 8. Mai ersetzt AB-1: bestätigt 47 t zum 12. Mai. WE-51: 15 t eingegangen. Erneute Übermittlung WE-51 über dieselben 15 t. Avis 53 über 8 t unterwegs. WE-52: Position 30, 4 t.',
            [/32\s*t/i, /AB-2/i, /WE-51/i, /Avis/i],
          ],
          [
            'ak-reply',
            'Postfach D, Empfänger Büro West, Tracking J92, Kampagne April, Beleg K6 wörtlich: Bitte stellen Sie sämtliche Werbemails für unser gesamtes Konto ein. Kopie K6 mit identischer Tracking-ID J92.',
            [/Widerspruch/i, /Konto/i, /sperr/i, /J92/, /K6/, /Büro West/],
          ],
        ] as const) {
          if (process.env.B11_REVIEW_CASE && process.env.B11_REVIEW_CASE !== id)
            continue;
          const b = officeBlueprints.find((row) => row.id === id)!;
          const v = versions.find((row) => row.definition.name === b.title)!;
          const eventId = randomUUID();
          let calls = 0;
          let checkpoint:
            | import('../../server/providers/crm/office-b7-graph.js').GraphCheckpoint
            | undefined;
          const report = await runTrial(
            db,
            actor,
            {
              eventId,
              flowId: v.flowId,
              profileId,
              revision: v.revision,
              trigger: b.kind === 'chat' ? 'dialog' : 'manual',
              source,
            },
            undefined,
            undefined,
            async (brief) => {
              if (id === 'ak-contact') {
                expect(brief.task).not.toMatch(/Firmenkennung|Rückfrage/);
                expect(brief.goal).not.toMatch(/Firmenkennung|Rückfrage/);
              }
              const key = '.b-work/' + run + '-' + id + '-' + ++calls;
              await writeFile(key + '.request.json', JSON.stringify(brief), {
                flag: 'wx',
              });
              for (let n = 0; n < 480; n++) {
                try {
                  const response = await readFile(key + '.reply.json', 'utf8');
                  if (id === 'ak-contact' && calls === 1) {
                    const { text, matches } = JSON.parse(response);
                    return { stepId: brief.stepId, text, matches };
                  }
                  return { stepId: brief.stepId, text: response };
                } catch (err) {
                  if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
                    throw err;
                }
                await delay(500);
              }
              throw Error('Review pending');
            },
            id === 'ak-contact'
              ? {
                  event: { type: 'start' },
                  now: 0,
                  load: async () => checkpoint,
                  save: async (_, sequence, next) => {
                    if ((checkpoint?.sequence ?? null) !== sequence)
                      return false;
                    checkpoint = structuredClone(next);
                    return true;
                  },
                  observe(result) {
                    expect(result.status).toBe('completed');
                  },
                }
              : undefined,
          );
          expect(report).toMatchObject({ status: 'completed' });
          expect(calls).toBe(
            id === 'ak-contact' ? 3 : v.definition.steps!.length - 1,
          );
          for (const pattern of patterns)
            expect(report.outputs[0].text).toMatch(pattern);
          const results = await data(
            session.fetch(
              flows +
                '/trial?' +
                new URLSearchParams({
                  profileId,
                  flowId: v.flowId,
                  revision: String(v.revision),
                }),
            ),
          );
          expect(results).toMatchObject([
            { eventId, status: 'completed', outputs: report.outputs },
          ]);
        }
      }
      expect(savedIds.length).toBe(officeBlueprints.length);
      expect(external).not.toHaveBeenCalled();
      const q = app.database.query();
      expect(
        await q
          .selectFrom('officeFlowStates')
          .select('state')
          .where('flowId', 'in', savedIds)
          .execute(),
      ).toEqual([]);

      // Only after every item has been reopened inactive. Approvals are
      // issued by the real auditor for the precise revision under test.
      const credentials = {
        email: 'outside@example.test',
        password: 'synthetic-business-check-password',
      };
      expect(
        (
          await post('/users', {
            ...credentials,
            name: 'Other operator',
            roleScopes: { app: ['crm-sales-representative'] },
          })
        ).status,
      ).toBe(201);
      const outside = await editorSession(app, credentials);
      const retries: Array<() => Promise<Response>> = [];
      const business = await activateCoding06Business(catalog);
      for (const { id, version: v } of business) {
        const d = v.definition;
        const binding = d.businessCheck!;
        const variant = practiceCases[id];
        const key = { profileId, flowId: v.flowId, revision: v.revision };
        const history = () =>
          session.fetch(
            flows +
              '/trial?' +
              new URLSearchParams({ ...key, revision: String(key.revision) }),
          );
        const start = {
          ...key,
          sequence: v.sequence,
          startView: Number(d.sourceSettings!.akView),
          trigger: d.start,
          eventId: randomUUID(),
          source: JSON.stringify(variant.source),
        };
        const dispatch = (extra: object = {}) =>
          post(flows + '/dispatch', { ...start, ...extra });
        expect((await dispatch({ startView: 1 })).status).toBe(409);
        const init = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': Date.now() + '.' + randomUUID(),
            Origin: 'http://localhost',
          },
          body: JSON.stringify(start),
        };
        const endpoint = flows + '/dispatch';
        const retry = () => session.fetch(endpoint, init);
        expect(
          (
            await app.fetch(
              new Request(
                'http://localhost' + app.publicBasePath + '/api' + endpoint,
                init,
              ),
            )
          ).status,
        ).toBe(401);
        const result = await data(retry());
        expect(await data(retry())).toEqual(result);
        expect([403, 404]).toContain(
          (await outside.fetch(endpoint, init)).status,
        );
        retries.push(retry);
        expect({ id, result }).toMatchObject({
          id,
          result: {
            status: 'completed',
            businessReview: {
              binding,
              branch: variant.branch,
              source: start.source,
            },
          },
        });
        expect(JSON.parse(result.businessReview.result)).toMatchObject(
          variant.expected,
        );
        expect(result.businessReview.references.length).toBeGreaterThan(0);
        expect(result.outputs[0].text).toBeTruthy();
        expect(await data(dispatch())).toEqual(result);
        expect((await dispatch({ source: '{}' })).status).toBe(409);
        expect(
          (await dispatch({ revision: v.revision + 1, eventId: randomUUID() }))
            .status,
        ).toBe(409);
        expect(
          await data(dispatch({ source: '{}', eventId: randomUUID() })),
        ).toMatchObject({ status: 'blocked', outputs: [] });

        const change = changedInputs[id];
        const changedSource = JSON.stringify({
          ...variant.source,
          ...change.patch,
        });
        const changedEvent = randomUUID();
        const changedResult = await data(
          dispatch({ source: changedSource, eventId: changedEvent }),
        );
        expect(changedResult.businessReview).toMatchObject({
          binding,
          branch: change.branch,
          source: changedSource,
        });
        expect(changedResult.businessReview.digest).not.toBe(
          result.businessReview.digest,
        );
        expect(JSON.parse(changedResult.businessReview.result)).toMatchObject(
          change.expected,
        );
        const other = alternateIds[id];
        const names = new Map(Object.entries(other.rename));
        const otherSource = JSON.stringify(
          variant.source,
          (_key, v: unknown) =>
            typeof v === 'string' ? (names.get(v) ?? v) : v,
        );
        const separate = await data(
          dispatch({ source: otherSource, eventId: randomUUID() }),
        );
        expect(separate.businessReview.branch).toBe(variant.branch);
        if ('expected' in other)
          expect(JSON.parse(separate.businessReview.result)).toMatchObject(
            other.expected,
          );
        if ('reference' in other)
          expect(separate.businessReview.references).toContain(other.reference);
        const missing = JSON.stringify(variant.source, (key, v: unknown) =>
          key === requiredEvidence[id] ? undefined : v,
        );
        const incomplete = await data(
          dispatch({ source: missing, eventId: randomUUID() }),
        );
        expect(incomplete).toMatchObject({ status: 'blocked', outputs: [] });
        expect(incomplete.businessReview).toBeUndefined();
        const reopened = await data(history());
        expect(reopened).toContainEqual(
          expect.objectContaining({
            eventId: changedEvent,
            businessReview: changedResult.businessReview,
          }),
        );

        expect(
          reopened.filter(
            (r: { eventId: string }) => r.eventId === start.eventId,
          ),
        ).toMatchObject([
          { businessReview: result.businessReview, outputs: result.outputs },
        ]);
      }
      await rights('Freigeben');
      for (const retry of retries) expect((await retry()).status).toBe(403);
      for (const { version: v } of business) {
        const path =
          flows +
          '/trial?' +
          new URLSearchParams({
            profileId,
            flowId: v.flowId,
            revision: String(v.revision),
          });
        expect((await session.fetch(path)).status).toBe(403);
      }
      expect(external).not.toHaveBeenCalled();
    } finally {
      external.mockRestore();
      await app.close();
    }
  },
  process.env.B11_REVIEW_ID ? 650_000 : 120_000,
);
