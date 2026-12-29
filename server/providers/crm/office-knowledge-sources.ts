import { createHash } from 'node:crypto';
import type { Knowledge } from '@nocobase/app-plugin-knowledge/server/tokens';
import type { QueryAdapter, Row } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { orderText } from './office-beleg-extract.js';
import { parseDocument, visibleItems } from './office-documents.js';
import type { CrmService } from './service.js';
import { jsonValue } from './values.js';

export const digest = z.string().regex(/^[a-f0-9]{64}$/);
const field = z.enum(['sku', 'quantity', 'cents']);
const category = z.enum(['Bestellung', 'Rechnung']);
export const archiveRequirement = z.strictObject({
  fact: z.string().trim().min(1).max(100),
  category,
  number: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,39}$/),
  digest,
  position: z.string().regex(/^(0[1-9]|[1-9]\d)$/),
  field,
});
export const knowledgeRequirement = z.strictObject({
  fact: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/),
  scope: z.enum(['profile', 'general']),
  documentId: z.uuid(),
  revision: z.number().int().positive(),
  digest,
  field,
});
type ArchiveRequirement = z.infer<typeof archiveRequirement>;
type KnowledgeRequirement = z.infer<typeof knowledgeRequirement>;
type Field = z.infer<typeof field>;
export type KnowledgeReader = Pick<Knowledge['docs'], 'get'>;
export type ArchiveEvidence = ArchiveRequirement & {
  kind: 'document';
  at: string;
  value: string | number;
};
export type ArticleEvidence = KnowledgeRequirement & {
  kind: 'knowledge';
  at: string;
  value: string | number;
};

export const sha256 = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');
const sku = z.string().regex(/^[A-Z0-9-]{1,36}$/);
const position = z.strictObject({
  position: archiveRequirement.shape.position,
  sku,
  quantity: z.number().int().positive().max(99999),
  cents: z.number().int().positive().max(99999999),
});
const pdf = z
  .string()
  .max(682668)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/u);
const timestamp = z.iso.datetime();

function assertion(fieldName: Field, value: string) {
  if (fieldName === 'sku') return sku.parse(value);
  if (!/^[1-9]\d{0,7}$/u.test(value))
    throw new Error('Invalid quantity or price');
  return position.shape[fieldName].parse(Number(value));
}

type ArchiveScope = { profileId: string; companyId: string };
export async function archiveSnapshot(
  service: CrmService,
  actor: Actor,
  scope: ArchiveScope,
  refs: readonly ArchiveRequirement[],
  prices: boolean,
) {
  const sources = new Map<
    string,
    {
      ref: ArchiveRequirement;
      at: string;
      bytes: Buffer;
      positions: ReturnType<typeof visibleItems>;
      binding: unknown;
    }
  >();
  for (const ref of refs) {
    const key = JSON.stringify([ref.category, ref.number, ref.digest]);
    if (sources.has(key)) continue;
    const rows = await service.database
      .query()
      .selectFrom('officeDocuments')
      .select([
        'category',
        'number',
        'at',
        'items',
        'digest',
        'pdf',
        'flowId',
        'revision',
      ])
      .where('ownerId', '=', actor.id)
      .where('profileId', '=', scope.profileId)
      .where('companyId', '=', scope.companyId)
      .where('category', '=', ref.category)
      .where('number', '=', ref.number)
      .limit(2)
      .execute();
    const [row] = rows;
    if (
      rows.length !== 1 ||
      row.category !== ref.category ||
      row.number !== ref.number ||
      row.digest !== ref.digest
    )
      throw new Error('Archive reference changed');
    sources.set(key, archiveEntry(ref, row, prices));
  }
  return {
    binding: [...sources.values()].map(({ binding }) => binding),
    async read(companyName: string) {
      const parsed = new Map<
        string,
        { at: string; positions: ReturnType<typeof visibleItems> }
      >();
      for (const [key, { ref, at, bytes, positions }] of sources) {
        const document = parseDocument(
          await orderText('application/pdf', bytes),
          ref.category,
          scope.companyId,
          companyName,
        );
        if (
          !document ||
          document.number !== ref.number ||
          JSON.stringify(visibleItems(document.items, prices)) !==
            JSON.stringify(positions)
        )
          throw new Error('Archive projection differs from its document');
        parsed.set(key, { at, positions });
      }
      return refs.map((ref): ArchiveEvidence => {
        const source = parsed.get(
          JSON.stringify([ref.category, ref.number, ref.digest]),
        );
        const value = source?.positions.find(
          (line) => line.position === ref.position,
        )?.[ref.field];
        if (!source || value === undefined)
          throw new Error('Archive position unavailable');
        return { kind: 'document', ...ref, at: source.at, value };
      });
    },
  };
}

