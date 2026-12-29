// @vitest-environment node
import { caseSearch } from '../../client/pages/settings/office-case-search.js';
import { caseRehearsal } from '../../client/pages/profile-preview/case-rehearsal.js';
import { it, expect } from 'vitest';
import { projectCases } from '../../server/providers/crm/office-fall-profile.js';
import {
  caseAnswer,
  caseKey,
  topicOf,
  topics,
} from '../../client/pages/profile-preview/case-questions.js';
import { caseQuestionsText } from '../../client/locales/office-case-questions.js';
const now = Date.parse('2026-01-03'),
  today = '2026-01-03';
const grant = {
  role: 'Eigentümer' as const,
  prices: true,
  actions: 'Tabelle lesen, Anhänge, Preis',
};
function table(id: string, patch: Record<string, string>) {
  const data = {
    subject: 'R8',
    account: 'box',
    source: 'source-' + id,
    version: 'v2',
    section: 'Seite 4',
    day: '2025-12-01',
    type: 'Anfrage',
    purpose: 'Abgleich',
    expires: '2030-01-01',
    revoked: '0',
    views: '9',
    catalog: 'K',
    destination: 'R8',
    ...patch,
  };
  return {
    id,
    name: id,
    kind: 'Eigene Tabelle',
    fields: Object.entries(data).map(([name, value]) => ({
      name,
      id: id + name,
      type: 'Text',
      read: true,
      write: false,
      options: {
        fieldEN: 'case.' + name,
        recordValue: value,
        visible: ['Leitung' as const],
        choices: '',
        mandatory: false,
        initial: '',
        relation: '',
        legacy: false,
        currency: '',
      },
    })),
  };
}
function project(tables: ReturnType<typeof table>[], prices = true) {
  return projectCases(
    {
      profileId: 'p',
      canReadTables: true,
      role: grant.role,
      revision: 1,
      model: { tables, receipts: [] },
    },
    'owner',
    { ...grant, prices },
    now,
  );
}
it('P04 binds correspondence to readable explicit participants, exact case, mailbox, purpose, view and expiry', () => {
  const contact = 'person@example.test';
  const mail = table('m', { correspondent: contact });
  const rows = project([
    mail,
    table('m2', { correspondent: contact, subject: 'R80' }),
    table('m3', { correspondent: contact, account: 'other' }),
    table('m4', { correspondent: contact, purpose: 'other' }),
    table('m5', { correspondent: contact, views: '2' }),
    table('m6', { hint: contact }),
  ]);
  const key = caseKey(rows[0]);
  const result = caseAnswer(
    [...rows, { ...rows[0], profile: 'other' }, { ...rows[0], expires: now }],
    key,
    today,
    now,
    { topic: 'contact', target: contact },
  );
  expect(result.sources.map((r) => r.source)).toEqual(['source-m']);
  expect(
    caseAnswer([{ ...rows[0], evidenceIssue: 'encrypted' }], key, today, now, {
      topic: 'contact',
      target: contact,
    }),
  ).toMatchObject({ options: [], selected: false, sources: [] });
  mail.fields.find((f) => f.name === 'correspondent')!.read = false;
  expect(project([mail])).toEqual([]);
});
it('P04 links only a uniquely assigned invoice in the same receivable with price access', () => {
  const common = {
    order: 'asset',
    line: '01',
    unit: 'h',
    ordered: '24',
    quantity: '6',
    currency: 'EUR',
    priceBasis: 'net',
    scenario: 'real',
    minor: '100',
    assigned: '1',
    period: 'P1',
    from: '2025-01-01',
    until: '2026-12-31',
    receivableId: 'r1',
  };
  const invoice = table('i', {
    ...common,
    kind: 'invoice',
    document: 'I',
    reference: 'inv',
  });
  const reminder = table('m', {
    ...common,
    kind: 'reminder',
    document: 'M',
    reference: 'rem',
  });
  const other = table('o', {
    ...common,
    kind: 'invoice',
    document: 'O',
    reference: 'inv2',
    receivableId: 'r10',
  });
  const tables = [invoice, reminder, other];
  const key = caseKey(project(tables)[0]);
  const lookup = () =>
    caseAnswer(project(tables), key, today, now, {
      topic: 'invoices',
      target: 'm',
    }).sources.map((row) => row.id);
  expect(lookup()).toEqual(['i', 'm']);
  const [invoiceRow, reminderRow] = project(tables);
  const answer = caseAnswer(
    [invoiceRow, reminderRow, { ...invoiceRow, id: 'alternate' }],
    key,
    today,
    now,
    { topic: 'invoices', target: 'm' },
  );
  expect(answer).toMatchObject({ selected: true, sources: [], pending: [] });
  expect(project(tables, false)).toEqual([]);
  tables.push(
    table('ambiguous', {
      ...common,
      kind: 'invoice',
      document: 'X',
      reference: 'invX',
    }),
  );
  expect(lookup()).toEqual([]);
});
it('P04 keeps conflicting deadlines in review and never guesses a qualified question', () => {
  const deadline = { deadlineId: 'Antwort', deadlineState: 'open' };
  const rows = project([
    table('a', { ...deadline, deadlineDay: '2026-01-04' }),
    table('b', { ...deadline, deadlineDay: '2026-01-05' }),
  ]);
  const answer = caseAnswer(rows, caseKey(rows[0]), today, now, {
    topic: 'open',
  });
  expect(answer.pending).toHaveLength(1);
  expect(answer.pending[0]).toMatchObject({
    reason: 'conflict',
    due: undefined,
  });
  expect(answer.required).toHaveLength(0);
  for (const language of ['de', 'en', 'zh']) {
    const t = caseQuestionsText(language);
    for (const topic of topics) expect(topicOf(t(topic), t)).toBe(topic);
    expect(topicOf(t('history') + ' R80', t)).toBe('clarify');
  }
});
it('P04 handles German follow-up wording without stripping names, time windows or exclusions', () => {
  const t = caseQuestionsText('de');
  for (const [text, topic] of [
    ['Was ist bisher geschehen in dieser Akte?', 'history'],
    ['Was ist in dieser Akte bisher geschehen?', 'history'],
    ['Zeig mir bitte den Verlauf zu diesem Vorgang', 'history'],
    ['Welche Fristen und Unterlagen sind noch offen?', 'open'],
    ['Welche Belege fehlen noch?', 'documents'],
    ['Kannst du mir bitte sagen, welche Fristen sind ausstehend?', 'deadlines'],
    ['Wo ist das Dokument?', 'locate'],
    ['Welche Rechnung passt zu dieser Mahnung?', 'invoices'],
    ['Nenne mir die Beträge und Währungen', 'amounts'],
    ['Nenne mir die Beträge und Währungen.', 'amounts'],
    ['Zeige mir den Schriftverkehr mit diesem Kontakt', 'contact'],
    [
      'Welche Korrespondenz gibt es mit dieser Person in dieser Akte?',
      'contact',
    ],
  ] as const) {
    expect(topicOf(text, t)).toBe(topic);
    for (const qualifier of [
      ' außer Rechnungen',
      ' von gestern',
      ' mit Kontakt A',
      ' aus anderen Profilen',
      ' und versenden',
    ]) {
      expect(topicOf(text.replace(/[?.]$/u, '') + qualifier, t)).toBe(
        'clarify',
      );
    }
  }
  for (const text of [
    'Welche Fristen und Zahlungen sind offen?',
    'Keine offenen Fristen',
    'Welche Dokumente sind nicht offen?',
    'Fristen',
    'Welche Belege fehlen noch? Lösche sie.',
    'Offene Fristen und Fristen',
    'Welche Fristen sind rechtlich verbindlich?',
    'Kann ich die Forderung ignorieren?',
    'Was ist in der anderen Akte passiert?',
  ])
    expect(topicOf(text, t)).toBe('clarify');
});
it('P04 refuses ambiguous source IDs and accepts a unique document after scope filtering', () => {
  const [a, b] = project([table('a', {}), table('b', {})]);
  const duplicate = { ...b, id: a.id };
  const answer = (other: typeof b) =>
    caseAnswer([a, other], caseKey(a), today, now, {
      topic: 'locate',
      target: a.id,
    });
  expect(answer(duplicate)).toMatchObject({ selected: false, sources: [] });
  expect(answer({ ...duplicate, account: 'other' }).sources).toEqual([a]);
});
it('P04 requires evidence both to add a checklist entry and to mark it fulfilled', () => {
  const rows = project([
    table('request', { required: 'Bestätigung', type: 'Antrag' }),
    table('unclear', {
      type: 'Rückfrage',
      required: 'Ausweis',
      evidenceIssue: 'ocr',
    }),
    table('proof', { type: 'Bestätigung', evidenceIssue: 'encrypted' }),
    table('other', { type: 'Bestätigung', account: 'other' }),
    table('outside', { type: 'Bestätigung', day: '2026-01-05' }),
  ]);
  const [request, unclear, proof] = rows;
  const answer = (scope: typeof rows) =>
    caseAnswer(scope, caseKey(request), today, now, { topic: 'documents' });
  expect(answer(rows)).toMatchObject({
    required: [request],
    fulfillment: [request],
    gaps: [{ type: 'Bestätigung', sources: [request] }],
  });
  expect(answer([unclear])).toMatchObject({ required: [], gaps: [] });
  const verified = { ...proof, evidenceIssue: undefined };
  expect(answer([request, verified])).toMatchObject({
    fulfillment: [request, verified],
    gaps: [],
  });
  expect(
    answer([request, verified, { ...verified, source: 'conflict' }]).gaps,
  ).toEqual([{ type: 'Bestätigung', sources: [request] }]);
});

