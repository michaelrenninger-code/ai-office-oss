import type { DatabaseManager } from '@nocobase/db';
import type { z } from 'zod';
import type { Actor } from './authorization.js';
import {
  auditMappingBindings,
  hasFormulaSource,
  officeTables,
  type OfficeTable,
} from './office-audit.js';
import { flowVersion, type flowDefinition } from './office-flows.js';
import {
  flowProfileTables,
  readProfile,
  selectionBindingState,
} from './office-profile.js';
import { storedFieldReferences } from './office-field-evidence.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

type Version = {
  flowId: string;
  expectedRevision: number;
  definition: z.infer<typeof flowDefinition>;
};
type Issue =
  | 'legacy'
  | 'positional'
  | 'ambiguous'
  | 'unavailable'
  | 'type-changed'
  | 'duplicate'
  | 'foreign';
type Reference = { from: string; to: string; kind: string; issue?: Issue };
type FieldBinding = {
  tableId: string;
  fieldId: string;
  kind: 'selection' | 'relationship';
  status: 'bound' | 'legacy' | 'ambiguous' | 'unavailable';
  optionIds?: string[];
  targetTableId?: string;
};
const key = (...ids: (string | number)[]) => JSON.stringify(ids);

// A read-only structural inventory. The caller supplies one authorized
// namespace and current tables. Never repair historical rows from labels.
export function referenceIndex(
  profileId: string,
  versions: readonly Version[],
  tables: OfficeTable[],
  schemaReferences: readonly Reference[] = [],
) {
  const refs: Reference[] = [];
  const forward = new Map<string, Reference[]>(),
    backward = new Map<string, Reference[]>();
  function record(from: string, to: string, kind: string, issue?: Issue) {
    const edge = { from, to, kind, ...(issue && { issue }) };
    refs.push(edge);
    for (const [index, id] of [
      [forward, from],
      [backward, to],
    ] as const) {
      const list = index.get(id) ?? [];
      list.push(edge);
      index.set(id, list);
    }
  }
  for (const edge of schemaReferences)
    record(edge.from, edge.to, edge.kind, edge.issue);
  const seen = new Set<string>();
  const allowed = new Set(
    tables.filter((t) => t.read.length).map((t) => t.id ?? 'crm:' + t.name),
  );
  for (const { flowId, expectedRevision, definition: d } of versions) {
    const root = key('version', profileId, flowId, expectedRevision);
    if (d.profileId !== profileId) {
      record(root, key('profile', profileId), 'profile', 'foreign');
      continue;
    }
    record(
      root,
      key('profile', profileId),
      'profile',
      seen.has(root) ? 'duplicate' : undefined,
    );
    seen.add(root);
    for (const id of d.sourceSettings?.readTables ?? [])
      record(
        root,
        key('table', profileId, id),
        'read',
        allowed.has(id)
          ? undefined
          : /^\d+$/u.test(id)
            ? 'positional'
            : 'unavailable',
      );
    for (const { tableId, fieldId } of d.sourceSettings?.formulaFields ?? [])
      record(
        root,
        key('field', profileId, 'profile:' + tableId, fieldId),
        'read',
        hasFormulaSource(tables, tableId, fieldId) ? undefined : 'unavailable',
      );
    const targets = new Set<string>();
    const resolved = auditMappingBindings(d, tables);
    for (const [i, row] of d.mapping.entries()) {
      for (const side of ['source', 'target'] as const) {
        const bound = side === 'source' ? row.sourceBinding : row.binding;
        const current = resolved[i][side];
        const native = current?.table.startsWith('crm:');
        const target = bound
          ? key('field', profileId, 'profile:' + bound.table, bound.field)
          : native
            ? key(
                'field',
                profileId,
                current?.table ?? '',
                current?.field ?? '',
              )
            : key('unresolved', profileId, flowId, expectedRevision, i, side);
        const old = side === 'source' ? row.source : row.field;
        const labelMatches =
          !bound && !native && !/^\d+$/u.test(old)
            ? tables.flatMap((t) =>
                (side === 'source' ? t.read : t.update).filter((field) =>
                  side === 'source'
                    ? t.name + '.' + field === old
                    : t.name === row.table && field === old,
                ),
              ).length
            : 0;
        const typeChanged =
          !current &&
          bound &&
          tables.some((table) => {
            if (table.id !== 'profile:' + bound.table) return false;
            const readable = side === 'source';
            const available = readable ? table.readable : table.bindings;
            const labels = readable ? table.read : table.update;
            return available?.some(
              (field) =>
                field.id === bound.field &&
                labels.includes(field.name) &&
                field.type !== bound.type,
            );
          });
        const issue =
          !bound && !native
            ? /^\d+$/u.test(old)
              ? 'positional'
              : labelMatches > 1
                ? 'ambiguous'
                : labelMatches === 1
                  ? 'legacy'
                  : 'unavailable'
            : !current
              ? typeChanged
                ? 'type-changed'
                : 'unavailable'
              : side === 'target' && targets.has(target)
                ? 'duplicate'
                : undefined;
        record(root, target, side, issue);
        if (side === 'target' && current) targets.add(target);
      }
    }
    for (const id of d.ruleIds ?? [])
      record(root, key('rule', profileId, id), 'rule');
    function agent(from: string, slot?: string, label?: string) {
      if (slot || label)
        record(
          from,
          key('agent', profileId, slot ?? ''),
          'agent',
          slot ? undefined : 'legacy',
        );
    }
    agent(root, d.agentSlot, d.agent);
    if (d.goals.includes('O6'))
      agent(root, d.outputSettings?.transferSlot, d.outputSettings?.transfer);
    const steps = d.steps ?? [];
    // A logical step can survive edits. Its outgoing routes and even its
    // presence are facts about one version only, never the whole history.
    const counts = new Map<string, number>();
    for (const { id } of steps) counts.set(id, (counts.get(id) ?? 0) + 1);
    const stepIssue = (id: string) =>
      !counts.has(id)
        ? 'unavailable'
        : counts.get(id) === 1
          ? undefined
          : 'duplicate';
    const stepKey = (id: string) =>
      key('step', profileId, flowId, expectedRevision, id);
    for (const s of steps) {
      const from = stepKey(s.id);
      record(root, from, 'step', stepIssue(s.id));
      if (s.type === 'Agent') agent(from, s.agentSlot, s.agent);
      for (const [kind, id] of Object.entries(s.routes ?? {}))
        if (id) record(from, stepKey(id), kind, stepIssue(id));
    }
  }
  return {
    version: 1,
    forward,
    backward,
    refs,
    issues: refs.filter((r) => r.issue),
  };
}

