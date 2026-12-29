import { it, expect } from 'vitest';
import {
  compareFields,
  semanticOptions,
  quantities,
  measure,
  validMeasurement,
} from '../../server/providers/crm/office-measure.js';
import { compatibleMapping } from '../../server/providers/crm/office-audit.js';
const config = {
  version: 1,
  original: 'kg',
  display: 't',
  precision: 3,
} as const;
it('T04 compares, filters and sums exact source quantities independently of display rounding', () => {
  const values = ['1000', '999,9999', '-0.0001', '0.0002'];
  const { rows, total } = quantities(config, values, { unit: 't', value: '1' });
  expect(rows[0].display).toEqual({
    value: '1.000',
    unit: 't',
    rounded: false,
  });
  expect(rows[1].display).toEqual({ value: '1.000', unit: 't', rounded: true });
  expect(
    rows.filter((r) => r.comparison === 0).map((r) => r.original.value),
  ).toEqual(['1000']);
  expect(total).toEqual({ value: '2.000', unit: 't', rounded: false });
  expect(rows.map((r) => r.canonical)).toEqual(
    quantities({ ...config, display: 'g' }, values).rows.map(
      (r) => r.canonical,
    ),
  );
  expect(
    quantities({ ...config, original: 't' }, ['1']).rows[0].canonical,
  ).toEqual(rows[0].canonical);
  expect(quantities(config, ['9007199254740993']).total.value).toBe(
    '9007199254740.993',
  );
  expect(quantities(config, ['-0.5']).total.value).toBe('-0.001');
});
it('T04 rejects a mismatched dimension, implicit currency conversion and loss of precision', () => {
  expect(() =>
    quantities(config, ['1000'], { unit: 'm', value: '1' }),
  ).toThrow();
  expect(measure.safeParse({ ...config, display: 'EUR' }).success).toBe(false);
  expect(validMeasurement('Währung', config, ['1'])).toBe(false);
  expect(validMeasurement('Zahl', config, ['0.1234567890123'])).toBe(false);
  expect(
    compatibleMapping(
      { table: 'a', field: 'one', type: 'Zahl', unit: 'kg' },
      { table: 'a', field: 'two', type: 'Zahl', unit: 't' },
    ),
  ).toBe(false);
});

it('T04 shows a measurement preview only for values allowed by the integer field type', () => {
  expect(validMeasurement('Ganzzahl', config, ['', ' -00012 ', '1000'])).toBe(
    true,
  );
  for (const fraction of ['12,5', '12.0', '-0,1']) {
    expect(validMeasurement('Ganzzahl', config, [fraction])).toBe(false);
    expect(validMeasurement('Dezimalzahl', config, [fraction])).toBe(true);
  }
  expect(validMeasurement('Ganzzahl', config, ['1'.repeat(37)])).toBe(false);
});

it('T04 compares compatible fields before rounding and holds mismatched sources', () => {
  const fields = [
    { id: 'a', name: 'A', value: '999.9999', config },
    {
      id: 'b',
      name: 'B',
      value: '0.1',
      config: { ...config, original: 'g' as const },
    },
    {
      id: 'c',
      name: 'C',
      value: '1',
      config: { ...config, original: 't' as const },
    },
  ];
  const report = compareFields(fields, config);
  expect(report.total).toEqual({ unit: 't', value: '2.000', rounded: false });
  expect(report.rows[0].display).toEqual({
    unit: 't',
    value: '1.000',
    rounded: true,
  });
  expect(compareFields(fields, config, '1').rows.map((row) => row.id)).toEqual([
    'c',
  ]);
  expect(() =>
    compareFields(fields, { ...config, original: 'm', display: 'm' }),
  ).toThrow();
  expect(() => compareFields(fields, config, '1.2.3')).toThrow();
  expect(semanticOptions({ measure: config })).toEqual(
    semanticOptions({ measure: { ...config, display: 'g', precision: 0 } }),
  );
});

it('D09 disallows fractions of a piece in rows and thresholds', () => {
  const count = { ...config, original: 'piece', display: 'piece' } as const;
  expect(validMeasurement('Zahl', count, ['1,00', '0'])).toBe(true);
  expect(validMeasurement('Zahl', count, ['1,01'])).toBe(false);
  expect(() => quantities(count, ['0.5'])).toThrow('piece');
  expect(() =>
    quantities(count, ['2'], { unit: 'piece', value: '1.01' }),
  ).toThrow('piece');
});
