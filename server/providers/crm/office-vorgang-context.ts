import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { EvidenceSource } from './office-beleg-target.js';
import { followSource } from './office-beleg-adapter.js';
import { CrmError } from './schema.js';
const key = z.string().trim().min(1).max(128);
const clock = z.number().int().nonnegative();
export const contextSchema = z.strictObject({
  purpose: key,
  sources: z
    .array(
      z.strictObject({
        id: key,
        kind: z.enum(['intern', 'extern']),
        complete: z.boolean(),
        allowed: z.boolean(),
      }),
    )
    .max(50),
  bindings: z
    .array(
      z.strictObject({
        id: key,
        order: key,
        message: key,
        position: key,
        visit: key.optional(),
        period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        stage: key,
        priceMissing: z.boolean(),
        plant: key,
        buyer: key,
        owner: key,
        mailbox: z.email(),
        recipient: key,
        version: key,
        root: key,
        folder: key,
        account: key,
        original: z
          .array(key.regex(/^[^/\\:]+$/))
          .min(1)
          .max(20),
        file: key,
        invoiceCents: z.number().int().nonnegative().optional(),
        totalCents: z.number().int().nonnegative().optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
      }),
    )
    .max(100),
  clarifyDates: z.boolean().optional(),
  releaseDrafts: z.boolean().optional(),
  lifetime: z
    .strictObject({ eraseAt: clock, retainUntil: clock, waitUntil: clock })
    .optional(),
  mailRights: z
    .strictObject({ label: z.boolean(), remove: z.boolean() })
    .optional(),
  registration: z
    .strictObject({
      id: key,
      direction: z.enum(['in', 'out']),
      except: z.array(key),
      from: clock,
    })
    .optional(),
});
export type Context = z.infer<typeof contextSchema>;
export const selection = z.strictObject({
  messages: z.array(key).min(1).max(100),
  question: z.string().trim().min(1).max(400),
  until: clock,
  from: clock,
  includeSent: z.boolean(),
  previous: z.string().max(64).optional(),
});
function deny(): never {
  throw new CrmError('forbidden', 403);
}
export function validateContext(d: EvidenceSource) {
  const c = d.context;
  if (!c) return;
  const l = c.lifetime;
  if (
    l &&
    (l.eraseAt < Math.max(l.retainUntil, l.waitUntil) ||
      l.waitUntil > d.expiresAt ||
      l.eraseAt <= Date.now())
  )
    deny();
  if (new Set(c.bindings.map((b) => b.id)).size !== c.bindings.length) deny();
  for (const b of c.bindings) {
    const file = d.files.filter(
      (f) =>
        f.tenantId === d.scope.tenantId &&
        f.userId === d.scope.userId &&
        f.profileId === d.scope.profileId &&
        f.relationshipId === d.scope.relationshipId &&
        f.id === b.file &&
        f.messageId === b.message &&
        f.orderId === b.order &&
        f.version === b.version &&
        f.readable,
    );
    if (
      file.length !== 1 ||
      b.original.some((x) => x === '.' || x === '..') ||
      b.account !== d.accountId ||
      b.root !== d.rootId ||
      b.mailbox.toLowerCase() !== d.alias.toLowerCase() ||
      d.folders.filter(
        (f) =>
          f.id === b.folder &&
          f.rootId === b.root &&
          f.kind === file[0].kind &&
          f.profileId === d.scope.profileId &&
          f.userId === d.scope.userId &&
          f.tenantId === d.scope.tenantId &&
          f.relationshipId === d.scope.relationshipId,
      ).length !== 1 ||
      !(
        b.recipient === d.relation.contactId ||
        d.forwarding?.some(
          (f) =>
            f.contactId === b.recipient &&
            f.orderId === b.order &&
            f.from <= Date.now() &&
            f.until > Date.now(),
        )
      )
    )
      deny();
  }
}
export function correspondenceView(
  d: EvidenceSource,
  messages: EvidenceSource['messages'],
  version: string,
  query?: z.infer<typeof selection>,
) {
  const c = d.context;
  const allowed = c?.sources.filter((s) => s.allowed) ?? [];
  const sources = allowed.map((s) => ({
    id: s.id,
    kind: s.kind,
    complete: s.complete,
  }));
  const mailbox = messages.map((m) => ({
    id: m.messageId,
    at: m.at,
    direction: m.direction,
    automatic: m.automatic,
  }));
  const bindings = (c?.bindings ?? [])
    .filter(
      (b) =>
        d.readFiles &&
        messages.some((m) => m.messageId === b.message) &&
        [
          b.id,
          b.position,
          b.order,
          b.file,
          b.recipient,
          b.plant,
          b.buyer,
          b.owner,
        ].every((id) => d.rows.includes(id)) &&
        (!b.visit ||
          (d.rows.includes(b.visit) &&
            d.invitations?.some(
              (i) => i.externalId === b.visit && i.messageId === b.message,
            ))),
    )
    .map((b) => {
      const show =
        d.readPrices &&
        d.fields.includes('Rechnung') &&
        d.fields.includes('Betrag') &&
        b.totalCents !== undefined &&
        b.invoiceCents !== undefined &&
        b.currency;
      return {
        id: b.id,
        order: b.order,
        position: b.position,
        period: b.period,
        stage: b.stage,
        priceMissing: b.priceMissing,
        visit: b.visit,
        role: d.invitations?.find((i) => i.externalId === b.visit)?.role,
        message: b.message,
        company: d.relation.companyId,
        contact: d.relation.contactId,
        plant: b.plant,
        buyer: b.buyer,
        owner: b.owner,
        mailbox: b.mailbox,
        recipient: b.recipient,
        original: b.original,
        folder: b.folder,
        version: b.version,
        file: b.file,
        amount: show
          ? {
              currency: show,
              open: b.totalCents! - b.invoiceCents!,
              invoice: b.invoiceCents!,
            }
          : undefined,
      };
    });
  const base = {
    sources,
    bindings,
    mailbox,
    purpose: c?.purpose ?? 'Korrespondenz',
  };
  if (!query) return { ...base, answer: undefined };
  const ids = new Set(query.messages);
  if (
    ids.size !== query.messages.length ||
    query.from > query.until ||
    query.messages.some((id) => !messages.some((m) => m.messageId === id))
  )
    deny();
  const selected = messages.filter((m) => ids.has(m.messageId));
  const stamp = createHash('sha256')
    .update(
      JSON.stringify([
        d.scope,
        version,
        query.messages,
        query.from,
        query.until,
      ]),
    )
    .digest('hex');
  if (query.previous && query.previous !== stamp) deny();
  const relevant = messages.filter(
    (m) =>
      (ids.has(m.messageId) ||
        (query.includeSent &&
          m.direction === 'out' &&
          m.threadId &&
          selected.some((s) => s.threadId === m.threadId))) &&
      m.at >= query.from &&
      m.at <= query.until,
  );
  const words = query.question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 3);
  const facts = relevant.flatMap((m) => {
    // Free text can disclose amounts in arbitrary formats. Return only envelope facts without price access.
    const body = d.readPrices
      ? followSource(d.scope, m)?.text
      : 'Nachricht ohne Preisdetails';
    if (!body?.trim()) return [];
    const sentences = body.split(/(?<=[.!?])\s+|\n/u);
    const excerpt =
      sentences.find((t) => words.some((w) => t.toLowerCase().includes(w))) ??
      sentences[0];
    return [
      {
        id: m.messageId,
        at: m.at,
        direction: m.direction,
        excerpt: excerpt.slice(0, 600),
        sender:
          m.direction === 'in'
            ? (m.historical?.address ?? d.relation.address)
            : d.alias,
        recipient:
          m.direction === 'in'
            ? d.alias
            : (m.historical?.address ?? d.relation.address),
      },
    ];
  });
  const gaps = sources.filter((s) => !s.complete).map((s) => s.id);
  if (!facts.length) gaps.push('Kein belastbarer Text');
  if (!facts.some((f) => f.direction === 'out'))
    gaps.push('Gesendet nicht belegt');
  return {
    ...base,
    answer: {
      stamp,
      facts,
      gaps,
      automatic: relevant.filter((m) => m.automatic).map((m) => m.messageId),
      interpretation: !d.readPrices
        ? 'Nur Nachrichtendaten. Der Text kann Preise enthalten.'
        : facts.some((f) =>
              words.some((w) => f.excerpt.toLowerCase().includes(w)),
            )
          ? 'Worttreffer, fachlich prüfen'
          : 'Kein eindeutiger Worttreffer. Auszüge prüfen.',
      internal: 'Interne Vermerke werden nicht an Empfänger übergeben.',
    },
  };
}
