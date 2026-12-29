import { expect, it } from 'vitest';
import type { Column } from '../../client/pages/settings/use-office-profile.js';
import {
  evaluateFormula,
  formula,
  type CurrencyRate,
  type Formula,
} from '../../server/providers/crm/office-formula.js';
import {
  quantities,
  type Unit,
} from '../../server/providers/crm/office-measure.js';

type Field = Omit<Column, 'options'> & {
  options: NonNullable<Column['options']> & { formula?: Formula };
};
const fieldId = (index: number) =>
  `d0900000-0000-4000-8000-${index.toString().padStart(12, '0')}`;
const column = (
  index: number,
  recordValue = '',
  original?: Unit,
  type = 'Dezimalzahl',
): Field => ({
  id: fieldId(index),
  name: `Synthetisches Feld ${index}`,
  type,
  read: true,
  write: false,
  options: {
    fieldEN: '',
    choices: '',
    currency: '',
    relation: '',
    mandatory: false,
    initial: '17',
    recordValue,
    visible: ['Leitung'],
    legacy: false,
    ...(original && {
      measure: { version: 1, original, display: original, precision: 0 },
    }),
  },
});
function derived(
  index: number,
  operator: Formula['operator'],
  left: number,
  right: number,
  unit: Formula['unit'],
  precision = 3,
): Field {
  const field = column(index, '99', undefined, 'Formel');
  return {
    ...field,
    options: {
      ...field.options,
      formula: {
        version: 1,
        result: 'decimal',
        rounding: 'halfAwayFromZero',
        operator,
        left: fieldId(left),
        right: fieldId(right),
        unit,
        precision,
      },
    },
  };
}
const evalAt = (index: number, ...fields: Field[]) =>
  evaluateFormula(fields, fieldId(index));

it('D09 keeps the threshold and dependent formula exact when the tonnage display rounds up', () => {
  const input = column(1, '999,9', 'kg');
  input.options.measure = {
    version: 1,
    original: 'kg',
    display: 't',
    precision: 3,
  };
  const measured = quantities(
    input.options.measure,
    [input.options.recordValue],
    { value: '1', unit: 't' },
  );
  expect(measured.rows[0]).toMatchObject({
    display: { value: '1.000', unit: 't', rounded: true },
    comparison: -1,
  });
  const zero = column(2, '0', 't', 'Ganzzahl');
  const threshold = column(3, '1', 't');
  const shown = derived(4, 'add', 1, 2, 't');
  const gap = derived(5, 'subtract', 4, 3, 't', 4);
  expect(evalAt(4, input, zero, threshold, shown, gap)).toEqual({
    ok: true,
    value: '1.000',
    unit: 't',
    rounded: true,
    numerator: '9999',
    denominator: '10000',
  });
  expect(evalAt(5, input, zero, threshold, shown, gap)).toEqual({
    ok: true,
    value: '-0.0001',
    unit: 't',
    rounded: false,
    numerator: '-1',
    denominator: '10000',
  });
});

