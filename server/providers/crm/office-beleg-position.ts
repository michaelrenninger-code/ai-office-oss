import { createHash } from 'node:crypto';
import type { PositionLocation } from './office-beleg-position-facts.js';
import {
  supportedCurrency,
  type OrderProposal,
} from './office-beleg-extract.js';

type Original = { id: string; version: string; digest: string };
type Reference = Original & {
  kind: 'offer' | 'confirmation' | 'delivery' | 'invoice' | 'credit';
  positionId: string;
  credit?: { currency: string; minor: string };
};
type InvoicePointer = Original & { positionId: string };
type Related = Reference & {
  kind: 'offer' | 'confirmation' | 'invoice' | 'credit';
  orderId: string;
  lineId: string;
  financial?: {
    amount: string;
    currency: string;
    fields: { amount: PositionLocation; currency: PositionLocation };
    appliesTo?: InvoicePointer;
  };
};
type OrderLine = OrderProposal['wish'] &
  NonNullable<OrderProposal['terms']> & {
    orderId: string;
    lineId: string;
    revision: number;
    cancelled: boolean;
  };
type Delivery = {
  source: Reference & { kind: 'delivery' };
  orderId: string;
  lineId: string;
  quantity: number;
  unit: string;
  cancelled: boolean;
};

function fixed(price: string) {
  if (
    typeof price !== 'string' ||
    !/^(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/u.test(price)
  )
    return;
  const [whole, fraction = ''] = price.split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}
function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}
function original(file: Original) {
  return (
    typeof file?.id === 'string' &&
    !!file.id.trim() &&
    typeof file.version === 'string' &&
    !!file.version.trim() &&
    /^[a-f0-9]{64}$/u.test(file.digest)
  );
}
function review(reason: string) {
  return { status: 'review' as const, reason };
}

function minor(value: string, scale: number) {
  const parsed = fixed(value);
  const divisor = 10n ** BigInt(6 - scale);
  return parsed === undefined || parsed % divisor !== 0n
    ? undefined
    : parsed / divisor;
}

function positionKey(ref: InvoicePointer) {
  return JSON.stringify([ref.id, ref.version, ref.digest, ref.positionId]);
}

function invoiceAmounts(
  related: readonly Related[],
  currency: string,
  scale: number,
) {
  if (!related.some((ref) => ref.financial !== undefined)) return {};
  const balances = new Map<string, bigint>();
  const originals = new Set<string>();
  const credits: { invoice: InvoicePointer; amount: bigint }[] = [];
  let invoiced = 0n;
  let credited = 0n;
  for (const ref of related) {
    if (ref.kind !== 'invoice' && ref.kind !== 'credit') {
      if (ref.financial !== undefined) return;
      continue;
    }
    const value = ref.financial;
    const amount = value && minor(value.amount, scale);
    if (
      !value ||
      value.currency !== currency ||
      amount === undefined ||
      amount <= 0n ||
      typeof value.fields?.amount?.raw !== 'string' ||
      minor(value.fields.amount.raw.replace(',', '.'), scale) !== amount ||
      value.fields?.currency?.raw !== currency
    )
      return;
    const original = JSON.stringify([ref.digest, ref.positionId]);
    if (originals.has(original)) return;
    originals.add(original);
    if (ref.kind === 'invoice') {
      if (value.appliesTo !== undefined) return;
      balances.set(positionKey(ref), amount);
      invoiced += amount;
    } else {
      if (!value.appliesTo || value.appliesTo.id === ref.id) return;
      credits.push({ invoice: value.appliesTo, amount });
    }
  }
  for (const { invoice, amount } of credits) {
    const key = positionKey(invoice);
    const available = balances.get(key);
    if (available === undefined || amount > available) return;
    balances.set(key, available - amount);
    credited += amount;
  }
  return {
    invoiced: String(invoiced),
    credited: String(credited),
    invoiceNet: String(invoiced - credited),
  };
}

