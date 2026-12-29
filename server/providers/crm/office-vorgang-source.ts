import { contextSchema } from './office-vorgang-context.js';
import { dossierSchema } from './office-vorgang-dossier.js';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { type EvidenceSource, type Scope } from './office-beleg-target.js';
import { CrmError } from './schema.js';

const key = z.string().min(1).max(128);
const scopeSchema = z.strictObject({
  tenantId: key,
  userId: key,
  profileId: z.uuid(),
  relationshipId: key,
});
const binding = z.looseObject(scopeSchema.shape);
const relation = binding.extend({
  companyId: key,
  contactId: key,
  address: z.email(),
  role: key,
  direction: z.enum(['in', 'out']),
  customerNumber: key,
  sourceId: key,
  numberRangeId: key,
  from: z.number().int(),
  until: z.number().int().optional(),
  archived: z.boolean(),
  mergedInto: key.optional(),
});
const operation = z.enum([
  'task',
  'note',
  'reservation',
  'draft',
  'file',
  'field',
  'label',
]);
const list = z.array(key).max(2000);
const inputRows = z.array(z.looseObject({})).max(1000);
const expectedRevision = z.number().int().min(0).max(2147483646);
const catalog = z
  .array(
    z.strictObject({
      expectedRevision,
      source: z.discriminatedUnion('active', [
        z.looseObject({
          scope: scopeSchema,
          active: z.literal(true),
          context: contextSchema.optional(),
          forwarding: z
            .array(
              z.strictObject({
                contactId: key,
                companyId: key,
                address: z.email(),
                role: key,
                orderId: key,
                from: z.number().int(),
                until: z.number().int(),
              }),
            )
            .max(100)
            .optional(),
          expiresAt: z.number().int(),
          noteTarget: z.literal('synthetic-crm').optional(),
          submissions: z
            .array(
              z.strictObject({
                orderId: key,
                messageId: key,
                state: z.enum(['unknown', 'sent', 'not-sent']),
              }),
            )
            .max(100)
            .optional(),
          taskTarget: z.literal('synthetic-crm').optional(),
          dossier: dossierSchema.optional(),
          ruleVersion: key,
          accountId: key,
          alias: z.email(),
          inboxId: key,
          folderIds: list,
          labelId: z.string().max(128),
          move: z.boolean(),
          actions: z.array(operation),
          services: z.array(operation),
          rows: list,
          fields: list,
          readMail: z.boolean(),
          readFiles: z.boolean(),
          readPrices: z.boolean(),
          relation,
          relations: z.array(relation).max(1000),
          rootId: key,
          folders: inputRows,
          drafts: inputRows,
          lines: inputRows,
          evidence: inputRows,
          editions: inputRows,
          visits: inputRows,
          tasks: z.strictObject({
            owner: key,
            owners: list,
            zone: key,
            existing: list,
          }),
          messages: z
            .array(
              binding.extend({
                messageId: key,
                accountId: key,
                folderId: key,
                threadId: z.string(),
                text: z.string(),
                at: z.number().int(),
                automatic: z.boolean(),
                readable: z.boolean(),
                revision: z.number().int(),
                party: z.string(),
                direction: z.enum(['in', 'out']),
                historical: z
                  .strictObject({
                    contactId: key,
                    address: z.email(),
                    role: key,
                  })
                  .optional(),
              }),
            )
            .max(100),
          files: z
            .array(
              binding.extend({
                id: key,
                messageId: key,
                version: key,
                kind: z.enum(['order', 'invoice', 'logo', 'unknown']),
                digest: z.string().regex(/^[a-f0-9]{64}$/),
                mime: key,
                unreadablePages: z
                  .array(z.number().int().positive())
                  .max(500)
                  .optional(),
                base64: z.base64(),
                name: z.string().min(1).max(255),
                orderId: key,
                readable: z.boolean(),
              }),
            )
            .max(100),
        }),
        z.strictObject({ scope: scopeSchema, active: z.literal(false) }),
      ]),
    }),
  )
  .min(1)
  .max(100);
const maxBytes = 8 * 1024 * 1024;

function denied(): never {
  throw new CrmError('forbidden', 403);
}

// The operator provisions this file on the isolated server. No client input
// selects a file, defines a grant, or supplies mailbox contents and targets.
export async function provisionedSource(scope: Scope) {
  const path = process.env.OFFICE_EVIDENCE_SOURCE_FILE;
  if (!path || !isAbsolute(path)) return denied();
  try {
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
    );
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o077) !== 0 ||
        stat.size > maxBytes
      )
        return denied();
      const bytes = Buffer.alloc(stat.size + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== stat.size) return denied();
      const entries = catalog.parse(
        JSON.parse(bytes.subarray(0, bytesRead).toString('utf8')),
      );
      const found = entries.filter(
        ({ source }) =>
          source.scope.tenantId === scope.tenantId &&
          source.scope.userId === scope.userId &&
          source.scope.profileId === scope.profileId &&
          source.scope.relationshipId === scope.relationshipId,
      );
      if (found.length !== 1) return denied();
      const [{ source, expectedRevision }] = found;
      if (!source.active) return { expectedRevision, revoked: true } as const;
      if (source.expiresAt <= Date.now()) return denied();
      return {
        expectedRevision,
        // The operator owns this typed projection. Live grants and originals
        // are checked independently by the caller before publishing.
        source: source as unknown as EvidenceSource,
        revoked: false,
      } as const;
    } finally {
      await file.close();
    }
  } catch {
    return denied();
  }
}
