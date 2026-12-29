import type { Row } from '@nocobase/db';

// Compare immutable evidence, never personal working copies. Keep diagnostics
// aggregate-only so a failed assertion cannot print private record contents.
type Sheet = {
  name: string;
  src: string;
  stamp: string;
  headers: string[];
  rows: [number, string, unknown[]][];
};
export function compareSources(
  packages: Record<string, Sheet[]>,
  mandateId: string,
  evidence: Row[],
  companies: Row[],
  contacts: Row[],
  tasks: Row[],
) {
  const key = (...parts: unknown[]) => JSON.stringify(parts);
  const expected = new Map<string, string>();
  const issues = {
    duplicateSource: 0,
    duplicateEvidence: 0,
    missing: 0,
    unexpected: 0,
    changed: 0,
    brokenNativeLink: 0,
    duplicateNativeLink: 0,
    mismatchedSource: 0,
    wrongEmployer: 0,
    formerMarkedActive: 0,
  };
  const counts = new Map<string, number>();
  for (const [domain, sheets] of Object.entries(packages)) {
    for (const { name, src, stamp, headers, rows } of sheets) {
      counts.set(name, (counts.get(name) ?? 0) + rows.length);
      for (const [line, id, values] of rows) {
        const index = key(domain, name, id);
        if (expected.has(index)) issues.duplicateSource++;
        expected.set(index, key(src, stamp, line, headers, values));
      }
    }
  }
  const native = (rows: Row[]) => new Map(rows.map((row) => [row.id, row]));
  const targets = new Map([
    ['FIRMEN', native(companies)],
    ['KONTAKTE', native(contacts)],
    ['AUFGABEN', native(tasks)],
  ]);
  const seen = new Set<string>();
  const linked = new Set<string>();
  const mappedFirms = new Map<unknown, unknown>();
  const scoped = evidence.filter((row) => row.mandateId === mandateId);
  for (const row of scoped)
    if (row.sheet === 'FIRMEN') mappedFirms.set(row.sourceKey, row.companyId);
  for (const row of scoped) {
    const index = key(row.domain, row.sheet, row.sourceKey);
    if (seen.has(index)) issues.duplicateEvidence++;
    seen.add(index);
    if (!expected.has(index)) {
      issues.unexpected++;
      continue;
    }
    const { src, stamp, line, headers, values } = JSON.parse(
      String(row.payload),
    );
    if (expected.get(index) !== key(src, stamp, line, headers, values))
      issues.changed++;
    const sheet = String(row.sheet);
    const table = targets.get(sheet);
    if (!table) continue;
    const id =
      sheet === 'FIRMEN'
        ? row.companyId
        : sheet === 'KONTAKTE'
          ? row.contactId
          : row.nativeId;
    const target = table.get(id);
    if (!id || !target) {
      issues.brokenNativeLink++;
      continue;
    }
    if (target.externalId !== undefined && target.externalId !== row.sourceKey)
      issues.mismatchedSource++;
    const targetKey = key(sheet, id);
    if (linked.has(targetKey)) issues.duplicateNativeLink++;
    linked.add(targetKey);
    if (sheet === 'KONTAKTE') {
      if (
        !row.companyId ||
        mappedFirms.get(values[1]) !== row.companyId ||
        target.companyId !== row.companyId
      )
        issues.wrongEmployer++;
      if (
        (/histor/i.test(String(values[13])) ||
          values[30] === 'Ausgeschieden') &&
        target.employed !== false &&
        target.employed !== 0
      )
        issues.formerMarkedActive++;
    }
  }
  for (const id of expected.keys()) if (!seen.has(id)) issues.missing++;
  const extra = Object.fromEntries(
    [...targets].map(([sheet, table]) => [
      sheet,
      [...table.keys()].filter((id) => !linked.has(key(sheet, id))).length,
    ]),
  );
  return { issues, extra, counts: Object.fromEntries(counts) };
}
