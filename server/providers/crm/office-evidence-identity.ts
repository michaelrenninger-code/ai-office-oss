// A row reference can be repeated in an excerpt. Never choose between
// contradictory copies by array order, date, or whichever passes the filter.
export function distinctEvidence<T>(
  rows: readonly T[],
  identity: (row: T) => string,
) {
  const seen = new Map<string, T>();
  for (const row of rows) {
    const key = identity(row);
    if (seen.has(key) && JSON.stringify(seen.get(key)) !== JSON.stringify(row))
      return;
    seen.set(key, row);
  }
  return [...seen.values()];
}
