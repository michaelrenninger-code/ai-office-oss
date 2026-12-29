import { createHash } from 'node:crypto';
import { z } from 'zod';
import { knowledgeAt } from './office-beleg-adapter.js';
import type { EvidenceSource, Effect } from './office-beleg-target.js';

const key = z.string().trim().min(1).max(128);
const text = z.string().trim().min(1).max(8000);
const keys = z
  .array(key)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length);
export const dossierSchema = z
  .strictObject({
    purpose: key,
    cutoff: z.iso.date(),
    required: keys,
    records: z
      .array(
        z.strictObject({
          id: key,
          version: key,
          source: key,
          section: key,
          eventDay: z.iso.date(),
          documentDay: z.iso.date(),
          subject: key,
          aliases: keys,
          type: key,
          excerpt: text,
          expires: z.number().int(),
          allowed: z.boolean(),
          original: z.boolean(),
          messageId: key,
          correction: z.strictObject({ subject: key, reason: text }).optional(),
        }),
      )
      .max(100),
    questions: z
      .array(
        z.strictObject({
          id: key,
          record: key,
          question: text,
          answer: text,
          internal: text,
          reviewed: z.boolean(),
          external: z.boolean(),
          attachments: keys,
        }),
      )
      .max(100),
    publications: z
      .array(
        z.strictObject({
          documentId: key,
          unit: key,
          manufacturer: key,
          version: key,
        }),
      )
      .max(50),
    packages: z
      .array(
        z.strictObject({
          id: key,
          name: key.regex(/^[^/\\:*?"<>|\p{Cc}]+\.json$/u),
          version: key,
          audience: z.enum(['internal', 'external']),
          selected: keys,
          folders: keys,
          visitId: key.optional(),
        }),
      )
      .max(30),
  })
  .superRefine((d, ctx) => {
    for (const list of [d.records, d.questions, d.packages]) {
      const ids = list.map((x) => x.id);
      if (new Set(ids).size !== ids.length)
        ctx.addIssue({ code: 'custom', message: 'Doppelte Kennung' });
    }
  });
export type Dossier = z.infer<typeof dossierSchema>;
type Target = {
  operation: Effect['operation'];
  id: string;
  payload: Record<string, unknown>;
};
export function dossierData(
  d: EvidenceSource,
  messages: Set<string>,
  files: Set<string>,
  now: number,
) {
  const book = d.dossier;
  if (!book || !d.readFiles) return;
  const records = book.records
    .filter(
      (r) =>
        r.allowed &&
        r.expires > now &&
        d.rows.includes(r.id) &&
        messages.has(r.messageId) &&
        r.eventDay <= book.cutoff &&
        r.documentDay <= book.cutoff,
    )
    .sort((a, b) => a.eventDay.localeCompare(b.eventDay));
  const missing = book.required.filter(
    (type) => !records.some((r) => r.type === type && r.original),
  );
  const targets: Target[] = [];
  for (const record of records) {
    const {
      id,
      version,
      source,
      section,
      eventDay,
      documentDay,
      subject,
      correction,
      messageId,
    } = record;
    const citation = {
      id,
      version,
      source,
      section,
      eventDay,
      documentDay,
      subject,
      messageId,
    };
    if (correction || !record.original)
      targets.push({
        operation: 'note',
        id: JSON.stringify(['finding', id, version]),
        payload: {
          ...citation,
          ...(correction
            ? {
                correctedSubject: correction.subject,
                reason: correction.reason,
              }
            : {}),
          companyId: d.relation.companyId,
        },
      });
    if (
      !record.original &&
      missing.includes(record.type) &&
      d.tasks.owners.includes(d.tasks.owner)
    )
      targets.push({
        operation: 'task',
        id: JSON.stringify(['missing', id, version]),
        payload: {
          ...citation,
          title: 'Original nachfordern · ' + record.type,
          owner: d.tasks.owner,
          zone: d.tasks.zone,
          dueAt: null,
        },
      });
  }
  const publications = book.publications.flatMap((p) => {
    if (!d.rows.includes(p.documentId)) return [];
    const edition = knowledgeAt(d.scope, p.documentId, now, d.editions);
    return edition
      ? [
          {
            ...edition,
            unit: p.unit,
            manufacturer: p.manufacturer,
            changed: edition.version !== p.version,
          },
        ]
      : [];
  });
  const current =
    publications.length === book.publications.length &&
    publications.every((p) => !p.changed);
  const questions = book.questions
    .filter(
      (q) =>
        d.rows.includes(q.id) &&
        records.some((r) => r.id === q.record) &&
        q.attachments.every((id) => files.has(id)),
    )
    .map((q) => ({ ...q, reviewed: q.reviewed && current }));
  for (const q of questions) {
    const ref = records.find((r) => r.id === q.record)!;
    const citation = {
      record: ref.id,
      section: ref.section,
      version: ref.version,
      messageId: ref.messageId,
    };
    targets.push({
      operation: 'note',
      id: JSON.stringify(['comparison', q.id, ref.version]),
      payload: {
        ...citation,
        companyId: d.relation.companyId,
        question: q.question,
        answer: q.answer,
        internal: q.internal,
        reviewed: q.reviewed,
      },
    });
    if (
      q.external &&
      q.reviewed &&
      q.attachments.every((id) => files.has(id))
    ) {
      targets.push({
        operation: 'draft',
        id: JSON.stringify(['answer', q.id, ref.version]),
        payload: {
          from: d.alias,
          accountId: d.accountId,
          recipientId: d.relation.contactId,
          recipientAddress: d.relation.address,
          question: q.question,
          answer: q.answer,
          attachments: q.attachments,
          messageId: ref.messageId,
        },
      });
    }
  }
  for (const packet of book.packages) {
    if (
      !packet.selected.length ||
      !d.rows.includes(packet.id) ||
      (packet.visitId &&
        !d.invitations?.some(
          (i) =>
            i.externalId === packet.visitId &&
            d.rows.includes(i.externalId) &&
            messages.has(i.messageId),
        ))
    )
      continue;
    const parts = packet.selected.flatMap((id) => {
      const q = questions.find((item) => item.id === id);
      if (!q || !q.attachments.every((a) => files.has(a))) return [];
      const publicPart = {
        question: q.question,
        answer: q.answer,
        attachments: q.attachments,
      };
      if (packet.audience === 'external')
        return q.external && q.reviewed ? [publicPart] : [];
      return [{ ...publicPart, internal: q.internal, record: q.record }];
    });
    if (parts.length !== packet.selected.length) continue;
    const body = JSON.stringify(parts);
    const digest = createHash('sha256').update(body).digest('hex');
    for (const folderId of packet.folders) {
      if (
        d.folders.filter(
          (f) =>
            f.id === folderId &&
            f.rootId === d.rootId &&
            f.writable &&
            f.tenantId === d.scope.tenantId &&
            f.userId === d.scope.userId &&
            f.profileId === d.scope.profileId &&
            f.relationshipId === d.scope.relationshipId,
        ).length !== 1
      )
        continue;
      targets.push({
        operation: 'file',
        id: JSON.stringify([
          'packet',
          folderId,
          packet.name.normalize('NFC').toLowerCase(),
        ]),
        payload: {
          packetId: packet.id,
          ...(packet.visitId
            ? {
                visitId: packet.visitId,
                recipientId:
                  packet.audience === 'external'
                    ? d.relation.contactId
                    : d.scope.userId,
              }
            : {}),
          version: packet.version,
          folderId,
          name: packet.name,
          audience: packet.audience,
          body,
          digest,
        },
      });
    }
  }
  return {
    targets,
    view: {
      purpose: book.purpose,
      cutoff: book.cutoff,
      records,
      questions,
      missing,
      publications,
    },
  };
}
