import { published } from './office-published-flows.js';
import type { QueryAdapter } from '@nocobase/db';
import type { z } from 'zod';
import type { Actor } from './authorization.js';
import {
  auditDefinition,
  auditMappingBindings,
  type OfficeTable,
} from './office-audit.js';
import { editorRevision } from './office-editor-check.js';
import { flowDefinition } from './office-flows.js';
import { profilePermits } from './office-grants.js';
import { sheet, usesKnowledge } from './office-knowledge.js';
import {
  mappingBindingState,
  mappingCatalog,
  type BindingState,
} from './office-mapping-catalog.js';
import { activationCurrent } from './office-modul-activation.js';
import { flowProfileTables, readProfile } from './office-profile.js';
import { jsonValue } from './values.js';

type Draft = z.infer<typeof flowDefinition>;
type Resource = { table: string; field?: string };

function flowResources(draft: Draft, tables: OfficeTable[]) {
  const resolved = auditMappingBindings(draft, tables);
  const reads: Resource[] = (draft.sourceSettings?.readTables ?? []).map(
    (table) => ({ table }),
  );
  for (const { tableId, fieldId } of draft.sourceSettings?.formulaFields ?? [])
    reads.push({ table: 'profile:' + tableId, field: fieldId });
  const writes: Required<Resource>[] = [];
  for (const [index, row] of draft.mapping.entries()) {
    const { source, target } = resolved[index];
    // Keep an invalid explicit binding in the graph so a deleted field,
    // changed type or revoked grant cannot hide a published upstream writer.
    if (row.sourceBinding)
      reads.push({
        table: 'profile:' + row.sourceBinding.table,
        field: row.sourceBinding.field,
      });
    else if (source) reads.push(source);
    else {
      const separator = row.source.indexOf('.');
      if (separator > 0)
        reads.push({
          table: 'crm:' + row.source.slice(0, separator),
          field: row.source.slice(separator + 1),
        });
    }
    if (row.binding)
      writes.push({
        table: 'profile:' + row.binding.table,
        field: row.binding.field,
      });
    // A native column key still identifies its writer after a grant is
    // withdrawn. The unresolved mapping will fail that writer's audit.
    else writes.push(target ?? { table: 'crm:' + row.table, field: row.field });
  }
  return { reads, writes };
}

type AuditReference = BindingState & {
  flowId: string;
  kind: 'readTable' | 'source' | 'target';
  index: number;
};

// Keep unrelated profile edits and receipt writes outside the proof. A whole
// table selection includes all of its fields. A mapping names a single field.
function profileSources(
  model: Awaited<ReturnType<typeof readProfile>>['model'],
  resources: Resource[],
  visibleTables: OfficeTable[],
) {
  const tables = new Map(model.tables.map((table) => [table.id, table]));
  const readable = new Map(
    visibleTables.map((t) => [
      t.id,
      new Set(t.readable?.map((field) => field.id)),
    ]),
  );
  const names = new Map(model.tables.map((table) => [table.name, table.id]));
  const selected = new Map<string, Set<string | undefined>>();
  const queue = [...resources];
  for (const { table: key, field } of queue) {
    if (!key.startsWith('profile:')) continue;
    const id = key.slice(8);
    const fields = selected.get(id) ?? new Set();
    if (fields.has(field)) continue;
    fields.add(field);
    selected.set(id, fields);
    const table = tables.get(id);
    const allowed = readable.get(key);
    if (!table || !allowed?.size) continue;
    if (table.parent)
      queue.push({ table: 'profile:' + table.parent, field: table.remote });
    for (const f of table.fields) {
      if ((field && f.id !== field) || !allowed.has(f.id)) continue;
      if (f.type === 'Formel' && f.options?.formula) {
        const { left, right } = f.options.formula;
        for (const operand of [left, right])
          if (allowed.has(operand)) queue.push({ table: key, field: operand });
      }
      if (f.type !== 'Beziehung') continue;
      const linked =
        f.options?.relationTableId ??
        (f.options?.relation && names.get(f.options.relation));
      if (linked) queue.push({ table: 'profile:' + linked });
    }
  }
  return [...selected.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, fields]) => {
      const table = tables.get(id);
      const allowed = readable.get('profile:' + id);
      if (!table || !allowed?.size) return [id, null];
      const { fields: definitions, ...metadata } = table;
      return [
        metadata,
        definitions
          .filter(
            (f) =>
              allowed.has(f.id) && (fields.has(f.id) || fields.has(undefined)),
          )
          .map((f) => [f, model.fieldRevisions?.[f.id]]),
      ];
    });
}

