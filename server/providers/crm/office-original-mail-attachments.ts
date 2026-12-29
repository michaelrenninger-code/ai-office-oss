import { extname } from 'node:path';
import type {
  DatabaseConnection,
  QueryAdapter,
  SelectQuery,
} from '@nocobase/db';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import { attachmentOptions, copiedProfileAttachment } from './c-attachments.js';
import { digest } from './c-profile.js';
import { pdfReviewByteLimit as orderDocumentByteLimit } from './office-beleg-extract.js';
import { readOrderDocumentText } from './office-b-order-document.js';
import { archiveAccess } from './office-grants.js';
import type { OriginalContext } from './office-original-contract.js';
import { profileVisibility } from './office-profile-mandate.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const providerKey = z.object({ providerAttachmentId: z.string().min(1) });
const attachmentMetadata = z.object({
  contentType: z.unknown().optional(),
  fileName: z.unknown().optional(),
  inline: z.unknown().optional(),
});
const mailFile = providerKey.extend({
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  size: z.int().nonnegative(),
  inline: z.boolean().default(false),
});
const supportedMime = new Map<string, 'pdf' | 'docx'>([
  ['application/pdf', 'pdf'],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'docx',
  ],
]);

function declaredFormat(contentType: string) {
  return supportedMime.get(contentType.split(';', 1)[0].trim().toLowerCase());
}

function namedFormat(name: string | undefined) {
  const suffix = extname(name?.trim() ?? '').toLowerCase();
  if (suffix === '.pdf' || suffix === '.docx') return suffix.slice(1);
}

type NativeFile = z.infer<typeof mailFile> & { id: string; messageId: string };
type MailAttachment = {
  raw: unknown;
  document: boolean;
  file?: NativeFile;
};

export function inspectMailAttachments(
  messageId: string,
  rawFiles: readonly unknown[],
): MailAttachment[] {
  // The Mail reader accepts either identifier. Count both before validating
  // the other metadata so an invalid sibling cannot hide an ambiguous lookup.
  const aliases = new Map<string, number>();
  const keys = rawFiles.map((raw) => {
    const providerId = providerKey.safeParse(raw).data?.providerAttachmentId;
    if (!providerId) return;
    const id = `${messageId}:${providerId}`;
    for (const key of new Set([id, providerId]))
      aliases.set(key, (aliases.get(key) ?? 0) + 1);
    return id;
  });
  return rawFiles.map((raw, index) => {
    const metadata = attachmentMetadata.safeParse(raw).data;
    const document =
      metadata?.inline !== true &&
      Boolean(
        (typeof metadata?.contentType === 'string' &&
          declaredFormat(metadata.contentType)) ||
        (typeof metadata?.fileName === 'string' &&
          namedFormat(metadata.fileName)),
      );
    const id = keys[index];
    const parsed = mailFile.safeParse(raw);
    if (
      !id ||
      id.length > 255 ||
      aliases.get(id) !== 1 ||
      !parsed.success ||
      parsed.data.inline ||
      !parsed.data.fileName.trim() ||
      !raw ||
      typeof raw !== 'object'
    )
      return { raw, document };
    return { raw, document, file: { ...raw, ...parsed.data, id, messageId } };
  });
}

// A message can have documents copied into several archives in operations of
// up to ten files. Bound metadata per message and actual extractor work across
// the entire scan. Reaching a bound is a conflict, never a partial comparison.
const maxNativeDocuments = 24;
const maxCopyRows = 64;
const maxPayloadReads = 64;
const maxPayloadBytes = 16 * 1024 * 1024;
export type MailAttachmentReadBudget = { copies: number; bytes: number };
export type MailSnapshotCheck = (
  q: QueryAdapter,
  actor: Actor,
  connection: DatabaseConnection,
) => Promise<boolean>;

// The existing document limit applies to decoded bytes. Allow room for the
// JSON envelope, checksum and database JSON formatting independently of it.
const payloadEnvelopeBytes = 1024;
const payloadRow = z.strictObject({ payload: z.unknown() });
const payloadBindings = z.array(z.union([z.string(), z.number()]));
const storedSize = z.union([
  z.int().nonnegative(),
  z
    .string()
    .regex(/^(?:0|[1-9]\d*)$/u)
    .transform(Number)
    .pipe(z.int().nonnegative()),
]);
const payloadLengthSql = new Map([
  ['sqlite', 'length(cast(?? as blob))'],
  ['postgres', 'octet_length(cast(?? as text))'],
  ['mysql', 'octet_length(cast(?? as char character set utf8mb4))'],
]);

