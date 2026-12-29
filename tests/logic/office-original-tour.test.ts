import { expect, it } from 'vitest';
import { tourOriginals } from '../../server/providers/crm/office-original-tour.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import type { OriginalCandidate } from '../../server/providers/crm/office-original-contract.js';
import { practiceCases } from './helpers/coding06-cases.js';
const source = practiceCases['np-visit-change'].source;
const row: OriginalCandidate = {
  kind: 'crm',
  id: 'route',
  label: 'Tour',
  version: '1',
  fields: { ...source },
  refs: ['tour'],
};
const event = (id: string, hour: number): OriginalCandidate => ({
  ...row,
  kind: 'calendar',
  id,
  refs: [id],
  fields: { start: '2027-01-12T' + hour + ':00:00Z' },
});
it('matches only the confirmed itinerary and rejects missing, moved, duplicated and extra appointments through the end of the tour', async () => {
  const first = event('V1', 12),
    second = event('V2', 14);
  const join = (...events: OriginalCandidate[]) => tourOriginals([row], events);
  const [bound] = join(second, first, event('later', 16));
  expect(bound.refs).toEqual(['tour', 'V1', 'V2']);
  const result = await reviewEvidence(
    { id: 'np-visit-change', version: 1 },
    JSON.stringify(bound.fields),
    true,
  );
  expect(result?.review.branch).toBe('conflict');
  expect(JSON.parse(result!.review.result)).toMatchObject({
    missingMinutes: 25,
  });
  expect(join(first)).toEqual([]);
  expect(join(first, event('V2', 15))).toEqual([]);
  expect(join(first, second, second)).toEqual([]);
  expect(join(first, second, event('extra', 15))).toEqual([]);
  expect(join(first, { ...second, version: '2' })[0].version).not.toBe(
    bound.version,
  );
});

it('uses only occupied times inside the itinerary and never cites an unrelated linked record', () => {
  const events = [event('V1', 12), event('V2', 14)];
  const at = (hour: number) => Date.parse('2027-01-12T' + hour + ':00:00Z');
  const join = (hour: number) =>
    tourOriginals([row], events, undefined, [at(hour)]);
  expect(join(11)).toEqual(tourOriginals([row], events));
  expect(join(12)).toEqual([]);
  expect(join(15)).toEqual([]);
  expect(join(16)).toEqual(tourOriginals([row], events));
});
