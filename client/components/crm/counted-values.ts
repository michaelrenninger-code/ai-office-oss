export type Option = { value: string; label: string; count: number };
export function countedValues(
  values: Iterable<readonly [string, string]>,
): Option[] {
  const counts = new Map<string, Option>();
  for (const [value, label] of values) {
    if (!value.trim()) continue;
    const prev = counts.get(value);
    if (prev) prev.count++;
    else counts.set(value, { value, label: label || value, count: 1 });
  }
  return [...counts.values()].sort(
    (a, b) =>
      b.count - a.count ||
      a.label.localeCompare(b.label, 'de', { numeric: true }),
  );
}
