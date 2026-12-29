import { expect, it } from 'vitest';
import {
  compareFields,
  quantities,
  semanticOptions,
  type MeasuredField,
} from '../../server/providers/crm/office-measure.js';

const original = {
  version: 1,
  original: 'kg',
  display: 'kg',
  precision: 3,
} as const;
const changed = { ...original, display: 't', precision: 0 } as const;

it('T04 keeps a unit-bound minimum, exact total and original values equivalent after a display change', () => {
  const fields: MeasuredField[] = [
    { id: 'low', name: 'Mass', value: '999.999999', config: original },
    { id: 'equal', name: 'Mass', value: '1000,0000', config: original },
    {
      id: 'high',
      name: 'Mass',
      value: '1.000001',
      config: { ...changed, original: 't' },
    },
  ];
  const threshold = { value: '1', unit: 't' } as const;
  const historical = compareFields(fields, original, threshold);
  const current = compareFields(
    fields.map((field) => ({
      ...field,
      name: 'Gewicht',
      config: { ...changed, original: field.config.original },
    })),
    changed,
    threshold,
  );
  const project = ({ rows, canonicalTotal }: typeof current) => ({
    rows: rows.map(({ id, original, canonical, comparison }) => ({
      id,
      original,
      canonical,
      comparison,
    })),
    canonicalTotal,
  });
  expect(project(current)).toEqual(project(historical));
  expect(current.rows.map(({ id }) => id)).toEqual(['equal', 'high']);
  expect(current.rows[0].original).toEqual({ value: '1000,0000', unit: 'kg' });
  expect(current.rows[0].display).toEqual({
    value: '1',
    unit: 't',
    rounded: false,
  });
  expect(current.total).toEqual({ value: '2', unit: 't', rounded: true });
  expect(JSON.parse(JSON.stringify(current.canonicalTotal))).toEqual(
    quantities({ ...changed, original: 't' }, ['2.000001']).canonicalTotal,
  );
  expect(semanticOptions({ measure: changed })).toEqual(
    semanticOptions({ measure: original }),
  );
});

it('T04 rejects a foreign dimension even with no matching fields', () => {
  expect(() => compareFields([], original, { value: '1', unit: 'm' })).toThrow(
    RangeError,
  );
});
