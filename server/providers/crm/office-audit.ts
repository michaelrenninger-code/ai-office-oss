import { measure, type Unit } from './office-measure.js';
import { attachmentWitness, extraFilters } from './office-editor-filter.js';
import { z } from 'zod';
import {
  type Actor,
  requireCapability,
  conditions,
  outputFields,
} from './authorization.js';
import { CrmError, entities, definitions } from './schema.js';
import type { flowDefinition } from './office-flows.js';

export const officeTable = z.object({
  entity: z.enum(entities).optional(),
  id: z.string().optional(),
  readable: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        type: z.string(),
        measure: measure.optional(),
      }),
    )
    .optional(),
  bindings: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        type: z.string(),
        measure: measure.optional(),
      }),
    )
    .optional(),
  name: z.string(),
  read: z.array(z.string()),
  update: z.array(z.string()),
});
export type OfficeTable = z.infer<typeof officeTable>;
export const finding = z.object({
  code: z.enum([
    'conflictingFilter',
    'unknownSource',
    'unknownTarget',
    'duplicateTarget',
    'emptyInstructions',
    'invalidAgent',
    'missingGrant',
    'missingRecipient',
    'needsReview',
  ]),
  field: z.string(),
  detail: z.string().optional(),
});

// The choice list never grants access. Row scope must be checked on the actual record.
export async function officeTables(actor: Actor) {
  await requireCapability(actor, 'manage', 'settings');
  const rows: OfficeTable[] = [];
  for (const entity of entities) {
    const def = definitions[entity];
    const row: OfficeTable = { entity, name: def.table, read: [], update: [] };
    for (const action of ['read', 'update'] as const) {
      try {
        const access = await conditions(actor, entity, action);
        row[action] =
          action === 'read'
            ? outputFields(entity, access)
            : def.fields
                .map((f) => f.key)
                .filter((f) => access.fields.includes(f));
      } catch (error) {
        if (!(error instanceof CrmError && error.status === 403)) throw error;
      }
    }
    if (row.read.length || row.update.length) rows.push(row);
  }
  return rows;
}
type Flow = z.infer<typeof flowDefinition>;
type MappingBinding = NonNullable<Flow['mapping'][number]['binding']>;

function one<T>(values: T[]): T | undefined {
  return values.length === 1 ? values[0] : undefined;
}

function resolveMapping(
  tables: OfficeTable[],
  side: 'read' | 'update',
  labelMatches: (table: OfficeTable, field: string) => boolean,
  binding?: MappingBinding,
) {
  const relevant = side === 'read' ? 'readable' : 'bindings';
  return one(
    tables.flatMap<{
      table: string;
      field: string;
      type?: string;
      unit?: Unit;
    }>((table) => {
      const tableId = table.id ?? 'crm:' + table.name;
      const fields = table[relevant];
      if (binding) {
        if (tableId !== 'profile:' + binding.table) return [];
        return (fields ?? [])
          .filter(
            (field) =>
              field.id === binding.field &&
              field.type === binding.type &&
              table[side].includes(field.name),
          )
          .map((field) => ({
            table: tableId,
            field: field.id,
            type: field.type,
            ...(field.measure && { unit: field.measure.original }),
          }));
      }
      const allowed = table[side].filter((field) => labelMatches(table, field));
      if (fields?.length) {
        return fields
          .filter((field) => allowed.includes(field.name))
          .map((field) => ({
            table: tableId,
            field: field.id,
            type: field.type,
            ...(field.measure && { unit: field.measure.original }),
          }));
      }
      return allowed.map((field) => ({
        table: tableId,
        field,
        type: undefined,
      }));
    }),
  );
}