/** Prepare a read-only inventory of an authorized profile's stored revisions. */
export async function inspectStoredReferences(
  db: Pick<DatabaseManager, 'transaction'>,
  actor: Actor,
  profileId: string,
) {
  const nativeTables = await officeTables(actor);
  return db.transaction(async ({ query }) => {
    const reader = { query: () => query };
    const profile = await readProfile(reader, actor, profileId);
    if (!profile.revision) throw new CrmError('forbidden', 403);
    const tables = [
      ...nativeTables,
      ...(await flowProfileTables(reader, actor, profile, nativeTables)),
    ];
    const visibleFields = new Map(
      tables
        .filter(({ id }) => id?.startsWith('profile:'))
        .map((table) => [
          table.id!.slice(8),
          new Set(table.readable?.map(({ id }) => id)),
        ]),
    );
    const fieldBindings: FieldBinding[] = [];
    // The dry run combines the authorized schema with the stored versions.
    // Individual draft checks still operate only on the supplied flow.
    const schemaReferences: Reference[] = [];
    const tableKey = (table: string) =>
      key('table', profileId, 'profile:' + table);
    const fieldKey = (table: string, field: string) =>
      key('field', profileId, 'profile:' + table, field);
    for (const table of profile.model.tables) {
      const visible = visibleFields.get(table.id);
      if (!visible) continue;
      const from = tableKey(table.id);
      if (table.parent && visibleFields.has(table.parent)) {
        schemaReferences.push({
          from,
          to: tableKey(table.parent),
          kind: 'parent',
        });
        if (table.remote && visibleFields.get(table.parent)?.has(table.remote))
          schemaReferences.push({
            from,
            to: fieldKey(table.parent, table.remote),
            kind: 'remote',
          });
      }
      if (table.join && visible.has(table.join))
        schemaReferences.push({
          from,
          to: fieldKey(table.id, table.join),
          kind: 'join',
        });
      for (const field of table.key ?? [])
        if (visible.has(field))
          schemaReferences.push({
            from,
            to: fieldKey(table.id, field),
            kind: 'key',
          });
      for (const field of table.fields) {
        if (!visible.has(field.id) || !field.options) continue;
        const { options } = field;
        const selectionStatus = selectionBindingState(field.type, options);
        if (selectionStatus)
          fieldBindings.push({
            tableId: table.id,
            fieldId: field.id,
            kind: 'selection',
            status: selectionStatus,
            ...(selectionStatus === 'bound' && {
              optionIds: options.selection!.items.map(({ id }) => id).sort(),
            }),
          });
        if (field.type !== 'Beziehung') continue;
        const target = profile.model.tables.find(
          (candidate) => candidate.id === options.relationTableId,
        );
        const available =
          target &&
          visibleFields.has(target.id) &&
          target.name === options.relation;
        fieldBindings.push({
          tableId: table.id,
          fieldId: field.id,
          kind: 'relationship',
          status: options.relationTableId
            ? available
              ? 'bound'
              : 'unavailable'
            : 'legacy',
          ...(available && { targetTableId: target.id }),
        });
      }
    }
    // Index definitions only, never selected record values, labels or
    // inaccessible destination IDs. Legacy labels remain unresolved.
    for (const binding of fieldBindings) {
      const from = fieldKey(binding.tableId, binding.fieldId);
      if (binding.status !== 'bound') {
        schemaReferences.push({
          from,
          to: key(
            'unresolved',
            profileId,
            binding.tableId,
            binding.fieldId,
            binding.kind,
          ),
          kind: binding.kind,
          issue: binding.status,
        });
      } else if (binding.targetTableId) {
        schemaReferences.push({
          from,
          to: tableKey(binding.targetTableId),
          kind: 'relationship',
        });
      } else
        for (const id of binding.optionIds ?? []) {
          schemaReferences.push({
            from,
            to: key(
              'option',
              profileId,
              'profile:' + binding.tableId,
              binding.fieldId,
              id,
            ),
            kind: 'selection',
          });
        }
    }
    const indexedEvidence = new Set<string>();
    for await (const { id, kind, field } of storedFieldReferences(
      query,
      actor.id,
      profileId,
      [...visibleFields].flatMap(([tableId, ids]) =>
        [...ids].map((fieldId) => ({ tableId, fieldId })),
      ),
    )) {
      const from = key(kind, profileId, id);
      const to = fieldKey(field.tableId, field.fieldId);
      const edge = key(from, to);
      if (indexedEvidence.has(edge)) continue;
      indexedEvidence.add(edge);
      schemaReferences.push({ from, to, kind });
    }
    const rows = await query
      .selectFrom('officeFlowVersions')
      .select(['flowId', 'revision', 'savedAt', 'definition'])
      .where('ownerId', '=', actor.id)
      .orderBy('flowId')
      .orderBy('revision')
      .execute();
    const versions: Version[] = [];
    const invalidRevisions: { flowId: string; revision: number }[] = [];
    for (const row of rows) {
      const definition = jsonValue(row.definition);
      if (
        !definition ||
        typeof definition !== 'object' ||
        !('profileId' in definition) ||
        definition.profileId !== profileId
      )
        continue;
      const parsed = flowVersion.safeParse({ ...row, definition });
      if (!parsed.success) {
        invalidRevisions.push({
          flowId: String(row.flowId),
          revision: Number(row.revision),
        });
        continue;
      }
      const version = parsed.data;
      versions.push({ ...version, expectedRevision: version.revision });
    }
    return {
      ...referenceIndex(profileId, versions, tables, schemaReferences),
      profileRevision: profile.revision,
      invalidRevisions,
      fieldBindings: fieldBindings.sort(
        (a, b) =>
          a.tableId.localeCompare(b.tableId) ||
          a.fieldId.localeCompare(b.fieldId),
      ),
    };
  });
}

