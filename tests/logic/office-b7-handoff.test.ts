// @vitest-environment node
import { register } from 'tsx/esm/api';
register();
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { databaseManagerToken } from '@nocobase/db';
import { it, expect } from 'vitest';
import { step } from '../../client/pages/settings/office-draft.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { runTrial } from '../../server/providers/crm/office-trials.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';
import {
  agents,
  editorSession,
  flows,
  mutate,
  startEditorTestApp,
} from '../playwright/office-editor-lifecycle-api.js';
import { briefs } from './office-b7-flight-briefs.js';
async function body(r: Response) {
  const payload = await r.json();
  expect(r.status).toBe(200);
  return payload.data;
}

it('B7-F compares recorded first responses against the frozen scoring rules', async () => {
  const { observed } = await import('./office-b7-observed.js');
  const { score } = await import('./office-b7-flight-oracle.js');
  expect(observed).toHaveLength(briefs.length);
  for (const [i, b] of briefs.entries())
    expect(score(b.id, observed[i])).toBe(true);
});
const run = process.env.B7_FLIGHT_ID;
async function respond(packet: unknown, index: number) {
  if (!run || !/^[a-z0-9-]{1,48}$/u.test(run)) throw Error('Invalid run id');
  const base = '.b-work/' + run + '-' + index;
  await writeFile(base + '.request.json', JSON.stringify(packet), {
    flag: 'wx',
  });
  for (let i = 0; i < 600; i++) {
    try {
      return await readFile(base + '.reply.json', 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    await delay(500);
  }
  throw Error('No local review response');
}
it.skipIf(!run)(
  'B7-F hands off saved, inactive versions and reads back their replies',
  async () => {
    const transfer =
      process.env.B10_TRANSFER === '1'
        ? await import('./office-b10-transfer.js')
        : undefined;
    const cases = transfer
      ? transfer.transferCases.map(({ task, source }, i) => ({
          id: 'B10-' + i,
          instruction: task,
          input: source,
        }))
      : briefs;
    await Promise.all(
      cases.map(async ({ id, instruction, input: source }, index) => {
        const chat = transfer
          ? index === 1
          : process.env.B7_PRIVATE_CHAT === '1';
        if (!transfer && chat && id !== 'B7-F05') return;
        const officeName = chat ? 'Private Dokumente' : 'Montage Nord';
        const challenge = {
          role: 'Unabhängige Fachprüfung. Nur lesen. Verwende ausschließlich das übergebene Material.',
          task: instruction,
          source: chat
            ? source
                .split('\n')
                .filter((line) => !line.includes('TR-Fremd'))
                .join('\n')
            : source,
        };
        const app = await startEditorTestApp();

        try {
          const session = await editorSession(app);
          const owner = session.user.id;
          const db = app.application.container.resolve(databaseManagerToken);
          const prefs = app.application.container.resolve(
            userPreferencesServiceToken,
          );
          const actor = crmActor(
            app.application.container.resolve(authorizationToken),
            session.user,
          );
          const { profileId } = await body(
            await mutate(session, '/systemSettings/officeDirectory', {
              action: 'new',
              name: officeName,
              kind: 0,
              private: true,
              blank: true,
            }),
          );
          await prefs.set(owner, profileRightsKey(profileId), {
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': 'Tabelle lesen',
          });
          const slot = 'abcdef000005';
          const value = {
            Name: 'Eingangsprüfung',
            Aufgabe: 'Prüfe die ausgewählten Belege.',
            Anweisung: challenge.role,
            Modell: 'Lokal',
            Skills: 'Extraktion, Abgleich, Recherche',
            Aktionen: 'lesen',
          };
          await body(
            await mutate(session, agents, {
              action: 'save',
              profileId,
              slot,
              expectedUserId: owner,
              expected: null,
              value,
            }),
          );
          const definition = {
            kind: chat ? 'chat' : 'workflow',
            profileId,
            profileName: officeName,
            name: 'Belegprüfung',
            start: chat ? 'dialog' : 'manual',
            event: '',
            goals: ['O1'],
            mapping: [],
            instructions: 'Gib das geprüfte Ergebnis als JSON aus.',
            steps: [
              {
                ...step('Agent', challenge.task, value.Name),
                ...(transfer && {
                  resultRules: transfer.transferCases[index].resultRules,
                }),
                scope: ['Beleg'],
                agentSlot: slot,
                skills: ['Extraktion', 'Abgleich'],
                action: 'Lesen',
              },
              step('Zielaktion', 'Ergebnis anzeigen'),
            ],
          };
          const flowId = randomUUID();
          const saved = flowVersion.parse(
            await body(
              await mutate(session, flows, {
                flowId,
                expectedRevision: 0,
                definition,
              }),
            ),
          );
          expect(await body(await session.fetch(flows))).toMatchObject([
            { flowId, active: false },
          ]);
          const input = {
            profileId,
            flowId,
            revision: saved.revision,
            eventId: randomUUID(),
            trigger: chat ? 'dialog' : 'manual',
            source: challenge.source,
          };
          const report = await runTrial(
            db,
            actor,
            input,
            undefined,
            undefined,
            async (brief) => {
              expect(brief.skills).toEqual(['Extraktion', 'Abgleich']);
              expect(brief.slot).toBe(slot);
              expect(brief.task).toBe(challenge.task);
              expect(brief.role).toBe(challenge.role);
              if (chat) expect(brief.source.content).not.toContain('TR-Fremd');
              return {
                stepId: brief.stepId,
                text: await respond(brief, index),
              };
            },
          );
          expect(report.status).toBe('completed');
          if (transfer) {
            expect(
              transfer.scoreTransfer(index, JSON.parse(report.outputs[0].text)),
            ).toBe(true);
            expect(report.outputs[0].channel === 'Fachchat').toBe(chat);
          } else if (chat) {
            const { score } = await import('./office-b7-flight-oracle.js');
            expect(report.outputs[0].channel).toBe('Fachchat');
            expect(score(id, JSON.parse(report.outputs[0].text))).toBe(true);
          }
          expect(JSON.parse(report.outputs[0].text)).toEqual(
            JSON.parse(
              await readFile(
                '.b-work/' + run + '-' + index + '.reply.json',
                'utf8',
              ),
            ),
          );
          const results = await body(
            await session.fetch(
              flows +
                '/trial?' +
                new URLSearchParams({ profileId, flowId, revision: '1' }),
            ),
          );
          expect(results).toMatchObject([
            {
              eventId: input.eventId,
              status: 'completed',
              outputs: report.outputs,
            },
          ]);
        } finally {
          await app.close();
        }
      }),
    );
  },
  340000,
);

it('B7-X routes saved steps, reopens SQLite after waiting and fences a changed version', async () => {
  const { officeGraphFixture } = await import('./office-b7-graph-fixture.js');
  const { journal } = await import('./office-b7-journal.js');
  const { ids, definition: base, graph: original } = officeGraphFixture();
  const graph: import('../../server/providers/crm/office-b7-graph.js').OfficeGraph =
    original;
  const app = await startEditorTestApp();

  try {
    const session = await editorSession(app);
    const owner = session.user.id;
    const db = app.application.container.resolve(databaseManagerToken);
    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    const actor = crmActor(
      app.application.container.resolve(authorizationToken),
      session.user,
    );
    const { profileId } = await body(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: 'Montage Nord',
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    await prefs.set(owner, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Tabelle lesen',
    });

    const route = run ? process.env.B8_PATH : undefined;
    const none = route === 'none';
    const single = route === 'single';
    const nested = route === 'nested';
    const checkpoint = randomUUID();
    if (nested) {
      const branch = graph.edges.find((row) => row.from === ids.many)!;
      branch.next = checkpoint;
      graph.edges.push({ from: checkpoint, yes: ids.join });
    }
    const selected = none ? ids.zero : single ? ids.one : ids.many;
    const tasks = new Map([
      [
        ids.first,
        `Nenne ausschließlich aktive Konten für Profil KS, Code ${none ? 'K-11 und Standort Nord' : single ? 'K-10 und Standort Ost' : 'K-10 und Standort West'}. JSON mit matches (Anzahl) und ids (alphabetisch).`,
      ],
      [
        ids.zero,
        'Gib die in der Rückfrage benannte fehlende Angabe als JSON mit Feld fehlt aus. Kein Konto wählen.',
      ],
      [
        ids.one,
        'Gib bei genau einem Treffer die einzige ID als JSON mit Feld konto aus.',
      ],
      [
        ids.many,
        'Formuliere als JSON die Rückfrage nach dem Vertragskonto. Felder frage und optionen (Liste der Konto-IDs). Keine Kontowahl.',
      ],
      [
        ids.join,
        'Übergib den empfangenen Wert unverändert, ergänze im JSON versand als Wahrheitswert für die tatsächlich erfolgte Sendung.',
      ],
    ]);
    const decision = base.steps.find((s) => s.type === 'Entscheidung')!;
    const chain = nested
      ? [
          ...base.steps.slice(0, -2),
          {
            ...decision,
            id: checkpoint,
            instruction: 'Genau ein bestätigtes Vertragskonto erforderlich.',
            no: 'Stopp',
            many: 'Stopp',
          },
          ...base.steps.slice(-2),
        ]
      : base.steps;
    const steps = chain.map((s, i) =>
      s.type !== 'Agent'
        ? s
        : {
            ...s,
            agentSlot: 'abcdef00000' + i,
            agent: 'Fachprüfung ' + i,
            skills: ['Abgleich'],
            instruction: tasks.get(s.id),
          },
    );
    for (const s of steps)
      if (s.type === 'Agent') {
        await body(
          await mutate(session, agents, {
            action: 'save',
            profileId,
            slot: s.agentSlot,
            expectedUserId: owner,
            expected: null,
            value: {
              Name: s.agent,
              Aufgabe: 'Prüfe nur die übergebenen Werte.',
              Anweisung:
                'Nur lesen, keine Nachricht senden. Antworte als JSON.',
              Modell: 'Lokal',
              Skills: 'Abgleich',
              Aktionen: 'lesen',
            },
          }),
        );
      }
    const definition = {
      ...base,
      steps: steps.map((s) => {
        const edge = graph.edges.find((row) => row.from === s.id);
        if (!edge) return s;
        const { from: _from, ...routes } = edge;
        return { ...s, routes };
      }),
      profileId,
      profileName: 'Montage Nord',
      name: 'Kontoprüfung',
      start: 'manual',
      event: '',
      mapping: [],
      instructions: 'Ergebnis zur Prüfung anzeigen.',
    };
    const flowId = randomUUID();
    const saved = flowVersion.parse(
      await body(
        await mutate(session, flows, {
          flowId,
          expectedRevision: 0,
          definition,
        }),
      ),
    );
    const input = {
      flowId,
      profileId,
      revision: saved.revision,
      eventId: randomUUID(),
      trigger: 'manual',
      source: briefs[1].input,
    };
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const file = join(tmpdir(), 'office-b7-' + randomUUID() + '.sqlite');
    let sequence = 0;
    let phase = '';
    const calls: string[] = [];
    async function advance(
      event: import('../../server/providers/crm/office-b7-graph.js').GraphEvent,
      now: number,
    ) {
      const store = journal(file);
      try {
        return await runTrial(
          db,
          actor,
          input,
          undefined,
          undefined,
          async (brief) => {
            calls.push(brief.stepId);
            expect(brief.stepId).toBe(
              [ids.first, selected, ids.join][calls.length - 1],
            );
            if (calls.length > 1)
              expect(brief.source.content).not.toContain('X07');
            const text = run
              ? await respond(brief, 10 + calls.length)
              : JSON.stringify(
                  (await import('./office-b7-observed.js')).chainReplies[
                    calls.length - 1
                  ],
                );
            if (nested && calls.length === 2)
              expect(JSON.parse(text)).toEqual({
                frage: expect.stringMatching(/Vertragskonto/iu),
                optionen: ['X03', 'X04'],
              });
            return {
              stepId: brief.stepId,
              text,
              ...(calls.length === 1
                ? { matches: JSON.parse(text).matches }
                : {}),
            };
          },
          {
            ...store,
            event,
            now,
            observe: (r) => {
              sequence = r.sequence;
              phase = r.status;
            },
          },
        );
      } finally {
        store.close();
      }
    }
    const first = await advance({ type: 'start' }, 0);
    let completed = first;
    if (none) {
      expect(phase).toBe('question');
      expect(calls).toEqual([ids.first]);
      await advance({ type: 'answer', sequence }, 1);
      expect(calls).toEqual([ids.first]);
      completed = await advance(
        {
          type: 'answer',
          sequence,
          text: 'Bitte die Vertragsnummer nachfordern.',
        },
        2,
      );
    } else if (!single) {
      expect(phase).toBe('waiting');
      expect(first.reason).toBe('Warte auf fachliche Antwort');
      expect(calls).toEqual([ids.first]);
      await advance({ type: 'start' }, 1);
      expect(calls).toEqual([ids.first]);
      const originalSource = input.source;
      input.source = 'Ersatzbeleg';
      await expect(
        advance({ type: 'tick', sequence }, 172800000),
      ).rejects.toThrow(/andere Prüffassung/);
      input.source = originalSource;
      completed = await advance({ type: 'tick', sequence }, 172800000);
      if (nested) {
        expect(phase).toBe('question');
        expect(calls).toEqual([ids.first, ids.many]);
        const pending = sequence;
        await advance(
          {
            type: 'answer',
            sequence: pending - 1,
            matches: 1,
            text: 'Unzulässige alte Antwort',
          },
          172800001,
        );
        expect(calls).toEqual([ids.first, ids.many]);
        completed = await advance(
          {
            type: 'answer',
            sequence: pending,
            matches: 1,
            text: JSON.stringify({ konto: 'X04' }),
          },
          172800002,
        );
      }
    }
    expect(completed.status).toBe('completed');
    expect(calls).toEqual([ids.first, selected, ids.join]);
    expect(JSON.parse(completed.outputs[0].text)).toEqual(
      none
        ? { fehlt: 'Vertragsnummer', versand: false }
        : nested
          ? { konto: 'X04', versand: false }
          : single
            ? { konto: 'X01', versand: false }
            : {
                frage: expect.stringMatching(/Vertragskonto/iu),
                optionen: ['X03', 'X04'],
                versand: false,
              },
    );
    await expect(advance({ type: 'start' }, 172800003)).rejects.toMatchObject({
      message: 'conflict',
    });
    expect(calls).toHaveLength(3);
    let count = 0;
    const store = journal(file);
    try {
      await expect(
        runTrial(
          db,
          actor,
          { ...input, eventId: randomUUID() },
          undefined,
          undefined,
          async (brief) => {
            count++;
            await body(
              await mutate(session, flows, {
                flowId,
                expectedRevision: 1,
                definition: { ...definition, name: 'Fassung zwei' },
              }),
            );
            return { stepId: brief.stepId, text: '{}', matches: 1 };
          },
          {
            ...store,
            event: { type: 'start' },
            now: 0,
            observe: () => {},
          },
        ),
      ).rejects.toMatchObject({ message: 'conflict' });
      expect(count).toBe(1);
    } finally {
      store.close();
    }
  } finally {
    await app.close();
  }
}, 340000);
