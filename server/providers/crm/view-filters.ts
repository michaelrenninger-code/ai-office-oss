import type { Entity } from './schema.js';

export const exactFields = [
  'name',
  'email',
  'phone',
  'website',
  'linkedin',
  'type',
  'businessType',
  'gender',
  'country',
  'state',
  'city',
  'industry',
  'employees',
  'jobTitle',
  'priority',
  'followUp',
  'currency',
] as const;
export const rangeKeys = [
  'minimum',
  'maximum',
  'closeFrom',
  'closeTo',
] as const;
export type ViewFilters = Partial<
  Record<
    (typeof exactFields)[number] | (typeof rangeKeys)[number] | 'primary',
    string
  >
>;

export function amountFilterField(entity: Entity) {
  return entity === 'opportunities' ? 'amount' : 'annualRevenue';
}

export const decimalPattern = /^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/;
type Condition = [string, '=' | '>=' | '<=', string | boolean];

// The query builder binds every value. Only server-defined column names can
// reach it. A forbidden field must not become a record-count oracle.
export function viewConditions(
  entity: Entity,
  values: ViewFilters,
  fields: readonly string[],
) {
  const conditions: Condition[] = [];
  for (const key of exactFields) {
    const value = values[key];
    if (value) conditions.push([key, '=', value]);
  }
  if (values.primary) {
    if (values.primary !== 'true' && values.primary !== 'false') return null;
    conditions.push(['primary', '=', values.primary === 'true']);
  }
  if (values.minimum || values.maximum) {
    if (!values.currency || !/^[A-Z]{3}$/.test(values.currency)) return null;
    const field = amountFilterField(entity);
    for (const key of ['minimum', 'maximum'] as const) {
      const value = values[key];
      if (!value) continue;
      if (!decimalPattern.test(value)) return null;
      conditions.push([field, key === 'minimum' ? '>=' : '<=', value]);
    }
  }
  // Expected close is a date-only value persisted as a UTC date, unlike dueAt.
  if (values.closeFrom)
    conditions.push([
      'expectedCloseAt',
      '>=',
      values.closeFrom + 'T00:00:00.000Z',
    ]);
  if (values.closeTo)
    conditions.push([
      'expectedCloseAt',
      '<=',
      values.closeTo + 'T23:59:59.999Z',
    ]);
  return conditions.every(([key]) => fields.includes(key)) ? conditions : null;
}
