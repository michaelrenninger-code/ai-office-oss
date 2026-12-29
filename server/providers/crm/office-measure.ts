import { z } from 'zod';

// Integer factors in the dimension's canonical unit. Rates, calendar months
// and package sizes need an explicit basis and are deliberately absent.
const units = {
  g: ['mass', 1n],
  kg: ['mass', 1000n],
  t: ['mass', 1000000n],
  mm: ['length', 1n],
  cm: ['length', 10n],
  m: ['length', 1000n],
  km: ['length', 1000000n],
  ml: ['volume', 1n],
  l: ['volume', 1000n],
  s: ['duration', 1n],
  min: ['duration', 60n],
  h: ['duration', 3600n],
  piece: ['count', 1n],
} as const;
export type Unit = keyof typeof units;
const unit = z.enum(Object.keys(units) as [Unit, ...Unit[]]);

export function unitRatio(source: string, target: string) {
  const from = unit.safeParse(source);
  const to = unit.safeParse(target);
  if (!from.success || !to.success) return;
  const [dimension, numerator] = units[from.data];
  const [targetDimension, denominator] = units[to.data];
  return dimension === targetDimension ? { numerator, denominator } : undefined;
}

export const measure = z
  .strictObject({
    version: z.literal(1),
    original: unit,
    display: unit,
    precision: z.number().int().min(0).max(12),
  })
  .refine((m) => units[m.original][0] === units[m.display][0]);
export type Measure = z.infer<typeof measure>;
export type MeasurementThreshold = { value: string; unit: Unit };
const amount = z.string().regex(/^-?\d{1,36}(?:[.,]\d{1,12})?$/u);
const wholeAmount = /^-?\d{1,36}$/u;
const scale = 10n ** 12n;
// Check each contribution before summing. Two half pieces cannot turn
// invalid source rows into a valid total.
export function validUnitFraction(
  unitName: string,
  scaled: bigint,
  divisor: bigint,
) {
  return unitName !== 'piece' || scaled % divisor === 0n;
}
function canonical(value: string, original: Unit) {
  const [whole, fraction = ''] = amount.parse(value).split(/[.,]/u);
  const scaled = BigInt(whole + fraction.padEnd(12, '0'));
  if (!validUnitFraction(original, scaled, scale))
    throw new RangeError('piece');
  return scaled * units[unit.parse(original)][1];
}

function canonicalThreshold(original: Unit, threshold?: MeasurementThreshold) {
  if (!threshold) return;
  if (!unitRatio(original, threshold.unit)) throw new RangeError('dimension');
  return canonical(threshold.value, threshold.unit);
}

function render(value: bigint, { display, precision }: Measure) {
  const divisor = units[display][1] * 10n ** BigInt(12 - precision);
  const absolute = value < 0n ? -value : value;
  const rounded = (absolute + divisor / 2n) / divisor;
  const digits = rounded.toString().padStart(precision + 1, '0');
  const lexical = precision
    ? digits.slice(0, -precision) + '.' + digits.slice(-precision)
    : digits;
  return {
    value: (value < 0n && rounded ? '-' : '') + lexical,
    unit: display,
    rounded: absolute % divisor !== 0n,
  };
}

function canonicalQuantity(value: bigint, unit: Unit) {
  return {
    dimension: units[unit][0],
    numerator: value.toString(),
    denominator: scale.toString(),
  };
}

function quantityRow(
  original: { value: string; unit: Unit },
  exact: bigint,
  format: Measure,
  limit?: bigint,
) {
  return {
    original,
    canonical: canonicalQuantity(exact, original.unit),
    display: render(exact, format),
    comparison:
      limit === undefined
        ? undefined
        : exact === limit
          ? 0
          : exact > limit
            ? 1
            : -1,
  };
}

// Round half away from zero only at the display boundary. Filtering, sorting,
// totals and the model's canonical text always use the exact source amount.
export function quantities(
  config: Measure,
  values: readonly string[],
  threshold?: MeasurementThreshold,
) {
  const m = measure.parse(config);
  const limit = canonicalThreshold(m.original, threshold);
  let total = 0n;
  const rows = values.map((value) => {
    const exact = canonical(value, m.original);
    total += exact;
    return quantityRow({ value, unit: m.original }, exact, m, limit);
  });
  return {
    rows,
    total: render(total, m),
    canonicalTotal: canonicalQuantity(total, m.original),
  };
}
export function validMeasurement(
  type: string,
  config: Measure,
  values: string[],
) {
  return (
    ['Ganzzahl', 'Dezimalzahl', 'Zahl'].includes(type) &&
    measure.safeParse(config).success &&
    values.every((input) => {
      const value = input.trim();
      return (
        !value ||
        (type === 'Ganzzahl'
          ? wholeAmount.test(value)
          : amount.safeParse(value).success &&
            (config.original !== 'piece' || !/[.,]\d*[1-9]/u.test(value)))
      );
    })
  );
}

export function compatibleUnits(original?: Unit) {
  return unit.options.filter(
    (id) => !original || units[id][0] === units[original][0],
  );
}

// A display change does not change the meaning of a saved flow input.
export function semanticOptions<T extends { measure?: Measure }>(
  o: T | undefined,
) {
  if (!o?.measure) return o;
  return {
    ...o,
    measure: { version: o.measure.version, original: o.measure.original },
  };
}

export type MeasuredField = {
  id: string;
  name: string;
  value: string;
  config: Measure;
};
export function compareFields(
  fields: readonly MeasuredField[],
  basis: Measure,
  minimum?: string | MeasurementThreshold,
) {
  const format = measure.parse(basis);
  const threshold =
    typeof minimum === 'string'
      ? minimum.trim()
        ? { unit: format.display, value: minimum.trim() }
        : undefined
      : minimum;
  const limit = canonicalThreshold(format.original, threshold);
  const rows = fields
    .map((field) => {
      const config = measure.parse(field.config);
      if (!unitRatio(config.original, format.original))
        throw new RangeError('dimension');
      const exact = canonical(field.value.trim(), config.original);
      return {
        id: field.id,
        name: field.name,
        ...quantityRow(
          { value: field.value, unit: config.original },
          exact,
          format,
          limit,
        ),
      };
    })
    .filter((row) => row.comparison !== -1);
  const sum = rows.reduce(
    (value, row) => value + BigInt(row.canonical.numerator),
    0n,
  );
  return {
    rows,
    total: render(sum, format),
    canonicalTotal: canonicalQuantity(sum, format.original),
  };
}