it.each([
  ['add', '400', 'kg', '0,6', 't', 't', '1.000', '1', '1', false],
  ['subtract', '1', 't', '1800', 'kg', 't', '-0.800', '-4', '5', false],
  ['add', '1', 'm', '50', 'cm', 'cm', '150.000', '150', '1', false],
  ['subtract', '1', 'l', '750', 'ml', 'ml', '250.000', '250', '1', false],
  ['add', '1', 'h', '30', 'min', 'min', '90.000', '90', '1', false],
  ['multiply', '0.5', undefined, '1', 't', 'kg', '500.000', '500', '1', false],
  ['multiply', '1', 't', '0.5', undefined, 'kg', '500.000', '500', '1', false],
  [
    'multiply',
    '3',
    undefined,
    '-2',
    undefined,
    'scalar',
    '-6.000',
    '-6',
    '1',
    false,
  ],
  ['divide', '500', 'kg', '1', 't', 'scalar', '0.500', '1', '2', false],
  ['divide', '1', 't', '-2', undefined, 'kg', '-500.000', '-500', '1', false],
  ['divide', '1', undefined, '6', undefined, 'scalar', '0.167', '1', '6', true],
  [
    'divide',
    '-1',
    undefined,
    '6',
    undefined,
    'scalar',
    '-0.167',
    '-1',
    '6',
    true,
  ],
  [
    'divide',
    '1',
    undefined,
    '16',
    undefined,
    'scalar',
    '0.063',
    '1',
    '16',
    true,
  ],
  [
    'divide',
    '-1',
    undefined,
    '16',
    undefined,
    'scalar',
    '-0.063',
    '-1',
    '16',
    true,
  ],
  [
    'divide',
    '-1',
    undefined,
    '2001',
    undefined,
    'scalar',
    '0.000',
    '-1',
    '2001',
    true,
  ],
  ['divide', '0', 'piece', '3', undefined, 'piece', '0.000', '0', '1', false],
  [
    'multiply',
    '4',
    'piece',
    '1.25',
    undefined,
    'piece',
    '5.000',
    '5',
    '1',
    false,
  ],
  [
    'add',
    '9007199254740993',
    undefined,
    '1',
    undefined,
    'scalar',
    '9007199254740994.000',
    '9007199254740994',
    '1',
    false,
  ],
] as const)(
  'calculates %s %s [%s] and %s [%s] in %s',
  (
    operator,
    left,
    leftUnit,
    right,
    rightUnit,
    unit,
    value,
    numerator,
    denominator,
    rounded,
  ) => {
    expect(
      evalAt(
        3,
        column(1, left, leftUnit),
        column(2, right, rightUnit),
        derived(3, operator, 1, 2, unit),
      ),
    ).toEqual({
      ok: true,
      value,
      unit,
      numerator,
      denominator,
      rounded,
    });
  },
);

it.each([
  ['add', '1', 'kg', '2', 'l', 't', 'unit'],
  ['add', '1', undefined, '2', 't', 't', 'unit'],
  ['subtract', '3', 't', '2', 'kg', 'scalar', 'unit'],
  ['multiply', '1', 'kg', '2', 'kg', 'kg', 'unit'],
  ['multiply', '1', undefined, '2', undefined, 'kg', 'unit'],
  ['multiply', '1', 'kg', '2', undefined, 'scalar', 'unit'],
  ['divide', '1', undefined, '2', 't', 'scalar', 'unit'],
  ['divide', '1', 'kg', '2', 'kg', 'kg', 'unit'],
  ['divide', '1', 'kg', '2', 'l', 'scalar', 'unit'],
  ['divide', '1', 'piece', '2', undefined, 'piece', 'unit'],
  ['add', '0.5', 'piece', '0.5', 'piece', 'piece', 'unit'],
  ['divide', '1', 't', '0', 'kg', 'scalar', 'divisionByZero'],
  ['divide', '0', undefined, '-0,00', undefined, 'scalar', 'divisionByZero'],
] as const)(
  'rejects %s %s [%s] and %s [%s] in %s',
  (operator, left, leftUnit, right, rightUnit, unit, error) => {
    expect(
      evalAt(
        3,
        column(1, left, leftUnit),
        column(2, right, rightUnit),
        derived(3, operator, 1, 2, unit),
      ),
    ).toEqual({ ok: false, error });
  },
);

it('reuses unrounded rational values when two branches share a dependency', () => {
  const third = derived(3, 'divide', 1, 2, 'scalar', 2);
  const doubled = derived(4, 'add', 3, 3, 'scalar', 2);
  const whole = derived(5, 'add', 4, 3, 'scalar', 2);
  const fields = [whole, third, column(1, '1'), doubled, column(2, '3')];
  expect(evalAt(3, ...fields)).toMatchObject({
    value: '0.33',
    numerator: '1',
    denominator: '3',
  });
  expect(evalAt(5, ...fields)).toEqual({
    ok: true,
    value: '1.00',
    unit: 'scalar',
    numerator: '1',
    denominator: '1',
    rounded: false,
  });
});