async function boundedPayload(
  connection: DatabaseConnection,
  selection: SelectQuery,
  bytes: number,
): Promise<unknown> {
  const lengthSql = payloadLengthSql.get(connection.dialect);
  if (!lengthSql) throw new CrmError('conflict', 409);
  const { sql, parameters } = selection.compile();
  const bindings = payloadBindings.safeParse(parameters);
  if (!bindings.success) throw new CrmError('conflict', 409);
  const client = await connection.client<Knex>();
  // The adapter compiles the scoped selection with physical naming and bound
  // values. Apply the size predicate in the same statement as the payload read.
  const row: unknown = await client
    .queryBuilder()
    .from(client.raw(`(${sql}) as ??`, [...bindings.data, 'mail_copy']))
    .whereRaw(`${lengthSql} <= ?`, [
      'mail_copy.payload',
      Math.ceil(bytes / 3) * 4 + payloadEnvelopeBytes,
    ])
    .first('mail_copy.payload');
  // Match the query adapter's handling of native JSON and JSON text drivers.
  const envelope = payloadRow.safeParse(row).data;
  return connection.runtime.repository?.jsonResults === 'parsed'
    ? envelope?.payload
    : jsonValue(envelope?.payload);
}

export async function readCopiedMailAttachments(
  q: QueryAdapter,
  ctx: OriginalContext,
  scope: string,
  source: {
    accountId: string;
    messageId: string;
    assignmentId: string;
    operationId: string;
  },
  attachments: readonly MailAttachment[],
  budget: MailAttachmentReadBudget,
  verifyScan: MailSnapshotCheck[],
) {
  // Match the native Mail ID and metadata revision against the retained copy.
  // The download API could contact the provider, so only existing copy bytes qualify.
  const { db, actor, profileId } = ctx;
  const result = new Map<
    string,
    {
      pages: string[];
      version: string;
      format: 'pdf' | 'docx';
      fingerprint: string;
    }
  >();
  if (ctx.attachments !== true) return result;
  if (
    attachments.filter(({ document }) => document).length > maxNativeDocuments
  )
    throw new CrmError('conflict', 409);
  const options = attachmentOptions({
    id: source.messageId,
    accountId: source.accountId,
    attachments: attachments.flatMap(({ file }) => (file ? [file] : [])),
  });
  // Provider MIME and native suffix must agree. Keep the unmodified metadata in
  // the option revision, and leave unreadable documents pending in the scan.
  for (const [id, file] of options) {
    const format = declaredFormat(file.contentType);
    if (
      !format ||
      format !== namedFormat(file.name) ||
      file.size === 0 ||
      file.size > orderDocumentByteLimit
    )
      options.delete(id);
  }
  if (!options.size) return result;
  const copies = (current: QueryAdapter) =>
    current
      .selectFrom('officeProfileAttachments as f')
      .innerJoin('officeProfileHistory as h', 'h.id', 'f.historyId')
      .innerJoin('officeProfileBindings as b', 'b.id', 'h.profileId')
      .select([
        'f.id',
        'f.historyId',
        'f.source',
        'f.version',
        'f.name',
        'f.size',
        'h.profileId',
        'b.config',
      ])
      .where('h.ownerId', '=', actor.id)
      .where('b.ownerId', '=', actor.id)
      .where('b.scope', '=', scope)
      .where('h.sourceId', '=', profileId)
      .where('h.target', '=', source.assignmentId)
      .where('h.sourceOperation', '=', source.operationId)
      .where('h.mode', '=', 'copy')
      .where('f.source', 'in', [...options.keys()]);
  const lookup = (current: QueryAdapter) =>
    copies(current)
      .orderBy('f.id')
      .limit(maxCopyRows + 1);
  const candidates = await lookup(q).execute();
  if (candidates.length > maxCopyRows) throw new CrmError('conflict', 409);
  const snapshot = digest(candidates);
  const visible = await profileVisibility(q, actor);
  const destination = z.object({
    draft: z.literal(false),
    personalOnly: z.never().optional(),
  });
  const agreed = new Map<
    string,
    {
      name: string;
      bytes: Buffer;
      format: 'pdf' | 'docx';
      fingerprint: string;
      origins: string[];
    }
  >();
  const conflicts = new Set<string>();
  const verifyCopies: Array<
    (connection: DatabaseConnection) => Promise<boolean>
  > = [];
  const readGrant = (
    copyProfileId: string,
    isVisible: (id: string) => boolean,
    database: Pick<typeof db, 'query'>,
    reader: Actor,
  ) =>
    isVisible(copyProfileId)
      ? archiveAccess(database, reader, copyProfileId)
      : undefined;
  const grants = new Map<string, string>();
  for (const candidate of candidates) {
    if (
      typeof candidate.source !== 'string' ||
      typeof candidate.id !== 'string' ||
      typeof candidate.historyId !== 'string' ||
      typeof candidate.profileId !== 'string' ||
      !destination.safeParse(jsonValue(candidate.config)).success
    )
      continue;
    const option = options.get(candidate.source);
    const format = option && declaredFormat(option.contentType);
    if (!option || !format || candidate.version !== option.version) continue;
    const copyProfileId = candidate.profileId;
    const grant = await readGrant(copyProfileId, visible, db, actor);
    const revision = digest(grant);
    const priorGrant = grants.get(copyProfileId);
    if (priorGrant !== undefined && priorGrant !== revision)
      throw new CrmError('conflict', 409);
    grants.set(copyProfileId, revision);
    if (!grant || (ctx.check === 'np-antwort' && !grant.prices)) continue;
    const size = storedSize.safeParse(candidate.size).data;
    if (candidate.name !== option.name || size !== option.size) {
      conflicts.add(option.nativeId);
      continue;
    }
    budget.copies++;
    budget.bytes += option.size;
    if (budget.copies > maxPayloadReads || budget.bytes > maxPayloadBytes)
      throw new CrmError('conflict', 409);
    const { id: copyId, historyId } = candidate;
    const find = (connection: DatabaseConnection) =>
      boundedPayload(
        connection,
        copies(connection.query)
          .where('f.id', '=', copyId)
          .where('f.historyId', '=', historyId)
          .where('h.profileId', '=', copyProfileId)
          .where('f.version', '=', option.version)
          .where('f.name', '=', option.name)
          .where('f.size', '=', option.size)
          .clearSelect()
          .select('f.payload'),
        option.size,
      );
    const payload = await find(db.connection());
    const fileProof = digest(payload);
    verifyCopies.push(
      async (connection) => fileProof === digest(await find(connection)),
    );
    if (payload === undefined) {
      conflicts.add(option.nativeId);
      continue;
    }
    try {
      const { name, base64 } = copiedProfileAttachment({
        name: option.name,
        size,
        payload,
      });
      const bytes = Buffer.from(base64, 'base64');
      const fingerprint = digest(bytes.toString('base64'));
      const origin = digest(copyId, historyId, copyProfileId, digest(payload));
      const prior = agreed.get(option.nativeId);
      if (!prior) {
        agreed.set(option.nativeId, {
          name,
          bytes,
          format,
          fingerprint,
          origins: [origin],
        });
      } else if (prior.fingerprint !== fingerprint) {
        conflicts.add(option.nativeId);
      } else {
        prior.origins.push(origin);
      }
    } catch (error) {
      if (!(error instanceof CrmError && error.status === 409)) throw error;
      conflicts.add(option.nativeId);
    }
  }
  verifyScan.push(async (current, reader, connection) => {
    if (snapshot !== digest(await lookup(current).execute())) return false;
    const currentVisibility = await profileVisibility(current, reader);
    for (const [id, grant] of grants)
      if (
        grant !==
        digest(
          await readGrant(
            id,
            currentVisibility,
            { query: () => current },
            reader,
          ),
        )
      )
        return false;
    for (const verify of verifyCopies)
      if (!(await verify(connection))) return false;
    return true;
  });
  // Compare every authorized origin before extracting one shared set of bytes.
  // Bind the receipt to the complete set of retained copies, never a last row.
  for (const [id, file] of agreed) {
    if (conflicts.has(id)) continue;
    const text = await readOrderDocumentText(file.name, file.bytes);
    if (
      text.status !== 'ready' ||
      text.format !== file.format ||
      text.truncated
    )
      continue;
    result.set(id, {
      pages: text.pages,
      version: digest(file.origins),
      format: text.format,
      fingerprint: file.fingerprint,
    });
  }
  return result;
}
