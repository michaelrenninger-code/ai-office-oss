import type { OfficeTable } from './office-audit.js';

export type MappingBinding = { table: string; field: string; type: string };

export type MappingOption = {
  id: string;
  value: string;
  reference?: string;
  tableName?: string;
  ref?: MappingBinding;
  tableId?: string;
};

export function bindingOption(options: MappingOption[], ref: MappingBinding) {
  const id = 'profile:' + ref.table + ':' + ref.field;
  const matches = options.filter((option) => option.reference === id);
  return matches.length === 1 ? matches[0] : undefined;
}

// A type change requires an explicit new binding, but the permitted current
// label explains which field still owns the saved identity.
export type BindingState =
  | { status: 'current' | 'typeChanged'; label: string }
  | { status: 'unavailable'; label?: never };

export function mappingBindingState(
  options: MappingOption[],
  side: 'source' | 'field',
  ref: MappingBinding,
): BindingState {
  const option = bindingOption(options, ref);
  if (!option?.ref) return { status: 'unavailable' };
  return {
    status: option.ref.type === ref.type ? 'current' : 'typeChanged',
    label:
      side === 'source' ? option.value : `${option.tableName}.${option.value}`,
  };
}

export const mappingReference =
  /^(?:profile:[0-9a-f-]{36}:[0-9a-f-]{36}|crm:[A-Za-z0-9_]+:[A-Za-z0-9_]+)$/u;

export function mappingCatalog(tables: OfficeTable[], proof = false) {
  const sources: MappingOption[] = [];
  const targets: MappingOption[] = [];
  const fields = new Map<string, MappingOption[]>();
  if (proof) {
    const value = 'Musterbeleg A-9.Wunschposition 02';
    sources.push({ id: value, value });
  }
  for (const table of tables) {
    const tableId = table.id ?? 'crm:' + table.name;
    if (tableId.startsWith('proof:')) continue;
    const profileId = tableId.startsWith('profile:')
      ? tableId.slice(8)
      : undefined;
    function options(side: 'read' | 'update'): MappingOption[] {
      const bound = side === 'read' ? table.readable : table.bindings;
      const option = (
        name: string,
        field?: { id: string; type: string },
      ): MappingOption => {
        const value = side === 'read' ? table.name + '.' + name : name;
        const reference = tableId + ':' + (field?.id ?? name);
        return {
          id: profileId ? reference : value,
          value,
          reference,
          tableName: table.name,
          ref:
            profileId && field
              ? { table: profileId, field: field.id, type: field.type }
              : undefined,
        };
      };
      return profileId
        ? (bound ?? [])
            .filter(({ name }) => table[side].includes(name))
            .map((field) => option(field.name, field))
        : table[side].map((name) => option(name));
    }
    sources.push(...options('read'));
    const writable = options('update');
    if (!writable.length) continue;
    const id = profileId ? tableId : table.name;
    targets.push({ id, value: table.name, tableId: profileId });
    fields.set(id, writable);
  }
  return { sources, targets, fields };
}
