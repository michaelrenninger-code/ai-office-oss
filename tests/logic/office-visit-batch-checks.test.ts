import { describe, expect, it } from 'vitest';

import { visitBatchCheck } from '../../server/providers/crm/office-visit-batch-checks.js';

const wall = (time: string, zone = 'Europe/Berlin') => ({
  day: '2027-01-12',
  time,
  zone,
});
const appointment = (
  id: string,
  time: string,
  location: string,
  durationMinutes: number,
  bufferMinutes = 0,
) => ({
  id,
  start: wall(time),
  location,
  durationMinutes,
  bufferMinutes,
  reference: `calendar:${id}`,
});
const leg = (from: string, to: string, minutes: number) => ({
  from,
  to,
  minutes,
  reference: `travel:${from}-${to}`,
});
const window = (start: string, end: string, location = 'B') => ({
  start: wall(start),
  end: wall(end),
  location,
  reference: `availability:${location}-${start}`,
});
const visit = () => ({
  confirmed: appointment('V2', '15:00', 'B', 30),
  requested: {
    ...appointment('V2', '14:15', 'B', 30),
    reference: 'request:V2',
  },
  previous: appointment('V1', '13:00', 'A', 60),
  following: [] as ReturnType<typeof appointment>[],
  tour: { end: wall('17:00'), location: 'B', reference: 'route:1' },
  travel: [leg('A', 'B', 40)],
  freeWindows: [] as ReturnType<typeof window>[],
});

describe('F12.03', () => {
  it('distinguishes the wish from the confirmed visit and measures the travel conflict', () => {
    const result = visitBatchCheck('np-visit-change', visit());
    expect(result).toMatchObject({
      branch: 'conflict',
      references: [
        'request:V2',
        'calendar:V1',
        'calendar:V2',
        'route:1',
        'travel:A-B',
      ],
      values: {
        id: 'V2',
        confirmed: { start: '2027-01-12T14:00:00.000Z', location: 'B' },
        requested: { start: '2027-01-12T13:15:00.000Z', location: 'B' },
        earliestStart: '2027-01-12T13:40:00.000Z',
        missingMinutes: 25,
        alternatives: [],
      },
    });
    expect(result?.text).toContain('14:40 Uhr');
    expect(result?.text).toContain('25 Minuten');
  });

  it('clips evidenced alternatives by arrival, visit buffer, and onward travel in another zone', () => {
    const input = visit();
    input.confirmed.id = input.requested.id = 'B-778';
    input.requested.start = wall('13:15', 'UTC');
    input.requested.bufferMinutes = 10;
    input.tour.location = 'D';
    input.travel.push(leg('B', 'D', 50));
    input.freeWindows.push(
      window('14:30', '16:30'),
      window('14:30', '16:30', 'Different location'),
      window('16:00', '16:15'),
    );
    expect(visitBatchCheck('np-visit-change', input)).toMatchObject({
      branch: 'conflict',
      values: {
        id: 'B-778',
        confirmed: { zone: 'Europe/Berlin' },
        requested: { zone: 'UTC', bufferMinutes: 10 },
        alternatives: [
          {
            earliestStart: '2027-01-12T13:40:00.000Z',
            latestStart: '2027-01-12T14:30:00.000Z',
            reference: 'availability:B-14:30',
          },
        ],
      },
    });
  });

  it.each([
    { legs: [], missing: [{ from: 'A', to: 'B' }] },
    { legs: [leg('B', 'A', 40)], missing: [{ from: 'A', to: 'B' }] },
  ])(
    'asks for an evidenced directional drive instead of assuming zero',
    ({ legs, missing }) => {
      const input = visit();
      input.travel = legs;
      input.freeWindows.push(window('14:40', '16:00'));
      expect(visitBatchCheck('np-visit-change', input)).toMatchObject({
        branch: 'clarification',
        values: { missingTravel: missing, alternatives: [] },
      });
    },
  );

  it('checks following appointments through the end of the tour before proposing a time', () => {
    const input = visit();
    input.requested.start = wall('14:50');
    input.following.push(
      appointment('third', '15:45', 'C', 20),
      appointment('fourth', '16:20', 'D', 10, 5),
    );
    input.tour.location = 'A';
    input.travel.push(leg('B', 'C', 10), leg('C', 'D', 15), leg('D', 'A', 35));
    input.freeWindows.push(window('14:40', '15:40'));
    expect(visitBatchCheck('np-visit-change', input)).toMatchObject({
      branch: 'conflict',
      values: {
        missingMinutes: 0,
        nextMissingMinutes: 0,
        laterConflicts: [
          { from: 'fourth', to: 'tour-end', missingMinutes: 10 },
        ],
        alternatives: [],
      },
    });
    input.travel.pop();
    expect(visitBatchCheck('np-visit-change', input)).toMatchObject({
      branch: 'clarification',
      values: { missingTravel: [{ from: 'D', to: 'A' }], alternatives: [] },
    });
  });

  it.each([
    { windows: [], branch: 'clarification' },
    {
      windows: [window('14:30', '16:00', 'other site')],
      branch: 'clarification',
    },
    { windows: [window('14:30', '16:00')], branch: 'available' },
  ])(
    'requires evidence of availability at the requested site for a possible time',
    ({ windows, branch }) => {
      const input = visit();
      input.requested.start = wall('14:45');
      input.freeWindows = windows;
      expect(visitBatchCheck('np-visit-change', input)?.branch).toBe(branch);
    },
  );

  it.each([
    { start: { ...wall('02:30'), day: '2027-10-31' } },
    { start: { ...wall('02:30'), day: '2027-03-28' } },
    { start: wall('14:15', 'Unknown/Zone') },
    { reference: ' ' },
    { id: 'different appointment' },
    { durationMinutes: 0 },
    { bufferMinutes: -1 },
    { extra: 'unexpected' },
  ])('fails closed for malformed or unproved appointment data', (change) => {
    const input = visit();
    expect(
      visitBatchCheck('np-visit-change', {
        ...input,
        requested: { ...input.requested, ...change },
      }),
    ).toBeUndefined();
  });

  it('rejects contradictory travel evidence', () => {
    const input = visit();
    input.travel.push(leg('A', 'B', 10));
    expect(visitBatchCheck('np-visit-change', input)).toBeUndefined();
  });
});

