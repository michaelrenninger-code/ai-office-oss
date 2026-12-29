import {z} from 'zod';
import type { QueryAdapter, Row } from '@nocobase/db';
import { toText } from './schema.js';

// This is a projection over immutable evidence, never a new CRM master record.
// Refuse ambiguous names, domain mismatches and uncorroborated mail references.
export function groupHistory(rows: Row[]) {
  const groups = new Map<
    string,
    {
      key: string;
      name: string;
      rows: Row[];
      domains: Set<string>;
      mail: Map<string, string>;
    }
  >();
  const conflicts = new Set<string>();
  const parsed = rows
    .filter((r) => !r.companyId)
    .map((row) => ({
      row,
      v: z.object({values:z.array(z.unknown())}).parse(JSON.parse(toText(row.payload))).values,
    }));
  for (const { row, v } of parsed) {
    if (row.sheet !== 'ALTQUELLEN') continue;
    const key = toText(v[0]),
      name = toText(v[1]).trim();
    if (
      !/^F-\d{4}$/.test(key) ||
      !name ||
      !toText(row.sourceKey).startsWith(key + '/')
    )
      continue;
    if (!groups.has(key))
      groups.set(key, {
        key,
        name,
        rows: [],
        domains: new Set(),
        mail: new Map(),
      });
    const group = groups.get(key)!;
    if (group.name !== name) conflicts.add(key);
    group.rows.push(row);
    group.domains.add(toText(v[7]).trim().toLowerCase());
  }
  for (const key of conflicts) groups.delete(key);
  for (const { row, v } of parsed) {
    if (row.sheet !== 'KORRESPONDENZ') continue;
    const group = groups.get(toText(v[8]));
    const domain = toText(v[0]).toLowerCase().trim();
    if (
      group &&
      domain &&
      group.domains.has(domain) &&
      v[10] &&
      v[12] &&
      v[10] === row.sourceKey &&
      row.mailKey === v[12]
    ) {
      group.rows.push(row);
      group.mail.set(toText(v[10]), toText(v[12]));
    }
  }
  for (const { row, v } of parsed) {
    if (row.sheet !== 'NEXT Verlauf') continue;
    const group = groups.get(toText(v[8]));
    if (
      group &&
      v[19] &&
      row.mailKey === v[19] &&
      group.mail.get(toText(v[11])) === v[19]
    )
      group.rows.push(row);
  }
  return [...groups.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    .map(({ key, name, rows }) => ({ key, name, rows }));
}
export async function historyGroups(
  q: QueryAdapter,
  mid: string,
  replace?: { domain: string; rows: Row[] },
) {
  const stored = await q
    .selectFrom('officeNextEvidence')
    .selectAll()
    .where('mandateId', '=', mid)
    .where('companyId', '=', '')
    .where('sheet', 'in', ['ALTQUELLEN', 'KORRESPONDENZ', 'NEXT Verlauf'])
    .orderBy('sourceKey')
    .execute();
  return groupHistory(
    replace
      ? [
          ...stored.filter((r) => r.domain !== replace.domain),
          ...replace.rows.filter((r) =>
            ['ALTQUELLEN', 'KORRESPONDENZ', 'NEXT Verlauf'].includes(
              toText(r.sheet),
            ),
          ),
        ]
      : stored,
  );
}
