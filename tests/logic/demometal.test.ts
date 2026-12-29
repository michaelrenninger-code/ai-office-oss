import { it, expect } from 'vitest';
import {
  dispatches,
  project,
  eligible,
  scopeRows,
} from '../../server/providers/crm/office-sales-logic.js';
import { exampleMail } from '../../server/providers/crm/office-sales-mail.js';
import { examples } from '../../server/providers/crm/office-sales-fixture.js';
import { goals } from '../../server/providers/crm/office-round-data.js';
import {
  table,
  matches,
} from '../../client/pages/settings/office-sales-data.js';
import type { RoundData } from '../../server/providers/crm/office-round.js';
function sample() {
  return {
    plan: { goal: goals[0], delay: 1, holiday: false },
    records: examples.map((x) => ({
      ...x,
      companyId: String(x.group),
      contactId: String(x.id),
      messages: exampleMail(x.id, false),
    })),
    tasks: {
      1: {
        name: '[Test] K-1 · ' + goals[0],
        status: 'open',
        id: 'a',
        dueAt: '2027-01-11T08:00:00Z',
        manual: false,
        updatedAt: '1',
        ownerId: 'u',
      },
    },
    signals: {},
    replies: {},
    progress: {},
    revision: 1,
    history: [],
  } as RoundData;
}
const rows = project(sample());
it('F-001 Elmen Koch, restrict again to accessible IDs', () => {
  expect(scopeRows(rows, [3]).map((x) => x.ref)).toEqual(['K-3']);
  expect(scopeRows(rows.slice(3), [3])).toEqual([]);
  expect(scopeRows(rows, undefined)).toHaveLength(32);
});
it('F-002 overlapping approvals and veto', () => {
  const c = rows[0];
  for (const mode of ['Freigabe erforderlich', 'Nur Firmen mit Freigabe']) {
    expect(eligible(c, mode)).toBe(true);
    expect(eligible({ ...c, blocked: true }, mode)).toBe(false);
  }
  expect(
    eligible({ ...c, contactApproved: true }, 'Freigabe erforderlich'),
  ).toBe(false);
});
it('F-003 unlinked, contradictory and manual records remain visible', () => {
  const d = sample();
  expect(rows.filter((c) => !c.hold).map((c) => c.id)).toEqual([1]);
  d.tasks[1].manual = true;
  d.signals[1] = 'block';
  expect(project(d)[0].hold).toMatch(/Manuell/);
});
it('F-004 separate agenda events', () => {
  expect(
    table('Agenda', 'Alle Termine', rows).rows.filter((r) => r.c.id === 1),
  ).toHaveLength(2);
});
it('F-005 F-007 resolves a position by the attached message after reordering', () => {
  const d = sample();
  d.records[2].messages.reverse();
  const c = project(d)[2];
  expect(table('Chancen', 'Positionen', [c]).rows[1].message).toBe(
    c.personal?.providerId,
  );
  expect(table('Chancen', 'Angebote', [c]).rows).toHaveLength(0);
});
it('F-006 contact name remains visible after job change', () => {
  const c = rows.find((x) => x.previous)!;
  expect(
    table('Kontakte', 'Alle Kontakte', [c]).rows[0].cells.join(' '),
  ).toContain(c.name);
});
it('F-008 no drawing from text alone', () =>
  expect(rows[2].proof).not.toContain('A · Zeichnung'));
it('UI-002 OR within one field, AND between fields, empty selectable', () => {
  const r = { c: rows[0], key: 'a', line: '', cells: ['a', ''] };
  expect(matches(r, { 0: ['b', 'a'], 1: [''] })).toBe(true);
  expect(matches(r, { 0: ['a'], 1: ['b'] })).toBe(false);
});
it('F-001 tracking ID once and two waves per contact', () => {
  const a = rows[2],
    b = {
      ...a,
      key: 'wave2',
      event: { ...a.event, source: { ...a.event.source, tracking: 'T-new' } },
    };
  expect(dispatches([a, a, b])).toHaveLength(2);
});
it('F-008 no duplicate firms per part, group materials independently', () => {
  expect(
    table('Bauteile', 'Bauteilgruppen', [rows[2], rows[2], rows[10]]).rows[0]
      .line,
  ).toContain('Firma');
});
it('UI-005 32 visible, four groups of eight and no automatic due date for K-2', () => {
  const list = table('Abwesenheiten', 'Tagesübersicht', rows);
  expect(list.heads).toHaveLength(4);
  expect(list.rows).toHaveLength(32);
  for (const status of [
    'Heute empfohlen',
    'Datum offen',
    'Persönlich',
    'Gesperrt',
  ])
    expect(list.rows.filter((row) => row.cells[2] === status)).toHaveLength(8);
  expect(rows[1].next).toBe('');
  expect(rows[2].deadline).toBe('2027-01-14');
  expect(rows[3].hold).toContain('gesperrt');
});
it('F-004 holiday changes the suggestion without modifying the task', () => {
  const d = sample();
  d.plan.holiday = true;
  const c = project(d)[0];
  expect(c.due).toBe('2027-01-11');
  expect(c.next).toBe('2027-01-12');
  expect(c.hold).toContain('abgleichen');
});
it('F-005 missing and ambiguous attachments do not create positions', () => {
  const d = sample(),
    record = d.records[2],
    msg = record.messages[2];
  record.messages.push({ ...msg, providerId: 'second' });
  expect(project(d)[2].positions).toHaveLength(0);
  record.messages.pop();
  msg.file = '';
  expect(project(d)[2].positions).toHaveLength(0);
});
it('F-007 position numbers survive a third line and reordered revisions', () => {
  const d = sample(),
    message = d.records[2].messages[2];
  const [title, a, b, material] = message.file.split('\n');
  message.file = [title, b, '03 · Hülse · Rev. C', a, material].join('\n');
  const positions = table('Chancen', 'Positionen', [project(d)[2]]).rows;
  expect(positions.map((x) => x.pos)).toEqual(['02', '03', '01']);
  expect(positions[0].cells.slice(3)).toEqual(['16MnCr5', 'B']);
});