// Call only after scoped unique line resolution and independent digest validation.
// All amounts are minor-unit strings. Half-up rounding on cumulative quantities
// makes delivered + open equal the line total even for fractions of one cent.
export function assessPosition(
  file: Original & { orderId: string },
  proposal: OrderProposal,
  line: OrderLine,
  deliveries: readonly Delivery[],
  related: readonly Related[] = [],
) {
  if (
    !original(file) ||
    file.digest !== proposal.digest ||
    !line.lineId.trim() ||
    !line.orderId.trim() ||
    file.orderId !== line.orderId ||
    !Number.isSafeInteger(line.revision) ||
    line.revision < 0
  )
    return review('identity');
  if (line.cancelled !== false) return review('cancelled');
  const { wish, terms } = proposal;
  if (!terms) return review('pricing');
  for (const key of [
    'orderNumber',
    'lineNumber',
    'plantId',
    'sku',
    'quantity',
    'unit',
    'requestedDate',
  ] as const) {
    if (wish[key] !== line[key]) return review(key);
  }
  if (!positive(line.quantity)) return review('quantity');
  if (terms.drawing !== line.drawing || !terms.drawing)
    return review('drawing');
  if (terms.currency !== line.currency || !supportedCurrency(line.currency))
    return review('currency');
  if (!positive(terms.basis) || line.basis !== terms.basis)
    return review('basis');
  const price = fixed(terms.price);
  if (!price || fixed(line.price) !== price) return review('price');
  const seenIds = new Set<string>();
  const seenContent = new Set<string>();
  const sources: Reference[] = [];
  function link(ref: Reference) {
    const key = JSON.stringify([ref.kind, ref.id, ref.positionId]);
    const content = JSON.stringify([ref.kind, ref.digest, ref.positionId]);
    if (
      !original(ref) ||
      typeof ref.positionId !== 'string' ||
      !ref.positionId.trim() ||
      seenIds.has(key) ||
      seenContent.has(content)
    )
      return false;
    seenIds.add(key);
    seenContent.add(content);
    sources.push(ref);
    return true;
  }
  let credited = 0n;
  const creditIds = new Set<string>();
  const creditDigests = new Set<string>();
  for (const ref of related) {
    if (
      !ref ||
      !['offer', 'confirmation', 'invoice', 'credit'].includes(ref.kind) ||
      ref.orderId !== line.orderId ||
      ref.lineId !== line.lineId ||
      !link(ref)
    )
      return review('reference');
    if (ref.credit !== undefined) {
      if (
        ref.kind !== 'credit' ||
        ref.credit?.currency !== line.currency ||
        typeof ref.credit.minor !== 'string' ||
        !/^[1-9]\d{0,15}$/u.test(ref.credit.minor) ||
        creditIds.has(ref.id) ||
        creditDigests.has(ref.digest)
      )
        return review('credit');
      creditIds.add(ref.id);
      creditDigests.add(ref.digest);
      credited += BigInt(ref.credit.minor);
    }
  }
  let delivered = 0;
  for (const part of deliveries) {
    if (part?.cancelled !== false) return review('cancelled');
    if (
      part.orderId !== line.orderId ||
      part.lineId !== line.lineId ||
      part.source?.kind !== 'delivery' ||
      !link(part.source)
    )
      return review('delivery');
    if (part.unit !== line.unit) return review('unit');
    if (!positive(part.quantity) || part.quantity > line.quantity - delivered)
      return review('quantity');
    delivered += part.quantity;
  }
  const scale = line.currency === 'JPY' ? 0 : 2;
  const invoicing = invoiceAmounts(related, line.currency, scale);
  // The legacy delivery credit and an invoice settlement are distinct bases.
  // Never count one as the other or overwrite a validated credit.
  if (!invoicing || (credited > 0n && 'invoiceNet' in invoicing))
    return review('invoice');
  const divisor = BigInt(line.basis) * 10n ** BigInt(6 - scale);
  const amount = (quantity: number) =>
    (price * BigInt(quantity) + divisor / 2n) / divisor;
  const total = amount(line.quantity),
    received = amount(delivered);
  if (credited > received) return review('credit');
  const amounts = {
    currency: line.currency,
    scale,
    total: String(total),
    delivered: String(received),
    open: String(total - received),
    ...(credited
      ? {
          credited: String(credited),
          netDelivered: String(received - credited),
        }
      : {}),
    ...invoicing,
  };
  const quantities = {
    ordered: line.quantity,
    delivered,
    open: line.quantity - delivered,
    unit: line.unit,
  };
  // This fingerprint binds a proposal only. Authorization, policy and target
  // checks must still run at commit time, including independent filing rights.
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([file, proposal, line, deliveries, related, amounts]),
    )
    .digest('hex');
  return {
    status: 'proposal' as const,
    fingerprint,
    file,
    lineId: line.lineId,
    revision: line.revision,
    sources,
    amounts,
    quantities,
    fields: proposal.fields,
  };
}

// Compare the already rounded line amount with a policy expressed in the
// same currency. The caller owns the rule for equality and role checks.
export function compareThreshold(
  position: Extract<ReturnType<typeof assessPosition>, { status: 'proposal' }>,
  threshold: { currency: string; value: string },
) {
  const { currency, scale, total } = position.amounts;
  if (threshold.currency !== currency) return review('currency');
  const value = minor(threshold.value, scale);
  if (value === undefined) return review('threshold');
  const delta = BigInt(total) - value;
  return {
    status: 'compared' as const,
    relation: delta < 0n ? 'below' : delta > 0n ? 'above' : 'equal',
  };
}
