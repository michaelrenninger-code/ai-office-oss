import { z } from 'zod';
import { measure, unitRatio } from './office-measure.js';

export const nativeOperands = [
  'crm:companies.annualRevenue',
  'crm:opportunities.amount',
] as const;
export const formulaCurrencies = [
  'USD',
  'CNY',
  'EUR',
  'GBP',
  'JPY',
  'HKD',
  'SGD',
  'AUD',
  'CAD',
] as const;
export const formulaCurrency = z.enum(formulaCurrencies);
// One unit of "from" is worth rate units of "to", exactly as recorded.
export const currencyRate = z
  .strictObject({
    from: formulaCurrency,
    to: formulaCurrency,
    rate: z
      .string()
      .regex(/^\d{1,12}(?:[.,]\d{1,12})?$/u)
      .refine((value) => /[1-9]/u.test(value)),
    asOf: z.iso.date(),
    source: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[^\p{Cc}\p{Cf}]+$/u),
    confirmed: z.literal(true),
  })
  .refine(({ from, to }) => from !== to);
export type CurrencyRate = z.infer<typeof currencyRate>;
export function currencyPrecision(unit: string) {
  return formulaCurrency.safeParse(unit).success
    ? unit === 'JPY'
      ? 0
      : 2
    : undefined;
}
export const nativeOperand = z.enum(nativeOperands);
export type NativeMoney = {
  key: (typeof nativeOperands)[number];
  amount: unknown;
  currency: unknown;
};
const fieldId = z.uuid();
const operand = z.union([fieldId, nativeOperand]);
export const formula = z
  .strictObject({
    version: z.literal(1),
    operator: z.enum(['add', 'subtract', 'multiply', 'divide']),
    left: operand,
    right: operand,
    result: z.literal('decimal'),
    unit: z.union([
      measure.shape.original,
      z.literal('scalar'),
      formulaCurrency,
    ]),
    precision: z.number().int().min(0).max(12),
    rounding: z.literal('halfAwayFromZero'),
    currencyRate: currencyRate.optional(),
  })
  .refine(
    (rule) =>
      (currencyPrecision(rule.unit) ?? rule.precision) === rule.precision &&
      (!rule.currencyRate ||
        rule.currencyRate.to === rule.unit ||
        (rule.unit === 'scalar' && rule.operator === 'divide')),
  );
export type Formula = z.infer<typeof formula>;

// Walk only dependencies of the selected results, including intermediate formulas.
export function nativeDependencies(
  fields: readonly { id: string; options?: { formula?: Formula } }[],
  selected?: readonly string[],
) {
  const rules = new Map(
    fields.map((field) => [field.id, field.options?.formula]),
  );
  const pending = new Set(selected ?? rules.keys());
  const keys = new Set<NativeMoney['key']>();
  for (const id of pending) {
    const rule = rules.get(id);
    if (!rule) continue;
    for (const source of [rule.left, rule.right]) {
      const native = nativeOperand.safeParse(source);
      if (native.success) keys.add(native.data);
      else pending.add(source);
    }
  }
  return keys;
}
type FormulaUnit = Formula['unit'];
type FormulaField = {
  id: string;
  type: string;
  read: boolean;
  protected?: boolean;
  archived?: boolean;
  options?: {
    formula?: unknown;
    measure?: unknown;
    currency?: string;
    recordValue?: string;
  };
};
export const formulaResult = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    value: z.string(),
    unit: formula.shape.unit,
    rounded: z.boolean(),
    numerator: z.string(),
    denominator: z.string(),
    currencyRates: z.array(currencyRate).min(1).max(120).optional(),
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum([
      'cycle',
      'missing',
      'unavailable',
      'unit',
      'divisionByZero',
      'invalid',
    ]),
  }),
]);
export type FormulaResult = z.infer<typeof formulaResult>;
type Failure = Extract<FormulaResult, { ok: false }>;

type Rational = { numerator: bigint; denominator: bigint };
type Quantity = {
  ok: true;
  unit: FormulaUnit;
  exact: Rational;
  precision?: number;
};
type Evaluated = Quantity | Failure;
const whole = /^-?\d{1,36}$/u;
const decimal = /^-?\d{1,36}(?:[.,]\d{1,12})?$/u;
const numeric = new Set(['Ganzzahl', 'Zahl', 'Dezimalzahl']);
const maxDependencies = 120;
const maxExactDigits = 256;

const failure = (error: Failure['error']): Failure => ({ ok: false, error });
const absolute = (value: bigint) => (value < 0n ? -value : value);

function quantity(
  numerator: bigint,
  denominator: bigint,
  unit: FormulaUnit,
): Evaluated {
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  let a = absolute(numerator);
  let b = denominator;
  while (b !== 0n) [a, b] = [b, a % b];
  numerator /= a;
  denominator /= a;
  if (
    absolute(numerator).toString().length > maxExactDigits ||
    denominator.toString().length > maxExactDigits
  )
    return failure('invalid');
  if (unit === 'piece' && denominator !== 1n) return failure('unit');
  return { ok: true, exact: { numerator, denominator }, unit };
}

