import { z } from 'zod';
import { isObject, readEvidenceSource } from './office-evidence-source.js';

const key = z.string().min(1);
const time = z.iso.datetime({ offset: true });
const offerSource = z.object({
  orderId: key,
  at: time,
  conditions: z.array(key),
  offers: z.array(
    z.object({
      id: key,
      version: key,
      from: time,
      until: time.optional(),
      offer: z.object({
        orderId: key,
        price: z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/u),
        currency: z.string().regex(/^[A-Z]{3}$/u),
        basis: z.number().int().positive(),
        unit: key,
        priceBasis: z.enum(['net', 'gross']),
        conditions: z.array(z.object({ id: key })),
      }),
    }),
  ),
});

export function internalOfferSource(source: string) {
  const values = offerSource.safeParse(readEvidenceSource(source)).data;
  if (values?.offers.every(({ offer }) => offer.orderId === values.orderId))
    return values;
}

/** Never draw a foreign offer or copy its price into the manual editor. */
export function scopedOfferPreview(source: string) {
  const values = readEvidenceSource(source);
  if (!values || !Array.isArray(values.offers))
    return { source, mismatch: false };
  const orderId = values.orderId;
  const offers =
    typeof orderId === 'string' && orderId.trim()
      ? values.offers.filter(
          (item) =>
            isObject(item) &&
            isObject(item.offer) &&
            item.offer.orderId === orderId,
        )
      : [];
  return offers.length === values.offers.length
    ? { source, mismatch: false }
    : { source: JSON.stringify({ ...values, offers }), mismatch: true };
}
