import { z } from 'zod';
import { CrmError } from './schema.js';
import { validDay } from './office-fall-time.js';
import { unitRatio } from './office-measure.js';
import {
  evidenceDecimal,
  evidenceLines,
  evidenceOrderLabel as orderLabel,
  labelledValue,
} from './office-original-mail-evidence.js';

const kindLabel = /^(?:Belegart|Document type)\s*:/iu;
const numberLabel = /^(?:Belegnummer|Document number)\s*:/iu;
const germanPositions = /^Positionen\s*:\s*$/iu;
const positionHeader = /^(?:Positionen|Positions)\s*:\s*$/iu;
const positionHeading = /^(?:Positionen|Positions)\s*(?::|$)/iu;
const positionEnd = /^(?:Ende Positionen|End positions)\s*$/iu;
const trailingPosition = /^[a-z\d][a-z\d._/-]*[ \t]+\d[\d.,]*(?:[ \t]|$)/iu;
const documentKey = /^[a-z\d][a-z\d._/-]{0,127}$/iu;
const documentKind = z.enum(['Lieferung', 'Rechnung', 'Avis']);
const kindValue = /^(?:Lieferung|Rechnung|Avis)$/u;
// Unsupported corrections must surface as unverified, even without a position block.
const kindIntent =
  /^(?:Lieferung|Rechnung|Avis|Gutschrift|Storno(?:rechnung)?|Sammelrechnung|Credit note|Credit memo|Consolidated invoice|Invoice cancellation)(?:$|[ \t(/-])/iu;
const receipt = z.iso.datetime({ offset: true });

type CalloffMailDocument = {
  status: 'ready';
  fields: {
    companyId: string;
    orderId: string;
    documents: {
      id: string;
      version: string;
      received: string;
      kind: z.infer<typeof documentKind>;
      original: string;
    }[];
  };
  identity?: string;
};
type IncompleteCalloff = { status: 'incomplete'; orderId?: string };

function positionAmount(value: string, german: boolean) {
  const amount = evidenceDecimal(value, german);
  if (!amount) return;
  return amount.fraction
    ? amount.integer + '.' + amount.fraction
    : amount.integer;
}

function declaresCalloff(lines: string[]) {
  return (
    lines.some(
      (line) =>
        kindLabel.test(line) &&
        kindIntent.test(line.replace(kindLabel, '').trim()),
    ) ||
    (lines.some((line) => orderLabel.test(line)) &&
      lines.some(
        (line) => positionHeading.test(line) || positionEnd.test(line),
      ))
  );
}

export function declaresMailCalloff(text: string) {
  return declaresCalloff(evidenceLines(text));
}

export function calloffMailDocument(
  text: string,
  companyId: string,
  doc: { id: string; version: string; received: string },
): CalloffMailDocument | IncompleteCalloff | undefined {
  const lines = evidenceLines(text).filter(Boolean);
  if (!declaresCalloff(lines)) return;

  const orderId = labelledValue(lines, orderLabel, documentKey);
  const incomplete = (): IncompleteCalloff => ({
    status: 'incomplete',
    orderId,
  });
  const header = lines.findIndex((line) => positionHeader.test(line));
  const end = lines.findIndex((line) => positionEnd.test(line));
  if (
    header < 2 ||
    lines.filter((line) => positionHeader.test(line)).length !== 1 ||
    (end >= 0 &&
      (end <= header ||
        lines.filter((line) => positionEnd.test(line)).length !== 1)) ||
    !receipt.safeParse(doc.received).success ||
    doc.id.length > 128
  )
    return incomplete();
  const kind = documentKind.safeParse(
    labelledValue(lines, kindLabel, kindValue),
  ).data;
  if (
    !orderId ||
    !kind ||
    !lines.slice(0, header).some((line) => orderLabel.test(line)) ||
    !lines.slice(0, header).some((line) => kindLabel.test(line))
  )
    return incomplete();
  const numberPresent = lines.some((line) => numberLabel.test(line));
  const documentNumber = labelledValue(lines, numberLabel, documentKey);
  if (
    numberPresent &&
    (!documentNumber ||
      !lines.slice(0, header).some((line) => numberLabel.test(line)))
  )
    return incomplete();
  const rows = lines.slice(header + 1, end === -1 ? undefined : end);
  if (
    !rows.length ||
    // No implicit allocation of a single invoice to multiple calloffs.
    (kind === 'Rechnung' && rows.length !== 1) ||
    rows.length > 80 ||
    (end >= 0 &&
      lines.slice(end + 1).some((line) => trailingPosition.test(line)))
  )
    return incomplete();
  const german = germanPositions.test(lines[header]);
  const seen = new Set<string>();
  const positions = [];
  for (const row of rows) {
    const cells = row.split(/[ \t]+/u);
    const [position, quantity, unit, day] = cells;
    if (cells.length !== 4 || !documentKey.test(position) || seen.has(position))
      return incomplete();
    const amount = positionAmount(quantity, german);
    if (!amount || !unitRatio(unit, unit) || !validDay(day))
      return incomplete();
    seen.add(position);
    positions.push([position, amount, unit, day].join(' '));
  }
  const original = positions.join('\n');
  if (original.length > 4_000) return incomplete();
  return {
    status: 'ready',
    fields: { companyId, orderId, documents: [{ ...doc, kind, original }] },
    identity:
      documentNumber &&
      JSON.stringify([companyId, orderId, kind, documentNumber]),
  };
}

// A claimed document number may identify copies but never authorizes
// silently picking a quantity when versions disagree.
export function assertCalloffOriginal(
  seen: Map<string, string>,
  document: CalloffMailDocument | undefined,
) {
  if (!document?.identity) return;
  const rows = document.fields.documents[0].original
    .split('\n')
    .sort()
    .join('\n');
  const prior = seen.get(document.identity);
  if (prior !== undefined && prior !== rows)
    throw new CrmError('conflict', 409);
  seen.set(document.identity, rows);
}
