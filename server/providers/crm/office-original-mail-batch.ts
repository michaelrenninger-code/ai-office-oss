import { evidenceLines } from './office-original-mail-evidence.js';

const documentLabel =
  /^(?:Prüfzeugnis|Pruefzeugnis|Inspection certificate)\s*[:：]/iu;
const identityFields = [
  ['id', documentLabel],
  ['orderId', /^(?:Bestellnummer|Order number)\s*[:：]/iu],
  ['version', /^(?:Fassung|Version)\s*[:：]/iu],
  [
    'deliveryNumber',
    /^(?:(?:Lieferschein(?:[ -]?(?:nummer|Nr\.?))?|Delivery note(?:[ \t]+(?:number|no\.?))?)\s*[:：]|Delivery note[ \t]+#[ \t]*[:：]?)/iu,
  ],
] as const;
const tableTitle = /^(?:Positionen|Positions)\s*[:：]\s*$/iu;
const tableColumns =
  /^(?:Pos\.?|Position(?:[ -]?Nr\.?| No\.?)?)[ \t]+(?:Artikel(?:[ -]?(?:nummer|Nr\.?))?|Article(?: number)?|Item(?: No\.?)?)[ \t]+(?:Charge(?:n(?:[ -]?(?:nummer|Nr\.?)))?|Batch(?: number)?|Lot(?: number)?)$/iu;
const pageCount =
  /^(Seite|Page|Abschnitt|Section)[ \t]+([1-9]\d?)[ \t]*(?:von|of|\/)[ \t]*([1-9]\d?)$/iu;
const key = /^[a-z\d][a-z\d._/-]{0,127}$/iu;
const row =
  /^(\d{1,9})[ \t]+([a-z\d][a-z\d._/-]{0,127})[ \t]+([a-z\d][a-z\d._/-]{0,127})$/iu;
const maxRows = 500;

type DocumentIdentity = Partial<
  Record<(typeof identityFields)[number][0], string>
>;

export function declaresMailCertificate(text: string) {
  return evidenceLines(text).some(
    (line) => documentLabel.test(line) || tableColumns.test(line),
  );
}

export function batchMailDocument(
  pages: readonly string[],
  companyId: string,
  attachmentId: string,
  format: 'pdf' | 'docx',
) {
  if (!attachmentId || attachmentId.length > 200) return;
  const identity: DocumentIdentity = {};
  const rows = [];
  for (const [pageIndex, page] of pages.entries()) {
    const pageNumber = pageIndex + 1;
    const lines = page
      .replace(/\r\n?/gu, '\n')
      .split('\n')
      .flatMap((raw, index) => {
        const text = raw.trim();
        return text ? [{ text, lineNumber: index + 1 }] : [];
      });
    if (!lines.length) return;
    let inRows = false;
    for (const [index, { text, lineNumber }] of lines.entries()) {
      const pageMarker = pageCount.exec(text);
      if (pageMarker) {
        const pdfMarker = /^(?:Seite|Page)$/iu.test(pageMarker[1]);
        if (
          (format === 'pdf') !== pdfMarker ||
          Number(pageMarker[2]) !== pageNumber ||
          Number(pageMarker[3]) !== pages.length ||
          (inRows && index !== lines.length - 1)
        )
          return;
        continue;
      }
      if (!inRows && (tableTitle.test(text) || tableColumns.test(text)))
        continue;
      const entry = identityFields.find(([, label]) => label.test(text));
      if (entry) {
        const [field, label] = entry;
        const value = text.replace(label, '').trim();
        // A later heading may repeat the same identity. Never splice rows
        // from a second delivery, order, document or edition into the file.
        // A delivery number first seen after data cannot identify earlier rows.
        if (
          inRows ||
          (field === 'deliveryNumber' &&
            rows.length > 0 &&
            identity.deliveryNumber === undefined) ||
          !key.test(value) ||
          (identity[field] !== undefined && identity[field] !== value)
        )
          return;
        identity[field] = value;
        continue;
      }
      const values = row.exec(text);
      const position = values ? Number(values[1]) : 0;
      const reference = `${attachmentId}#p${pageNumber}l${lineNumber}`;
      if (
        !identity.id ||
        !identity.orderId ||
        !identity.version ||
        !values ||
        position === 0 ||
        reference.length > 200 ||
        rows.length === maxRows
      )
        return;
      inRows = true;
      rows.push({
        position,
        article: values[2],
        batch: values[3],
        location: `${format === 'pdf' ? 'Seite' : 'Abschnitt'} ${pageNumber}, Zeile ${lineNumber}`,
        reference,
      });
    }
  }
  const { id, orderId, version, deliveryNumber } = identity;
  if (!id || !orderId || !version || !rows.length) return;
  return {
    companyId,
    orderId,
    documents: [
      {
        id,
        version,
        ...(deliveryNumber !== undefined && { deliveryNumber }),
        reference: attachmentId,
        rows,
      },
    ],
  };
}
