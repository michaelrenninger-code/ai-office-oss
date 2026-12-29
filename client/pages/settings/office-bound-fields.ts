import type { Definition } from './office-draft.js';
import type { Table } from './use-office-profile.js';

// Project labels at read time. Never modify a saved version or resolve a stale
// reference by label, even if a different field now owns the old label.
export function boundFields(definition: Definition, tables: Table[]) {
  return definition.mapping.map((m) => {
    const result = { ...m };
    if (m.binding) {
      const ref = m.binding;
      const table = tables.find((t) => t.id === ref.table);
      const field = table?.fields.find(
        (f) =>
          f.id === ref.field &&
          f.type === ref.type &&
          f.read &&
          f.write &&
          !f.protected &&
          !f.archived,
      );
      result.table = table?.name ?? '';
      result.field = field?.name ?? '';
    }
    if (m.sourceBinding) {
      const ref = m.sourceBinding;
      const table = tables.find((t) => t.id === ref.table);
      const field = table?.fields.find(
        (f) =>
          f.id === ref.field && f.type === ref.type && f.read && !f.archived,
      );
      result.source = table && field ? table.name + '.' + field.name : '';
    }
    return result;
  });
}