// Only compatible field shapes may be copied in a generic mapping. The
// order-evidence route has its own explicit conversion and review checks.
export function compatibleMapping(
  source: ReturnType<typeof resolveMapping>,
  target: ReturnType<typeof resolveMapping>,
) {
  if (!source || !target) return false;
  if (source.table === target.table && source.field === target.field)
    return true;
  if (source.unit !== target.unit) return false;
  if (source.type || target.type)
    return (
      !!source.type &&
      source.type === target.type &&
      ['Text', 'Zahl', 'Datum', 'Ja/Nein', 'Ja / Nein'].includes(source.type)
    );
  const nativeType = (table: string, key: string) =>
    Object.values(definitions)
      .find((def) => 'crm:' + def.table === table)
      ?.fields.find((field) => field.key === key)?.type;
  const from = nativeType(source.table, source.field);
  return (
    !!from &&
    [
      'text',
      'textarea',
      'email',
      'url',
      'number',
      'date',
      'datetime',
      'boolean',
    ].includes(from) &&
    from === nativeType(target.table, target.field)
  );
}

// Legacy labels resolve only if they identify one field. Persisted bindings
// always take precedence and never fall back to a different resource by name.
export function auditMappingBindings(input: Flow, tables: OfficeTable[]) {
  return input.mapping.map((m) => ({
    source: resolveMapping(
      tables,
      'read',
      (table, field) => table.name + '.' + field === m.source,
      m.sourceBinding,
    ),
    target: resolveMapping(
      tables,
      'update',
      (table, field) => table.name === m.table && field === m.field,
      m.binding,
    ),
  }));
}

export function hasFormulaSource(
  tables: readonly OfficeTable[],
  tableId: string,
  fieldId: string,
) {
  return tables.some(
    (table) =>
      table.id === 'profile:' + tableId &&
      table.readable?.some(
        (field) => field.id === fieldId && field.type === 'Formel',
      ),
  );
}

export function auditDefinition(
  input: z.infer<typeof flowDefinition>,
  tables: OfficeTable[],
  transferVerified = false,
) {
  const issues: z.infer<typeof finding>[] = [];
  const used = new Set<string>();
  const source = input.sourceSettings;
  if (
    source?.filter.trim() &&
    source.except.trim() &&
    source.filter
      .trim()
      .toLocaleLowerCase('de')
      .includes(source.except.trim().toLocaleLowerCase('de'))
  )
    issues.push({ code: 'conflictingFilter', field: 'flow-except' });
  if (
    input.event === 'CRM-Änderung' &&
    source?.before &&
    source.before === source.after
  )
    issues.push({ code: 'conflictingFilter', field: 'flow-except' });
  const values = input.recipe?.values;
  if (
    values?.startKind === 'E-Mail' &&
    input.kind !== 'chat' &&
    extraFilters(values) &&
    !attachmentWitness(values)
  )
    issues.push({ code: 'conflictingFilter', field: 'flow-except' });
  if (
    source?.companyCountries &&
    !tables.some((t) => t.entity === 'companies' && t.read.includes('country'))
  )
    issues.push({ code: 'unknownSource', field: 'companyCountries' });
  for (const id of input.sourceSettings?.readTables ?? []) {
    if (
      !tables.some((t) => (t.id ?? 'crm:' + t.name) === id && t.read.length)
    ) {
      issues.push({ code: 'unknownSource', field: 'readTables' });
      break;
    }
  }
  if (
    source?.formulaFields?.some(
      ({ tableId, fieldId }) => !hasFormulaSource(tables, tableId, fieldId),
    )
  )
    issues.push({ code: 'unknownSource', field: 'formulaFields' });
  if (!input.instructions)
    issues.push({ code: 'emptyInstructions', field: 'flow-steps' });
  for (const [index, { source, target }] of auditMappingBindings(
    input,
    tables,
  ).entries()) {
    if (!source)
      issues.push({ code: 'unknownSource', field: 'source' + index });
    const m = input.mapping[index];
    if (
      !target ||
      (m.sourceBinding &&
        m.binding &&
        source &&
        !compatibleMapping(source, target))
    )
      issues.push({ code: 'unknownTarget', field: 'table' + index });
    const key = JSON.stringify([
      target?.table ?? m.table,
      target?.field ?? m.field,
    ]);
    if (used.has(key))
      issues.push({ code: 'duplicateTarget', field: 'field' + index });
    used.add(key);
  }
  if (input.goals.includes('O6') && !transferVerified)
    issues.push({ code: 'missingRecipient', field: 'flow-steps' });
  if (input.goals.includes('O2'))
    issues.push({ code: 'needsReview', field: 'table0' });
  return issues;
}
