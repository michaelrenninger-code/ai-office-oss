import { commercialSelection } from './office-commercial-review.js';
import { nativeEvidenceStamp } from './office-beleg-mail.js';
import { selection, correspondenceView } from './office-vorgang-context.js';
import { provisionedSource } from './office-vorgang-source.js';
import { inspectCases, selectCase } from './office-fall-operations.js';
import { inspectOrder } from './office-beleg-extract.js';
import { flowDefinition } from './office-flows.js';
import { resolveOfficeProfileRules, profileModel, profileTables } from './office-profile.js';
import { createHash } from 'node:crypto';
import type {
  MailService,
  MailMessage,
} from '@nocobase/app-plugin-mail/server';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { conditions, type Actor, requireCapability } from './authorization.js';
import type { CrmService } from './service.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';
import {
  sourceGrant,
  archiveBytes,
  publishEvidence,
  revokeEvidence,
  assignmentState,
  chooseRelationship,
  authorizedSource,
  evidenceView,
  evidenceTarget,
  permittedMessages,
  type EvidenceSource,
  type Scope,
  type Effect,
} from './office-beleg-target.js';
import {
  searchCorrespondence,
  type ReviewedArchiveProvider,
} from './office-beleg-adapter.js';
import {
  editorCommand,
  fenceFlow,
  proposeReviewed,
  reviewSourceHint,
  transactReviewed,
  type EditorTarget,
} from './office-editor-ledger.js';

type Mail = Pick<
  MailService,
  'listAccounts' | 'listMessages' | 'getMessage' | 'getAttachment'