const document = (
  id: string,
  version: string,
  match: { position: number; article: string; batch: string },
) => ({
  id,
  version,
  reference: `file:${id}-${version}`,
  rows: [
    {
      ...match,
      location: 'Seite 1, Zeile 4',
      reference: `row:${id}-${version}-4`,
    },
  ],
});

describe('F12.04', () => {
  it.each([
    {
      requested: { position: 2, article: 'A9', batch: 'C3' },
      exact: 'Z4',
      partial: 'Z5',
      longer: 'C30',
    },
    {
      requested: { position: 14, article: 'B17', batch: '300' },
      exact: 'Q12',
      partial: 'Q7',
      longer: '3000',
    },
  ])(
    'matches an exact article and charge on the requested position',
    ({ requested, exact, partial, longer }) => {
      const match = document(exact, 'v1', requested);
      const result = visitBatchCheck('np-batch', {
        ...requested,
        documents: [
          match,
          document(partial, 'v1', { ...requested, batch: longer }),
          document('same charge different position', 'v1', {
            ...requested,
            position: 3,
          }),
          document('same charge different article', 'v1', {
            ...requested,
            article: `${requested.article}0`,
          }),
        ],
      });
      expect(result).toMatchObject({
        branch: 'match',
        references: [match.reference, match.rows[0].reference],
        values: {
          ...requested,
          documentId: exact,
          version: 'v1',
          location: 'Seite 1, Zeile 4',
        },
      });
      expect(result?.text).toContain('Seite 1, Zeile 4');
    },
  );

  it('asks which matching version was confirmed and uses only the evidenced choice', () => {
    const search = { position: 12, article: 'M01', batch: 'B-666' };
    const first = document('C01', 'v1', search);
    const second = document('C01', 'v2', search);
    const input = { ...search, documents: [first, second] };
    expect(visitBatchCheck('np-batch', input)).toMatchObject({
      branch: 'clarification',
      references: [
        first.reference,
        first.rows[0].reference,
        second.reference,
        second.rows[0].reference,
      ],
    });
    const confirmedVersion = {
      documentId: 'C01',
      version: 'v1',
      reference: 'approval:v1',
    };
    expect(
      visitBatchCheck('np-batch', { ...input, confirmedVersion }),
    ).toMatchObject({
      branch: 'match',
      references: [
        first.reference,
        first.rows[0].reference,
        confirmedVersion.reference,
      ],
      values: { documentId: 'C01', version: 'v1' },
    });
    expect(
      visitBatchCheck('np-batch', {
        ...input,
        confirmedVersion: { ...confirmedVersion, version: 'v3' },
      }),
    ).toBeUndefined();
  });

  it('rejects partial, metadata-only, duplicate-version, and missing-location evidence', () => {
    const search = { position: 2, article: 'A9', batch: 'C3' };
    const wrongRow = document('position 2 A9 C3 2027-01-12.pdf', 'v2', {
      ...search,
      batch: 'C30',
    });
    const missingLocation = document('Z4', 'v1', search);
    missingLocation.rows[0].location = '';
    const exact = document('Z4', 'v1', search);
    for (const documents of [
      [wrongRow],
      [{ ...wrongRow, rows: [] }],
      [missingLocation],
      [exact, wrongRow, exact],
      [{ ...exact, createdAt: '2027-01-12' }],
    ]) {
      expect(
        visitBatchCheck('np-batch', { ...search, documents }),
      ).toBeUndefined();
    }
    expect(
      visitBatchCheck('different-id', { ...search, documents: [exact] }),
    ).toBeUndefined();
  });
});

it('withholds ambiguous calendar windows and document originals before selecting a version', () => {
  const source = visit();
  const first = window('14:20', '16:00');
  expect(
    visitBatchCheck('np-visit-change', {
      ...source,
      freeWindows: [first, { ...first, end: wall('16:30') }],
    }),
  ).toBeUndefined();
  const search = { position: 2, article: 'A', batch: 'B' };
  const left = document('a', '1', search);
  const right = document('a', '2', search);
  const confirmedVersion = {
    documentId: 'a',
    version: '1',
    reference: 'approval',
  };
  for (const conflict of [
    { ...right, reference: left.reference },
    { ...right, rows: left.rows },
  ]) {
    expect(
      visitBatchCheck('np-batch', {
        ...search,
        documents: [left, conflict],
        confirmedVersion,
      }),
    ).toBeUndefined();
  }
});
