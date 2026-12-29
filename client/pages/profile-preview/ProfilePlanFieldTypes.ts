export const types = [
  'Text',
  'Datum',
  'Zahl',
  'Dezimalzahl',
  'Ja/Nein',
  'Datum und Uhrzeit',
  'Ganzzahl',
  'E-Mail',
  'Betrag',
] as const;
export const advanced = [
  'Währung',
  'Beziehung',
  'Auswahlliste',
  'Mehrfachauswahl',
] as const;
type FieldType = (typeof types)[number] | (typeof advanced)[number];
const fieldTypes: ReadonlySet<string> = new Set([...types, ...advanced]);

export function isPlanFieldType(value: string): value is FieldType {
  return fieldTypes.has(value);
}
