// Shared by the URL state and list service. Never treat arbitrary query keys
// as column names. A malformed selection must not broaden a result.
export const virtualFields = [
  'reach',
  'region',
  'continent',
  'sector',
  'level',
  'age',
  'insight',
];
const prefix = '\u0000mode:';
const modes = new Set(['+&', '+|', '-&', '-|'].map((mode) => prefix + mode));
export function unpack(input: string[] = []) {
  const mode = input[0]?.startsWith(prefix)
    ? input[0].slice(prefix.length)
    : '';
  return {
    without: mode.startsWith('-'),
    all: mode.endsWith('&'),
    values: mode ? input.slice(1) : input,
  };
}
export function pack(values: string[], without: boolean, all: boolean) {
  return values.length && (without || all)
    ? [prefix + (without ? '-' : '+') + (all ? '&' : '|'), ...values]
    : values;
}
export function matchesSet(actual: string[], selection: string[] = []) {
  const { values, without, all } = unpack(selection);
  return (
    !values.length ||
    without !==
      (all
        ? values.every((v) => actual.includes(v))
        : values.some((v) => actual.includes(v)))
  );
}
export const selectableColumns = [
  ...virtualFields,
  'work',
  'name',
  'industry',
  'employees',
  'type',
  'gender',
  'jobTitle',
  'priority',
  'followUp',
  'city',
  'currency',
  'source',
  'topic',
  'status',
  'stage',
  'businessType',
  'country',
  'state',
  'companyId',
];
export type ColumnSets = Record<string, string[]>;
export function parseSets(raw: string | null | undefined): ColumnSets | null {
  if (!raw) return {};
  try {
    const input: unknown = JSON.parse(raw);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return null;
    const result: ColumnSets = {};
    for (const [key, values] of Object.entries(input)) {
      if (
        !selectableColumns.includes(key) ||
        !Array.isArray(values) ||
        !values.length ||
        values.length > 1001 ||
        typeof values[0] !== 'string' ||
        !values.every(
          (v: unknown) =>
            typeof v === 'string' && v.length > 0 && v.length <= 200,
        )
      )
        return null;
      const [first, ...rest] = values as string[];
      if (
        (first.startsWith(prefix) &&
          (!modes.has(first) || rest.length === 0)) ||
        rest.some((value) => value.startsWith(prefix))
      )
        return null;
      result[key] = Array.from(new Set<string>(values));
    }
    return result;
  } catch {
    return null;
  }
}
export function updateSet(
  params: URLSearchParams,
  field: string,
  values: string[],
) {
  const sets = parseSets(params.get('columnSets')) ?? {};
  const key = field === 'stage' ? 'status' : field;
  params.delete(key);
  delete sets[field];
  if (
    values.length === 1 &&
    field !== 'work' &&
    !virtualFields.includes(field) &&
    !values[0].startsWith(prefix)
  )
    params.set(key, values[0]);
  else if (values.length) sets[field] = values;
  if (Object.keys(sets).length) params.set('columnSets', JSON.stringify(sets));
  else params.delete('columnSets');
}
