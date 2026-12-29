// @vitest-environment node
import { register } from 'tsx/esm/api';
register();
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { databaseManagerToken } from '@nocobase/db';
import { it, expect, vi } from 'vitest';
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
import { challenge } from './office-b6-flight-live.js';
async function body(r: Response) {
  const payload = await r.json();
  expect(r.status).toBe(200);
  return payload.data;
}
async function respond(packet: unknown, suffix = '', replay?: string) {
  const id =
    suffix === '-chat'
      ? process.env.B6_CHAT_ID
      : suffix === '-writer'
        ? process.env.B6_WRITER_ID
        : process.env.B6_REVIEW_ID;
  if (!id && replay) return replay;
  if (!id)
    return '{"bahnen":[{"id":"A","restCm":185,"fehltCm":15,"quellen":["S0","T1","T2"]},{"id":"B","restCm":150,"fehltCm":0,"quellen":["S0","T4"]},{"id":"C","restCm":275,"fehltCm":0,"quellen":["S0","T6"]}]}';
  if (!/^[a-z0-9-]{1,48}$/u.test(id)) throw Error('Invalid fixture name');
  const base = '.b-work/' + id + suffix;
  await writeFile(base + '.request.json', JSON.stringify(packet), {
    flag: 'wx',
  });
  for (let i = 0; i < 300; i++) {
    try {
      return await readFile(base + '.reply.json', 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    await delay(500);
  }
  throw Error('No local review response');
}
it('B6-V binds a local model response to a read-only step and stores the checked trial', async () => {
  const app = await startEditorTestApp();
  const net = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('Offline test'));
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
      kind: 'workflow',
      profileId,
      profileName: 'Montage Nord',
      name: 'Belegprüfung',
      start: 'manual',
      event: '',
      goals: ['O1'],
      mapping: [],
      instructions: 'Gib das geprüfte Ergebnis als JSON aus.',
      steps: [
        {
          ...step('Agent', challenge.task, value.Name),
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
      trigger: 'manual',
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
        return { stepId: brief.stepId, text: await respond(brief) };
      },
    );
    expect(report.status).toBe('completed');
    expect(JSON.parse(report.outputs[0].text)).toEqual(challenge.expected);
    const results = await body(
      await session.fetch(
        flows +
          '/trial?' +
          new URLSearchParams({ profileId, flowId, revision: '1' }),
      ),
    );
    expect(results).toMatchObject([
      { eventId: input.eventId, status: 'completed', outputs: report.outputs },
    ]);
    await expect(
      runTrial(
        db,
        actor,
        { ...input, eventId: randomUUID() },
        undefined,
        undefined,
        async () => ({ stepId: 'wrong', text: 'wrong' }),
      ),
    ).rejects.toMatchObject({ message: 'conflict' });
    const noCall = vi.fn();
    await expect(
      runTrial(db, actor, input, undefined, undefined, noCall),
    ).rejects.toMatchObject({ message: 'conflict' });
    expect(noCall).not.toHaveBeenCalled();
    const secondSlot = 'abcdef000006';
    const writer = {
      ...value,
      Name: 'Materialhinweis',
      Anweisung: 'Nur belegte Fehlmengen nennen. Keine Bestellung auslösen.',
      Skills: 'Formulierung',
    };
    await body(
      await mutate(session, agents, {
        action: 'save',
        profileId,
        slot: secondSlot,
        expectedUserId: owner,
        expected: null,
        value: writer,
      }),
    );
    const chain = randomUUID();
    await body(
      await mutate(session, flows, {
        flowId: chain,
        expectedRevision: 0,
        definition: {
          ...definition,
          name: 'Materialhinweis prüfen',
          steps: [
            definition.steps[0],
            {
              ...step(
                'Agent',
                'Gib nur Bahnen mit positiver Fehlmenge als JSON-Array von Objekten mit id und hinweis aus. Der Hinweis lautet „Es fehlen N cm bis zur Reserve.“',
                writer.Name,
              ),
              scope: ['Wert'],
              agentSlot: secondSlot,
              skills: ['Formulierung'],
              action: 'Lesen',
            },
            definition.steps[1],
          ],
        },
      }),
    );
    const sequence: string[] = [];
    const chainResult = await runTrial(
      db,
      actor,
      { ...input, flowId: chain, eventId: randomUUID() },
      undefined,
      undefined,
      async (brief) => {
        sequence.push(brief.slot);
        if (brief.slot === slot)
          return { stepId: brief.stepId, text: report.outputs[0].text };
        expect(brief.source).toEqual({
          kind: 'Wert',
          content: report.outputs[0].text,
        });
        expect(brief.skills).toEqual(['Formulierung']);
        return {
          stepId: brief.stepId,
          text: await respond(
            brief,
            '-writer',
            '[{"id":"A","hinweis":"Es fehlen 15 cm bis zur Reserve."}]',
          ),
        };
      },
    );
    expect(sequence).toEqual([slot, secondSlot]);
    expect(chainResult.status).toBe('completed');
    expect(JSON.parse(chainResult.outputs[0].text)).toEqual([
      { id: 'A', hinweis: 'Es fehlen 15 cm bis zur Reserve.' },
    ]);
    const chatProfile = await body(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: 'Private Unterlagen',
        kind: 3,
        private: true,
        blank: true,
      }),
    );
    const chatSlot = 'abcdef000007';
    const privateAgent = {
      ...value,
      Name: 'Unterlagen prüfen',
      Aufgabe: 'Beidseitige Bestätigungen abgleichen.',
      Anweisung:
        'Privater Fachchat für Unterlagen zur Trennung. Skills Extraktion und Abgleich, ausschließlich lesend.',
      Skills: 'Extraktion, Abgleich',
    };
    await body(
      await mutate(session, agents, {
        action: 'save',
        profileId: chatProfile.profileId,
        slot: chatSlot,
        expectedUserId: owner,
        expected: null,
        value: privateAgent,
      }),
    );
    const chat = randomUUID();
    const question =
      'Ermittle die zuletzt beidseitig bestätigte Aufteilung der Möbel. Einseitige Änderungsvorschläge bleiben offen. Berücksichtige identische Kopien nur einmal. Nutze ausschließlich die freigegebenen Belege. Antworte ausschließlich als JSON mit {"zuordnung":[{"gegenstand":"…","person":"…","beleg":"…"}],"offen":[{"gegenstand":"…","vorschlag":"…","beleg":"…"}]}. Sortiere beide Listen alphabetisch nach Gegenstand. Nenne in vorschlag die vorgeschlagene Person.';
    await body(
      await mutate(session, flows, {
        flowId: chat,
        expectedRevision: 0,
        definition: {
          ...definition,
          profileId: chatProfile.profileId,
          profileName: 'Private Unterlagen',
          kind: 'chat',
          start: 'dialog',
          name: 'Zuordnung',
          steps: [
            {
              ...step('Agent', question, privateAgent.Name),
              scope: ['Beleg'],
              agentSlot: chatSlot,
              skills: ['Extraktion', 'Abgleich'],
              action: 'Lesen',
            },
            step('Zielaktion', 'Ergebnis anzeigen'),
          ],
        },
      }),
    );
    const evidence = [
      'B1 vom 03.04.2032, beide unterschrieben. Sofa an Alex, Tisch an Kim, Regal an Alex.',
      'B2 vom 08.04.2032, beide unterschrieben. Ausschließlich das Regal geht jetzt an Kim.',
      'B3 vom 11.04.2032, nur Alex unterschrieben. Vorschlag, den Tisch Alex zu überlassen.',
    ];
    const chatResult = await runTrial(
      db,
      actor,
      {
        ...input,
        profileId: chatProfile.profileId,
        flowId: chat,
        trigger: 'dialog',
        eventId: randomUUID(),
        source: [evidence[0], evidence[1], evidence[1], evidence[2]].join('\n'),
      },
      undefined,
      undefined,
      async (brief) => {
        expect(brief.slot).toBe(chatSlot);
        expect(brief.skills).toEqual(['Extraktion', 'Abgleich']);
        expect(brief.source.content).not.toContain('Werk Ost');
        return {
          stepId: brief.stepId,
          text: await respond(
            brief,
            '-chat',
            '{"zuordnung":[{"gegenstand":"Regal","person":"Kim","beleg":"B2"},{"gegenstand":"Sofa","person":"Alex","beleg":"B1"},{"gegenstand":"Tisch","person":"Kim","beleg":"B1"}],"offen":[{"gegenstand":"Tisch","vorschlag":"Alex","beleg":"B3"}]}',
          ),
        };
      },
    );
    expect(chatResult.status).toBe('completed');
    expect(JSON.parse(chatResult.outputs[0].text)).toEqual({
      zuordnung: [
        ['Regal', 'Kim', 'B2'],
        ['Sofa', 'Alex', 'B1'],
        ['Tisch', 'Kim', 'B1'],
      ].map(([gegenstand, person, beleg]) => ({ gegenstand, person, beleg })),
      offen: [{ gegenstand: 'Tisch', vorschlag: 'Alex', beleg: 'B3' }],
    });
    const interrupted = vi.fn(
      async (
        brief: import('../../server/providers/crm/office-b-trial-brief.js').TrialBrief,
      ) => {
        await prefs.set(owner, profileRightsKey(profileId), {
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': '',
        });
        return { stepId: brief.stepId, text: 'stop' };
      },
    );
    await expect(
      runTrial(
        db,
        actor,
        { ...input, flowId: chain, eventId: randomUUID() },
        undefined,
        undefined,
        interrupted,
      ),
    ).rejects.toMatchObject({ message: 'conflict' });
    expect(interrupted).toHaveBeenCalledTimes(1);
    expect(net).not.toHaveBeenCalled();
  } finally {
    net.mockRestore();
    await app.close();
  }
}, 170000);