>;
const id = z.string().trim().min(1).max(128);
const base = z.strictObject({ profileId: z.uuid(), relationshipId: id });
const commercialOrigin = z.strictObject({
  sourceVersion: z.string().regex(/^[1-9]\d*$/u),
  fileId: id,
  version: id,
});
export type CommercialOrigin = z.infer<typeof commercialOrigin>;
const search = z.strictObject({
  direction: z.enum(['in', 'out']).optional(),
  days: z.number().int().min(1).max(3650).optional(),
  phrase: z.string().trim().max(200),
  party: z.string().trim().max(100),
  threadId: id.optional(),
  at: z.number().int().optional(),
  documentId: id.optional(),
  positionFileId: id.optional(),
  positionVersion: id.optional(),
  commercial: commercialSelection.optional(),
});
export const evidenceInput = z.discriminatedUnion('action', [
  base.extend({
    action: z.literal('choose'),
    recordInCrm: z.boolean().optional(),
    token: z.string().regex(/^[a-f0-9]{64}$/),
    confirmed: z.literal(true),
  }),
  base.extend({
    action: z.literal('case'),
    token: z.string().regex(/^[a-f0-9]{64}$/),
    confirmed: z.literal(true),
  }),
  base.extend({ action: z.literal('view'), filter: search }),
  base.extend({ action: z.literal('correspondence'), selection }),
  base.extend({ action: z.literal('archive'), fileId: id, version: id.optional() }),
  base.extend({
    action: z.literal('origin'),
    messageId: id,
    commercialOrigin: commercialOrigin.optional(),
  }),
  base.extend({
    action: z.literal('originFile'),
    messageId: id,
    commercialOrigin,
  }),
  base.extend({ action: z.literal('supply'), confirmed: z.literal(true) }),
  base.extend({
    action: z.literal('propose'),
    answers: z.record(id, z.iso.date()).optional(),
    flowId: z.uuid(),
    revision: z.number().int().positive(),
    sequence: z.number().int().positive(),
    priorityChoice: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    choices: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .min(1)
      .max(100),
  }),
  z.strictObject({
    action: z.literal('review'),
    command: editorCommand,
    profileId: z.uuid().optional(),
    relationshipId: id.optional(),
  }),
]);
function denied(): never {
  throw new CrmError('forbidden', 403);
}
function journal(e: Effect): Effect {
  return {
    ...e,
    payload: {
      evidenceDigest: token(e),
      ...((e.payload as { priority?: string }).priority === 'Hoch'
        ? { priority: 'Hoch' }
        : {}),
    },
  };
}
function archiveFile(e: Effect) {
  if (e.operation !== 'file') return;
  const file = e.payload as {
    archiveProviderId?: string;
    archiveRootId?: string;
    folderId: string;
    fileId: string;
    name: string;
    version: string;
  };
  if (file.archiveProviderId) return file;
}
function token(e: Effect) {
  return createHash('sha256').update(JSON.stringify(e)).digest('hex');
}
const required = {
  field: 'Tabelle ändern',
  task: 'Aufgabe',
  reservation: 'Aufgabe',
  draft: 'Entwurf',
  label: 'Mailtext',
  note: 'Tabelle ändern',
  file: 'Datei ablegen',
};
type MailFence = (q: QueryAdapter, d: EvidenceSource) => Promise<void>;
async function grants(
  service: CrmService,
  actor: Actor,
  q: QueryAdapter,
  s: Scope,
  mail: Mail | undefined,
  fence?: MailFence,
) {
  const { d, version } = await sourceGrant(q, s);
  return liveGrants(service, actor, q, s, mail, d, version, fence);
}
function isEmployed(value: unknown) {
  return value === true || value === 1;
}
async function liveGrants(
  service: CrmService,
  actor: Actor,
  q: QueryAdapter,
  s: Scope,
  mail: Mail | undefined,
  d: EvidenceSource,
  version: string,
  fence?: MailFence,
) {
  if (s.userId !== actor.id) return denied();
  const r = d.relation;
  const company = await service.get(actor, 'companies', r.companyId, q);
  const contact = await service.get(actor, 'contacts', r.contactId, q);
  if (
    !company.name ||
    contact.companyId !== r.companyId ||
    typeof contact.email !== 'string' ||
    contact.email.toLowerCase() !== r.address.toLowerCase()
  )
    return denied();
  // Current employment is required for approval and effects. Historical
  // correspondence still uses the original relationship and read grants.
  let currentEmployment = isEmployed(contact.employed);
  const now = Date.now();
  for (const recipient of d.forwarding ?? []) {
    if (
      !d.rows.includes(recipient.orderId) ||
      !d.rows.includes(recipient.contactId) ||
      !d.rows.includes(recipient.companyId) ||
      recipient.from > now ||
      recipient.until <= now
    )
      continue;
    const to = await service.get(actor, 'contacts', recipient.contactId, q);
    const firm = await service.get(actor, 'companies', recipient.companyId, q);
    if (
      !firm.name ||
      to.companyId !== recipient.companyId ||
      typeof to.email !== 'string' ||
      to.email.toLowerCase() !== recipient.address.toLowerCase()
    )
      return denied();
    currentEmployment = currentEmployment && isEmployed(to.employed);
  }
  const pref = await q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', 'office.r14.' + s.profileId + '.5.0')
    .executeTakeFirst();
  const rights = jsonValue(pref?.value) as Record<string, string> | undefined;
  const actions = new Set(
    rights?.['Aktionen je Profil']?.split(',').map((a) => a.trim()),
  );
  if (
    !rights ||
    !['Team', 'Eigentümer', 'Leser'].includes(rights['Rolle der Testperson']) ||
    !actions.has('Tabelle lesen') ||
    !actions.has('Mailtext')
  )
    return denied();
  const links = await q
    .selectFrom('userPreferences')
    .select('value')
    .where('userId', '=', actor.id)
    .where('key', '=', 'office.r14.' + s.profileId + '.2.0')
    .executeTakeFirst();
  const services = jsonValue(links?.value) as
    Record<string, string> | undefined;
  const connected = new Set(
    services?.['Verbundene Dienste']?.split(',').map((a) => a.trim()),
  );
  if (!connected.has('Mail')) return denied();
  if (!connected.has('Drive')) actions.delete('Datei ablegen');
  const profile = await q
    .selectFrom('officeProfileData')
    .select(['model', 'revision'])
    .where('ownerId', '=', actor.id)
    .where('profileId', '=', s.profileId)
    .executeTakeFirst();
  if (!profile) return denied();
  const model = profileModel.parse(jsonValue(profile.model));
  const tables = profileTables(
    model,
    undefined,
    rights['Rolle der Testperson'],
  );
  const writable = new Set<string>();
  for (const line of d.lines) {
    if (!d.rows.includes(line.lineId)) continue;
    const table = tables.find((t) => t.id === 'profile:' + line.tableId);
    if (
      !table ||
      [line.requestedDateFieldId, line.confirmedDateFieldId].some(
        (id) =>
          d.fields.includes(id) &&
          !table.readable.some((f) => f.id === id && f.type === 'Datum'),
      )
    )
      return denied();
    if (
      table.bindings.some(
        (f) => f.id === line.requestedDateFieldId && f.type === 'Datum',
      )
    )
      writable.add(line.lineId);
  }
  if (
    (d.dossier && (!d.readFiles || !actions.has('Wissen'))) ||
    (d.readFiles && !actions.has('Anhänge')) ||
    (d.readPrices && !actions.has('Preis'))
  )
    return denied();
  if (fence) await fence(q, d);
  else if (
    !mail ||
    !(await mail.listAccounts({ actorId: actor.id })).some(
      (a) =>
        a.id === d.accountId &&
        a.userId === actor.id &&
        a.status === 'active' &&
        a.address.toLowerCase() === d.alias.toLowerCase(),
    )
  )
    return denied();
  if (!currentEmployment || rights['Rolle der Testperson'] === 'Leser')
    actions.delete('Freigeben');
  const allowed = (e: Effect) =>
    actions.has('Freigeben') &&
    actions.has(required[e.operation]) &&
    (e.operation !== 'reservation' || connected.has('Kalender')) &&
    (e.operation !== 'field' || writable.has(e.targetId));
  // Only the CRM relationship checked above may select a customer's override.
  const context = model.rules?.length
    ? await resolveOfficeProfileRules({query:()=>q}, actor, s.profileId, async()=>r.companyId)
    : undefined;
  if (context && context.revision !== Number(profile.revision)) return denied();
  const stamp = createHash('sha256')
    .update(JSON.stringify([
      version,
      rights,
      services,
      profile.revision,
      context?.stamp,
      currentEmployment,
    ]))
    .digest('hex');
  return {
    d,
    actions,
    allowed,
    stamp,
    ruleContext: context?.rules.length ? {revision:context.revision, rules:context.rules} : undefined,
    tables: tables
      .map((t) => ({
        id: t.id,
        name: t.name,
        fields: t.readable.filter((f) => d.fields.includes(f.id)),
      }))
      .filter((t) => t.fields.length),
    identity: {
      company: String(company.name),
      reference: r.customerNumber,
      source: r.sourceId,
      numberRange: r.numberRangeId,
      address: r.address,
      role: r.role,
      validFrom: r.from,
      validUntil: r.until,
    },
  };
}
function matches(
  d: EvidenceSource,
  ref: EvidenceSource['messages'][number],
  full: MailMessage | undefined,
) {
  if (
    !full ||
    full.id !== ref.messageId ||
    full.accountId !== d.accountId ||
    full.draft ||
    !full.folderIds.includes(ref.folderId) ||
    full.contentStatus === 'deferred' ||
    full.contentStatus === 'failed' ||
    full.text !== ref.text ||
    full.conversationId !== (ref.threadId || undefined)
  )
    return false;
  const sender = full.from?.address.toLowerCase(),
    to = full.to.map((a) => a.address.toLowerCase());
  const remote = (ref.historical?.address ?? d.relation.address).toLowerCase(),
    own = d.alias.toLowerCase();
  return ref.direction === 'in'
    ? sender === remote && to.includes(own)
    : sender === own && to.includes(remote);
}
async function checkOriginals(
  mail: Mail,
  d: EvidenceSource,
  importing = d.providerVerified === true,
  capture?: {
    fileId: string;
    receive: (bytes: Buffer) => void;
  },
) {
  const ctx = { actorId: d.scope.userId };
  const permitted = permittedMessages(d);
  if (permitted.length > 100) return denied();
  const originals = new Map<string, MailMessage>();
  for (const m of permitted) {
    const full = await mail.getMessage(ctx, d.accountId, m.messageId);
    if (!full || !matches(d, m, full)) return denied();
    if (
      importing &&
      Date.parse(
        (m.direction === 'in' ? full.receivedAt : full.sentAt) ?? '',
      ) !== m.at
    )
      return denied();
    originals.set(m.messageId, full);
  }
  if (!d.readFiles) return originals;
  for (const f of d.files) {
    if (
      !f.readable ||
      !d.rows.includes(f.id) ||
      (!importing && (f.kind === 'logo' || f.kind === 'unknown'))
    )
      continue;
    const full = originals.get(f.messageId);
    const meta = full?.attachments.filter(
      (a) => a.id === f.id && a.messageId === f.messageId,
    );
    if (
      !meta ||
      meta.length !== 1 ||
      meta[0].fileName !== f.name ||
      meta[0].size > 512000 ||
      meta[0].contentType !== f.mime
    )
      return denied();
    const content = await mail.getAttachment(
      ctx,
      d.accountId,
      f.messageId,
      f.id,
    );
    const reader = content.stream.getReader();
    const sha = createHash('sha256');
    const chunks: Buffer[] | undefined =
      capture?.fileId === f.id ? [] : undefined;
    let length = 0;
    try {
      if (content.fileName !== f.name || content.contentType !== f.mime)
        return denied();
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > 512000) return denied();
        sha.update(chunk.value);
        chunks?.push(Buffer.from(chunk.value));
      }
      if (!length || length !== meta[0].size || sha.digest('hex') !== f.digest)
        return denied();
      if (chunks) capture?.receive(Buffer.concat(chunks, length));
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  return originals;
}
function positionFiles(d: EvidenceSource) {
  if (!d.providerVerified || !d.readFiles) return [];
  const incoming = new Set(
    permittedMessages(d).filter((m) => m.direction === 'in' && !m.automatic).map((m) => m.messageId),
  );
  return d.files.filter((file) =>
    file.wishTable && file.readable && file.kind === 'order' && file.version &&
    file.tenantId === d.scope.tenantId &&
    file.profileId === d.scope.profileId &&
    file.userId === d.scope.userId &&
    file.relationshipId === d.scope.relationshipId &&
    d.rows.includes(file.id) && incoming.has(file.messageId),
  );
}

