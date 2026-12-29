import { matchOfficeField, type FieldIntent } from './office-field-match.js';
type Column = {
  id: string;
  name: string;
  type: string;
  read: boolean;
  write: boolean;
  protected?: boolean;
  archived?: boolean;
  options?: {
    fieldEN?: string;
    currency?: string;
    relationTableId?: string;
    measure?: { original: string };
    visible?: string[];
    selection?: { items: readonly { label: string }[] };
  };
};
type Table = { id: string; fields: readonly Column[] };
const fold = (name: string) =>
  name.trim().normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
const mobile = new Set([
  'mobilnummer',
  'handy',
  'mobiltelefon',
  'handynummer',
  'mobile',
  'mobile phone',
  'mobile number',
  '手机号',
  '手机号码',
]);
function intent(table: Table, column: Column): FieldIntent {
  const name = fold(column.name);
  return {
    object: table.id,
    name: column.name,
    purpose: mobile.has(name) ? 'contact.mobile' : name,
    type: column.type,
    unit:
      column.options?.measure?.original ||
      column.options?.currency ||
      undefined,
    target: column.options?.relationTableId,
    multiple: column.type === 'Mehrfachauswahl',
    validity: JSON.stringify([
      column.options?.visible?.slice().sort() ?? ['Leitung', 'Vertrieb'],
      column.options?.selection?.items.map((i) => i.label) ?? [],
    ]),
    writer: column.write ? 'editor' : 'reader',
  };
}
// Only pass the caller's permitted table. Similarity must never select a target.
export function compareFieldNames(
  table: Table | undefined,
  fields: readonly Column[],
  aliases: Record<string, string> = {},
) {
  if (!table) return [];
  const existing = table.fields
    .filter((f) => !f.archived && f.read && !f.protected)
    .map((f) => ({
      ...intent(table, f),
      id: f.id,
      aliases: [aliases[f.id], f.options?.fieldEN ?? ''].filter(Boolean),
    }));
  return fields.flatMap((f) => {
    const wanted = intent(table, f);
    const related = matchOfficeField(wanted, existing);
    const matches = existing
      .filter((c) => related.ids.includes(c.id))
      .map((c) => {
        const compatible =
          matchOfficeField({ ...wanted, name: c.name }, [c]).kind === 'reuse';
        return { id: c.id, name: c.name, compatible };
      });
    return matches.length ? [{ id: f.id, name: f.name.trim(), matches }] : [];
  });
}
