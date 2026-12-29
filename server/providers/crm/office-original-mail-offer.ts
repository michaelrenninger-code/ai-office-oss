import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { digest } from './c-profile.js';
import { commercialOffer } from './office-commercial-review.js';
import { profileRightsKey } from './office-grants.js';
import { unitRatio } from './office-measure.js';
import type { OriginalContext } from './office-original-contract.js';
import {
  evidenceDecimal,
  evidenceLines,
  evidenceOrderLabel as orderLabel,
  labelledValue,
} from './office-original-mail-evidence.js';
import { jsonValue } from './values.js';
import { CrmError } from './schema.js';

const offerLabel = /^(?:Angebot|Offer)\s*:/iu;
const versionLabel = /^(?:Fassung|Version)\s*:/iu;
const startLabel = /^(?:Gültig ab|Gueltig ab|Valid from)\s*:/iu;
const endLabel = /^(?:Gültig bis|Gueltig bis|Valid until)\s*:/iu;
const priceLabel = /^(?:Preis|Price)\s*:/iu;
const noConditionsLabel = /^(?:Bedingungen|Conditions)\s*:/iu;
const conditionLabel = /^(?:Bedingung|Condition)\s*:/iu;
const allLabels = [
  offerLabel,
  orderLabel,
  versionLabel,
  startLabel,
  endLabel,
  priceLabel,
  noConditionsLabel,
  conditionLabel,
];
const key = /^[a-z\d][a-z\d._/-]{0,127}$/iu;
const value = /^[^\p{Cc}\p{Cf}]{1,512}$/u;
const price =
  /^(\d[\d.,]{0,20})[ \t]+([A-Z]{3})[ \t]+(je|per)[ \t]+([1-9]\d{0,6})[ \t]+([a-z]+)[ \t]+(netto|brutto|net|gross)$/u;
const condition =
  /^([a-z\d][a-z\d._/-]{0,127})\s+\|\s+([^\p{Cc}\p{Cf}]{1,512})$/iu;
const currency = new Set(Intl.supportedValuesOf('currency'));
const instant = z.iso
  .datetime({ offset: true })
  .refine((value) => !/\.\d{4}/u.test(value));
const rights = z.object({
  'Rolle der Testperson': z.enum(['Leser', 'Team', 'Eigentümer']),
  'Aktionen je Profil': z.string(),
});

export async function mailOfferAccess(q: QueryAdapter, ctx: OriginalContext) {
  const row = await q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', ctx.actor.id)
    .where('key', '=', profileRightsKey(ctx.profileId))
    .executeTakeFirst();
  const current = rights.safeParse(jsonValue(row?.value)).data;
  if (!current) return;
  const actions = new Set(
    current['Aktionen je Profil'].split(',').map((item) => item.trim()),
  );
  if (!actions.has('Preis') || !actions.has('Tabelle lesen')) return;
  return {
    version: digest(row),
    mailText: ctx.mailText === true && actions.has('Mailtext'),
    attachments: ctx.attachments === true && actions.has('Anhänge'),
  };
}

export function declaresMailOffer(text: string) {
  const lines = evidenceLines(text);
  return (
    lines.some((line) => offerLabel.test(line)) ||
    (lines.some((line) => orderLabel.test(line)) &&
      lines.some((line) => priceLabel.test(line)) &&
      lines.some(
        (line) =>
          startLabel.test(line) ||
          endLabel.test(line) ||
          versionLabel.test(line),
      ))
  );
}

export function offerMailDocument(text: string, companyId: string) {
  const lines = evidenceLines(text).filter(Boolean);
  if (lines.some((line) => !allLabels.some((label) => label.test(line))))
    return;
  const id = labelledValue(lines, offerLabel, key);
  const orderId = labelledValue(lines, orderLabel, key);
  const version = labelledValue(lines, versionLabel, key);
  const from = instant.safeParse(labelledValue(lines, startLabel, value)).data;
  const end = labelledValue(lines, endLabel, value);
  const until =
    end === 'Unbefristet' || end === 'Open-ended'
      ? undefined
      : instant.safeParse(end).data;
  const terms = price.exec(labelledValue(lines, priceLabel, value) ?? '');
  if (
    !id ||
    !orderId ||
    !version ||
    !from ||
    !end ||
    (!until && end !== 'Unbefristet' && end !== 'Open-ended') ||
    (until && Date.parse(until) <= Date.parse(from)) ||
    !terms
  )
    return;
  const [, amount, code, per, basis, unit, priceBasis] = terms;
  const decimal = evidenceDecimal(
    amount,
    per === 'je' || priceBasis === 'netto' || priceBasis === 'brutto',
  );
  if (!decimal || !currency.has(code) || !unitRatio(unit, unit)) return;
  const noConditions = labelledValue(
    lines,
    noConditionsLabel,
    /^(?:Keine|None)$/u,
  );
  const conditions = lines
    .filter((line) => conditionLabel.test(line))
    .map((line) => condition.exec(line.replace(conditionLabel, '').trim()));
  if (
    conditions.some((part) => !part) ||
    (conditions.length
      ? lines.some((line) => noConditionsLabel.test(line))
      : !noConditions)
  )
    return;
  const offer = commercialOffer.safeParse({
    orderId,
    currency: code,
    price: decimal.integer + '.' + decimal.fraction.padEnd(2, '0'),
    basis: Number(basis),
    unit,
    priceBasis:
      priceBasis === 'netto' || priceBasis === 'net' ? 'net' : 'gross',
    conditions: conditions
      .flatMap((part) => (part ? [{ id: part[1], description: part[2] }] : []))
      .sort((left, right) =>
        left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
      ),
  }).data;
  if (!offer) return;
  return {
    companyId,
    orderId,
    offers: [
      {
        id,
        version,
        from: new Date(from).toISOString(),
        ...(until && { until: new Date(until).toISOString() }),
        offer,
      },
    ],
  };
}

// A version denotes a single set of terms. A duplicate keeps its own native
// location but can only represent the same original offer in a comparison.
export function assertOfferOriginal(
  seen: Map<string, string>,
  document: ReturnType<typeof offerMailDocument>,
) {
  if (!document) return;
  const [edition] = document.offers;
  const key = JSON.stringify([
    document.companyId,
    document.orderId,
    edition.id,
    edition.version,
  ]);
  const terms = digest(edition);
  const previous = seen.get(key);
  if (previous !== undefined && previous !== terms)
    throw new CrmError('conflict', 409);
  seen.set(key, terms);
}