export async function auditDependencies(
  q: QueryAdapter,
  actor: Actor,
  flowId: string,
  draft: Draft,
  nativeTables: OfficeTable[],
) {
  const db = { query: () => q };
  const profile = await readProfile(db, actor, draft.profileId);
  const scope = [profile.revision > 0, profile.model.sample];
  const references: AuditReference[] = [];
  if (
    !draft.mapping.length &&
    !draft.sourceSettings?.readTables.length &&
    !draft.sourceSettings?.formulaFields?.length
  )
    return { current: true, snapshot: [scope], references };
  const snapshot: unknown[] = [scope];
  const tables = [
    ...nativeTables,
    ...(await flowProfileTables(db, actor, profile, nativeTables)),
  ];
  const { sources, fields } = mappingCatalog(tables);
  const targets = [...fields.values()].flat();
  const readableTables = new Map(
    tables
      .filter((table) => table.read.length)
      .map((table) => [table.id ?? 'crm:' + table.name, table.name]),
  );
  function recordReferences(id: string, definition: Draft, permitted: boolean) {
    function add(
      kind: AuditReference['kind'],
      index: number,
      state: BindingState,
    ) {
      references.push({ flowId: id, kind, index, ...state });
    }
    for (const [index, table] of (
      definition.sourceSettings?.readTables ?? []
    ).entries()) {
      const label = permitted ? readableTables.get(table) : undefined;
      add(
        'readTable',
        index,
        label ? { status: 'current', label } : { status: 'unavailable' },
      );
    }
    for (const [index, row] of definition.mapping.entries()) {
      if (row.sourceBinding)
        add(
          'source',
          index,
          permitted
            ? mappingBindingState(sources, 'source', row.sourceBinding)
            : { status: 'unavailable' },
        );
      if (row.binding)
        add(
          'target',
          index,
          permitted
            ? mappingBindingState(targets, 'field', row.binding)
            : { status: 'unavailable' },
        );
    }
  }

  type Writer = {
    row: Awaited<ReturnType<typeof published>>[number];
    draft: Draft;
    resources: ReturnType<typeof flowResources>;
  };
  const byTable = new Map<string, Map<string, Set<Writer>>>();
  for (const row of await published(q, actor.id)) {
    if (row.flowId === flowId) continue;
    const parsed = flowDefinition.safeParse(jsonValue(row.definition));
    if (
      !parsed.success ||
      parsed.data.profileId !== draft.profileId ||
      !parsed.data.goals.includes('O2')
    )
      continue;
    const writer = {
      row,
      draft: parsed.data,
      resources: flowResources(parsed.data, tables),
    };
    for (const target of writer.resources.writes) {
      const byField =
        byTable.get(target.table) ?? new Map<string, Set<Writer>>();
      const key = target.field;
      const flows = byField.get(key) ?? new Set<Writer>();
      flows.add(writer);
      byField.set(key, flows);
      byTable.set(target.table, byField);
    }
  }
  const { reads, writes } = flowResources(draft, tables);
  const resources = [...reads, ...writes];
  const pending = new Set<Writer>();
  function visit(reads: Resource[]) {
    for (const source of reads) {
      const fields = byTable.get(source.table);
      const groups = source.field
        ? [fields?.get(source.field)]
        : fields?.values();
      for (const group of groups ?? [])
        for (const writer of group ?? []) pending.add(writer);
    }
  }
  visit(reads);
  for (const { resources: writer } of pending) {
    resources.push(...writer.reads, ...writer.writes);
    visit(writer.reads);
  }
  const permitted = await profilePermits(
    db,
    actor,
    draft,
    profile.model.sample,
  );
  // Definition grants and the per-field catalog both apply to audit evidence.
  recordReferences(flowId, draft, permitted);
  snapshot.push(
    profileSources(profile.model, resources, permitted ? tables : []),
  );

  let current =
    permitted &&
    references.every((reference) => reference.status === 'current') &&
    !auditDefinition(draft, tables).some(
      ({ code, field }) =>
        code === 'unknownSource' && field === 'formulaFields',
    );
  for (const { row, draft: dependency } of pending) {
    const { stamp, issue } = await editorRevision(db, actor, dependency, true);
    const knowledge = await sheet(db, actor, dependency);
    const permitted = await profilePermits(
      db,
      actor,
      dependency,
      profile.model.sample,
      true,
    );
    recordReferences(String(row.flowId), dependency, permitted);
    const findings = auditDefinition(dependency, tables, !!stamp);
    const eligible =
      permitted &&
      !issue &&
      (!usesKnowledge(dependency) || !!knowledge) &&
      findings.every((finding) => finding.code === 'needsReview') &&
      (await activationCurrent(q, actor.id, {
        flowId: String(row.flowId),
        profileId: draft.profileId,
        revision: Number(row.revision),
        sequence: Number(row.sequence),
      }));
    current &&= eligible;
    snapshot.push([
      row.flowId,
      row.sequence,
      row.revision,
      row.id,
      dependency,
      stamp,
      knowledge,
      eligible,
    ]);
  }
  current &&= references.every((reference) => reference.status === 'current');
  snapshot.push(references);
  return { current, snapshot, references };
}
