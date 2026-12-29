import type { Version } from './office-draft.js';
type Values = Record<string, Record<string, string>>;
export type Comparison = Record<string, string>;
export async function snapshots(
  profile: string,
  values: Values,
  versions: Version[],
  schemaRevision?: number,
): Promise<Comparison> {
  const prefix = 'office.r14.' + profile.toLowerCase() + '.';
  const rows: [string, unknown][] = [];
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    const [area, topic, entry] = id.split('.');
    if (
      entry &&
      values[prefix + 'archive.' + area + '.' + topic]?.[entry] === '1'
    )
      continue;
    if (
      !['preview', 'knowledge', 'sample'].includes(id) &&
      !/^\d+\.\d+(\.[a-f\d]{12})?$/.test(id)
    )
      continue;
    rows.push([
      id,
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
    ]);
  }
  if (schemaRevision !== undefined) rows.push(['schema', schemaRevision]);
  // Compare active and saved revisions together. A deleted writer must
  // also change its downstream readers, even after its links disappear.
  const groups = new Map<string, Version[]>();
  const writers = new Map<string, Set<string>>();
  const reads = new Map<string, Set<string>>();
  for (const v of versions) {
    const d = v.definition;
    if (d.profileId !== profile) continue;
    const group = groups.get(v.flowId) ?? [];
    group.push(v);
    groups.set(v.flowId, group);
    const sources = reads.get(v.flowId) ?? new Set<string>();
    for (const id of d.sourceSettings?.readTables ?? []) sources.add(id);
    for (const m of d.mapping) {
      if (m.sourceBinding) sources.add('profile:' + m.sourceBinding.table);
      else if (m.source.includes('.'))
        sources.add('crm:' + m.source.split('.')[0]);
      const target = m.binding
        ? 'profile:' + m.binding.table
        : 'crm:' + m.table;
      if (d.goals.includes('O2') && m.table) {
        const ids = writers.get(target) ?? new Set<string>();
        ids.add(v.flowId);
        writers.set(target, ids);
      }
    }
    reads.set(v.flowId, sources);
  }
  for (const group of groups.values())
    group.sort((a, b) => a.revision - b.revision);
  for (const id of groups.keys()) {
    const upstream = new Set([id]);
    for (const node of upstream)
      for (const source of reads.get(node) ?? [])
        for (const writer of writers.get(source) ?? []) upstream.add(writer);
    rows.push([
      'flow.' + id,
      [...upstream].sort().map((key) => groups.get(key)),
    ]);
  }
  const result: Comparison = {};
  await Promise.all(
    rows.map(async ([id, v]) => {
      const bytes = new TextEncoder().encode(JSON.stringify(v));
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      result[id] = Array.from(new Uint8Array(hash), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('');
    }),
  );
  return result;
}
export function changes(now: Comparison, base: Comparison) {
  return Object.keys({ ...now, ...base })
    .filter((k) => now[k] !== base[k])
    .sort();
}
export function affected(v: Version, keys: string[]) {
  const d = v.definition;
  return keys.some((k) => {
    if (k.startsWith('flow.')) return k === 'flow.' + v.flowId;
    if (k === 'sample' || k === 'preview') return true;
    if (k === 'knowledge')
      return !!d.steps?.some((t) => t.pdf) || !!d.documentSkill;
    if (k.startsWith('3.')) return d.goals.includes('O4') || d.kind === 'chat';
    if (k.startsWith('4.'))
      return d.goals.includes('O5') || d.event === 'Antwort fehlt';
    if (k === 'schema' || k.startsWith('6.'))
      return d.mapping.length > 0 || !!d.sourceSettings?.readTables.length;
    if (k.startsWith('1.'))
      return (
        !!d.agent ||
        d.kind !== 'automation' ||
        !!d.steps?.some((t) => t.agent || t.model)
      );
    if (k.startsWith('2.'))
      return (
        d.event.includes('E-Mail') ||
        d.sourceSettings?.origin === 'E-Mail' ||
        d.goals.includes('O6')
      );
    return /^[578]\./.test(k);
  });
}
