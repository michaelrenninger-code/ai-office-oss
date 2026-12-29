// Profile values are lexical, including decimal separators and leading zeros.
// A type migration never rewrites them or coerces through a JS number.
type Field = {
  id: string;
  type: string;
  options?: { initial: string; recordValue: string };
};
type Table = { id: string; key?: string[]; remote?: string; join?: string };

export function linkedFields(tables: Table[], table: Table, fieldId: string) {
  return [
    ...(table.key?.includes(fieldId) ? [table.id] : []),
    ...tables
      .filter((t) => t.join === fieldId || t.remote === fieldId)
      .map((t) => t.id),
  ];
}
export function typeImpact(
  tables: Table[],
  table: Table,
  field: Field,
  next: string,
  optionsChanged = false,
) {
  const values = [field.options?.initial, field.options?.recordValue].filter(
    (v): v is string => Boolean(v),
  );
  const links = linkedFields(tables, table, field.id);
  const changed = next !== field.type;
  const conflicts = changed
    ? values.filter((value) => !preservesValue(field.type, next, value)).length
    : 0;
  const separateEdits = changed && optionsChanged && values.length > 0;
  return {
    separateEdits,
    values: values.length,
    links,
    conflicts,
    blocked:
      changed &&
      (separateEdits ||
        links.length > 0 ||
        conflicts > 0 ||
        ['Formel', 'Beziehung'].includes(field.type)),
  };
}

export function preservesValue(from: string, to: string, value: unknown) {
  if (value === null || value === undefined || from === to) return true;
  // Older profile templates use "Zahl" for the same lexical decimal field.
  // Currency and amount fields keep their own semantics.
  const decimal = (type: string) => type === 'Dezimalzahl' || type === 'Zahl';
  const fromDecimal = decimal(from);
  const toDecimal = decimal(to);
  if (typeof value !== 'string') return false;
  const lexical = value.trim();
  if (fromDecimal && toDecimal) return /^-?\d+([.,]\d+)?$/.test(lexical);
  return (
    ((from === 'Ganzzahl' && toDecimal) ||
      (fromDecimal && to === 'Ganzzahl')) &&
    /^-?\d+$/.test(lexical)
  );
}

type Ref = { table: string; field: string };
type Consumer = {
  profileId: string;
  sourceSettings?: {
    readTables: string[];
    formulaFields?: { tableId: string; fieldId: string }[];
  };
  mapping: {
    binding?: Ref;
    sourceBinding?: Ref;
    table: string;
    field: string;
    source: string;
  }[];
};
type FormulaSource = {
  id: string;
  options?: { formula?: { left: string; right: string } };
};
type ConsumerTable = Table & {
  name: string;
  fields?: readonly FormulaSource[];
};

// Formula inputs are local to the referenced table. Follow IDs through
// intermediate formulas without resolving labels or crossing table or CRM links.
function usesFormulaInput(
  definition: Consumer,
  table: ConsumerTable,
  fieldId: string,
) {
  const sources = new Set(
    definition.sourceSettings?.formulaFields?.flatMap((ref) =>
      ref.tableId === table.id ? [ref.fieldId] : [],
    ),
  );
  if (!sources.size) return false;
  const rules = new Map(
    table.fields?.map(({ id, options }) => [id, options?.formula]),
  );
  for (const id of sources) {
    if (id === fieldId) return true;
    const rule = rules.get(id);
    if (rule) {
      sources.add(rule.left);
      sources.add(rule.right);
    }
  }
  return false;
}

// ID-bound mappings survive a display rename. A legacy name-only mapping
// cannot be silently reattached to a future field that reuses the old label.
export function fieldUse(
  definition: Consumer,
  profileId: string,
  table: ConsumerTable,
  field: Field & { name: string },
) {
  if (definition.profileId !== profileId) return;
  const matches = (ref?: Ref) =>
    ref?.table === table.id && ref.field === field.id;
  const legacy = definition.mapping.some(
    (m) =>
      (!m.binding && m.table === table.name && m.field === field.name) ||
      (!m.sourceBinding && m.source === table.name + '.' + field.name),
  );
  if (legacy) return 'name';
  if (
    definition.mapping.some(
      (m) => matches(m.binding) || matches(m.sourceBinding),
    )
  )
    return 'id';
  if (usesFormulaInput(definition, table, field.id)) return 'id';
  if (definition.sourceSettings?.readTables.includes('profile:' + table.id))
    return 'table';
}

// Only active versions block edits. Legacy mappings still depend on names.
export function blocksFieldEdit(
  use: ReturnType<typeof fieldUse>,
  changingType: boolean,
  optionsChanged: boolean,
) {
  return use === 'name' || (Boolean(use) && (changingType || optionsChanged));
}