// Stable original IDs are meaningful only within their provider, account
// and mandate. Duplicate or missing provenance cannot produce a match.
type Original = {
  mandate: string;
  provider: string;
  account: string;
  originalId: string;
};
export function reconcileOriginals(
  expected: readonly Original[],
  observed: readonly Original[],
) {
  function inventory(rows: readonly Original[]) {
    const counts = new Map<string, number>();
    let invalid = 0;
    for (const { mandate, provider, account, originalId } of rows) {
      const parts = [mandate, provider, account, originalId];
      if (parts.some((id) => !id?.trim())) {
        invalid++;
        continue;
      }
      const id = key(...parts);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return { counts, invalid };
  }
  const a = inventory(expected),
    b = inventory(observed);
  const differences = [...new Set([...a.counts.keys(), ...b.counts.keys()])]
    .sort()
    .flatMap((id) => {
      const left = a.counts.get(id) ?? 0,
        right = b.counts.get(id) ?? 0;
      return left === 1 && right === 1
        ? []
        : [
            {
              id,
              expected: left,
              observed: right,
              issue:
                left > 1 || right > 1
                  ? 'duplicate'
                  : left
                    ? 'missing'
                    : 'unexpected',
            },
          ];
    });
  return {
    version: 1,
    invalid: a.invalid + b.invalid,
    differences,
    matched: !differences.length && !a.invalid && !b.invalid,
  };
}
