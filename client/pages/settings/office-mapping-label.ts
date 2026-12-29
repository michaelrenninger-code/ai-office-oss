import { fieldLabelKey, type useCrmText } from '../../components/crm/api.js';
import type { TableChoice } from './office-flows.js';

// Keep the technical reference visible for disambiguation. Never use a
// display label for a select value, a stored binding or a permission check.
export function mappingLabel(
  tables: TableChoice[],
  text: ReturnType<typeof useCrmText>['text'],
  key: 'source' | 'table' | 'field',
  value: string,
  target: string,
  reference = value,
) {
  if (!value || key === 'table') return reference;
  const [name, field] = key === 'source' ? value.split('.') : [target, value];
  const table = tables.find((t) => t.name === name);
  if (
    !table?.entity ||
    !field ||
    !table.read.includes(field) ||
    (key === 'field' && !table.update.includes(field))
  )
    return reference;
  const label = fieldLabelKey(table.entity, field, text, '');
  return label ? text(label) + ' · ' + reference : reference;
}

// A read-only table inspector must use read grants even for fields that
// cannot be selected as write targets.
export function readableFieldLabel(
  table: TableChoice,
  field: string,
  text: ReturnType<typeof useCrmText>['text'],
) {
  if (!table.entity || !table.read.includes(field)) return field;
  const key = fieldLabelKey(table.entity, field, text, '');
  return key ? text(key) + ' · ' + field : field;
}