export function formulaInputUnit(
  field: Pick<FormulaField, 'type' | 'options'>,
): FormulaUnit | undefined {
  const options = field.options;
  if (field.type === 'Währung')
    return options?.measure === undefined
      ? formulaCurrency.safeParse(options?.currency).data
      : undefined;
  if (!numeric.has(field.type) || options?.currency) return;
  return options?.measure === undefined
    ? 'scalar'
    : measure.safeParse(options.measure).data?.original;
}

function fieldQuantity(field: FormulaField): Evaluated {
  const options = field.options;
  if (
    !numeric.has(field.type) &&
    !(field.type === 'Währung' && options?.currency)
  )
    return failure('unavailable');
  const unit = formulaInputUnit(field);
  if (!unit) return failure(options?.currency ? 'unit' : 'invalid');
  if (options?.recordValue === undefined) return failure('missing');
  if (typeof options.recordValue !== 'string') return failure('invalid');
  const value = options.recordValue.trim();
  if (!value) return failure('missing');
  if (!(field.type === 'Ganzzahl' ? whole : decimal).test(value))
    return failure('invalid');
  const [integer, fraction = ''] = value.split(/[.,]/u);
  return quantity(
    BigInt(integer + fraction),
    10n ** BigInt(fraction.length),
    unit,
  );
}

function rateRatio(value: string): Rational {
  const [whole, fraction = ''] = value.split(/[.,]/u);
  return {
    numerator: BigInt(whole + fraction),
    denominator: 10n ** BigInt(fraction.length),
  };
}

// Stored amount migrations use the same rational rate and display rounding as
// formula results. The schema writer keeps the original text for reversal.
export function convertCurrencyAmount(amount: string, rate: CurrencyRate) {
  if (!decimal.test(amount)) return;
  const source = rateRatio(amount);
  const conversion = rateRatio(rate.rate);
  return display(
    {
      numerator: source.numerator * conversion.numerator,
      denominator: source.denominator * conversion.denominator,
    },
    currencyPrecision(rate.to)!,
  );
}

function calculate(
  left: Quantity,
  right: Quantity,
  rule: Formula,
  useRate?: (rate: CurrencyRate) => void,
): Evaluated {
  function convert(value: Quantity, unit: FormulaUnit): Rational | undefined {
    if (value.unit === unit) return value.exact;
    const rate = rule.currencyRate;
    const applicable = rate && value.unit === rate.from && unit === rate.to;
    const ratio = applicable
      ? rateRatio(rate.rate)
      : unitRatio(value.unit, unit);
    if (!ratio) return;
    if (applicable) useRate?.(rate);
    return {
      numerator: value.exact.numerator * ratio.numerator,
      denominator: value.exact.denominator * ratio.denominator,
    };
  }

  const { unit, operator } = rule;
  if (operator === 'add' || operator === 'subtract') {
    const a = convert(left, unit);
    const b = convert(right, unit);
    if (!a || !b) return failure('unit');
    const sign = operator === 'add' ? 1n : -1n;
    return quantity(
      a.numerator * b.denominator + sign * b.numerator * a.denominator,
      a.denominator * b.denominator,
      unit,
    );
  }
  if (operator === 'multiply') {
    const [factor, amount] =
      left.unit === 'scalar' ? [left, right] : [right, left];
    const converted = convert(amount, unit);
    if (factor.unit !== 'scalar' || !converted) return failure('unit');
    return quantity(
      factor.exact.numerator * converted.numerator,
      factor.exact.denominator * converted.denominator,
      unit,
    );
  }
  if (right.unit !== 'scalar' && unit !== 'scalar') return failure('unit');
  const a = right.unit === 'scalar' ? convert(left, unit) : left.exact;
  const b = right.unit === 'scalar' ? right.exact : convert(right, left.unit);
  if (!a || !b) return failure('unit');
  if (b.numerator === 0n) return failure('divisionByZero');
  return quantity(
    a.numerator * b.denominator,
    a.denominator * b.numerator,
    unit,
  );
}

// Validate dimensions with the evaluator's conversion rules, without reading
// a record or testing an arbitrary stored quantity for division by zero.
function compatibleFormulaUnits(
  rule: Formula,
  left: FormulaUnit,
  right: FormulaUnit,
) {
  const basis = (unit: FormulaUnit): Quantity => ({
    ok: true,
    unit,
    exact: { numerator: 1n, denominator: 1n },
  });
  return calculate(basis(left), basis(right), rule).ok;
}

