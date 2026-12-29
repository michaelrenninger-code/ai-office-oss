import { z } from 'zod';
import { validDay } from './office-fall-time.js';
import type { VisibleFact } from './office-beleg-position-facts.js';
import { unitRatio, validUnitFraction } from './office-measure.js';

const id = z.string().trim().min(1).max(128);
const instant = z.number().int().min(0).max(253402300799999);
const timeZone = z
  .string()
  .max(100)
  .refine((value) => {
    if (!value || /^[+-]/u.test(value)) return false;
    try {
      new Intl.DateTimeFormat('sv-SE', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
const policyInput = z
  .strictObject({
    invoiceDays: z.number().int().min(0).max(366),
    deliveryToleranceDays: z.number().int().min(0).max(366),
    reportStartDay: z.number().int().min(1).max(28),
    reportEndDay: z.number().int().min(1).max(28),
    reportFreshMinutes: z.number().int().min(1).max(1440),
    timeZone,
  })
  .refine(
    ({ reportStartDay, reportEndDay }) => reportStartDay <= reportEndDay,
    { path: ['reportEndDay'] },
  );

export const commercialSelection = z.strictObject({
  orderId: id,
  at: instant.optional(),
  policy: policyInput,
  priceAt: instant.optional(),
  quoteIds: z.array(id).max(30).optional(),
  confirmedConditions: z.array(id).max(30).optional(),
});

export const commercialOffer = z
  .strictObject({
    orderId: id,
    currency: z.string().regex(/^[A-Z]{3}$/u),
    price: z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/u),
    basis: z.number().int().positive().max(1_000_000),
    unit: id,
    priceBasis: z.enum(['net', 'gross']),
    conditions: z
      .array(
        z.strictObject({ id, description: z.string().trim().min(1).max(512) }),
      )
      .max(30),
  })
  .refine(
    ({ conditions, price }) =>
      Number(price) > 0 &&
      new Set(conditions.map(({ id }) => id)).size === conditions.length,
  );

export type CommercialOffer = z.infer<typeof commercialOffer>;
export type CommercialSelection = z.infer<typeof commercialSelection>;
type Policy = z.infer<typeof policyInput>;
type Line = {
  lineId: string;
  quantity: number;
  unit: string;
  confirmedDate: string | null;
  cancellation?: { full: boolean; quantity?: number; at?: number };
};
type Facts = { facts: VisibleFact[]; blocked: ReadonlySet<string> };
export type CommercialReport = {
  orderId: string;
  period: string;
  generatedAt: number;
};
type Quote = CommercialOffer & {
  documentId: string;
  version: string;
  location: string;
  validFrom: number;
  validUntil?: number;
};

const quantityScale = 1_000_000;
// Keep the nine-place numeric result contract. Intermediate quantities are
// expressed in the dimension's canonical unit, before display in the line unit.
const reviewScale = 1_000_000_000n;
const scaleExtension = reviewScale / BigInt(quantityScale);
const maxQuantity = BigInt(Number.MAX_SAFE_INTEGER) * scaleExtension;
const dayMs = 86_400_000;

function localDay(at: number, zone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: zone,
  }).format(at);
}

function shift(day: string, count: number) {
  return new Date(Date.parse(day) + count * dayMs).toISOString().slice(0, 10);
}

function scaledQuantity(quantity: number, unit: string, original?: string) {
  const scaled = Math.round(quantity * quantityScale);
  if (
    !Number.isSafeInteger(scaled) ||
    scaled / quantityScale !== quantity ||
    quantity < 0
  )
    return;
  const exact = BigInt(scaled);
  if (!validUnitFraction(unit, exact, BigInt(quantityScale))) return;
  if (original !== undefined) {
    const [whole, fraction = ''] = original.split('.');
    const digits = fraction.replace(/0+$/u, '');
    if (
      !/^\d+(?:\.\d+)?$/u.test(original) ||
      digits.length > 6 ||
      BigInt(whole + digits.padEnd(6, '0')) !== exact
    )
      return;
  }
  return exact * scaleExtension;
}

function commercialRatio(source: string, target: string) {
  // An existing custom unit is meaningful within the same unit only.
  return (
    unitRatio(source, target) ??
    (source === target ? { numerator: 1n, denominator: 1n } : undefined)
  );
}

function quantityValue(canonical: bigint, lineFactor: bigint) {
  if (canonical % lineFactor !== 0n) return null;
  const scaled = canonical / lineFactor;
  if (scaled > maxQuantity) return null;
  const digits = scaled.toString().padStart(10, '0');
  const decimal = digits.slice(0, -9) + '.' + digits.slice(-9);
  const value = Number(decimal);
  // Keep the existing numeric API and withhold values that would silently
  // lose a digit when serialized. Small numbers need exponent expansion.
  const serialized = value < 0.000001 ? value.toFixed(9) : value.toString();
  const [whole, fraction = ''] = serialized.split('.');
  return BigInt(whole + fraction.padEnd(9, '0')) === scaled ? value : null;
}

function summarize(
  line: Line,
  input: Facts,
  today: string,
  lineFactor: bigint,
) {
  if (input.blocked.has(line.lineId)) return;
  let quantity = 0n;
  const entries = [];
  for (const fact of input.facts) {
    if (fact.lineId !== line.lineId) continue;
    const fields = fact.source?.fields;
    if (!fields?.day) return;
    const { quantity: quantityCell, unit: unitCell, day: dateCell } = fields;
    if (dateCell.raw > today) continue;
    const scaled = scaledQuantity(fact.quantity, fact.unit, quantityCell.raw);
    if (scaled === undefined) return;
    const ratio = commercialRatio(fact.unit, line.unit);
    if (!ratio) return;
    quantity += scaled * ratio.numerator;
    entries.push({
      documentId: fact.documentId,
      version: fact.version,
      messageId: fact.messageId,
      location: fact.location,
      dateCell,
      day: dateCell.raw,
      quantity: fact.quantity,
      unit: fact.unit,
      quantityCell,
      unitCell,
    });
  }
  return { quantity, value: quantityValue(quantity, lineFactor), entries };
}

function position(
  line: Line,
  deliveries: Facts,
  invoices: Facts,
  at: number,
  today: string,
  policy: Policy,
) {
  const lineFactor = unitRatio(line.unit, line.unit)?.numerator ?? 1n;
  const delivered = summarize(line, deliveries, today, lineFactor);
  const invoiced = summarize(line, invoices, today, lineFactor);
  const renderQuantity = (value: bigint) => quantityValue(value, lineFactor);
  const confirmedDay =
    line.confirmedDate && validDay(line.confirmedDate)
      ? line.confirmedDate
      : null;
  const invoiceDue = confirmedDay
    ? shift(confirmedDay, policy.invoiceDays)
    : null;
  const window = confirmedDay
    ? {
        from: shift(confirmedDay, -policy.deliveryToleranceDays),
        until: shift(confirmedDay, policy.deliveryToleranceDays),
      }
    : null;
  const orderQuantity = scaledQuantity(line.quantity, line.unit);
  const ordered =
    orderQuantity === undefined ? undefined : orderQuantity * lineFactor;
  const cancellation = line.cancellation;
  const hasCancellation =
    cancellation?.at === undefined
      ? cancellation?.full === true
      : instant.safeParse(cancellation.at).success && cancellation.at <= at;
  const cancellationQuantity = scaledQuantity(
    cancellation && hasCancellation ? (cancellation.quantity ?? 0) : 0,
    line.unit,
  );
  const cancelled =
    cancellation?.full &&
    hasCancellation &&
    ordered !== undefined &&
    delivered?.value != null
      ? nonNegative(ordered - delivered.quantity)
      : cancellationQuantity === undefined
        ? undefined
        : cancellationQuantity * lineFactor;
  const deliveryOpen =
    delivered?.value != null &&
    ordered !== undefined &&
    cancelled !== undefined &&
    cancelled <= ordered
      ? ordered - cancelled - delivered.quantity
      : null;
  // Preserve the contractual order unit. Show a residual in the finer
  // receipt unit only when every cited position agrees and conversion is exact.
  const receiptUnit = delivered?.entries[0]?.unit;
  const receiptRatio = receiptUnit && unitRatio(receiptUnit, line.unit);
  const preferred =
    deliveryOpen !== null &&
    receiptRatio &&
    receiptRatio.numerator < receiptRatio.denominator &&
    delivered?.entries.every((entry) => entry.unit === receiptUnit)
      ? quantityValue(nonNegative(deliveryOpen), receiptRatio.numerator)
      : null;
  const invoiceOpen =
    delivered?.value != null && invoiced?.value != null
      ? delivered.quantity - invoiced.quantity
      : null;
  const status =
    invoiceOpen === null
      ? 'unverified'
      : invoiceOpen < 0n
        ? 'excess'
        : invoiceOpen === 0n
          ? delivered?.quantity
            ? 'complete'
            : 'no-delivery'
          : !invoiceDue
            ? 'missing-confirmation'
            : today > invoiceDue
              ? 'overdue'
              : today === invoiceDue
                ? 'due'
                : 'open';
  const deliveryEntries = delivered?.entries.map((entry) => ({
    ...entry,
    timing: !window
      ? 'unknown'
      : entry.day < window.from
        ? 'early'
        : entry.day > window.until
          ? 'late'
          : 'within',
  }));
  return {
    lineId: line.lineId,
    unit: line.unit,
    ordered: line.quantity,
    confirmedDay,
    window,
    cancelled: Boolean(cancellation?.full && hasCancellation),
    cancelledQuantity:
      cancelled === undefined ||
      (cancellation?.full && delivered?.value == null && hasCancellation)
        ? null
        : renderQuantity(cancelled),
    delivery: {
      delivered: delivered?.value ?? null,
      ...(preferred !== null && receiptUnit
        ? { displayOpen: { value: preferred, unit: receiptUnit } }
        : {}),
      open:
        deliveryOpen === null
          ? null
          : renderQuantity(nonNegative(deliveryOpen)),
      excess:
        deliveryOpen === null
          ? null
          : renderQuantity(nonNegative(-deliveryOpen)),
      entries: deliveryEntries ?? [],
    },
    invoice: {
      dueDay: invoiceDue,
      // Preserve the open/due states consumed by existing integrations.
      // Compare local calendar days, including across daylight-saving changes.
      ...(invoiceDue &&
        (status === 'due' ||
          (status === 'open' && shift(invoiceDue, -2) <= today)) && {
          dueSoon: true as const,
        }),
      invoiced: invoiced?.value ?? null,
      // Contract balance includes undelivered units. Only delivered units
      // belong in the past-due balance below.
      orderRemainder:
        deliveryOpen === null || invoiceOpen === null || deliveryOpen < 0n
          ? null
          : renderQuantity(nonNegative(deliveryOpen + invoiceOpen)),
      open:
        invoiceOpen === null ? null : renderQuantity(nonNegative(invoiceOpen)),
      excess:
        invoiceOpen === null ? null : renderQuantity(nonNegative(-invoiceOpen)),
      status,
      entries:
        invoiced?.entries.map((entry) => ({
          ...entry,
          timing: !invoiceDue
            ? 'unknown'
            : entry.day > invoiceDue
              ? 'late'
              : 'within',
        })) ?? [],
    },
  };
}

function nonNegative(value: bigint) {
  return value >= 0n ? value : 0n;
}

function priceUnits(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

function comparePrice(first: Quote, second: Quote) {
  const ratio = commercialRatio(first.unit, second.unit);
  if (!ratio) throw new RangeError('dimension');
  const difference =
    priceUnits(first.price) * BigInt(second.basis) * ratio.denominator -
    priceUnits(second.price) * BigInt(first.basis) * ratio.numerator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

type PriceReference = Pick<CommercialOffer, 'currency' | 'unit' | 'priceBasis'>;
function compareOffers(
  quotes: Quote[],
  conditions: readonly string[],
  at: number,
  basis?: PriceReference,
) {
  const confirmed = new Set(conditions);
  const offers = quotes.map((quote) => ({
    ...quote,
    applies: quote.conditions.every(({ id: condition }) =>
      confirmed.has(condition),
    ),
  }));
  const applicable = offers.filter(({ applies }) => applies);
  const reference = basis ?? applicable[0];
  const comparable = applicable.every(
    (quote) =>
      quote.currency === reference.currency &&
      quote.priceBasis === reference.priceBasis &&
      commercialRatio(quote.unit, reference.unit) !== undefined,
  );
  const ranked = comparable ? [...applicable].sort(comparePrice) : [];
  const [best, next] = ranked;
  return {
    at,
    offers,
    selection:
      best && (!next || comparePrice(best, next) !== 0)
        ? best.documentId
        : null,
    status: !offers.length
      ? 'no-offer'
      : !applicable.length
        ? 'conditions-unconfirmed'
        : !comparable
          ? 'incomparable'
          : next && comparePrice(best, next) === 0
            ? 'tie'
            : 'compared',
  };
}

export function commercialReview(
  options: CommercialSelection,
  data: {
    lines: Line[];
    deliveries: Facts;
    invoices: Facts;
    reports: CommercialReport[];
    quotes?: Quote[];
    comparison?: PriceReference;
    now: number;
  },
) {
  const policy = options.policy;
  const at = options.at ?? data.now;
  const today = localDay(at, policy.timeZone);
  const lines = data.lines.map((line) =>
    position(line, data.deliveries, data.invoices, at, today, policy),
  );
  const monthStart = today.slice(0, 7) + '-01';
  const until = shift(monthStart, -1);
  const period = until.slice(0, 7);
  const from = period + '-01';
  const currentReport = data.reports
    .filter(
      (entry) =>
        entry?.orderId === options.orderId &&
        entry.period === period &&
        instant.safeParse(entry.generatedAt).success &&
        entry.generatedAt <= at,
    )
    .sort((a, b) => b.generatedAt - a.generatedAt)[0];
  const generatedAt = currentReport?.generatedAt ?? null;
  const day = Number(today.slice(-2));
  function actuals<Entry extends { day: string }>(entries: Entry[]) {
    return entries.filter((entry) => entry.day >= from && entry.day <= until);
  }
  return {
    orderId: options.orderId,
    at,
    policy,
    lines,
    report: {
      period,
      from,
      until,
      inWindow: day >= policy.reportStartDay && day <= policy.reportEndDay,
      generatedAt,
      freshness:
        generatedAt === null
          ? 'unknown'
          : at - generatedAt <= policy.reportFreshMinutes * 60_000
            ? 'fresh'
            : 'stale',
      lines: lines.flatMap((line) => {
        const invoices = actuals(line.invoice.entries);
        const deliveries = actuals(line.delivery.entries);
        const confirmedInPeriod = Boolean(
          line.confirmedDay &&
          line.confirmedDay >= from &&
          line.confirmedDay <= until,
        );
        return confirmedInPeriod || invoices.length || deliveries.length
          ? [
              {
                lineId: line.lineId,
                confirmedInPeriod,
                deliveries,
                invoices,
                complete:
                  line.invoice.invoiced !== null &&
                  line.delivery.delivered !== null,
              },
            ]
          : [];
      }),
    },
    ...(data.quotes
      ? {
          prices: compareOffers(
            data.quotes,
            options.confirmedConditions ?? [],
            options.priceAt ?? at,
            data.comparison,
          ),
        }
      : {}),
  };
}
