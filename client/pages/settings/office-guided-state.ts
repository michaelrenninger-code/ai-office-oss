import type { Choice, Submission, Vote } from './office-kompakt-release.js';

export function dependents(rows: Choice[], ids: string[]) {
  const affected = new Set(ids);
  const children = new Map<string, string[]>();
  for (const row of rows)
    for (const key of row.depends ?? []) {
      const list = children.get(key) ?? [];
      list.push(row.id);
      children.set(key, list);
    }
  for (const id of affected)
    for (const child of children.get(id) ?? []) affected.add(child);
  return affected;
}

export function reopen(votes: Submission['votes'], ids: Set<string>) {
  const next = { ...votes };
  for (const id of ids)
    if (next[id]) next[id] = { ...next[id], decision: 'pending' };
  return next;
}

export function validChoice(row: Choice, value: Vote['value']) {
  if (!value.trim()) return false;
  if (row.editable === 'number') return /^[1-9]\d{0,3}$/u.test(value);
  if (row.editable === 'time')
    return /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);
  if (row.editable === 'text') return value.length <= 140;
  if (!row.options) return value === row.proposal;
  if (!row.multiple) return row.options.includes(value);
  const selected = new Set(value.split(', '));
  return row.options.filter((o) => selected.has(o)).join(', ') === value;
}