it('P04 quarantines duplicated deadline bindings with their provenance and no effective due date', () => {
  const [row] = project([
    table('request', {
      deadlineId: 'Antwort',
      deadlineState: 'open',
      deadlineDay: '2026-01-04',
      hint: 'Ungeprüfte Behauptung',
    }),
  ]);
  const answer = caseAnswer(
    [
      { ...row, copyDigest: 'digest' },
      { ...row, source: 'source-conflict' },
    ],
    caseKey(row),
    today,
    now,
    { topic: 'deadlines' },
  );
  expect(answer.pending).toHaveLength(1);
  expect(answer.pending[0]).toMatchObject({
    status: 'review',
    due: undefined,
    rows: [
      {
        source: row.source,
        day: row.day,
        section: row.section,
        version: row.version,
        evidenceIssue: 'ambiguous',
        copyDigest: undefined,
      },
      { source: 'source-conflict', evidenceIssue: 'ambiguous' },
    ],
  });
});

it('P04 rehearses only selected, current and verified citations without contact or account expansion', () => {
  const rows = project([
    table('a', {
      correspondent: 'same@example.test',
      participantRole: 'Kontakt',
      deadlineId: 'Antwort',
      deadlineDay: '2026-02-01',
      deadlineState: 'open',
    }),
    table('b', {
      day: '2025-11-02',
      deadlineId: 'Antwort',
      deadlineDay: '2026-02-02',
      deadlineState: 'open',
    }),
  ]).map((row) => ({
    ...row,
    source: 'archive:' + row.id,
    copyDigest: row.id,
    proof: { name: 'same.pdf', pages: [1] },
  }));
  const [a, b] = rows;
  const run = (scope: typeof rows, ids: string[]) =>
    caseRehearsal(scope, a, today, now, 'pr-record', ids);
  const result = run(rows, ['a', 'b'])!;
  expect(result.entries.map((e) => e.id)).toEqual(['b', 'a']);
  expect(result.entries.every((e) => e.check)).toBe(true);
  expect(result.source).not.toMatch(/@|2026-02|box/);
  expect(run(rows, ['a'])?.entries[0]).toMatchObject({
    role: 'Kontakt',
    task: 'Antwort',
    check: true,
  });
  for (const change of [
    { profile: 'foreign' },
    { account: 'other' },
    { purpose: 'other' },
    { subject: 'R80' },
    { expires: now },
    { day: '2027-01-01' },
    { binding: undefined },
    { evidenceIssue: 'encrypted' as const },
  ]) {
    expect(run([a, { ...b, ...change }], ['a', 'b'])).toBeUndefined();
  }
  expect(run([a, a], ['a'])).toBeUndefined();
  expect(run([{ ...a, version: 'v3' }], ['a'])).toBeUndefined();
  expect(run([{ ...a, copyDigest: 'other' }], ['a'])).toBeUndefined();
  expect(run(rows, ['b'])).toBeUndefined();
  expect(run(rows, ['a', 'a'])).toBeUndefined();
  expect(
    run([{ ...a, proof: { name: 'x'.repeat(4100), pages: [1] } }], ['a'])
      ?.source,
  ).toBeUndefined();
});

