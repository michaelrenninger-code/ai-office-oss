import {
  bindingOption,
  mappingBindingState,
  mappingCatalog,
  type MappingOption as Option,
} from '../../../server/providers/crm/office-mapping-catalog.js';
import type { Definition } from './office-draft.js';
import type { TableChoice } from './office-flows.js';
import type { Table } from './use-office-profile.js';

export type MappingRow = Definition['mapping'][number];
export type MappingKey = 'source' | 'table' | 'field';
export type MappingChoice = Option;

// Profile names are mutable. Keep native form keys for legacy drafts and
// use canonical wire identities for developer proposals.
export function mappingOptions(
  tables: TableChoice[],
  custom: Table[],
  proof: boolean,
) {
  const { sources, targets, fields } = mappingCatalog(
    [
      ...tables,
      ...custom.map((table) => {
        const visible = table.fields.filter(
          (field) => field.read && !field.archived,
        );
        const writable = visible.filter(
          (field) => field.write && !field.protected,
        );
        return {
          id: 'profile:' + table.id,
          name: table.name,
          readable: visible,
          bindings: writable,
          read: visible.map(({ name }) => name),
          update: writable.map(({ name }) => name),
        };
      }),
    ],
    proof,
  );
  function selected(
    options: Option[],
    raw: string,
    ref?: MappingRow['binding'],
  ) {
    if (ref) {
      const option = bindingOption(options, ref);
      return option?.ref?.type === ref.type ? option : undefined;
    }
    const matches = options.filter((o) => o.value === raw);
    return matches.length === 1 ? matches[0] : undefined;
  }
  function table(row: MappingRow, tableId?: string) {
    if (row.binding)
      return targets.find((option) => option.tableId === row.binding?.table);
    // The form's interim table choice can distinguish equal display names
    // before picking a field supplies the persistent binding.
    return (
      targets.find(
        (option) => option.id === tableId && option.value === row.table,
      ) ?? selected(targets, row.table)
    );
  }
  function options(key: MappingKey, row: MappingRow, tableId?: string) {
    if (key === 'source') return sources;
    if (key === 'table') return targets;
    return fields.get(table(row, tableId)?.id ?? '') ?? [];
  }
  function choice(key: MappingKey, row: MappingRow, tableId?: string) {
    if (key === 'table') return table(row, tableId);
    return selected(
      options(key, row, tableId),
      row[key],
      key === 'source' ? row.sourceBinding : row.binding,
    );
  }
  function bindingState(
    key: 'source' | 'field',
    row: MappingRow,
    tableId?: string,
  ) {
    const ref = key === 'source' ? row.sourceBinding : row.binding;
    return ref
      ? mappingBindingState(options(key, row, tableId), key, ref)
      : undefined;
  }
  function identityChoice(key: MappingKey, row: MappingRow, tableId?: string) {
    if (key === 'table') return table(row, tableId);
    const ref = key === 'source' ? row.sourceBinding : row.binding;
    return ref
      ? bindingOption(options(key, row, tableId), ref)
      : choice(key, row, tableId);
  }
  function change(
    key: MappingKey,
    id: string,
    row: MappingRow,
    tableId?: string,
  ): Partial<MappingRow> | undefined {
    const option = options(key, row, tableId).find((o) => o.id === id);
    if (id && !option) return;
    const value = option?.value ?? '';
    if (key === 'source') return { source: value, sourceBinding: option?.ref };
    if (key === 'table') return { table: value, field: '', binding: undefined };
    return {
      table: table(row, tableId)?.value ?? '',
      field: value,
      binding: option?.ref,
    };
  }
  function reference(key: 'source' | 'field', id: string) {
    const list = key === 'source' ? sources : [...fields.values()].flat();
    return list.find((option) => option.reference === id);
  }
  return { options, choice, bindingState, identityChoice, change, reference };
}
