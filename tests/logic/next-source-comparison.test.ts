import { expect, it } from 'vitest';
import { compareSources } from './next-source-comparison.js';
const tabs = [
  'FIRMEN',
  'KONTAKTE',
  'VORGÄNGE',
  'ENTWÜRFE',
  'AUFGABEN',
  'VERSANDTRACKING 2027',
];
function fixture() {
  const sheets = tabs.map((name) => {
    const values: unknown[] = [1, 'same'];
    if (name === 'KONTAKTE') values[13] = 'historisch';
    return {
      name,
      src: 'fixture',
      stamp: 'version',
      headers: ['code', 'ref'],
      rows: [[2, 'same', values] as [number, string, unknown[]]],
    };
  });
  const evidence = sheets.map(({ name, src, stamp, headers, rows }) => ({
    domain: 'fixture',
    sheet: name,
    sourceKey: 'same',
    mandateId: 'm',
    companyId: 'company',
    contactId: 'contact',
    nativeId: 'task',
    payload: JSON.stringify({
      src,
      stamp,
      line: 2,
      headers,
      values: rows[0][2],
    }),
  }));
  const person = {
    externalId: 'same',
    id: 'contact',
    employed: false,
    companyId: 'company',
  };
  const compare = () =>
    compareSources(
      { fixture: sheets },
      'm',
      evidence,
      [{ id: 'company' }],
      [person, { id: 'extra' }],
      [{ id: 'task' }],
    );
  return { evidence, person, compare };
}
it('scopes matching keys to the sheet and mandate, reporting an extra CRM contact separately', () => {
  const { evidence, compare } = fixture();
  evidence.push({ ...evidence[0], mandateId: 'another' });
  const result = compare();
  expect(Object.values(result.issues).every((n) => n === 0)).toBe(true);
  expect(result.extra).toEqual({ FIRMEN: 0, KONTAKTE: 1, AUFGABEN: 0 });
  expect(Object.keys(result.counts)).toEqual(tabs);
});
it('detects equal-count substitutions, duplicate evidence, former contacts and broken task links', () => {
  const { evidence, person, compare } = fixture();
  evidence[3] = { ...evidence[2] };
  evidence[4].nativeId = 'missing';
  evidence[5].payload = evidence[5].payload.replace('[1,', '["1",');
  person.employed = true;
  person.companyId = 'different';
  expect(compare().issues).toMatchObject({
    duplicateEvidence: 1,
    missing: 1,
    changed: 1,
    brokenNativeLink: 1,
    wrongEmployer: 1,
    formerMarkedActive: 1,
  });
});

it('detects an incorrect native contact even if its employer is unchanged', () => {
  const { person, compare } = fixture();
  person.externalId = 'different';
  expect(compare().issues.mismatchedSource).toBe(1);
});
