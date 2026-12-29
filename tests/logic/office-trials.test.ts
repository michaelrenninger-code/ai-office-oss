// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  evaluateTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
const at = '2026-12-18T12:00:00Z';
const profileId = randomUUID();
const d = flowDefinition.parse({
  profileId,
  profileName: 'A',
  kind: 'automation',
  start: 'event',
  event: 'mail',
  instructions: 'Termin anlegen',
  goals: ['O5'],
  mapping: [],
  name: 'appointment',
});
const t = trialInput.parse({
  profileId,
  flowId: randomUUID(),
  revision: 1,
  eventId: randomUUID(),
  source: 'Example',
  trigger: 'mail',
});
it('accepts a matching event and ignores injected model output for automation', () => {
  expect(evaluateTrial(d, { ...t, modelReply: 'wrong' }, at).outputs).toEqual([
    { goal: 'O5', channel: 'Kalenderaufgabe', text: 'Example' },
  ]);
});
it('does not execute another profile or the wrong trigger', () => {
  expect(evaluateTrial(d, { ...t, profileId: randomUUID() }, at).status).toBe(
    'blocked',
  );
  expect(evaluateTrial(d, { ...t, trigger: 'manual' }, at).status).toBe(
    'ignored',
  );
  expect(
    evaluateTrial({ ...d, start: 'both' }, { ...t, trigger: 'manual' }, at)
      .status,
  ).toBe('completed');
});
it('requires a separate model reply for chat and workflow', () => {
  for (const kind of ['chat', 'workflow'] as const) {
    const flow = { ...d, kind, goals: ['O1', 'O4'] };
    const input = { ...t };
    if (kind === 'chat') {
      flow.start = 'dialog';
      flow.event = '';
      input.trigger = 'dialog';
    }
    expect(evaluateTrial(flow, input, at).status).toBe('blocked');
    expect(
      evaluateTrial(flow, { ...input, modelReply: 'answer' }, at).outputs.map(
        (o) => o.text,
      ),
    ).toEqual(['answer', 'answer']);
  }
});
it('blocks missing review, incomplete instructions and unapproved handoff', () => {
  for (const patch of [
    { goals: ['O2' as const] },
    { goals: ['O6' as const] },
    { instructions: '' },
  ]) {
    expect(evaluateTrial({ ...d, ...patch }, t, at).outputs).toEqual([]);
  }
});
it('rejects command injection through unexpected payload fields', () => {
  for (const patch of [
    { send: true },
    { ownerId: randomUUID() },
    { source: '' },
    { revision: -1 },
    { modelReply: 'x'.repeat(4001) },
  ])
    expect(trialInput.safeParse({ ...t, ...patch }).success).toBe(false);
});

it('projects configured channels in synthetic trials without releasing a handoff', () => {
  const config = {
    format: 'Bericht',
    write: 'Ergänzen',
    file: 'Arbeitsfassung',
    folder: 'Test/{id}',
    communication: 'Serie · Probe',
    recipient: 'Testperson',
    task: 'Beleg prüfen',
    owner: 'Team',
    transfer: 'Korrespondenz',
    subset: 'Auswahl',
    payload: ['Schlüssel'],
    review: 'Einzeln',
  };
  const flow = flowDefinition.parse({
    ...d,
    goals: ['O1', 'O3', 'O4', 'O5'],
    outputSettings: config,
  });
  expect(evaluateTrial(flow, t, at).outputs.map((o) => o.channel)).toEqual([
    'Bericht',
    'Arbeitsfassung · Test/{id}',
    'Serie · Probe',
    'Team · Beleg prüfen',
  ]);
  for (const goal of ['O2', 'O6'] as const)
    expect(
      evaluateTrial({ ...flow, goals: [...flow.goals, goal] }, t, at).outputs,
    ).toEqual([]);
  for (const folder of ['', '../private', '/private'])
    expect(
      evaluateTrial(
        flowDefinition.parse({
          ...flow,
          outputSettings: { ...config, folder },
        }),
        t,
        at,
      ).status,
    ).toBe('blocked');
  for (const change of [
    { owner: 'Administrator' },
    { communication: 'Senden' },
    { payload: ['Passwort'] },
  ])
    expect(
      flowDefinition.safeParse({
        ...flow,
        outputSettings: { ...config, ...change },
      }).success,
    ).toBe(false);
});

it.each([
  'E-Mail eingegangen',
  'E-Mail gesendet',
  'Datei',
  'CRM-Änderung',
  'Zeitplan',
  'Antwort fehlt',
])(
  'scopes the %s simulator to a matching source, event, and profile',
  async (trigger) => {
    const { sourceDefaults } =
      await import('../../client/pages/settings/office-draft.js');
    const file = trigger === 'Datei';
    const definition = flowDefinition.parse({
      ...d,
      event: trigger,
      sourceSettings: {
        ...sourceDefaults,
        origin: file ? 'Dokument' : 'E-Mail',
        fileSource: 'folder-1',
      },
    });
    const event = trialInput.parse({
      ...t,
      trigger,
      eventFacts: {
        fileSource: 'folder-1',
        fileName: 'Test.pdf',
        attachment: true,
        before: 'Alt',
        after: 'Neu',
        weekday: 1,
        time: '09:00',
      },
      facts: { elapsed: 3, matches: 1, signal: 'Keines' },
    });
    expect(evaluateTrial(definition, event, at).status).toBe('completed');
    expect(
      evaluateTrial(definition, { ...event, profileId: randomUUID() }, at)
        .outputs,
    ).toEqual([]);
    expect(
      evaluateTrial(
        definition,
        {
          ...event,
          trigger:
            trigger === 'E-Mail eingegangen'
              ? 'E-Mail gesendet'
              : 'E-Mail eingegangen',
        },
        at,
      ).outputs,
    ).toEqual([]);
    if (file) {
      for (const patch of [
        { fileSource: 'folder-2' },
        { fileName: '../foreign.pdf' },
        { attachment: false },
      ]) {
        expect(
          evaluateTrial(
            definition,
            { ...event, eventFacts: { ...event.eventFacts!, ...patch } },
            at,
          ).status,
        ).toBe('ignored');
      }
    }
    if (trigger === 'Antwort fehlt') {
      for (const facts of [
        { elapsed: 2, matches: 1, signal: 'Keines' as const },
        { elapsed: 3, matches: 1, signal: 'Fachliche Antwort' as const },
      ]) {
        expect(
          evaluateTrial(definition, { ...event, facts }, at).outputs,
        ).toEqual([]);
      }
    }
  },
);
