import { createHash } from 'node:crypto';
import type { DatabaseManager } from '@nocobase/db';
import type { z } from 'zod';
import { matchesAgent } from './office-editor-check.js';
import type { Actor } from './authorization.js';
import type { flowDefinition } from './office-flows.js';
import { jsonValue } from './values.js';

type Draft = z.infer<typeof flowDefinition>;
export type Knowledge = { edition: '1' | '2'; stamp: string };
export function usesKnowledge(d: Draft) {
  return d.steps?.some((s) => s.type === 'Agent' && s.pdf) ?? false;
}
// Only the synthetic profile sheet is eligible. A personal preference never
// grants access to a file, a different owner or an external data source.
export async function sheet(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  d: Draft,
  saved = true,
): Promise<Knowledge | undefined> {
  if (!usesKnowledge(d)) return;
  const prefix = 'office.r14.' + d.profileId + '.';
  const keys = ['sample', '5.0', 'knowledge'].map((k) => prefix + k);
  const records = await db
    .query()
    .selectFrom('userPreferences')
    .select(['id', 'key', 'value', 'updatedAt'])
    .where('userId', '=', actor.id)
    .where('key', 'like', prefix + '%')
    .orderBy('key', 'asc')
    .execute();
  const archiveKey = prefix + 'archive.1.0';
  const byKey = new Map<string, (typeof records)[number]>();
  for (const row of records) {
    const key = String(row.key);
    if (!key.startsWith(prefix)) continue;
    if (byKey.has(key)) return;
    byKey.set(key, row);
  }
  const rows = records.filter((r) => keys.includes(String(r.key)));
  const archiveRow = byKey.get(archiveKey);
  const archiveValue = jsonValue(archiveRow?.value);
  if (
    archiveRow &&
    (!archiveValue ||
      typeof archiveValue !== 'object' ||
      Array.isArray(archiveValue))
  )
    return;
  const archive = archiveValue as Record<string, unknown> | undefined;
  const selected = new Set<string>();
  for (const step of d.steps ?? []) {
    if (step.type !== 'Agent' || !step.pdf) continue;
    const matches = records.filter(
      (r) =>
        String(r.key).startsWith(prefix + '1.0.') &&
        archive?.[String(r.key).slice((prefix + '1.0.').length)] !== '1' &&
        matchesAgent(
          step,
          (jsonValue(r.value) as { Name?: string } | null)?.Name,
          String(r.key).slice((prefix + '1.0.').length),
        ),
    );
    if (matches.length !== 1) return;
    const agent = jsonValue(matches[0].value) as Record<string, unknown>;
    const list = (key: string) =>
      typeof agent[key] === 'string' ? agent[key].split(/,\s*/) : [];
    const rights =
      agent.Aktionen === undefined
        ? agent.Tabellen === 'Änderungen vorschlagen'
          ? ['lesen', 'vorschlagen']
          : agent.Tabellen === 'Lesen'
            ? ['lesen']
            : []
        : list('Aktionen');
    if (
      agent.Wissen !== 'Profilwissen' ||
      !list('Werkzeuge').includes('PDF') ||
      !rights.includes('lesen') ||
      (step.action === 'Vorschlag' && !rights.includes('vorschlagen')) ||
      !agent.Modell
    )
      return;
    selected.add(String(matches[0].id));
  }
  function read(k: string) {
    const v = jsonValue(byKey.get(prefix + k)?.value);
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : undefined;
  }
  const sample = read('sample'),
    rights = read('5.0')?.['Aktionen je Profil'],
    pdf = read('knowledge');
  if (
    !sample ||
    typeof rights !== 'string' ||
    !rights.split(/,\s*/).includes('Wissen') ||
    (rows.length === 3 && !pdf) ||
    (pdf?.blocked !== undefined && pdf.blocked !== 'no')
  )
    return;
  const edition = pdf?.edition ?? sample.edition;
  if (edition !== '1' && edition !== '2') return;
  const stamp = createHash('sha256')
    .update(
      JSON.stringify([
        actor.id,
        d.profileId,
        edition,
        rows,
        records.filter((r) => selected.has(String(r.id))),
      ]),
    )
    .digest('hex');
  if (saved && d.knowledgeStamp !== stamp) return;
  return { edition, stamp };
}
