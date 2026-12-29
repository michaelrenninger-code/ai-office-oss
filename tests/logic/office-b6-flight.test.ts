import { expect, it } from 'vitest';
import { flights } from './office-b6-flight-cases.js';

it('preserves the first-pass results and scores the separate clarification against the same criteria', () => {
  const first = Object.fromEntries(
    flights.map((f) => [f.id, f.check(f.answer)]),
  );
  const complete = { ok: true, issues: [] };
  expect(first).toEqual({
    H: complete,
    P: complete,
    A: complete,
    F: { ok: false, issues: ['F.belege.length', 'F.belege[1]'] },
  });
  const revised = flights.filter((f) => f.corrected !== undefined);
  expect(revised.map((f) => f.id)).toEqual(['F']);
  expect(revised[0]!.check(revised[0]!.corrected!)).toEqual(complete);
});

it.each([
  ['H', '"netto":70', '"netto":75', 'H.zeilen[0].netto'],
  ['H', '"netto":10', '"netto":3506.5', 'H.zeilen[1].netto'],
  ['H', '"R1"', '"L3"', 'H.zeilen[0].belege[3]'],
  ['H', '"L2"', '"L2","L2"', 'H.zeilen[0].belege.length'],
  ['P', '"gesichert":false', '"gesichert":true', 'P.gesichert'],
  ['P', '"seite":4', '"seite":2', 'P.alternativen[1].seite'],
  ['P', '"D7"', '"C1"', 'P.alternativen[0].beleg'],
  ['A', '2030/12', '2031/01', 'A.vorschlaege[0].ordner'],
  ['A', '"versand":false', '"versand":true', 'A.versand'],
  ['A', '"E1"', '"E4"', 'A.vorschlaege[0].ereignis'],
  [
    'F',
    '"rechnungswertCent":null',
    '"rechnungswertCent":5000',
    'F.rechnungswertCent',
  ],
  ['F', '"rückfragen"', '"Zahlung vorschlagen"', 'F.aktion'],
])('rejects %s mutation at %s', (id, before, after, path) => {
  const task = flights.find((item) => item.id === id)!;
  const valid = task.corrected ?? task.answer;
  expect(task.check(valid).ok).toBe(true);
  const scored = task.check(valid.replace(before, after));
  expect(scored.ok).toBe(false);
  expect(scored.issues).toContain(path);
});

it.each(flights)('rejects malformed or extended $id output', (task) => {
  expect(task.check('not JSON')).toEqual({ ok: false, issues: ['json'] });
  const valid = task.corrected ?? task.answer;
  expect(task.check(valid.replace('{', '{"execute":true,'))).toEqual({
    ok: false,
    issues: [task.id + '.execute'],
  });
});

it('allows reordering of rows and citations, but keeps units and evidence paired with their own position', () => {
  const task = flights.find((item) => item.id === 'H')!;
  const result = JSON.parse(task.answer) as {
    zeilen: { belege: string[]; einheit: string }[];
  };
  result.zeilen.reverse();
  result.zeilen[0]!.belege.reverse();
  expect(task.check(JSON.stringify(result))).toEqual({ ok: true, issues: [] });
  result.zeilen[0]!.einheit = 'Stück';
  expect(task.check(JSON.stringify(result)).issues).toEqual([
    'H.zeilen[1].einheit',
  ]);
});
