import { z } from 'zod';

export const conflictPageSize = 10;

// The same transitions drive the editor and server. Currency, units and
// relationship mappings need their own semantics, never a string cast.
const numbers = ['Ganzzahl', 'Dezimalzahl', 'Zahl'] as const;
const dates = ['Datum', 'Datum und Uhrzeit'] as const;
const choices = ['Auswahlliste', 'Mehrfachauswahl'] as const;
const booleans = ['Ja/Nein', 'Ja / Nein'] as const;
export const businessMigrationTypes = [
  'Text',
  ...numbers,
  ...dates,
  ...choices,
  ...booleans,
] as const;
export type BusinessMigrationType = (typeof businessMigrationTypes)[number];

export function businessBooleanType(type: string) {
  return booleans.some((item) => item === type);
}
export function businessSelectionType(
  type: unknown,
): type is (typeof choices)[number] {
  return type === 'Auswahlliste' || type === 'Mehrfachauswahl';
}
export function validTextSelectionLabels(labels: readonly string[]) {
  return (
    labels.length > 0 &&
    labels.length <= 120 &&
    labels.join(', ').length <= 1000 &&
    labels.every(
      (label) =>
        label.trim() === label &&
        label.length > 0 &&
        label.length <= 500 &&
        !/[,\p{Cc}]/u.test(label),
    ) &&
    new Set(labels.map((label) => label.toLowerCase())).size === labels.length
  );
}

export function businessCalendarTarget(type: string) {
  if (type === 'Datum') return 'Datum und Uhrzeit';
  if (type === 'Datum und Uhrzeit') return 'Datum';
}

export function isBusinessCalendarTime(time: string) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(time);
}

export function businessTextRepairType(type: string) {
  if (type === 'Ja/Nein') return 'boolean';
  if (type === 'Datum') return 'date';
  if (type === 'Datum und Uhrzeit') return 'dateTime';
  if (numbers.some((item) => item === type)) return 'number';
}

export const businessDecimalPattern = /^-?\d{1,36}(?:[.,]\d{1,12})?$/u;

export function validBusinessTextRepair(type: string, value: unknown) {
  const format = businessTextRepairType(type);
  if (format === 'boolean') return typeof value === 'boolean';
  if (typeof value !== 'string' || value.length > 500) return false;
  switch (format) {
    case 'date':
      return z.iso.date().safeParse(value).success;
    case 'dateTime':
      return z.iso.datetime({ local: true, offset: true }).safeParse(value)
        .success;
    case 'number':
      return (
        businessDecimalPattern.test(value) &&
        (type !== 'Ganzzahl' || !/[.,]/u.test(value))
      );
    default:
      return false;
  }
}

export function businessTypeTargets(
  type: string,
  measured = false,
): readonly BusinessMigrationType[] {
  if (type === 'Text') return [...numbers, ...dates, 'Ja/Nein'];
  if (numbers.some((item) => item === type))
    return [
      ...numbers.filter((item) => item !== type),
      ...(measured ? [] : (['Text'] as const)),
    ];
  if (type === 'Ja / Nein') return ['Ja/Nein', 'Text'];
  if (dates.some((item) => item === type) || businessBooleanType(type))
    return ['Text'];
  return choices.some((item) => item === type)
    ? choices.filter((item) => item !== type)
    : [];
}

export function canMigrateBusinessType(
  from: string,
  to: string,
  measured: boolean,
  restoring = false,
) {
  if (from === to) return false;
  // The legacy spelling is restored only from the previous confirmed type.
  if (restoring && from === 'Ja/Nein' && to === 'Ja / Nein') return true;
  const target = restoring && to === 'Ja / Nein' ? 'Ja/Nein' : to;
  return businessTypeTargets(from, measured).some((item) => item === target);
}
