export const officeCapacityLimits = {
  tables: 80,
  fieldsPerTable: 120,
} as const;

export type OfficeCapacityTable = {
  id: string;
  native?: boolean;
  fields: readonly { id: string; native?: boolean }[];
};

// One leading mandate or one owner's closed personal area. Include stored
// drafts and archived definitions. Supply only open reservations and leave
// previews out of both collections.
export type OfficeCapacitySnapshot = {
  tables: readonly OfficeCapacityTable[];
  reservations?: readonly OfficeCapacityTable[];
};

type Usage = {
  occupied: number;
  reserved: number;
  used: number;
  limit: number;
  free: number;
  notice: 'none' | 'warning' | 'critical';
};

export type OfficeCapacityUsage = {
  tables: Usage;
  fields: Usage;
  byTable: ({ id: string; native: boolean } & Usage)[];
};

export type OfficeCapacityViolation =
  | { kind: 'table-limit'; before: number; after: number; limit: number }
  | {
      kind: 'field-limit';
      tableId: string;
      before: number;
      after: number;
      limit: number;
    }
  | { kind: 'retired-id' | 'reused-id'; id: string };

type Entry = { native: boolean; occupied: boolean };
type Table = Entry & { fields: Map<string, Entry> };

function entries(snapshot: OfficeCapacitySnapshot): Map<string, Table> {
  const tables = new Map<string, Table>();
  const add = (rows: readonly OfficeCapacityTable[], occupied: boolean) => {
    for (const row of rows) {
      let table = tables.get(row.id);
      if (!table) {
        table = { native: false, occupied: false, fields: new Map() };
        tables.set(row.id, table);
      }
      table.native ||= row.native === true;
      table.occupied ||= occupied;
      for (const { id, native } of row.fields) {
        const existing = table.fields.get(id);
        table.fields.set(id, {
          native: existing?.native === true || native === true,
          occupied: existing?.occupied === true || occupied,
        });
      }
    }
  };
  add(snapshot.tables, true);
  add(snapshot.reservations ?? [], false);
  return tables;
}

function usage(occupied: number, reserved: number, limit: number): Usage {
  const used = occupied + reserved;
  const notice =
    limit === 0 || used * 100 < limit * 80
      ? 'none'
      : used * 100 < limit * 95
        ? 'warning'
        : 'critical';
  return {
    occupied,
    reserved,
    used,
    limit,
    free: Math.max(0, limit - used),
    notice,
  };
}

function ownUsage(entries: Iterable<Entry>, limit: number): Usage {
  let occupied = 0;
  let reserved = 0;
  for (const entry of entries) {
    if (entry.native) continue;
    if (entry.occupied) occupied++;
    else reserved++;
  }
  return usage(occupied, reserved, limit);
}

function summarize(tables: ReadonlyMap<string, Table>): OfficeCapacityUsage {
  const byTable = [...tables]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([id, table]) => ({
      id,
      native: table.native,
      ...ownUsage(table.fields.values(), officeCapacityLimits.fieldsPerTable),
    }));
  // The field limits are independent. Excess in one table never subtracts
  // from the available slots in another table.
  const fields = usage(0, 0, 0);
  for (const table of byTable) {
    fields.occupied += table.occupied;
    fields.reserved += table.reserved;
    fields.used += table.used;
    fields.limit += table.limit;
    fields.free += table.free;
    if (table.notice === 'critical' || fields.notice === 'none')
      fields.notice = table.notice;
  }
  return {
    tables: ownUsage(tables.values(), officeCapacityLimits.tables),
    fields,
    byTable,
  };
}

export function officeCapacity(
  snapshot: OfficeCapacitySnapshot,
): OfficeCapacityUsage {
  return summarize(entries(snapshot));
}

function identities(tables: ReadonlyMap<string, Table>) {
  const ids = new Map<string, Map<string, boolean>>();
  function record(
    id: string,
    tableId: string,
    kind: 'table' | 'field',
    entry: Entry,
  ) {
    if (entry.native) return;
    let identity = ids.get(id);
    if (!identity) {
      identity = new Map();
      ids.set(id, identity);
    }
    identity.set(JSON.stringify([kind, tableId]), entry.occupied);
  }
  for (const [tableId, table] of tables) {
    record(tableId, tableId, 'table', table);
    for (const [id, field] of table.fields) record(id, tableId, 'field', field);
  }
  return ids;
}

function identityViolations(
  before: ReadonlyMap<string, Table>,
  after: ReadonlyMap<string, Table>,
  retiredIds?: ReadonlySet<string>,
): OfficeCapacityViolation[] {
  const prior = identities(before);
  const next = identities(after);
  const violations: OfficeCapacityViolation[] = [];
  for (const [id, current] of next) {
    const old = prior.get(id);
    const introduced = [...current.keys()].some(
      (location) => !old?.has(location),
    );
    if (
      retiredIds?.has(id) &&
      (introduced ||
        [...current].some(
          ([location, occupied]) => occupied && old?.get(location) !== true,
        ))
    ) {
      violations.push({ kind: 'retired-id', id });
    }
    if (introduced && (old || current.size > 1)) {
      violations.push({ kind: 'reused-id', id });
    }
  }
  return violations;
}

function growsAboveLimit(before: number, after: Usage): boolean {
  return after.used > after.limit && after.used > before;
}

// The caller supplies both complete snapshots from the same transactional
// scope, along with historical IDs that may never be allocated again.
export function checkOfficeCapacity(
  before: OfficeCapacitySnapshot,
  after: OfficeCapacitySnapshot,
  retiredIds?: ReadonlySet<string>,
): {
  allowed: boolean;
  before: OfficeCapacityUsage;
  after: OfficeCapacityUsage;
  violations: OfficeCapacityViolation[];
} {
  const previous = entries(before);
  const proposed = entries(after);
  const previousUsage = summarize(previous);
  const proposedUsage = summarize(proposed);
  const violations = identityViolations(previous, proposed, retiredIds);
  if (growsAboveLimit(previousUsage.tables.used, proposedUsage.tables)) {
    violations.push({
      kind: 'table-limit',
      before: previousUsage.tables.used,
      after: proposedUsage.tables.used,
      limit: proposedUsage.tables.limit,
    });
  }
  const previousFields = new Map(
    previousUsage.byTable.map((row) => [row.id, row.used]),
  );
  for (const table of proposedUsage.byTable) {
    const before = previousFields.get(table.id) ?? 0;
    if (growsAboveLimit(before, table)) {
      violations.push({
        kind: 'field-limit',
        tableId: table.id,
        before,
        after: table.used,
        limit: table.limit,
      });
    }
  }
  return {
    allowed: violations.length === 0,
    before: previousUsage,
    after: proposedUsage,
    violations,
  };
}
