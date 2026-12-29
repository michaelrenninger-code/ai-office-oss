// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  editorCheck,
  editorRevision,
} from '../../server/providers/crm/office-editor-check.js';
import { attachmentMatches } from '../../server/providers/crm/office-editor-filter.js';
import {
  evaluateTrial,
  trialInput,
} from '../../server/providers/crm/office-trials.js';
import { stateChange } from '../../server/providers/crm/office-state.js';
import { permittedPreview } from '../../server/providers/crm/office-grants.js';
import { simulateSteps } from '../../server/providers/crm/office-steps.js';
import {
  fresh,
  step,
  outputDefaults,
} from '../../client/pages/settings/office-draft.js';
import {
  collisions,
  inspect,
  begin,
  prepare,
  allowedFields,
  scheduleIssue,
} from '../../client/pages/settings/office-recipe.js';
import { templates } from '../../client/pages/settings/office-templates.js';

vi.mock('@nocobase/app-client', () => ({
  createUuid: () => crypto.randomUUID(),
}));
const version = fresh('workflow');
const d = flowDefinition.parse({
  ...version.definition,
  name: 'Anfrage',
  profileName: 'Test',
  instructions: 'Auswahl prüfen',
  steps: [step('Agent', 'Abgleich', 'A'), step('Zielaktion', 'Anzeigen')],
  goals: ['O1'],
});
const a = {
  Name: 'A',
  Anweisung: 'Vergleich',
  Modell: 'Kompakt',
  Aktionen: 'lesen, vorschlagen',
  Skills: 'Abgleich',
};
const input = trialInput.parse({
  profileId: d.profileId,
  flowId: version.flowId,
  eventId: randomUUID(),
  revision: 1,
  source: 'Nur Test',
  modelReply: 'Geheim',
  trigger: 'manual',
});
it('checks model, unique identity, rights, skill subset and empty override', () => {
  expect(editorCheck(d, [a])).toBe('');
  for (const agents of [
    [],
    [a, a],
    [{ ...a, Aktionen: 'lesen' }],
    [{ ...a, Modell: '' }],
    [{ ...a, Skills: '' }],
  ])
    expect(editorCheck(d, agents)).toBeTruthy();
  const copy = structuredClone(d);
  copy.steps![0].skills = [];
  expect(simulateSteps(copy.steps!)).toContain('Keine Skills');
  expect(editorCheck(copy, [a])).toBeTruthy();
  copy.steps![0].skills = ['Recherche'];
  expect(editorCheck(copy, [a])).toBeTruthy();
  copy.steps![0].skills = ['Abgleich'];
  expect(editorCheck(copy, [a])).toBe('');
  expect(d.steps![0].skills).toBeUndefined();
  copy.steps![0].skills = ['Recherche'];
  expect(
    editorCheck(copy, [{ ...a, Skills: 'Recherche, Abgleich' }], true),
  ).toContain('Abgleich');
  expect(editorCheck(d, [{ ...a, Skills: 'Unbekannt' }])).toContain('Skills');
});
it('binds revisions to owner, selected agent and edits', async () => {
  const rows = [
    {
      id: 'one',
      key: 'office.r14.' + d.profileId + '.1.0.abcdef123456',
      value: JSON.stringify(a),
      updatedAt: '1',
    },
  ];
  const q = {
    selectFrom: () => q,
    select: () => q,
    where: () => q,
    orderBy: () => q,
    execute: async () => rows,
    executeTakeFirst: async () => undefined,
  };
  const check = (id: string, draft: typeof d, saved: boolean) =>
    editorRevision({ query: () => q } as never, { id } as never, draft, saved);
  const draft = { ...d, agentStamp: (await check('a', d, false)).stamp };
  expect((await check('a', draft, true)).issue).toBe('');
  expect((await check('b', draft, true)).issue).toBeTruthy();
  rows.push({
    id: 'archive',
    key: 'office.r14.' + d.profileId + '.archive.1.0',
    value: JSON.stringify({ abcdef123456: '1' }),
    updatedAt: '2',
  });
  expect((await check('a', draft, false)).issue).toBeTruthy();
  expect((await check('a', draft, true)).issue).toBeTruthy();
  rows.pop();
  rows[0].updatedAt = '2';
  expect((await check('a', draft, true)).issue).toBeTruthy();
});
it('blocks loops, missing recipients, empty payload and hides reply from transfer', () => {
  const transfer = flowDefinition.parse({
    ...d,
    goals: ['O6'],
    outputSettings: { ...outputDefaults, transfer: 'B', payload: ['Wert'] },
  });
  expect(editorCheck(transfer, [a])).toBeTruthy();
  const agents = [a, { ...a, Name: 'B' }];
  expect(editorCheck(transfer, agents)).toBe('');
  expect(evaluateTrial(transfer, input, 'now').status).toBe('blocked');
  expect(
    evaluateTrial(transfer, input, 'now', undefined, true).outputs[0].text,
  ).toBe('Wert');
  transfer.outputSettings!.transfer = 'A';
  expect(editorCheck(transfer, agents)).toBeTruthy();
  transfer.outputSettings!.transfer = 'B';
  transfer.outputSettings!.payload = [];
  expect(editorCheck(transfer, agents)).toBeTruthy();
});
it('rejects reader tasks and transfer even with action flags', () => {
  for (const g of ['O5', 'O6'] as const)
    expect(
      permittedPreview(
        { ...d, goals: [g] },
        {
          'Rolle der Testperson': 'Leser',
          'Aktionen je Profil': 'Aufgabe, Freigeben, Weitergabe',
        },
      ),
    ).toBe(false);
});
it('binds archive to explicit confirmation and revision', () => {
  const change = {
    flowId: version.flowId,
    profileId: d.profileId,
    revision: 1,
    sequence: 0,
    state: 'archived',
    confirm: true,
  };
  expect(stateChange.safeParse(change).success).toBe(true);
  for (const patch of [{ confirm: false }, { revision: 0 }, { sequence: -1 }])
    expect(stateChange.safeParse({ ...change, ...patch }).success).toBe(false);
});
it('filters by MIME and customer, denies missing evidence before negation', () => {
  const r = begin(templates[0].groups[0].entries[0]);
  Object.assign(r.values, {
    mimeA: 'application/pdf',
    customerB: 'Test',
    combine: 'UND',
    negA: 'Einschließen',
    negB: 'Ausschließen',
  });
  expect(attachmentMatches(r.values, 'X.pdf', 'Nordhandel')).toBe(true);
  expect(attachmentMatches(r.values, 'X.pdf', '')).toBe(false);
  expect(attachmentMatches(r.values, 'X.pdf', 'Test')).toBe(false);
  expect(inspect('automation', r).ok).toBe(true);
  r.values.sampleCustomer = 'Test';
  expect(inspect('automation', r).ok).toBe(false);
  r.values.combine = 'ODER';
  expect(inspect('automation', r).ok).toBe(true);
  expect(
    scheduleIssue({
      ...r.values,
      startKind: 'Zeitplan',
      date: '2027-01-01',
      time: '09:00',
      repeat: 'Werktags',
      until: '2027-02-29',
    }),
  ).toBe('until');
});
it('compares only matching active mail deliveries and distinguishes paths', () => {
  const r = begin(templates[0].groups[0].entries[0]);
  const prev = {
    ...version,
    active: true,
    definition: prepare(fresh('automation').definition, r),
  };
  expect(collisions(r, [prev])[0].same).toBe(true);
  const other = structuredClone(r);
  other.values.folder = 'Andere';
  expect(collisions(other, [prev])[0].same).toBe(false);
  expect(collisions(other, [{ ...prev, active: false }])).toEqual([]);
  other.values.mailbox = 'Privat';
  expect(collisions(other, [prev])).toEqual([]);
});
it('restricts evidence to the selected context and view', () => {
  const r = begin(templates[2].groups[0].entries[0]);
  r.values.scope = ['Betreff', 'Beträge'];
  expect(allowedFields(r.values)).toEqual(['Betreff']);
  r.values.view = 'Fremd';
  expect(inspect('chat', r).ok).toBe(false);
});
it('keeps single output paths free of table bindings', () => {
  for (const [destination, goal] of [
    ['Nur Datei', 'O3'],
    ['Nur Postfachentwurf', 'O4'],
    ['Nur Antwort', 'O1'],
  ]) {
    const r = begin(templates[1].groups[0].entries[0]);
    r.values.destination = destination;
    const def = flowDefinition.parse(prepare(d, r));
    expect(def.goals).toEqual([goal]);
    expect(def.mapping).toEqual([]);
    if (goal === 'O4')
      expect(def.outputSettings?.communication).toBe('Postfachentwurf');
  }
});
import { runReviewedStep } from '../../server/providers/crm/office-editor-run.js';
it('joins the reviewed operation with the due cursor and stops on revocation, stale version or repeat', async () => {
  const cursor = { id: 'tick', revision: 4, at: '2020-01-01T10:00:00.000Z' };
  const start = {
    flowId: 'f',
    revision: 1,
    sequence: 1,
    actorId: 'u',
    tenantId: 't',
    profileId: 'p',
    eventId: JSON.stringify(['tick', 4, cursor.at]),
    cursor,
  };
  const schedule = {
    start: '2020-01-01',
    end: '2020-01-03',
    time: '10:00',
    zone: 'UTC',
    everyDays: 1,
    except: [],
    gap: 'stop' as const,
    fold: 'stop' as const,
  };
  const live = {
    ...start,
    active: true,
    approved: true,
    goals: ['O5'],
    schedule,
  };
  const effect = {
    userId: 'u',
    tenantId: 't',
    profileId: 'p',
    relationshipId: 'r',
    businessId: 'b',
    revision: 1,
    sourceVersion: 'v',
    ruleVersion: 'v1',
    payload: { title: 'Test' },
    targetId: 'x',
    operation: 'task' as const,
  };
  const access = {
    actor: true,
    profile: true,
    service: true,
    row: true,
    field: true,
    source: true,
    expiresAt: Date.now() + 60000,
  };
  const commit = vi.fn(
    async (_record: Parameters<Parameters<typeof runReviewedStep>[4]>[0]) =>
      'receipt',
  );
  const run = () =>
    runReviewedStep(
      start,
      { confirmedBy: 'u', effect },
      async () => live,
      async () => ({ effect, access }),
      commit,
    );
  access.row = false;
  expect(await run()).toBeUndefined();
  access.row = true;
  live.revision++;
  expect(await run()).toBeUndefined();
  live.revision--;
  expect(await run()).toBe('receipt');
  expect(commit.mock.calls[0][0].tick?.next?.at).toBe(
    '2020-01-02T10:00:00.000Z',
  );
  live.cursor = { ...cursor, revision: 5 };
  expect(await run()).toBeUndefined();
  expect(commit).toHaveBeenCalledTimes(1);
});
import {
  checkEntry,
  personalTimestamp,
} from '../../client/pages/settings/office-field-data.js';
import { reviewSettings } from '../../client/pages/settings/office-settings-review.js';
it('applies personal date and zone at midnight without changing the source', () => {
  const at = '2026-12-17T23:30:00Z';
  expect(
    personalTimestamp(at, {
      Datumsformat: '2026-12-17',
      Zeitzone: 'Europe/Berlin',
    }),
  ).toContain('2026-12-18 · 00:30');
  expect(
    personalTimestamp(at, {
      Datumsformat: '17/12/2026',
      Zeitzone: 'America/New_York',
    }),
  ).toContain('17/12/2026 · 18:30');
  expect(personalTimestamp(at, { Zeitzone: 'unknown' })).toContain('prüfen');
});
it('holds invalid provider, security and role selections', () => {
  const model = {
    Anbieter: 'Anthropic',
    Modelle: 'Analyse',
    Aufgaben: 'Chat',
    Schlüssel: 'Gültiger Platzhalter',
  };
  expect(checkEntry(1, model, true)).toBe('');
  expect(checkEntry(1, { ...model, Modelle: 'Kompakt' }, true)).toBeTruthy();
  expect(checkEntry(1, { ...model, Schlüssel: 'unlesbar' }, true)).toContain(
    'bleibt',
  );
  expect(checkEntry(1, model, false)).toBeTruthy();
  for (const role of ['Ändern', 'Bearbeiten', 'Freigeben'])
    expect(
      checkEntry(5, { Rolle: 'Lesen', Vorgänge: role }, true),
    ).toBeTruthy();
  for (const [key, value] of [
    ['Sitzung', '0'],
    ['Aufbewahrung', '-1'],
    ['Anmeldung', 'Alle sperren'],
    ['Umfang', 'Inhalte'],
  ])
    expect(checkEntry(8, { [key]: value }, true)).toBeTruthy();
  expect(
    reviewSettings({
      '5.0': {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': 'Tabelle lesen, Aufgabe, Freigeben',
      },
      '7.0': { Prüft: 'Ich' },
    }).map((f) => f.field),
  ).toEqual(['Aktionen je Profil', 'Prüft']);
});
import {
  sampleContext,
  seed,
  traceSample,
} from '../../client/pages/settings/office-sample.js';
it('reports one finding per invalid secondary area and clears corrections', () => {
  const bad = {
    '1.1': { Schlüssel: 'Ungültiger Platzhalter' },
    '2.1': { Adresse: '' },
    '3.1': { Anzeigename: '' },
    '4.1': { Kanäle: '' },
    '5.1': { Rolle: 'Lesen', Vorgänge: 'Bearbeiten' },
    '6.1': { Feldname: '' },
    '7.1': { 'Schwelle in Prozent': '120' },
    '8.1': { Anmeldung: 'Alle sperren' },
  };
  expect(reviewSettings(bad).map((f) => f.area)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8,
  ]);
  expect(
    reviewSettings({
      '6.1': { Feldname: 'Kunde' },
      '8.1': { Anmeldung: 'Bestehende Anmeldung' },
    }),
  ).toEqual([]);
});
it('never offers an unsafe instruction or an unreadable key for automatic application', () => {
  const issues = reviewSettings({
    '1.0.a': { Anweisung: 'Automatisch versenden' },
    '6.0.b': { 'Schlüssel lesbar': 'Nein' },
  });
  expect(issues.map((f) => f.field)).toEqual(['Anweisung', 'Schlüssel']);
  expect(issues.every((f) => !f.after)).toBe(true);
  expect(JSON.stringify(issues)).not.toContain('Automatisch versenden');
});
it('blocks misleading approval and task flags for a reader in the pilot too', () => {
  const flow = { ...d, goals: ['O5'] };
  const key = 'office.r14.' + d.profileId + '.';
  const ctx = sampleContext(flow, {
    [key + '5.0']: {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Aufgabe, Freigeben',
    },
    [key + '7.0']: { Prüft: 'Ich' },
  });
  expect(ctx.approvalOk).toBe(false);
  expect(traceSample(flow, ctx, seed, '').ok).toBe(false);
  const issues = reviewSettings({
    '5.0': {
      'Rolle der Testperson': 'Leser',
      'Aktionen je Profil': 'Aufgabe, Freigeben',
    },
    '4.0': { 'Art der Erinnerung': 'Aufgabe' },
    '7.0': { Prüft: 'Ich' },
  });
  expect(issues[0].after).toBe('Hinweis');
  expect(issues).toHaveLength(3);
});
