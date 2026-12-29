import { originalWindow } from './office-original-limits.js';
import { z } from 'zod';
import type { OriginalCandidate } from './office-original-contract.js';
import { distinctEvidence } from './office-evidence-identity.js';
import { withEvidence } from './office-original-version.js';
import { CrmError } from './schema.js';

const link = z.object({
  companyId: z.uuid(),
  orderId: z.string().min(1).max(128),
});
const certificate = z.object({
  deliveryNumber: z.string().min(1).max(128).optional(),
  id: z.string(),
  version: z.string(),
  reference: z.string(),
  rows: z.array(
    z.object({
      position: z.number(),
      article: z.string(),
      batch: z.string(),
      location: z.string(),
      reference: z.string(),
    }),
  ),
});
function positionEvidence(row: OriginalCandidate, source: OriginalCandidate) {
  const parsed = certificate.array().safeParse(source.fields.documents).data;
  if (!parsed) throw new CrmError('conflict', 409);
  const documents = parsed
    .filter((doc) =>
      doc.deliveryNumber === undefined
        ? row.fields.deliveryRequired !== true
        : doc.deliveryNumber === row.fields.deliveryNumber,
    )
    .map((doc) => ({
      id: doc.id,
      version: doc.version,
      reference: doc.reference,
      rows: doc.rows.filter(
        (line) =>
          line.position === row.fields.position &&
          line.article === row.fields.article,
      ),
    }))
    .filter((doc) => doc.rows.length);
  if (!documents.length) return [];
  const refs = documents.flatMap((doc) => [
    doc.reference,
    ...doc.rows.map((line) => line.reference),
  ]);
  return [
    {
      ...source,
      fields: { ...source.fields, documents },
      refs: [
        ...new Set([...(source.mail ? [source.mail.messageId] : []), ...refs]),
      ],
    },
  ];
}
const edition = z.object({ id: z.string().min(1), version: z.string().min(1) });
type Kind = 'np-calloff' | 'np-batch' | 'np-antwort';

// Bind groups before materializing the evaluator input. An order number
// may recur at different companies. No label or text similarity is a key.
function key(row: OriginalCandidate) {
  const id = link.safeParse(row.fields).data;
  return id && JSON.stringify([id.companyId, id.orderId]);
}
export function commercialOriginals(
  check: Kind,
  targets: OriginalCandidate[],
  sources: OriginalCandidate[],
  selected?: { accountId: string; messageId: string },
) {
  const field = check === 'np-antwort' ? 'offers' : 'documents';
  const grouped = new Map<string, OriginalCandidate[]>();
  for (const row of sources) {
    const id = key(row);
    if (!id) continue;
    const group = grouped.get(id) ?? [];
    group.push(row);
    grouped.set(id, group);
  }
  return targets.flatMap((row) => {
    const id = key(row);
    if (!id) return [];
    const { companyId } = link.parse(row.fields);
    const group = grouped.get(id) ?? [];
    const related: OriginalCandidate[] =
      check === 'np-batch'
        ? group.flatMap((r) => positionEvidence(row, r))
        : group;
    if (!related.length) return [];
    // A message can carry several matching attachments. Keep its exact
    // account and message, but never imply that the first file represents
    // the whole order. Every matching file remains in the evidence below.
    const origins = selected
      ? related.flatMap(({ mail }) =>
          mail?.accountId === selected.accountId &&
          mail.messageId === selected.messageId
            ? [mail]
            : [],
        )
      : [];
    if (selected && !origins.length) return [];
    const origin = origins.length === 1 ? origins[0] : selected;
    const entries = related.flatMap((r) => {
      const values = z
        .array(edition.passthrough())
        .min(1)
        .safeParse(r.fields[field]).data;
      if (!values) throw new CrmError('conflict', 409);
      return values;
    });
    const originals = distinctEvidence(entries, (item) => {
      return JSON.stringify([item.id, item.version]);
    });
    if (!originals || originals.length > originalWindow)
      throw new CrmError('conflict', 409);
    const fields = row.fields;
    const values =
      check === 'np-calloff'
        ? {
            orderId: fields.orderId,
            at: fields.at,
            policy: fields.policy,
            lines: fields.lines,
          }
        : check === 'np-antwort'
          ? {
              orderId: fields.orderId,
              at: fields.at,
              conditions: fields.conditions,
              comparison: fields.comparison,
            }
          : {
              position: fields.position,
              article: fields.article,
              batch: fields.batch,
              confirmedVersion: fields.confirmedVersion,
            };
    const result = withEvidence(row, related, {
      ...values,
      [field]: originals,
    });
    return [
      {
        ...result,
        context: { entity: 'companies' as const, id: companyId },
        ...(origin && { mail: origin }),
      },
    ];
  });
}