// Return field locations only for a currently visible original and position.
async function positionEvidence(
  d: EvidenceSource,
  documentId: string,
  view: Pick<Awaited<ReturnType<typeof evidenceView>>, 'rows' | 'priceReviews'>,
  version?: string,
) {
  const files = positionFiles(d).filter((file) => file.id === documentId &&
    (version === undefined || file.version === version),
  );
  if (files.length !== 1) return;
  const [file] = files;
  const bytes = Buffer.from(file.base64, 'base64');
  if (createHash('sha256').update(bytes).digest('hex') !== file.digest) return;
  const parsed = await inspectOrder(file.mime, bytes);
  if (parsed.status !== 'proposal') return;
  const lines = parsed.rows.flatMap(({ wish, terms, fields }) => {
    const matches = d.lines.filter(
      (line) =>
        line.orderId === file.orderId &&
        line.orderNumber === wish.orderNumber &&
        line.lineNumber === wish.lineNumber &&
        line.plantId === wish.plantId &&
        line.sku === wish.sku &&
        line.quantity === wish.quantity &&
        line.unit === wish.unit &&
        line.tenantId === d.scope.tenantId &&
        line.profileId === d.scope.profileId &&
        line.relationshipId === d.scope.relationshipId &&
        line.companyId === d.relation.companyId &&
        line.contactId === d.relation.contactId &&
        d.rows.includes(line.lineId),
    );
    if (matches.length !== 1) return [];
    const [line] = matches;
    const visible = view.rows.find(
      (row) =>
        row.lineId === line.lineId &&
        row.orderId === line.orderId &&
        Object.hasOwn(row.values, line.requestedDateFieldId),
    );
    if (!visible) return [];
    if (terms) {
      if (
        !d.readPrices ||
        !view.priceReviews.some(
          (review) =>
            review.fileId === file.id &&
            review.version === file.version &&
            review.lineId === line.lineId &&
            review.revision === visible.revision,
        )
      )
        return [];
    } else if (
      file.unreadablePages?.length ||
      !d.evidence.some(
        (evidence) =>
          evidence.readable &&
          !evidence.quoted &&
          evidence.documentId === file.id &&
          evidence.messageId === file.messageId &&
          evidence.version === file.version &&
          evidence.accountId === d.accountId &&
          evidence.revision === line.revision &&
          evidence.sourceId === line.sourceId &&
          evidence.numberRangeId === line.numberRangeId &&
          evidence.customerNumber === line.customerNumber &&
          evidence.orderNumber === wish.orderNumber &&
          evidence.lineNumber === wish.lineNumber &&
          evidence.plantId === wish.plantId &&
          evidence.requestedDate === wish.requestedDate &&
          evidence.tenantId === d.scope.tenantId &&
          evidence.profileId === d.scope.profileId,
      )
    )
      return [];
    return [{ lineId: line.lineId, revision: visible.revision, fields }];
  });
  if (lines.length)
    return {
      fileId: file.id,
      version: file.version,
      messageId: file.messageId,
      digest: file.digest,
      orderId: file.orderId,
      pagination: parsed.pagination,
      lines,
    };
}
// Search only permitted message IDs, never a mailbox selected by the request.
export async function searchMailbox(
  mail: Mail,
  d: EvidenceSource,
  filter: z.infer<typeof search>,
) {
  const ctx = { actorId: d.scope.userId };
  const cutoff = filter.days ? Date.now() - filter.days * 86400000 : -Infinity;
  const allowed = new Map(
    permittedMessages(d)
      .filter(
        (m) =>
          m.at >= cutoff &&
          (!filter.direction || m.direction === filter.direction),
      )
      .filter(
        (m) => filter.threadId === undefined || m.threadId === filter.threadId,
      )
      .map((m) => [m.messageId, m]),
  );
  const found: EvidenceSource['messages'] = [];
  const seen = new Set<string>();
  let cursor: string | undefined,
    complete = false,
    skipped = false;
  for (let page = 0; page < 20; page++) {
    const batch = await mail.listMessages(ctx, {
      accountIds: [d.accountId],
      folderIds: d.folderIds,
      conversationId: filter.threadId,
      limit: 50,
      cursor,
    });
    for (const m of batch.items) {
      const ref = allowed.get(m.id);
      if (
        !ref ||
        m.accountId !== d.accountId ||
        m.draft ||
        !m.folderIds.includes(ref.folderId) ||
        seen.has(m.id)
      )
        continue;
      const full = await mail.getMessage(ctx, d.accountId, m.id);
      if (!matches(d, ref, full)) {
        skipped = true;
        continue;
      }
      seen.add(m.id);
      found.push(ref);
    }
    if (!batch.nextCursor) {
      complete = true;
      break;
    }
    if (batch.nextCursor === cursor) break;
    cursor = batch.nextCursor;
  }
  return searchCorrespondence(
    d.scope,
    { ...filter, accountId: d.accountId },
    found,
    complete && !skipped && seen.size === allowed.size,
  );
}
export async function evidenceAction(
  service: CrmService,
  actor: Actor,
  mail: Mail | undefined,
  input: z.infer<typeof evidenceInput>,
  archive?: ReviewedArchiveProvider,
) {
  await requireCapability(actor, 'manage', 'settings');
  if (
    actor.origin ||
    actor.via ||
    process.env.OFFICE_LOCAL_PROBES !== '1' ||
    process.env.APP_SERVER_HOST !== '127.0.0.1' ||
    process.env.APP_SERVER_PORT !== '14914'
  )
    return denied();
  const tenantId = process.env.OFFICE_TENANT_ID || 'main';
  const db = service.database;
  type ArchiveFile = NonNullable<ReturnType<typeof archiveFile>>;
  const archiveAvailable = async (file: ArchiveFile, d: EvidenceSource) => {
    if (
      !d.providerVerified ||
      !archive ||
      archive.id !== file.archiveProviderId ||
      !file.archiveRootId
    )
      return false;
    try {
      return await archive.resolveWithinRoot(
        d.scope,
        file.archiveRootId,
        file.folderId,
      );
    } catch {
      return false;
    }
  };
  const currentScope = (e: Effect, strict = false) =>
    e.tenantId === tenantId &&
    (input.action !== 'review' ||
      (((!strict && input.profileId === undefined) ||
        input.profileId === e.profileId) &&
        ((!strict && input.relationshipId === undefined) ||
          input.relationshipId === e.relationshipId)));
  let fence: MailFence | undefined;
  const preload = async (d: EvidenceSource, importing = d.providerVerified === true) => {
    if (!mail) return denied();
    if (await db.builder().hasCollection('mailAccounts')) {
      const expected = await nativeEvidenceStamp(db.query(), d);
      fence = async (q, current) => {
        if (expected !== await nativeEvidenceStamp(q, current)) return denied();
      };
    }
    return checkOriginals(mail, d, importing);
  };
  const target: EditorTarget = {
    async canReplay(q, e) {
      if (!currentScope(e)) return false;
      const { allowed, d } = await grants(service, actor, q, e, mail, fence);
      if (!mail || !currentScope(e, d.providerVerified)) return false;
      if (!fence) await checkOriginals(mail, d);
      return (
        allowed(e) &&
        d.services.includes(e.operation) &&
        d.actions.includes(e.operation) &&
        d.ruleVersion === e.ruleVersion &&
        (await authorizedSource(q, e)).version === e.sourceVersion
      );
    },
    async reload(q, e) {
      if (!currentScope(e)) return denied();
      const { allowed, d } = await grants(service, actor, q, e, mail, fence);
      if (!allowed(e) || !mail || !currentScope(e, d.providerVerified))
        return denied();
      if (!fence) await checkOriginals(mail, d);
      const fresh = await evidenceTarget.reload(q, e);
      const file = fresh && archiveFile(fresh.effect);
      if (file && !(await archiveAvailable(file, d))) return denied();
      if (!fresh || !(e.payload as { evidenceDigest?: string }).evidenceDigest)
        return fresh;
      return { ...fresh, effect: journal(fresh.effect) };
    },
    async apply(q, key, e) {
      const digest = (e.payload as { evidenceDigest?: string }).evidenceDigest;
      if (digest) {
        const fresh = await evidenceTarget.reload(q, e);
        if (!fresh || token(fresh.effect) !== digest) return denied();
        e = fresh.effect;
      }
      const { allowed } = await grants(service, actor, q, e, mail, fence);
      if (!allowed(e)) return denied();
      const receipt = await evidenceTarget.apply(q, key, e, archive);
      if (
        e.operation === 'note' &&
        (e.payload as { noteTarget?: string }).noteTarget === 'synthetic-crm'
      ) {
        const { d } = await authorizedSource(q, e);
        const note = e.payload as {
          companyId: string;
          reservationId?: string;
          externalId?: string;
          request?: string;
          section?: string;
          reason?: string;
          correctedSubject?: string;
          internal?: string;
          question?: string;
          version?: string;
        };
        if (
          !d.providerVerified ||
          note.companyId !== d.relation.companyId ||
          ![d.alias, d.relation.address].every((address) =>
            address.toLowerCase().endsWith('.invalid'),
          )
        )
          return denied();
        const body = note.reservationId
          ? 'Terminreservierung · ' +
            (note.externalId ?? note.reservationId) +
            ' · ' +
            note.request
          : [
              note.section,
              note.version,
              note.correctedSubject,
              note.reason,
              note.question,
              note.internal,
            ]
              .filter(Boolean)
              .join(' · ');
        const saved = await service.addCommentIn(
          actor,
          q,
          'companies',
          note.companyId,
          body,
        );
        if (typeof saved.id !== 'string' || !saved.id) return denied();
        return saved.id;
      }
      if (e.operation !== 'task') return receipt;
      const task = e.payload as {
        taskTarget?: string;
        owner: string;
        companyId: string;
        title: string;
        dueAt: number | string | null;
        priority?: string;
      };
      if (task.taskTarget !== 'synthetic-crm') return receipt;
      const { d } = await authorizedSource(q, e);
      if (
        !d.providerVerified ||
        task.owner !== actor.id ||
        task.companyId !== d.relation.companyId ||
        ![d.alias, d.relation.address].every((address) =>
          address.toLowerCase().endsWith('.invalid'),
        )
      )
        return denied();
      const saved = await service.save(
        actor,
        'tasks',
        {
          name: task.title,
          companyId: task.companyId,
          ownerId: actor.id,
          ...(task.priority === 'Hoch' ? { priority: 'p1' } : {}),
          ...(task.dueAt === null
            ? {}
            : { dueAt: new Date(task.dueAt).toISOString() }),
        },
        undefined,
        q,
      );
      if (typeof saved.id !== 'string' || !saved.id) return denied();
      return saved.id;
    },
  };
  // Resolve native authorization after loading provider originals and before
  // the write transaction, since SQLite and the authorizer share a connection.
  const prepareWriteActor = async () => {
    if (actor.decisions || !actor.scope) return;
    actor = { ...actor, scope: service.authz.for(actor.scope.identity) };
    await requireCapability(actor, 'manage', 'settings');
    const decisions: NonNullable<Actor['decisions']> = {};
    for (const [entity, action] of [
      ['companies', 'read'],
      ['contacts', 'read'],
      ['tasks', 'read'],
      ['tasks', 'create'],
    ] as const) {
      decisions[entity + '.' + action] = await conditions(
        actor,
        entity,
        action,
      ).catch(() => null);
    }
    actor = {
      ...actor,
      decisions,
      capabilities: { ...actor.capabilities, 'settings.manage': true },
      users:
        input.action === 'review' && input.command.action === 'execute'
          ? await service.users(actor)
          : actor.users,
    };
  };
  if (input.action === 'review') {
    if (input.command.action !== 'cancel') {
      const q = db.query();
      const effect = await reviewSourceHint(q, tenantId, actor, input.command.id);
      if (!effect || !currentScope(effect)) return denied();
      const { d } = await grants(service, actor, q, effect, mail);
      if (!currentScope(effect, d.providerVerified)) return denied();
      await preload(d);
    }
    await prepareWriteActor();
    return transactReviewed(db, actor, tenantId, input.command, target);
  }
  const scope = {
    userId: actor.id,
    tenantId,
    profileId: input.profileId,
    relationshipId: input.relationshipId,
  };
  if (input.action === 'supply') {
    const batch = await provisionedSource(scope);
    if (!batch.revoked) {
      await liveGrants(service, actor, db.query(), scope, mail, batch.source, String(batch.expectedRevision));
      await preload(batch.source, true);
    }
    await prepareWriteActor();
    return db.transaction(async ({ query }) => {
      // Join the same revision stream as profile schema edits and execution.
      // Acquire it before any reads of field definitions in this transaction.
      await fenceFlow(query, actor.id, 'profile:' + scope.profileId);
      const { expectedRevision, revoked } = batch;
      if (revoked) {
        await revokeEvidence(query, scope, expectedRevision);
        return { sourceRevision: expectedRevision + 1, revoked };
      }
      if (!mail) return denied();
      const { source } = batch;
      const live = await liveGrants(
        service,
        actor,
        query,
        scope,
        mail,
        source,
        String(expectedRevision),
        fence,
      );
      const messages = permittedMessages(source);
      if (
        !live.actions.has('Freigeben') ||
        !messages.length ||
        messages.length !== source.messages.length ||
        new Set(messages.map((m) => m.messageId)).size !== messages.length ||
        source.expiresAt <= Date.now()
      )
        return denied();
      if (!fence) await checkOriginals(mail, source, true);
      if (source.expiresAt <= Date.now()) return denied();
      await publishEvidence(
        query,
        { ...source, providerVerified: true },
        expectedRevision,
      );
      return { sourceRevision: expectedRevision + 1, revoked };
    });
  }
  const q = db.query();
  const { d, actions, allowed, stamp, identity } = await grants(
    service,
    actor,
    q,
    scope,
    mail,
  );
  if (!mail) return denied();
  let originalBytes: Buffer | undefined;
  const originals = ['choose', 'case', 'propose'].includes(input.action)
    ? await preload(d)
    : await checkOriginals(
        mail,
        d,
        undefined,
        input.action === 'originFile'
          ? {
              fileId: input.commercialOrigin.fileId,
              receive: (bytes) => {
                originalBytes = bytes;
              },
            }
          : undefined,
      );
  if (input.action === 'choose') {
    await prepareWriteActor();
    return db.transaction(async ({ query }) => {
      const live = await grants(service, actor, query, scope, mail, fence);
      if (!live.actions.has('Freigeben')) return denied();
      if (!fence) await checkOriginals(mail, live.d);
      await chooseRelationship(query, scope, input.token);
      if (input.recordInCrm) {
        const src = live.d;
        if (
          src.noteTarget !== 'synthetic-crm' ||
          !src.providerVerified ||
          !src.assignment ||
          !src.services.includes('note') ||
          !src.actions.includes('note') ||
          !live.actions.has('Tabelle ändern') ||
          ![src.alias, src.relation.address].every((a) =>
            a.toLowerCase().endsWith('.invalid'),
          )
        )
          return denied();
        const receipt = await service.addCommentIn(
          actor,
          query,
          'companies',
          src.relation.companyId,
          'Mailzuordnung · ' +
            src.assignment.messageId +
            ' · ' +
            src.relation.contactId,
        );
        if (!receipt.id) return denied();
      }
      return {
        status: 'completed' as const,
        id: input.token,
        revision: 1,
        receipts: [input.token],
      };
    });
  }
  const pending = await assignmentState(q, scope);
  if (pending) {
    if (input.action !== 'view' || !actions.has('Freigeben')) return denied();
    return {
      pending: {
        ...pending,
        recordInCrm: Boolean(
          d.providerVerified &&
          d.noteTarget === 'synthetic-crm' &&
          d.services.includes('note') &&
          d.actions.includes('note') &&
          actions.has('Tabelle ändern'),
        ),
      },
      identity,
    };
  }
  if (input.action === 'correspondence' || input.action === 'archive') {
    if (!d.providerVerified) return denied();
    const response =
      input.action === 'archive'
        ? d.readPrices && actions.has('Datei ablegen')
          ? {
              archived: await archiveBytes(
                q,
                d,
                input.fileId,
                input.version,
                archive,
              ),
            }
          : denied()
        : {
            correspondence: correspondenceView(
              d,
              permittedMessages(d),
              (await authorizedSource(q, scope)).version,
              input.selection,
            ),
          };
    if ((await grants(service, actor, q, scope, mail)).stamp !== stamp)
      return denied();
    return response;
  }
  if (input.action === 'origin' || input.action === 'originFile') {
    const original = originals.get(input.messageId);
    if (!original) return denied();
    const current = await grants(service, actor, q, scope, mail);
    const citation = input.commercialOrigin;
    let file: EvidenceSource['files'][number] | undefined;
    if (citation) {
      const currentSource = await authorizedSource(q, scope);
      const candidates = current.d.files.filter(
        (file) =>
          file.id === citation.fileId &&
          file.version === citation.version &&
          file.messageId === input.messageId &&
          file.readable,
      );
      if (
        currentSource.version !== citation.sourceVersion ||
        !current.d.readFiles ||
        !current.d.rows.includes(citation.fileId) ||
        candidates.length !== 1
      )
        return denied();
      file = candidates[0];
    }
    if (
      current.stamp !== stamp ||
      (await authorizedSource(q, scope)).d.ruleVersion !== d.ruleVersion
    )
      return denied();
    const downloadable =
      file && current.d.providerVerified && current.d.readPrices;
    if (input.action === 'originFile') {
      if (!downloadable || !file || !originalBytes) return denied();
      if (createHash('sha256').update(originalBytes).digest('hex') !== file.digest)
        return denied();
      return {
        originFile: {
          name: file.name,
          digest: file.digest,
          base64: originalBytes.toString('base64'),
        },
      };
    }
    return {
      original: {
        id: original.id,
        subject: d.readPrices ? original.subject : undefined,
        historical: d.messages.find((m) => m.messageId === original.id)
          ?.historical,
        text: d.readPrices
          ? (original.text ?? '')
          : 'Originaltext ohne Preisrecht ausgeblendet.',
        at: d.messages.find((m) => m.messageId === original.id)!.at,
        ...(downloadable &&
          file && { attachment: { name: file.name, digest: file.digest } }),
      },
    };
  }
  if (input.action === 'case') {
    await prepareWriteActor();
    return db.transaction(async ({ query }) => {
      const live = await grants(service, actor, query, scope, mail, fence);
      if (!live.actions.has('Freigeben')) return denied();
      if (!fence) await checkOriginals(mail, live.d);
      const { caseView } = await inspectCases(query, scope, live.actions);
      const choice = caseView.choices.find((c) => c.token === input.token);
      if (!choice) return denied();
      const result = await selectCase(query, scope, live.actions, input.token);
      if (result.revision === choice.revision)
        return {
          status: 'unchanged' as const,
          revision: result.revision,
          receipts: [],
          id: input.token,
        };
      return {
        status:
          choice.kind === 'visit' ||
          choice.kind === 'resume' ||
          choice.kind === 'series'
            ? ('staged' as const)
            : ('completed' as const),
        revision: result.revision,
        receipts: [input.token],
        id: input.token,
      };
    });
  }
  const { effects: available, caseView } = await inspectCases(
    q,
    scope,
    actions,
  );
  const permitted = available.filter(allowed);
  const effects: Effect[] = [];
  const blockedArchives: ArchiveFile[] = [];
  for (const effect of permitted) {
    const file = archiveFile(effect);
    if (file && !(await archiveAvailable(file, d))) blockedArchives.push(file);
    else effects.push(effect);
  }
  if (input.action === 'view') {
    if (input.filter.documentId && !actions.has('Wissen')) return denied();
    const commercial = input.filter.commercial;
    const view = await evidenceView(q, scope, {
      ...input.filter,
      ...(commercial && !actions.has('Wissen')
        ? { commercial: { ...commercial, quoteIds: undefined } }
        : {}),
    });
    const positionId = input.filter.positionFileId ?? input.filter.documentId;
    const position = positionId
      ? await positionEvidence(d, positionId, view, input.filter.positionVersion)
      : undefined;
    const result =
      input.filter.phrase && mail
        ? await searchMailbox(mail, d, input.filter)
        : view.mail;
    const check = await grants(service, actor, q, scope, mail);
    if (
      check.stamp !== stamp ||
      check.d.ruleVersion !== d.ruleVersion ||
      view.version !== (await authorizedSource(q, scope)).version
    )
      return denied();
    return {
      ...view,
      positionFiles: positionFiles(d).map(({ id, name, version, orderId }) => ({
        id, name, version,
        ...(d.rows.includes(orderId) ? { orderId } : {}),
      })),
      ...(position ? { positionEvidence: position } : {}),
      clarifyDates: d.context?.clarifyDates,
      tables: check.tables,
      ruleContext:check.ruleContext,
      archive: d.readPrices && actions.has('Datei ablegen') ? view.archive : [],
      questions: [
        ...view.questions,
        ...blockedArchives.map((file) => ({
          fileId: file.fileId,
          name: file.name,
          version: file.version,
          reason: 'unavailable' as const,
        })),
      ],
      context: d.providerVerified
        ? correspondenceView(d, permittedMessages(d), view.version)
        : undefined,
      savedWork: view.savedWork.filter((item) =>
        actions.has(required[item.operation as Effect['operation']]),
      ),
      identity,
      caseView,
      mail: result,
      choices: effects.map((e) => {
        const payload = e.payload as {
          fileId?: string;
          version?: string;
          digest?: string;
          positionReview?: unknown[];
          messageId?: string;
          request?: string;
          source?: string;
          attachments?: ({ id: string } | string)[];
          history?: { messageId: string }[];
        };
        const refs = new Set([
          payload.messageId,
          payload.source,
          payload.request,
          payload.history?.[0]?.messageId,
        ]);
        const files = new Set([
          payload.fileId,
          ...(payload.attachments ?? []).map((a) =>
            typeof a === 'string' ? a : a.id,
          ),
        ]);
        for (const f of d.files)
          if (files.has(f.id) && f.readable && d.rows.includes(f.id))
            refs.add(f.messageId);
        const positionOriginal = payload.positionReview?.length
          ? d.files.find((file) =>
              file.id === payload.fileId &&
              file.version === payload.version &&
              file.digest === payload.digest &&
              d.rows.includes(file.orderId),
            )
          : undefined;
        return {
          ...(d.providerVerified
            ? {
                messages: permittedMessages(d)
                  .filter((m) => refs.has(m.messageId))
                  .map((m) => m.messageId),
              }
            : {}),
          id: token(e),
          operation: e.operation,
          target: e.targetId,
          detail: positionOriginal ? { ...payload, orderId: positionOriginal.orderId } : e.payload,
        };
      }),
    };
  }
  // Resolve each requested token exactly once, preserving server execution order.
  const remaining = new Set(input.choices);
  if (remaining.size !== input.choices.length) return denied();
  const selected = effects.filter((effect) => {
    const key = token(effect);
    if (!input.choices.includes(key)) return false;
    if (!remaining.delete(key)) return denied();
    return true;
  });
  if (remaining.size) return denied();
  if (
    d.providerVerified &&
    selected.some((effect) => effect.operation === 'field')
  ) {
    if (
      d.context?.clarifyDates &&
      selected.some(
        (e) =>
          e.operation === 'field' &&
          input.answers?.[e.targetId] !==
            (e.payload as { target: { value: string } }).target.value,
      )
    )
      return denied();
    const row = await q
      .selectFrom('officeFlowVersions')
      .select('definition')
      .where('ownerId', '=', actor.id)
      .where('flowId', '=', input.flowId)
      .where('revision', '=', input.revision)
      .executeTakeFirst();
    const flow = flowDefinition.safeParse(jsonValue(row?.definition));
    if (!flow.success || flow.data.profileId !== scope.profileId)
      return denied();
    if (
      selected.some((effect) => {
        if (effect.operation !== 'field') return false;
        const { target } = effect.payload as {
          target: { tableId: string; fieldId: string };
        };
        return !flow.data.mapping.some(
          ({ binding }) =>
            binding?.table === target.tableId &&
            binding.field === target.fieldId &&
            binding.type === 'Datum',
        );
      })
    )
      return denied();
  }
  // Capture UI tokens before priority or journal projection changes the payload.
  const selectedTokens = selected.map(token);
  if (input.priorityChoice) {
    const task = selected.find(
      (e) => e.operation === 'task' && token(e) === input.priorityChoice,
    );
    if (!task) return denied();
    task.payload = { ...(task.payload as object), priority: 'Hoch' };
  }
  await prepareWriteActor();
  const proposal = await proposeReviewed(
    db,
    actor,
    tenantId,
    {
      start: {
        actorId: actor.id,
        tenantId,
        profileId: scope.profileId,
        flowId: input.flowId,
        revision: input.revision,
        sequence: input.sequence,
        eventId: input.choices.join('.'),
      },
      effects: d.providerVerified ? selected.map(journal) : selected,
      expiresAt: Math.min(d.expiresAt, Date.now() + 600000),
    },
    target,
  );
  // The client's click order can differ from the server's execution order.
  return proposal.remaining
    ? { ...proposal, pendingChoices: proposal.remaining.map((i) => selectedTokens[i]) }
    : proposal;
}