function archiveEntry(ref: ArchiveRequirement, row: Row, prices: boolean) {
  const at = timestamp.parse(row.at);
  const bytes = Buffer.from(pdf.parse(row.pdf), 'base64');
  if (
    bytes.length > 512000 ||
    bytes.subarray(0, 5).toString('ascii') !== '%PDF-' ||
    sha256(bytes) !== ref.digest
  )
    throw new Error('Archive bytes differ from their digest');
  const positions = visibleItems(
    z.array(position).min(1).max(50).parse(jsonValue(row.items)),
    prices,
  );
  return {
    ref,
    at,
    bytes,
    positions,
    binding: [ref.digest, at, row.flowId, row.revision, positions],
  };
}

type KnowledgeScope = ArchiveScope & { mandateId: string };

// The profile pin selects the customer's space within the profile and
// mandate. The legacy profile-wide space does not identify a customer.
export function officeKnowledgeSpace(
  scope: KnowledgeScope,
  kind: KnowledgeRequirement['scope'],
) {
  if (kind === 'general')
    return { scope: 'office-general', scopeId: scope.mandateId };
  return {
    scope: 'office-profile',
    scopeId: sha256(
      JSON.stringify([
        scope.mandateId,
        scope.profileId,
        z.uuid().parse(scope.companyId),
      ]),
    ),
  };
}

// Knowledge changes write a fresh lock nonce in their own transaction.
// This also covers inherited ACL changes that leave no article version,
// updatedAt, entry ID or index revision to compare after restoration.
// Bind the serving index explicitly. The same pinned article can still be
// read by ID after the external index has been replaced or disabled.
export async function nativeAuthorityStamp(query: QueryAdapter) {
  const state = await query
    .selectFrom('kbIndexingSettings')
    .select(['namespace', 'lockNonce', 'activeGenerationId'])
    .where('id', '=', 'global')
    .executeTakeFirst();
  const identity = z
    .object({
      namespace: z.string().min(1).max(64),
      lockNonce: z.string().min(1).max(64),
      activeGenerationId: z.string().min(1).max(64).nullable(),
    })
    .safeParse(state);
  if (!identity.success) return;
  const { namespace, lockNonce, activeGenerationId } = identity.data;
  return sha256(JSON.stringify([namespace, lockNonce, activeGenerationId]));
}

export async function articleSnapshot(
  reader: KnowledgeReader | undefined,
  ownerId: string,
  scope: KnowledgeScope,
  refs: readonly KnowledgeRequirement[],
  diagnoseLegacy = false,
) {
  const documents = new Map<
    string,
    Awaited<ReturnType<KnowledgeReader['get']>>
  >();
  const evidence: ArticleEvidence[] = [];
  const binding: unknown[] = [];
  let legacyProfileScope = false;
  for (const ref of refs) {
    if (!reader) throw new Error('Knowledge service unavailable');
    const doc =
      documents.get(ref.documentId) ??
      (await reader.get({ userId: ownerId }, ref.documentId));
    documents.set(ref.documentId, doc);
    const expectedSpace = officeKnowledgeSpace(scope, ref.scope);
    const legacy =
      diagnoseLegacy &&
      ref.scope === 'profile' &&
      doc.scope === expectedSpace.scope &&
      doc.scopeId ===
        sha256(JSON.stringify([scope.mandateId, scope.profileId]));
    if (
      doc.id !== ref.documentId ||
      !doc.access.read ||
      doc.archivedAt !== null ||
      doc.kind !== 'article' ||
      (!legacy &&
        (doc.scope !== expectedSpace.scope ||
          doc.scopeId !== expectedSpace.scopeId)) ||
      doc.version !== ref.revision ||
      doc.contentHash !== ref.digest ||
      doc.content.length > 200000 ||
      sha256(doc.content) !== ref.digest
    )
      throw new Error('Knowledge article unavailable');
    // A pin selects one typed assertion. Narrative text, instructions and
    // any other content stay in the source and never reach the caller.
    const prefix = 'office-fact:' + ref.fact + ':' + ref.field + '=';
    const lines = doc.content
      .split(/\r?\n/u)
      .filter((line) => line.startsWith(prefix));
    if (lines.length !== 1)
      throw new Error('Knowledge assertion is ambiguous or missing');
    const at = timestamp.parse(doc.updatedAt);
    const value = assertion(ref.field, lines[0].slice(prefix.length));
    binding.push([
      doc.id,
      doc.spaceId,
      doc.scopeId,
      doc.parentId,
      doc.version,
      ref.digest,
      at,
    ]);
    if (legacy) legacyProfileScope = true;
    else evidence.push({ kind: 'knowledge', ...ref, at, value });
  }
  return { evidence, binding, legacyProfileScope };
}
