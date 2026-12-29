import { storedGraph, storedRouteIssue } from './office-steps.js';

// Short references are local to one request. Expand only typed reference
// positions, never user text. The strict patch schema and current catalog
// remain the authority for each expanded reference.
type Item = {
  id: string;
  type: string;
  label: string;
  blocked: string | null;
  measure?: unknown;
};
const prefixes: Record<string, string> = {
  table: 't',
  step: 'p',
  source: 's',
  target: 'z',
  agent: 'a',
};
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export function modelCatalog(options: readonly Item[]) {
  const index = new Map<string, string>();
  const allowed: Record<string, unknown[][]> = {};
  for (const item of options) {
    if (
      item.blocked ||
      (item.type !== 'goal' && !Object.hasOwn(prefixes, item.type))
    )
      continue;
    const rows = (allowed[item.type] ??= []);
    let ref = item.id;
    if (item.type !== 'goal') {
      ref = prefixes[item.type] + String(rows.length);
      index.set(ref, item.id);
    }
    rows.push(
      item.measure ? [ref, item.label, item.measure] : [ref, item.label],
    );
  }
  const expand = (v: unknown) =>
    typeof v === 'string' ? (index.get(v) ?? v) : v;
  const reference = (kind: 'agent' | 'step' | 'table', id: string) => {
    const ref = allowed[kind]?.find((row) => expand(row[0]) === id)?.[0];
    return typeof ref === 'string' ? ref : undefined;
  };
  function decode(value: unknown) {
    if (!record(value)) return value;
    const questions: unknown[] = Array.isArray(value.decisions)
      ? value.decisions
      : [value.decision];
    for (const ask of questions) {
      if (!record(ask)) continue;
      if (Array.isArray(ask.optionIds))
        ask.optionIds = ask.optionIds.map(expand);
      for (const key of ['recommendedId', 'fixedId'])
        if (key in ask) ask[key] = expand(ask[key]);
    }
    if (
      record(value.sourceSettings) &&
      Array.isArray(value.sourceSettings.readTables)
    )
      value.sourceSettings.readTables =
        value.sourceSettings.readTables.map(expand);
    if ('agent' in value) value.agent = expand(value.agent);
    for (const key of ['removeSteps', 'removeMappings'])
      if (Array.isArray(value[key])) value[key] = value[key].map(expand);
    for (const [key, fields] of [
      ['mapping', ['sourceId', 'targetId', 'previousTargetId']],
      ['edit', ['id', 'agent']],
      ['moveSteps', ['id', 'beforeId']],
    ] as const) {
      const rows = value[key];
      if (Array.isArray(rows))
        for (const row of rows)
          if (record(row))
            for (const field of fields)
              if (field in row) row[field] = expand(row[field]);
    }
    if (Array.isArray(value.edit))
      for (const row of value.edit)
        if (record(row) && record(row.routes))
          for (const route of Object.keys(row.routes))
            row.routes[route] = expand(row.routes[route]);
    return value;
  }
  // Omit the whole graph if any step cannot be named by this catalog.
  // Never fall back to a stored identifier or copy a step into the payload.
  function routes(steps?: Parameters<typeof storedGraph>[0]) {
    if (!steps) return;
    const graph = storedGraph(steps);
    if (!graph || storedRouteIssue(graph, steps, 'workflow')) return;
    const refs = new Map<string, string>();
    for (const [ref, id] of index) {
      if (!ref.startsWith('p')) continue;
      if (refs.has(id)) return;
      refs.set(id, ref);
    }
    const result: Record<string, Record<string, string>> = {};
    for (const step of steps) {
      const from = refs.get(step.id);
      if (!from) return;
      if (!step.routes) continue;
      const edges: Record<string, string> = {};
      for (const [kind, id] of Object.entries(step.routes)) {
        const to = id && refs.get(id);
        if (!to) return;
        edges[kind] = to;
      }
      result[from] = edges;
    }
    return result;
  }
  return {
    routes,
    allowed,
    decode,
    reference,
    table: (id: string) => reference('table', id),
  };
}
