import { expect, it } from 'vitest';
import type { Fact } from '../../server/providers/crm/acquisition-model.js';
import {
  projectResearch,
  compareReference,
  researchReference,
  projectSearchText,
} from '../../server/providers/crm/acquisition-research.js';

const item: Fact = {
  id: 'a',
  sourceId: 'drawing',
  companyId: 'x',
  key: '123',
  revision: 2,
  scope: 'company',
  grade: 'A',
  kind: 'part',
  label: 'Drehteil',
  state: 'verified',
  source: 'Zeichnung',
  locator: 'S. 1 / Pos. 7',
  detail: 'Werkstoff: 16MnCr5',
};
it('T01 compares two DEMOMETAL processes independently and retains the revision and source', () => {
  const press = {
    ...item,
    id: 'b',
    label: 'Pressteil',
    source: 'Blatt',
    locator: 'S. 3',
    detail: 'Zugfestigkeit: 500 MPa',
  };
  const result = projectResearch(
    [item, press],
    'Prüfe: Werkstoff\nPrüfe: Zugfestigkeit\nPrüfe: Losgröße',
  );
  expect(result.research.evidence).toMatchObject([
    { id: 'a', revision: 2, locator: item.locator },
    { id: 'b', source: 'Blatt' },
  ]);
  expect(result.research.checks).toEqual([
    { term: 'Werkstoff', evidenceIds: ['a'] },
    { term: 'Zugfestigkeit', evidenceIds: ['b'] },
    { term: 'Losgröße', evidenceIds: [] },
  ]);
  expect(result.questions).toEqual(['Losgröße · Beleg fehlt']);
});
it('T02 matches a distinct PET application without confusing a name or an uncertain specification with evidence', () => {
  const pet = {
    ...item,
    id: 'pet',
    kind: 'application' as const,
    label: 'PET Folie',
    detail: 'Viskosität unbekannt; Farbe: klar',
  };
  const rules = 'Merkmal: PET → Verpackung\nPrüfe: Viskosität\nCheck: Farbe';
  expect(projectResearch([pet], rules)).toMatchObject({
    labels: ['Texthinweis · Verpackung'],
    questions: ['Viskosität · Beleg fehlt'],
  });
  expect(projectResearch([{ ...pet, label: 'DEMOPOLY' }], rules).labels).toEqual(
    [],
  );
});
it('ignores a group, an unverified product, absent source, contact mismatches and manual classification', () => {
  const role = { ...item, contactId: 'buyer', kind: 'purchasing' as const };
  const rejected: Fact[] = [
    role,
    { ...item, scope: 'group' },
    { ...item, grade: 'C' },
    { ...item, source: '' },
    { ...item, locator: ' ' },
    { ...item, kind: 'classification' },
    { ...item, state: 'open' },
  ];
  expect(
    projectResearch(rejected, 'Prüfe: Werkstoff', 'other').research.evidence,
  ).toEqual([]);
  expect(projectSearchText(rejected, 'other')).toBe('');
  expect(projectSearchText([role], 'buyer')).toContain('16MnCr5');
});
it.each(['part', 'application'] as const)(
  'compares independent %s references within the selected project',
  (kind) => {
    const rows = [
      { id: 'x', name: 'Quelle' },
      { id: 'y', name: 'Ziel' },
    ];
    const fact = {
      ...item,
      kind,
      label: kind === 'part' ? 'Hydraulikventil' : 'PET-Flachfolie',
    };
    const other = {
      ...fact,
      id: 'b',
      companyId: 'y',
      sourceId: 'catalogue',
      source: 'Fachkatalog',
    };
    const ref = researchReference('Referenz: Quelle', rows, () => [fact]);
    expect(compareReference(ref, 'y', [other]).pairs).toEqual([
      {
        companyId: 'y',
        referenceId: 'x',
        factId: 'b',
        referenceFactId: 'a',
        revision: 2,
        referenceRevision: 2,
      },
    ]);
    expect(
      compareReference(ref, 'y', [{ ...other, sourceId: fact.sourceId }]).pairs,
    ).toEqual([]);
    expect(
      compareReference(ref, 'y', [{ ...other, scope: 'group' }]).pairs,
    ).toEqual([]);
    expect(
      compareReference(ref, 'y', [{ ...other, kind: 'program' }]).pairs,
    ).toEqual([]);
    expect(
      compareReference(
        researchReference(
          'Reference: Quelle',
          [...rows, { id: 'z', name: 'Quelle' }],
          () => [fact],
        ),
        'y',
        [other],
      ).questions,
    ).toHaveLength(1);
  },
);
