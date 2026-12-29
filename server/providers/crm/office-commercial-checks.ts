import { originalWindow } from './office-original-limits.js';
import { distinctEvidence } from './office-evidence-identity.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  commercialReview,
  commercialSelection,
  commercialOffer,
  type CommercialOffer,
} from './office-commercial-review.js';
import {
  resolvePositionFacts,
  type PositionFact,
} from './office-beleg-position-facts.js';
import { validDay } from './office-fall-time.js';

const key = z.string().trim().min(1).max(128);
const instant = z.iso
  .datetime({ offset: true })
  .transform((s) => Date.parse(s))
  .refine(Number.isSafeInteger);
const order = z.strictObject({
  orderId: key,
  at: instant,
  policy: commercialSelection.shape.policy,
  lines: z
    .array(
      z.strictObject({
        lineId: key,
        unit: key,
        quantity: z.number().positive(),
        confirmedDate: z.string().refine(validDay).nullable(),
        cancellation: z
          .strictObject({
            ref: key,
            quantity: z.number().positive(),
            at: instant,
          })
          .optional(),
      }),
    )
    .min(1)
    .max(80),
  documents: z
    .array(
      z.strictObject({
        id: key,
        version: key,
        kind: z.enum(['Lieferung', 'Rechnung', 'Avis']),
        received: instant,
        original: z.string().min(1).max(4000),
      }),
    )
    .min(1)
    .max(80),
});
const originalOrder = order.extend({
  documents: z.array(order.shape.documents.element).min(1).max(originalWindow),
});
type CalloffDocument = z.output<typeof order>['documents'][number];

const quote = z.strictObject({
  orderId: key,
  at: instant,
  conditions: z.array(key).max(30),
  offers: z
    .array(
      z.strictObject({
        id: key,
        version: key,
        from: instant,
        until: instant.optional(),
        offer: commercialOffer,
      }),
    )
    .min(1)
    .max(30),
});
const empty = () => ({ facts: [], blocked: new Set<string>() });