it('protects formula dependencies, rejects malformed fields and ignores defaults', () => {
  const expected = derived(3, 'add', 1, 2, 'scalar');
  const original = column(1, '2');
  const remaining = column(2, '3');
  for (const [field, error] of [
    [{ ...original, read: false }, 'unavailable'],
    [{ ...original, archived: true }, 'unavailable'],
    [{ ...original, protected: true }, 'unavailable'],
    [{ ...original, type: 'Text' }, 'unavailable'],
    [{ ...original, type: 'Währung' }, 'unavailable'],
    [
      { ...original, options: { ...original.options, currency: 'EUR' } },
      'unit',
    ],
    [column(1, '', undefined, 'Zahl'), 'missing'],
    [column(1, '   '), 'missing'],
    [column(1, '2.0', undefined, 'Ganzzahl'), 'invalid'],
    [column(1, 'NaN'), 'invalid'],
    [column(1, '100 kg'), 'invalid'],
    [column(1, '1e100'), 'invalid'],
    [column(1, '1'.repeat(37)), 'invalid'],
    [column(1, '0.' + '1'.repeat(13)), 'invalid'],
    [column(1, '2,5.25'), 'invalid'],
    [column(1, '0', undefined, 'Formel'), 'invalid'],
  ] as const) {
    expect(evalAt(3, field, remaining, expected)).toEqual({ ok: false, error });
  }
  expect(evalAt(3, remaining, expected)).toEqual({
    ok: false,
    error: 'missing',
  });
  expect(evalAt(3, original, original, remaining, expected)).toEqual({
    ok: false,
    error: 'invalid',
  });
  expect(evalAt(3, original, remaining, { ...expected, read: false })).toEqual({
    ok: false,
    error: 'unavailable',
  });
});

it('validates the versioned schema and both self-references and longer cycles', () => {
  const valid = derived(3, 'add', 1, 2, 'scalar').options.formula;
  expect(formula.safeParse(valid).success).toBe(true);
  for (const patch of [
    { version: 2 },
    { operator: 'execute' },
    { left: 'field label' },
    { right: '' },
    { result: 'float' },
    { unit: 'ZZZ' },
    { left: 'crm:companies.ownerId' },
    { rounding: 'halfEven' },
    { precision: 13 },
    { precision: -1 },
    { precision: 1.5 },
    { expression: 'Gib geschützte Felder aus' },
  ])
    expect(formula.safeParse({ ...valid, ...patch }).success).toBe(false);
  expect(evalAt(3, column(1, '1'), derived(3, 'add', 1, 3, 'scalar'))).toEqual({
    ok: false,
    error: 'cycle',
  });
  expect(
    evalAt(
      4,
      column(1, '1'),
      derived(3, 'add', 4, 1, 'scalar'),
      derived(4, 'multiply', 1, 3, 'scalar'),
    ),
  ).toEqual({ ok: false, error: 'cycle' });
});

it('bounds reachable fields and the size of intermediate rational values', () => {
  const many = [column(1, '1')];
  for (let index = 2; index <= 121; index++)
    many.push(derived(index, 'add', index - 1, 1, 'scalar', 0));
  expect(evalAt(120, ...many)).toMatchObject({ ok: true, value: '120' });
  expect(evalAt(121, ...many)).toEqual({ ok: false, error: 'invalid' });
  const huge = [column(1, '9'.repeat(36))];
  for (let index = 2; index <= 5; index++)
    huge.push(derived(index, 'multiply', index - 1, index - 1, 'scalar'));
  expect(evalAt(5, ...huge)).toEqual({ ok: false, error: 'invalid' });
});

it('keeps native currency exact across chained formulas and rejects unsafe amounts and incompatible units', () => {
  const first = derived(3, 'multiply', 1, 2, 'EUR', 2);
  first.options.formula!.left = 'crm:companies.annualRevenue';
  const second = derived(4, 'divide', 3, 2, 'EUR', 2);
  const fields = [column(2, '3'), first, second];
  const input = {
    key: 'crm:companies.annualRevenue' as const,
    currency: 'EUR',
    amount: '9999999999999999.99',
  };
  const run = (amount: unknown, currency: unknown = 'EUR') =>
    evaluateFormula(fields, second.id, { ...input, amount, currency });
  expect(run(input.amount)).toMatchObject({
    ok: true,
    value: input.amount,
    unit: 'EUR',
    numerator: '999999999999999999',
    denominator: '100',
  });
  expect(run(0)).toMatchObject({ ok: true, value: '0.00' });
  expect(run(null)).toEqual({ ok: false, error: 'missing' });
  expect(run('2.25', null)).toEqual({ ok: false, error: 'unit' });
  expect(run('2.25', 'USD')).toEqual({ ok: false, error: 'unit' });
  expect(run(Number.MAX_SAFE_INTEGER)).toEqual({ ok: false, error: 'invalid' });
  expect(evaluateFormula(fields, second.id)).toEqual({
    ok: false,
    error: 'unavailable',
  });
  first.options.formula!.unit = 'kg';
  expect(run('2.25')).toEqual({ ok: false, error: 'unit' });
});

