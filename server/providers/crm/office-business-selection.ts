import { createHash } from 'node:crypto';
import type {
  BusinessField,
  BusinessValue,
} from './office-business-records.js';

type Options = NonNullable<BusinessField['options']>;
type Selection = NonNullable<Options['selection']>;

function optionId(field: string, label: string, creation?: number) {
  const hash = createHash('sha256')
    .update(
      JSON.stringify([
        'office-business-selection',
        field,
        label,
        ...(creation === undefined ? [] : [creation]),
      ]),
    )
    .digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '8' + hash.slice(13, 16),
    '8' + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join('-');
}

function labels(raw: string) {
  return raw.split(',').map((part) => part.trim());
}

function mapValue(
  raw: string,
  choices: ReadonlyMap<string, string>,
  multiple: boolean,
) {
  const selected = (multiple ? labels(raw) : [raw.trim()]).map((label) =>
    choices.get(label),
  );
  if (selected.some((id) => !id) || new Set(selected).size !== selected.length)
    return;
  return selected as string[];
}

export function planLegacySelection(field: BusinessField, creation?: number) {
  const { options } = field;
  if (
    !options ||
    options.selection ||
    (field.type !== 'Auswahlliste' && field.type !== 'Mehrfachauswahl')
  )
    return;
  const choices = labels(options.choices);
  if (
    choices.length > 120 ||
    choices.some(
      (item) => !item || item.length > 500 || /\p{Cc}/u.test(item),
    ) ||
    new Set(choices.map((item) => item.toLowerCase())).size !== choices.length
  )
    return;
  const items = choices.map((label) => ({
    id: optionId(field.id, label, creation),
    label,
  }));
  const ids = new Map(items.map(({ id, label }) => [label, id]));
  const multiple = field.type === 'Mehrfachauswahl';
  const initialIds = options.initial.trim()
    ? mapValue(options.initial, ids, multiple)
    : [];
  const recordIds = options.recordValue.trim()
    ? mapValue(options.recordValue, ids, multiple)
    : [];
  if (!initialIds || !recordIds) return;
  const binding: Selection = { version: 1, items, initialIds, recordIds };
  return {
    binding,
    convert(raw: string) {
      const selected = mapValue(raw, ids, multiple);
      return multiple ? selected : selected?.[0];
    },
  };
}

export function selectionSnapshot(options: Options) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        options.choices,
        options.initial,
        options.recordValue,
        options.selection,
      ]),
    )
    .digest('hex');
}

export function selectionTextRenderer(selection: Selection) {
  const labels = new Map(selection.items.map(({ id, label }) => [id, label]));
  return (value: BusinessValue) => {
    const keys = typeof value === 'string' ? [value] : value;
    if (!Array.isArray(keys) || keys.some((id) => !labels.has(id))) return;
    const text = keys.map((id) => labels.get(id)).join(', ');
    if (text.length <= 500) return text;
  };
}

export function exactSelectionParser(
  field: BusinessField,
  selection: Selection,
) {
  const keys = new Map(selection.items.map(({ id, label }) => [label, id]));
  const multiple = field.type === 'Mehrfachauswahl';
  return (value: BusinessValue) => {
    if (typeof value !== 'string') return;
    if (!multiple) return keys.get(value);
    if (!value) return field.options?.mandatory ? undefined : [];
    const labels = value.split(', ');
    const ids = labels.flatMap((label) => {
      const id = keys.get(label);
      return id ? [id] : [];
    });
    if (ids.length !== labels.length || new Set(ids).size !== ids.length)
      return;
    return ids;
  };
}
