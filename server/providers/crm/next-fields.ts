// Stable source identifiers and canonical CRM fields are never shadowed in the working version.
export function editableNextField(
  sheet: string,
  header: string,
  index: number,
) {
  if (
    !header ||
    /↗|ƒ|(?:^|[- /])ID(?:s)?(?:$|[ (./])|^Quelle!Zeile|^Master-Zeile|^Zeile|^Datei|^Drive-Link|^Gmail-|^RFC |^Originalname|^Originaltext|^Originalwert/i.test(
      header,
    )
  )
    return false;
  if (
    /^(Firma|Firma A|Firma B|AP|Ansprechpartner|Firmen-Domain|Geschäftliche E-Mail)$/.test(
      header,
    )
  )
    return false;
  if (sheet === 'FIRMEN' && [0, 1, 2, 4, 5].includes(index)) return false;
  if (sheet === 'KONTAKTE' && [0, 1, 2, 3, 4, 7, 30].includes(index))
    return false;
  if (sheet === 'AUFGABEN' && [4, 6, 7, 9, 11].includes(index)) return false;
  if (sheet === 'CHANCEN' && [3, 7, 11].includes(index)) return false;
  if (sheet === 'ANGEBOTE' && index < 4) return false;
  if (
    sheet === 'MAILJOURNAL 2027' &&
    [6, 8, 14, 15, 16, 17, 18, 20, 21, 22, 23].includes(index)
  )
    return false;
  if (sheet === 'KORRESPONDENZ' && index <= 10) return false;
  if (
    sheet === 'VERSANDTRACKING 2027' &&
    /freigabe|gesperrt|sperre|versanddatum|versandt|smtp|rücklauf/i.test(header)
  )
    return false;
  return true;
}
export function nextFieldType(header: string, value: unknown) {
  if (
    /^(Preis netto|je Stückzahl|Menge min|Menge max|Netto|Stückzahl|Werkzeugkosten)$/i.test(
      header,
    ) ||
    typeof value === 'number'
  )
    return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value))
    return 'date';
  return 'text';
}
export type WorkingCopy = {
  revision: number;
  changes: Record<string, string>;
  note: string;
  changedAt: string;
};