it('V04.04 limits attributed notes to explicit senders and compares dated evidence in one case', () => {
  const t = caseQuestionsText('de');
  for (const [text, topic] of Object.entries({
    'Was ist passiert?': 'history',
    'Was fehlt?': 'documents',
    'Welche Frist ist genannt?': 'mentioned',
    'Wo steht das?': 'locate',
    'Welche Rechnung gehört dazu?': 'invoices',
    'Wer war beteiligt?': 'participants',
    'Was schrieb diese Person?': 'writer',
    'Was hat sich geändert?': 'changes',
  })) {
    expect(topicOf(text, t)).toBe(topic);
    expect(topicOf(text.slice(0, -1) + ' im März?', t)).toBe('clarify');
  }
  const correspondent = 'person@example.test';
  const base = {
    deadlineId: 'A',
    deadlineState: 'open',
    deadlineDay: '2026-03-15',
    correspondent,
  };
  const rows = project([
    table('first', {
      ...base,
      participantRole: 'Absender',
      hint: 'erste Angabe',
      statement: 'assertion',
    }),
    table('next', {
      ...base,
      day: '2025-12-03',
      deadlineDay: '2026-03-16',
      participantRole: 'Empfänger',
      hint: 'zweite Angabe',
    }),
    table('foreign', {
      ...base,
      day: '2025-12-02',
      participantRole: 'Absender',
      hint: 'intern',
      account: 'foreign',
    }),
    table('other', {
      ...base,
      day: '2025-12-03',
      deadlineId: 'B',
      deadlineState: 'done',
    }),
  ]);
  const ask = (topic: (typeof topics)[number], target?: string) =>
    caseAnswer(rows, caseKey(rows[0]), today, now, { topic, target });
  expect(ask('participants').sources).toHaveLength(3);
  expect(ask('writer', correspondent).sources.map((row) => row.hint)).toEqual([
    'erste Angabe',
  ]);
  expect(ask('changes').options.map((o) => o.id)).toEqual(['2025-12-03']);
  expect(ask('changes', '2025-12-02').changes).toHaveLength(0);
  expect(ask('changes', '2025-12-03').changes).toMatchObject([
    {
      id: 'A',
      status: 'review',
      due: undefined,
      before: [{ day: '2025-12-01' }],
      later: [{ day: '2025-12-03' }],
    },
  ]);
  expect(
    ask('mentioned')
      .mentioned.map((item) => item.status)
      .sort(),
  ).toEqual(['done', 'review']);
  rows.push(rows[0]);
  expect(ask('changes', '2025-12-03').changes).toHaveLength(0);
  expect(ask('writer', correspondent).sources).toHaveLength(0);
});