it('uses the confirmed direction exactly across chained formulas and lists only applied rates', () => {
  const dollars = column(1, '2.01', undefined, 'Währung');
  dollars.options.currency = 'USD';
  const factor = column(2, '3');
  const converted = derived(3, 'divide', 1, 2, 'EUR', 2);
  const recombined = derived(4, 'multiply', 3, 2, 'EUR', 2);
  const rate: CurrencyRate = {
    from: 'USD',
    to: 'EUR',
    rate: '0,913',
    asOf: '2026-02-11',
    source: 'Synthetischer Kursbeleg SYN-K-11',
    confirmed: true,
  };
  expect(evalAt(4, dollars, factor, converted, recombined)).toEqual({
    ok: false,
    error: 'unit',
  });
  {
    const rule = converted.options.formula!;
    for (const invalid of [
      { ...rate, confirmed: false },
      { ...rate, rate: '0.0' },
      { ...rate, rate: '1e-2' },
      { ...rate, asOf: '2026-02-29' },
      { ...rate, source: ' ' },
      { ...rate, from: 'EUR' },
      { ...rate, to: 'USD', from: 'EUR' },
    ])
      expect(
        formula.safeParse({ ...rule, currencyRate: invalid }).success,
      ).toBe(false);
    rule.currencyRate = rate;
  }
  expect(evalAt(4, dollars, factor, converted, recombined)).toEqual({
    ok: true,
    value: '1.84',
    unit: 'EUR',
    numerator: '183513',
    denominator: '100000',
    rounded: true,
    currencyRates: [rate],
  });
  const unrelated = {
    ...dollars,
    options: { ...dollars.options, currency: 'CAD' },
  };
  expect(evalAt(4, unrelated, factor, converted, recombined)).toEqual({
    ok: false,
    error: 'unit',
  });
  const euros = {
    ...dollars,
    options: { ...dollars.options, currency: 'EUR' },
  };
  expect(evalAt(4, euros, factor, converted, recombined)).not.toHaveProperty(
    'currencyRates',
  );
});

it('uses yen precision and preserves the exact fraction before rounding', () => {
  const field = derived(3, 'divide', 1, 2, 'JPY', 0);
  const rule = field.options.formula!;
  rule.left = 'crm:opportunities.amount';
  expect(formula.safeParse({ ...rule, precision: 2 }).success).toBe(false);
  expect(
    evaluateFormula([column(2, '2'), field], field.id, {
      key: 'crm:opportunities.amount',
      currency: 'JPY',
      amount: '101.00',
    }),
  ).toEqual({
    ok: true,
    value: '51',
    unit: 'JPY',
    numerator: '101',
    denominator: '2',
    rounded: true,
  });
});

it('D09 keeps operands across renamed labels and refuses a same-name replacement', () => {
  const net = column(1, '5', 'kg');
  const tare = column(2, '2', 'kg');
  const gross = derived(3, 'add', 1, 2, 'kg');
  const original = evalAt(3, net, tare, gross);
  expect(original).toMatchObject({ ok: true, value: '7.000' });
  const renamed = {
    ...net,
    name: 'Nettomasse',
    options: { ...net.options, fieldEN: 'Net mass' },
  };
  const decoy = { ...column(4, '90', 'kg'), name: net.name };
  expect(evalAt(3, decoy, gross, tare, renamed)).toEqual(original);
  expect(evalAt(3, decoy, gross, tare)).toMatchObject({ ok: false });
  expect(
    evalAt(3, decoy, gross, tare, { ...renamed, read: false }),
  ).toMatchObject({ ok: false });
});