// Private O1 review of supplied excerpts. No URL, file path, mailbox or
// evidence identifier is dereferenced. A row is position, quantity, unit, day.
export async function calloffCheck(input: unknown, fromOriginal = false) {
  const data = (fromOriginal ? originalOrder : order).safeParse(input).data;
  if (!data) return;
  const { orderId, lines, at, policy } = data;
  const byLine = new Map(lines.map((line) => [line.lineId, line]));
  if (byLine.size !== lines.length) return;
  const documents = distinctEvidence(data.documents, (doc) =>
    JSON.stringify([doc.id, doc.version]),
  );
  if (!documents) return;
  const eligible = documents.filter(
    (doc): doc is CalloffDocument & { kind: PositionFact['kind'] } =>
      doc.received <= at && doc.kind !== 'Avis',
  );
  if (new Set(eligible.map((doc) => doc.id)).size !== eligible.length) return;
  const cutoffDay = new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: policy.timeZone,
  }).format(at);
  const facts: PositionFact[] = [];
  const evidenceByLine = new Map<string, Set<string>>();
  const originals: Array<Parameters<typeof resolvePositionFacts>[2][number]> =
    [];
  for (const doc of eligible) {
    const digest = createHash('sha256').update(doc.original).digest('hex');
    originals.push({
      id: doc.id,
      version: doc.version,
      orderId,
      digest,
      messageId: doc.id,
      mime: 'text/plain',
      base64: Buffer.from(doc.original).toString('base64'),
    });
    for (const [index, row] of doc.original
      .trimEnd()
      .split(/\r?\n/u)
      .entries()) {
      const cells = row.trim().split(/[ \t]+/u);
      const [lineId, amount, unit, day] = cells;
      const line = byLine.get(lineId);
      if (!line || cells.length !== 4) return;
      if (validDay(day) && day > cutoffDay) continue;
      const evidence = evidenceByLine.get(lineId) ?? new Set<string>();
      evidence.add(doc.id);
      evidenceByLine.set(lineId, evidence);
      const cell = (column: number) => ({
        page: 1,
        line: index + 1,
        column,
        raw: cells[column - 1],
      });
      facts.push({
        lineId,
        kind: doc.kind,
        documentId: doc.id,
        unit,
        quantity: Number(amount),
        version: doc.version,
        location: String(index + 1),
        source: {
          orderId,
          digest,
          positionId: lineId,
          fields: { quantity: cell(2), unit: cell(3), day: cell(4) },
        },
      });
    }
  }
  const resolve = async (kind: PositionFact['kind']) => {
    const resolved = await resolvePositionFacts(
      facts,
      lines.map((l) => ({ lineId: l.lineId, orderId })),
      originals,
      [kind],
      async (file) => Buffer.from(file.base64, 'base64').toString('utf8'),
      kind,
    );
    // Manual excerpts require the order unit. On a verified original the
    // commercial evaluator can reconcile exact, compatible source units.
    if (!fromOriginal)
      for (const item of resolved.facts)
        if (item.unit !== byLine.get(item.lineId)?.unit)
          resolved.blocked.add(item.lineId);
    return resolved;
  };
  const review = commercialReview(
    { orderId, at, policy },
    {
      now: at,
      lines: lines.map((l) => ({
        ...l,
        cancellation: l.cancellation && { ...l.cancellation, full: false },
      })),
      deliveries: await resolve('Lieferung'),
      invoices: await resolve('Rechnung'),
      reports: [],
    },
  );
  const positions = review.lines.map(
    ({ lineId, unit, delivery, invoice, cancelledQuantity }) => ({
      lineId,
      unit,
      ordered: byLine.get(lineId)!.quantity,
      cancellationRef: cancelledQuantity
        ? byLine.get(lineId)?.cancellation?.ref
        : undefined,
      documentIds: [...(evidenceByLine.get(lineId) ?? [])],
      received: delivery.delivered,
      open: delivery.open,
      excess: delivery.excess,
      cancelled: cancelledQuantity,
      unbilled: invoice.open,
      orderRemainder: invoice.orderRemainder,
      overbilled: invoice.excess,
      invoiceStatus: invoice.status,
      invoiceDueDay: invoice.dueDay,
      ...(invoice.dueSoon && { invoiceDueSoon: true }),
    }),
  );
  const branch = positions.some((p) => p.open === null || p.unbilled === null)
    ? 'clarification'
    : positions.some((p) => p.excess || p.overbilled)
      ? 'excess'
      : positions.some((p) => p.open || p.unbilled)
        ? 'open'
        : 'complete';
  const references = new Set([
    orderId,
    ...review.lines.flatMap((l) =>
      l.delivery.open === null || l.invoice.open === null
        ? [...(evidenceByLine.get(l.lineId) ?? [])]
        : [...l.delivery.entries, ...l.invoice.entries].map(
            (e) => e.documentId,
          ),
    ),
    ...lines.flatMap((l) =>
      l.cancellation && l.cancellation.at <= at ? [l.cancellation.ref] : [],
    ),
  ]);
  const text = positions
    .map((p) =>
      p.open === null || p.unbilled === null
        ? p.lineId + ' · Beleg oder Einheit klären'
        : p.lineId +
          ' · ' +
          p.received +
          ' ' +
          p.unit +
          ' eingegangen, ' +
          p.open +
          ' ' +
          p.unit +
          ' offen, ' +
          p.unbilled +
          ' ' +
          p.unit +
          ' ohne Rechnung' +
          (p.unbilled
            ? invoiceTiming(p.invoiceStatus, p.invoiceDueDay, p.invoiceDueSoon)
            : '') +
          (p.excess ? ', Überlieferung ' + p.excess + ' ' + p.unit : '') +
          (p.overbilled
            ? ', zu viel berechnet ' + p.overbilled + ' ' + p.unit
            : ''),
    )
    .join('\n');
  return {
    branch,
    references: [...references],
    values: {
      positions,
      documents: documents.map(({ id, version, kind, received }) => ({
        id,
        version,
        kind,
        received: new Date(received).toISOString(),
        status:
          received > at
            ? 'after-cutoff'
            : kind === 'Avis'
              ? 'notice'
              : 'considered',
      })),
    },
    text,
  };
}
type CommercialResult = ReturnType<typeof commercialReview>;

function invoiceTiming(
  status: CommercialResult['lines'][number]['invoice']['status'],
  dueDay: string | null,
  dueSoon?: boolean,
) {
  switch (status) {
    case 'overdue':
      return ' (überfällig seit Ablauf des ' + dueDay + ')';
    case 'due':
      return ' (fällig am ' + dueDay + ')';
    case 'open':
      return dueSoon
        ? ' (bald fällig am ' + dueDay + ', heute noch nicht fällig)'
        : ' (noch nicht fällig, Fälligkeit ' + dueDay + ')';
    case 'missing-confirmation':
      return ' (Fälligkeit ohne bestätigtes Datum offen)';
    default:
      return '';
  }
}