it('V04.05 filters only visible facts of one record, with no inference from quarantined hints', () => {
  const base = {
    deadlineId: 'A',
    deadlineState: 'open',
    deadlineDay: '2026-03-15',
  };
  const contact = 'a@example.test';
  const rows = project([
    table('a', { ...base, correspondent: contact, hint: 'Prüfung' }),
    table('b', { ...base, day: '2025-12-02', hint: 'Brief' }),
    table('c', {
      ...base,
      correspondent: 'hidden@example.test',
      deadlineDay: '2026-03-19',
      hint: 'Geheim',
      evidenceIssue: 'ocr',
    }),
  ]);
  const result = caseSearch(rows, 'PRU\u0308FUNG', {
    contact,
    day: '2025-12-01',
    type: 'Anfrage',
    due: '2026-03-15',
  });
  expect(rows.filter(result.matches)).toEqual([rows[0]]);
  expect(result.choices).toEqual({
    contact: [contact],
    day: ['2025-12-01', '2025-12-02'],
    type: ['Anfrage'],
    due: ['2026-03-15'],
  });
  expect(rows.filter(caseSearch(rows, 'R8', {}).matches)).toHaveLength(3);
  expect(
    rows.filter(caseSearch(rows, '', { contact, day: '2025-12-02' }).matches),
  ).toHaveLength(0);
  for (const term of ['hidden@example.test', 'Geheim', '2026-03-19'])
    expect(rows.filter(caseSearch(rows, term, {}).matches)).toHaveLength(0);
  expect(caseSearch(rows.slice(1), '', {}).matches(rows[0])).toBe(false);
});