// A native amount is denominated in the linked record's currency. Evaluation
// can use a confirmed rate only when the actual currency matches its direction.
export function compatibleOperandUnits(
  rule: Formula,
  left: FormulaUnit | 'native',
  right: FormulaUnit | 'native',
) {
  if (left !== 'native' && right !== 'native')
    return compatibleFormulaUnits(rule, left, right);
  return formulaCurrencies.some((code) =>
    compatibleFormulaUnits(
      rule,
      left === 'native' ? code : left,
      right === 'native' ? code : right,
    ),
  );
}

function display(exact: Rational, precision: number) {
  const { numerator, denominator } = exact;
  const scaled = absolute(numerator) * 10n ** BigInt(precision);
  const remainder = scaled % denominator;
  const rounded =
    scaled / denominator + (2n * remainder >= denominator ? 1n : 0n);
  const digits = rounded.toString().padStart(precision + 1, '0');
  const value = precision
    ? digits.slice(0, -precision) + '.' + digits.slice(-precision)
    : digits;
  return {
    value: numerator < 0n && rounded !== 0n ? '-' + value : value,
    rounded: remainder !== 0n,
  };
}

// The caller passes the fields of the allowed scope. Formula nodes retain exact
// fractions throughout evaluation and apply precision only to the requested result.
export function evaluateFormula(
  fields: readonly FormulaField[],
  id: string,
  money?: NativeMoney,
): FormulaResult {
  if (!fieldId.safeParse(id).success) return failure('invalid');
  const byId = new Map<string, FormulaField | null>();
  for (const field of fields)
    byId.set(field.id, byId.has(field.id) ? null : field);
  // Check every reachable operand before reporting any arithmetic error.
  // A missing or invalid left operand must not expose a formula whose right
  // operand, or any of its dependencies, is forbidden to the caller.
  const pending = new Set([id]);
  for (const dependency of pending) {
    if (
      nativeOperand.safeParse(dependency).success &&
      money?.key !== dependency
    )
      return failure('unavailable');
    const field = byId.get(dependency);
    if (!field) continue;
    if (!field.read || field.protected || field.archived)
      return failure('unavailable');
    const rule = formula.safeParse(field.options?.formula);
    if (field.type === 'Formel' && rule.success) {
      pending.add(rule.data.left);
      pending.add(rule.data.right);
    }
  }
  const computed = new Map<string, Quantity>();
  const active = new Set<string>();
  const appliedRates = new Map<string, CurrencyRate>();

  function evaluate(fieldId: string): Evaluated {
    if (active.has(fieldId)) return failure('cycle');
    const cached = computed.get(fieldId);
    if (cached) return cached;
    if (active.size + computed.size >= maxDependencies)
      return failure('invalid');
    if (money && fieldId === money.key) {
      if (money.amount == null || money.amount === '')
        return failure('missing');
      const code = formulaCurrency.safeParse(money.currency);
      if (!code.success) return failure('unit');
      // Both CRM columns are DECIMAL(18,2). Reject unsafe driver numbers.
      const value = money.amount;
      if (
        typeof value !== 'string' &&
        (typeof value !== 'number' ||
          !Number.isFinite(value) ||
          Math.abs(value) > Number.MAX_SAFE_INTEGER / 100)
      )
        return failure('invalid');
      const raw = String(value);
      if (!/^-?\d{1,16}(?:\.\d{1,2})?$/u.test(raw)) return failure('invalid');
      const [whole, fraction = ''] = raw.split('.');
      return quantity(
        BigInt(whole + fraction),
        10n ** BigInt(fraction.length),
        code.data,
      );
    }
    const field = byId.get(fieldId);
    if (field === undefined) return failure('missing');
    if (field === null) return failure('invalid');
    if (
      field.read !== true ||
      field.protected ||
      field.archived ||
      (fieldId === id && field.type !== 'Formel')
    )
      return failure('unavailable');

    active.add(fieldId);
    const result =
      field.type === 'Formel' ? evaluateRule(field) : fieldQuantity(field);
    active.delete(fieldId);
    if (result.ok) computed.set(fieldId, result);
    return result;
  }

  function evaluateRule(field: FormulaField): Evaluated {
    const parsed = formula.safeParse(field.options?.formula);
    if (!parsed.success) return failure('invalid');
    if (field.options?.currency) return failure('unit');
    const rule = parsed.data;
    const left = evaluate(rule.left);
    if (!left.ok) return left;
    const right = evaluate(rule.right);
    if (!right.ok) return right;
    const result = calculate(left, right, rule, (rate) =>
      appliedRates.set(JSON.stringify(rate), rate),
    );
    return result.ok ? { ...result, precision: rule.precision } : result;
  }

  const requested = evaluate(id);
  if (!requested.ok) return requested;
  if (requested.precision === undefined) return failure('invalid');
  return {
    ok: true,
    ...display(requested.exact, requested.precision),
    unit: requested.unit,
    numerator: requested.exact.numerator.toString(),
    denominator: requested.exact.denominator.toString(),
    ...(appliedRates.size && { currencyRates: [...appliedRates.values()] }),
  };
}
