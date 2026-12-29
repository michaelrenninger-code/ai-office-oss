import type { QueryAdapter } from '@nocobase/db';
import { preservesValue } from './office-field-impact.js';
import { jsonValue } from './values.js';

const pageSize = 100;
type Store =
  'officeEvidenceSources' | 'officeEvidenceObjects' | 'officeEvidenceEvents';

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

async function* evidenceRows(query: QueryAdapter, store: Store) {
  let after: string | undefined;
  while (true) {
    const selection = query
      .selectFrom(store)
      .select(['id', 'data', 'partitionId']);
    const rows = await (after ? selection.where('id', '>', after) : selection)
      .orderBy('id', 'asc')
      .limit(pageSize)
      .execute();
    for (const row of rows)
      yield {
        id: String(row.id),
        partition: row.partitionId,
        data: record(jsonValue(row.data)),
      };
    if (rows.length < pageSize) return;
    after = String(rows[rows.length - 1].id);
  }
}

type FieldRef = { tableId: string; fieldId: string };
type FieldChange = FieldRef & { from: string; to: string };

// Order ingestion stores date bindings and base values in source line arrays.
// Writes are separate row snapshots, and events retain before/after values.
async function* scanFieldEvidence<T extends FieldRef>(
  query: QueryAdapter,
  owner: string,
  profileId: string,
  fields: readonly T[],
) {
  if (!fields.length) return;
  const subjects = new Map<string, unknown>();
  const checkedOrphans = new Map<string, boolean>();
  const byField = new Map(fields.map((field) => [field.fieldId, field]));

  for await (const { id, partition, data } of evidenceRows(
    query,
    'officeEvidenceSources',
  )) {
    const scope = record(data?.scope);
    if (scope?.profileId !== profileId || scope.userId !== owner || !data)
      continue;
    subjects.set(id, partition);
    // The source can retain a field grant even when there are no lines.
    if (Array.isArray(data.fields)) {
      for (const fieldId of data.fields as unknown[]) {
        const field = typeof fieldId === 'string' && byField.get(fieldId);
        if (field) yield { id, kind: 'order-grant', field, values: [] };
      }
    }
    if (!Array.isArray(data.lines)) continue;
    for (const item of data.lines as unknown[]) {
      const line = record(item);
      if (
        !line ||
        (line.profileId !== undefined && line.profileId !== profileId)
      )
        continue;
      for (const [idKey, valueKey] of [
        ['requestedDateFieldId', 'requestedDate'],
        ['confirmedDateFieldId', 'confirmedDate'],
      ]) {
        const fieldId = line[idKey];
        const field = typeof fieldId === 'string' && byField.get(fieldId);
        if (field && field.tableId === line.tableId)
          yield { id, kind: 'order-line', field, values: [line[valueKey]] };
      }
    }
  }

  for await (const { id, data } of evidenceRows(
    query,
    'officeEvidenceObjects',
  )) {
    if (data?.operation !== 'field') continue;
    const row = record(data.value);
    const values = record(row?.values);
    if (row?.profileId !== profileId || row.userId !== owner || !values)
      continue;
    for (const fieldId of Object.keys(values)) {
      const field = byField.get(fieldId);
      if (field && field.tableId === row.tableId)
        yield { id, kind: 'order-object', field, values: [values[fieldId]] };
    }
  }

  for await (const { id, partition, data } of evidenceRows(
    query,
    'officeEvidenceEvents',
  )) {
    if (
      data?.operation !== 'field' ||
      data.owner !== owner ||
      typeof data.subject !== 'string'
    )
      continue;
    const change = record(data.change);
    if (!change || typeof change.fieldId !== 'string') continue;
    const field = byField.get(change.fieldId);
    if (!field) continue;
    if (change.tableId !== undefined && change.tableId !== field.tableId)
      continue;
    const source = data.subject;
    const local = subjects.has(source);
    if (local && subjects.get(source) !== partition) continue;
    // A provider event can omit the table ID. It needs a matching source.
    // An orphan office event with both IDs may block edits without becoming
    // an inventory edge. Check for foreign source heads before proceeding.
    if (!local) {
      if (change.tableId !== field.tableId) continue;
      if (!checkedOrphans.has(source))
        checkedOrphans.set(
          source,
          !(await query
            .selectFrom('officeEvidenceSources')
            .select('id')
            .where('id', '=', source)
            .executeTakeFirst()),
        );
      if (!checkedOrphans.get(source)) continue;
    }
    yield {
      id,
      kind: 'order-history',
      field,
      values: [change.before, change.after],
      unresolved: !local,
    };
  }
}

export async function inspectFieldEvidence(
  query: QueryAdapter,
  owner: string,
  profileId: string,
  changes: FieldChange[],
) {
  let bound = false;
  for await (const { field, values } of scanFieldEvidence(
    query,
    owner,
    profileId,
    changes,
  )) {
    bound = true;
    if (values.some((value) => !preservesValue(field.from, field.to, value)))
      return { bound, incompatible: true };
  }
  return { bound, incompatible: false };
}

// The structural inventory receives only identities the caller can already
// read. Evidence payloads and references with unknown provenance stay private.
export async function* storedFieldReferences(
  query: QueryAdapter,
  owner: string,
  profileId: string,
  visible: readonly FieldRef[],
) {
  for await (const { id, kind, field, unresolved } of scanFieldEvidence(
    query,
    owner,
    profileId,
    visible,
  )) {
    if (!unresolved) yield { id, kind, field };
  }
}