function exactUnitPrice(price: string, basis: number) {
  const [whole, fraction = ''] = price.split('.');
  const micros = BigInt(whole + fraction.padEnd(6, '0'));
  const divisor = BigInt(basis);
  if (micros % divisor !== 0n) return null;
  const n = micros / divisor;
  return (
    (n / 1000000n).toString() +
    '.' +
    (n % 1000000n)
      .toString()
      .padStart(6, '0')
      .replace(/0{1,4}$/u, '')
      .padEnd(2, '0')
  );
}
const originalQuote = quote.extend({
  offers: z.array(quote.shape.offers.element).min(1).max(originalWindow),
  comparison: z
    .strictObject({
      currency: z.string().regex(/^[A-Z]{3}$/u),
      unit: key,
      priceBasis: z.enum(['net', 'gross']),
    })
    .optional(),
});
export function priceCheck(input: unknown, fromOriginal = false) {
  const data: z.output<typeof originalQuote> | undefined = fromOriginal
    ? originalQuote.safeParse(input).data
    : quote.safeParse(input).data;
  if (!data) return;
  const { orderId, at, conditions, offers } = data;
  if (
    offers.some(
      (o) =>
        o.offer.orderId !== orderId ||
        (o.until !== undefined && o.until <= o.from),
    )
  )
    return;
  const originals = distinctEvidence(offers, (o) =>
    JSON.stringify([o.id, o.version]),
  );
  if (!originals) return;
  const eligible = originals.filter(
    (o) => o.from <= at && (o.until === undefined || at < o.until),
  );
  if (new Set(eligible.map((o) => o.id)).size !== eligible.length) return;
  const quotes = eligible.map((o) => ({
    ...o.offer,
    documentId: o.id,
    version: o.version,
    location: o.id,
    validFrom: o.from,
    validUntil: o.until,
  }));
  const prices = commercialReview(
    {
      orderId,
      at,
      confirmedConditions: conditions,
      policy: {
        invoiceDays: 0,
        deliveryToleranceDays: 0,
        reportStartDay: 1,
        reportEndDay: 1,
        reportFreshMinutes: 60,
        timeZone: 'UTC',
      },
    },
    {
      now: at,
      lines: [],
      reports: [],
      deliveries: empty(),
      invoices: empty(),
      quotes,
      comparison: data.comparison,
    },
  ).prices!;
  const selected = quotes.find((o) => o.documentId === prices.selection);
  // Preserve the exact rational price; only the internal review sees it.
  const perUnit = selected
    ? exactUnitPrice(selected.price, selected.basis)
    : null;
  const basis = selected
    ? {
        price: selected.price,
        quantity: selected.basis,
        currency: selected.currency,
        unit: selected.unit,
        priceBasis: selected.priceBasis,
      }
    : null;
  return {
    branch: prices.status,
    references: [orderId, ...eligible.map((o) => o.id)],
    values: {
      internalSelection: prices.selection,
      perUnit,
      basis,
      customerDraft: null,
    },
    text: priceFinding(prices.status, selected, perUnit),
  };
}

type PriceStatus = NonNullable<CommercialResult['prices']>['status'];

function priceFinding(
  status: PriceStatus,
  selected: (CommercialOffer & { documentId: string }) | undefined,
  perUnit: string | null,
) {
  const blockReason: Record<PriceStatus, string> = {
    compared: 'Die fachliche Preisprüfung ist abgeschlossen.',
    'no-offer': 'Kein Angebot ist am gewählten Stichtag gültig.',
    'conditions-unconfirmed':
      'Für die gültigen Angebote fehlen bestätigte Bedingungen.',
    incomparable:
      'Die geltenden Angebote lassen sich mit der belegten Währung, Preisbasis oder Einheit nicht direkt vergleichen.',
    tie: 'Mehrere geltende Angebote liegen preislich gleichauf.',
  };
  const displayPrice = selected
    ? perUnit
      ? perUnit.replace('.', ',') +
        ' ' +
        selected.currency +
        '/' +
        selected.unit
      : selected.price.replace('.', ',') +
        ' ' +
        selected.currency +
        ' je ' +
        selected.basis +
        ' ' +
        selected.unit
    : '';
  const review = selected
    ? 'Angebot ' + selected.documentId + ' · ' + displayPrice + '.'
    : blockReason[status];
  return (
    'Interne Prüfung · ' + review + ' Welche Kundenkondition ist freigegeben?'
  );
}
