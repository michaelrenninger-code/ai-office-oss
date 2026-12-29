import { expect, test } from 'vitest';
import {
  applyView,
  savedQuery,
} from '../../client/components/crm/view-state.js';
import {
  pack,
  parseSets,
  updateSet,
} from '../../server/providers/crm/column-sets.js';
import { viewConditions } from '../../server/providers/crm/view-filters.js';

test('W2.3 restores an opportunity business type by its technical key', () => {
  const view = savedQuery(
    new URLSearchParams({
      businessType: 'crossSell',
      columns: 'name,businessType,stage',
      sort: '-businessType',
      Geschäftsart: 'crossSell',
    }),
  );
  const restored = new URLSearchParams('businessType=old&focusPage=8&page=5');
  applyView(restored, view.toString());

  expect(Object.fromEntries(restored)).toEqual({
    businessType: 'crossSell',
    columns: 'name,businessType,stage',
    sort: '-businessType',
  });
  const filters = Object.fromEntries(restored);
  expect(
    viewConditions('opportunities', filters, ['businessType', 'stage']),
  ).toEqual([['businessType', '=', 'crossSell']]);
  expect(viewConditions('opportunities', filters, ['stage'])).toBeNull();
});

test('W2.3 evaluates only recognized set operators and retains the encoded work filter', () => {
  const params = new URLSearchParams();
  updateSet(params, 'industry', pack(['hydraulics'], true, false));
  updateSet(params, 'work', ['workOpen']);
  expect(parseSets(params.get('columnSets'))).toEqual({
    industry: ['\u0000mode:-|', 'hydraulics'],
    work: ['workOpen'],
  });
  expect(params.has('work')).toBe(false);
  expect(
    parseSets(
      JSON.stringify({ industry: ['\u0000mode:-wrong', 'hydraulics'] }),
    ),
  ).toBeNull();
});

test('W2.3 rejects an invalid primary-contact choice rather than interpreting it as false', () => {
  expect(viewConditions('contacts', { primary: 'false' }, ['primary'])).toEqual(
    [['primary', '=', false]],
  );
  expect(
    viewConditions('contacts', { primary: 'Primary contact' }, ['primary']),
  ).toBeNull();
});

test('W2.3 restores the selected work group without retaining its old page', () => {
  const view = savedQuery(
    new URLSearchParams('workFocus=workUrgent&focusPage=8'),
  );
  const restored = new URLSearchParams('workFocus=workOpen&focusPage=4');
  applyView(restored, view.toString());
  expect(restored.toString()).toBe('workFocus=workUrgent');
});
