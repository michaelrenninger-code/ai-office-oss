import {
  commercialOffer,
  commercialReview,
  commercialSelection,
  type CommercialReport,
  type CommercialSelection,
} from './office-commercial-review.js';
import { validateContext, type Context } from './office-vorgang-context.js';
import { reviewKey } from './office-fall-process.js';
import { balance } from './office-fall-ledger.js';
import { dossierData, type Dossier } from './office-vorgang-dossier.js';
import { assessPosition, compareThreshold } from './office-beleg-position.js';
import {
  matchesPositionCells,
  readPositionOriginal,
  resolvePositionFacts,
  type PositionFact,
} from './office-beleg-position-facts.js';
import { safePart } from './office-file-rule.js';
import {
  inspectCredit,
  inspectDelivery,
  inspectOrder,
  type OrderProposal,
} from './office-beleg-extract.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { QueryAdapter } from '@nocobase/db';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';
import {
  archiveReviewedOriginal,
  executeReviewed,
  type ReviewedArchiveProvider,
  knowledgeAt,
  patchRow,
  planDrafts,
  planFiles,
  planLabels,
  projectRow,
  reconcileOrders,
  resolveIdentity,
  searchCorrespondence,
} from './office-beleg-adapter.js';
import type { CasePlan } from './office-fall-operations.js';
import { ledgerHead } from './office-editor-store.js';
import { prepareSeries, packetReview } from './office-vorgang-series.js';
import { followUp } from './office-fall-time.js';
import { caseStream } from './office-vorgang-case.js';
import {
  reservations,
  taskSuggestions,
  visitTasks,
} from './office-fall-process.js';

export type Effect = Parameters<typeof executeReviewed>[0]['effect'];
export type Scope = Parameters<typeof planFiles>[0];
type Message = Parameters<typeof planLabels>[1][number];
type Relation = Parameters<typeof resolveIdentity>[2][number];
type Op = Effect['operation'];
type File = Parameters<typeof planFiles>[2][number] & {
  base64: string;
  name: string;
  messageId: string;
  mime: string;
  wishTable?: boolean;
  unreadablePages?: number[];
  reviewReason?: string;
  // Derived only from verified original bytes, never accepted from a source feed.
  pricedRows?: OrderProposal[];
  creditRow?: NonNullable<Awaited<ReturnType<typeof inspectCredit>>>;
  deliveryRow?: NonNullable<Awaited<ReturnType<typeof inspectDelivery>>>;
};
type Line = Parameters<typeof reconcileOrders>[3][number] & {
  commercial?: NonNullable<OrderProposal['terms']> & {
    cancelled: boolean;
    cancelledAt?: number;
    cancelledQuantity?: number;
    deliveries: Parameters<typeof assessPosition>[3];
    related?: Parameters<typeof assessPosition>[4];
    threshold?: Parameters<typeof compareThreshold>[1];
  };
};
type Column = Parameters<typeof patchRow>[2]['fields'][number];
export type PriceIssue = {
  fileId: string;
  name?: string;
  version: string;
  orderId: string;
  lineId?: string;
  reason:
    | 'assignment'
    | 'storno'
    | 'drawing'
    | 'currency'
    | 'delivery'
    | 'settlement'
    | 'source'
    | 'threshold'
    | 'pricing';
  location?: {
    position: string;
    page: number;
    line: number;
    column: number;
    pagination: 'pages' | 'sections';
  };
};

type Invitation = {
  externalId: string;
  revision: number;
  messageId: string;
  at: number;
  role: string;
  report?: {
    confirmed: boolean;
    revision: number;
    id?: string;
    version?: string;
  };
};
export type EvidenceSource = {
  context?: Context;
  forwarding?: {
    contactId: string;
    companyId: string;
    address: string;
    role: string;
    orderId: string;
    from: number;
    until: number;
  }[];
  dossier?: Dossier;
  casePlans?: CasePlan[];
  providerVerified?: true;
  submissions?: {
    orderId: string;
    messageId: string;
    state: 'unknown' | 'sent' | 'not-sent';
  }[];
  taskTarget?: 'synthetic-crm';
  noteTarget?: 'synthetic-crm';
  assignment?: { messageId: string; providerId: string };
  invitations?: Invitation[];
  facts?: PositionFact[];
  commercialReports?: CommercialReport[];
  scope: Scope;
  active: boolean;
  ruleVersion: string;
  expiresAt: number;
  accountId: string;
  alias: string;
  inboxId: string;
  folderIds: string[];
  labelId: string;
  move: boolean;
  actions: Op[];
  services: Op[];
  rows: string[];
  fields: string[];
  readMail: boolean;
  readFiles: boolean;
  readPrices: boolean;
  relation: Relation;
  relations: Relation[];
  messages: (Message & {
    at: number;
    historical?: { contactId: string; address: string; role: string };
  })[];
  files: File[];
  rootId: string;
  folders: Parameters<typeof planFiles>[3];
  drafts: Parameters<typeof planDrafts>[1];
  lines: Line[];
  evidence: Parameters<typeof reconcileOrders>[2];
  editions: Parameters<typeof knowledgeAt>[3];
  tasks: { owners: string[]; owner: string; zone: string; existing: string[] };
  visits: {
    request: string;
    calendar: string;
    response?: {
      messageId: string;
      kind: 'automatic' | 'accepted' | 'declined' | 'counter';
      slotId?: string;
    };
    slots: Parameters<typeof reservations>[2];
    busy: Parameters<typeof reservations>[3];
  }[];
};
function hash(...input: unknown[]) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}
function partition(s: Scope) {
  return hash(s.tenantId, s.profileId, s.relationshipId);
}
function sourceId(s: Scope) {
  return hash(partition(s), s.userId);
}
function denied(): never {
  throw new CrmError('forbidden', 403);
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function bound(s: Scope, b: Scope) {
  return (
    s.tenantId === b.tenantId &&
    s.profileId === b.profileId &&
    s.userId === b.userId &&
    s.relationshipId === b.relationshipId
  );
}
const sources = 'officeEvidenceSources',
  objects = 'officeEvidenceObjects',
  events = 'officeEvidenceEvents';
async function get<T>(q: QueryAdapter, name: string, id: string) {
  const row = await q
    .selectFrom(name)
    .select(['revision', 'data', 'partitionId'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (row)
    return {
      revision: Number(row.revision),
      data: jsonValue(row.data) as T,
      partitionId: String(row.partitionId),
    };
}
async function put(
  q: QueryAdapter,
  name: string,
  id: string,
  p: string,
  revision: number,
  data: unknown,
) {
  const values = { revision: revision + 1, data: JSON.stringify(data) };
  if (!revision)
    await q
      .insertInto(name)
      .values({ id, partitionId: p, ...values })
      .execute();
  else if (
    !(
      await q
        .updateTable(name)
        .set(values)
        .where('id', '=', id)
        .where('partitionId', '=', p)
        .where('revision', '=', revision)
        .execute()
    ).updatedCount
  )
    conflict();
}
// Trusted ingestion only. A source is a server-owned, versioned grant snapshot,
// never an HTTP body or an editable user preference.
export async function publishEvidence(
  q: QueryAdapter,
  input: EvidenceSource,
  expected: number,
) {
  const s = input.scope;
  validateContext(input);
  if (
    ![
      s.userId,
      s.tenantId,
      s.profileId,
      s.relationshipId,
      input.ruleVersion,
      input.accountId,
    ].every((v) => v?.trim()) ||
    !bound(s, input.relation) ||
    !Number.isSafeInteger(input.expiresAt)
  )
    denied();
  if (
    input.assignment &&
    (!input.assignment.providerId ||
      !input.messages.some(
        (m) =>
          m.messageId === input.assignment?.messageId &&
          m.accountId === input.accountId,
      ))
  )
    return denied();
  const previous = await get<EvidenceSource>(q, sources, sourceId(s));
  if ((previous?.revision ?? 0) !== expected) return conflict();
  const policy = previous?.data.context?.lifetime;
  if (
    policy &&
    (!input.context?.lifetime ||
      policy.retainUntil > input.context.lifetime.retainUntil ||
      policy.waitUntil > input.context.lifetime.waitUntil ||
      input.context.lifetime.eraseAt > policy.eraseAt ||
      previous?.data.context?.purpose !== input.context.purpose)
  )
    return conflict();
  input = {
    ...input,
    files: input.files.map(
      ({
        pricedRows: _untrusted,
        creditRow: _credit,
        deliveryRow: _delivery,
        ...file
      }) => file,
    ),
  };
  const messages = permittedMessages(input);
  const copies = new Set<string>();
  const firstReceived = new Map<string, number>();
  for (const file of previous?.data.files ?? []) {
    if (!file.wishTable) continue;
    const evidence = previous?.data.evidence.find(
      (e) =>
        e.documentId === file.id &&
        e.messageId === file.messageId &&
        e.version === file.version,
    );
    if (evidence)
      firstReceived.set(hash(file.orderId, file.digest), evidence.receivedAt);
  }
  const received = new Map(
    messages.map((message) => [message.messageId, message]),
  );
  const credits = new Set<string>();
  const deliveryProofs = new Set<string>();
  for (const line of input.lines) {
    const related = line.commercial?.related;
    const refs: readonly unknown[] = Array.isArray(related) ? related : [];
    let needsDeliveryProof = false;
    for (const ref of refs) {
      if (
        ref &&
        typeof ref === 'object' &&
        'kind' in ref &&
        ref.kind === 'credit' &&
        'credit' in ref &&
        ref.credit &&
        'id' in ref &&
        typeof ref.id === 'string'
      ) {
        credits.add(ref.id);
        needsDeliveryProof = true;
      }
    }
    const parts: readonly unknown[] = Array.isArray(line.commercial?.deliveries)
      ? line.commercial.deliveries
      : [];
    if (!needsDeliveryProof) continue;
    for (const part of parts) {
      if (!part || typeof part !== 'object' || !('source' in part)) continue;
      const ref = part.source;
      if (
        ref &&
        typeof ref === 'object' &&
        'id' in ref &&
        typeof ref.id === 'string'
      )
        deliveryProofs.add(ref.id);
    }
  }
  for (const f of input.files) {
    if (
      (!credits.has(f.id) && !deliveryProofs.has(f.id)) ||
      !input.readPrices ||
      !input.readFiles ||
      !input.active ||
      !f.readable ||
      f.kind !== 'invoice' ||
      !bound(s, f) ||
      !input.rows.includes(f.id) ||
      f.unreadablePages?.length
    )
      continue;
    const message = received.get(f.messageId);
    if (!message || message.direction !== 'in' || message.automatic) continue;
    const bytes = Buffer.from(f.base64, 'base64');
    if (createHash('sha256').update(bytes).digest('hex') !== f.digest)
      return denied();
    if (credits.has(f.id)) f.creditRow = await inspectCredit(f.mime, bytes);
    if (deliveryProofs.has(f.id))
      f.deliveryRow = await inspectDelivery(f.mime, bytes);
    if (credits.has(f.id) && !f.creditRow) f.reviewReason = 'credit';
    else if (deliveryProofs.has(f.id) && !f.deliveryRow)
      f.reviewReason = 'delivery';
    else continue;
    f.unreadablePages = [1];
  }
  const imported: EvidenceSource['evidence'] = [];
  for (const f of input.files
    .filter(
      (f) =>
        f.wishTable &&
        f.kind === 'order' &&
        input.active &&
        input.readFiles &&
        f.readable &&
        bound(input.scope, f) &&
        input.rows.includes(f.id),
    )
    .sort(
      (a, b) =>
        (received.get(a.messageId)?.at ?? 0) -
        (received.get(b.messageId)?.at ?? 0),
    )) {
    const m = received.get(f.messageId);
    if (!m || m.direction !== 'in' || m.automatic) return denied();
    const bytes = Buffer.from(f.base64, 'base64');
    if (createHash('sha256').update(bytes).digest('hex') !== f.digest)
      return denied();
    if (f.unreadablePages?.length) continue;
    const result = await inspectOrder(f.mime, bytes);
    // Priced rows require the independent commercial check. Never truncate
    // them to date-only wishes or grant effects from an OCR preview.
    if (result.status === 'review') {
      f.unreadablePages = result.pages;
      f.reviewReason = result.reason;
      continue;
    }
    if (result.rows.some((row) => row.terms)) {
      if (input.readPrices) f.pricedRows = result.rows;
      f.unreadablePages = [
        ...new Set(result.rows.map((row) => row.fields.price!.page)),
      ];
      f.reviewReason = 'pricing';
      continue;
    }
    const copy = hash(f.orderId, f.digest);
    const receivedAt = Math.min(m.at, firstReceived.get(copy) ?? m.at);
    const candidates: EvidenceSource['evidence'] = [];
    for (const { wish: row, fields } of result.rows) {
      const spot = fields.requestedDate!;
      const matches = input.lines.filter(
        (l) =>
          l.relationshipId === s.relationshipId &&
          l.profileId === s.profileId &&
          l.tenantId === s.tenantId &&
          l.orderNumber === row.orderNumber &&
          l.lineNumber === row.lineNumber &&
          l.plantId === row.plantId &&
          l.orderId === f.orderId &&
          input.rows.includes(l.lineId),
      );
      if (matches.length !== 1) {
        f.unreadablePages = [spot.page];
        f.reviewReason = 'assignment';
        break;
      }
      const line = matches[0];
      if (
        line.sku !== row.sku ||
        line.quantity !== row.quantity ||
        line.unit !== row.unit
      ) {
        f.unreadablePages = [spot.page];
        f.reviewReason = 'deviation';
        break;
      }
      candidates.push({
        ...row,
        profileId: s.profileId,
        tenantId: s.tenantId,
        orderId: line.orderId,
        sourceId: line.sourceId,
        numberRangeId: line.numberRangeId,
        customerNumber: line.customerNumber,
        revision: line.revision,
        documentId: f.id,
        version: f.version,
        location: `Seite ${spot.page}, Zeile ${spot.line}, Spalte ${spot.column}`,
        messageId: m.messageId,
        sender: input.relation.address,
        accountId: m.accountId,
        receivedAt,
        readable: true,
        quoted: false,
      });
    }
    if (!f.unreadablePages?.length) {
      // A repeated delivery of the same original keeps its first receipt date.
      if (!copies.has(copy)) imported.push(...candidates);
      copies.add(copy);
    }
  }
  const accepted = new Map<string, Invitation>();
  for (const item of [
    ...(previous?.data.invitations ?? []),
    ...(input.invitations ?? []),
  ]) {
    if (
      !item.externalId ||
      !Number.isSafeInteger(item.revision) ||
      item.revision < 0 ||
      !Number.isSafeInteger(item.at) ||
      !item.role.trim()
    )
      return conflict();
    const old = accepted.get(item.externalId);
    if (old && old.revision > item.revision) continue;
    if (old && old.revision === item.revision) {
      if (old.at !== item.at || old.role !== item.role) return conflict();
      if (old.report?.confirmed || !item.report) continue;
    }
    accepted.set(item.externalId, item);
  }
  const registration = input.context?.registration;
  if (
    registration &&
    previous?.data.active &&
    registration.direction === 'in' &&
    Date.now() >= registration.from
  ) {
    for (const line of input.lines) {
      if (
        line.tenantId !== s.tenantId ||
        line.profileId !== s.profileId ||
        line.relationshipId !== s.relationshipId ||
        line.companyId !== input.relation.companyId ||
        line.contactId !== input.relation.contactId ||
        !input.rows.includes(line.lineId) ||
        registration.except.includes(line.lineId) ||
        !input.fields.includes(line.confirmedDateFieldId) ||
        !line.confirmedDate
      )
        continue;
      const old = previous.data.lines.find(
        (l) =>
          l.tenantId === s.tenantId &&
          l.profileId === s.profileId &&
          l.relationshipId === s.relationshipId &&
          l.companyId === line.companyId &&
          l.contactId === line.contactId &&
          l.lineId === line.lineId &&
          l.orderId === line.orderId &&
          l.tableId === line.tableId &&
          l.confirmedDateFieldId === line.confirmedDateFieldId,
      );
      if (
        !old ||
        old.confirmedDate === line.confirmedDate ||
        !previous.data.rows.includes(line.lineId) ||
        !previous.data.fields.includes(line.confirmedDateFieldId)
      )
        continue;
      if (line.revision <= old.revision) return conflict();
      const id = hash(
        sourceId(s),
        registration.id,
        line.orderId,
        line.lineId,
        line.revision,
      );
      if (await get(q, events, id)) continue;
      await put(q, events, id, partition(s), 0, {
        subject: sourceId(s),
        origin: 'provider',
        registration: registration.id,
        operation: 'field',
        targetId: line.lineId,
        owner: s.userId,
        at: Date.now(),
        change: {
          fieldId: line.confirmedDateFieldId,
          orderId: line.orderId,
          before: old.confirmedDate,
          after: line.confirmedDate,
        },
      });
    }
  }
  await put(q, sources, sourceId(s), partition(s), expected, {
    ...input,
    evidence: [
      ...input.evidence.filter(
        (e) => !input.files.some((f) => f.id === e.documentId && f.wishTable),
      ),
      ...imported,
    ],
    invitations: [...accepted.values()],
  });
}
export async function revokeEvidence(
  q: QueryAdapter,
  s: Scope,
  expected: number,
) {
  if (expected < 1) return conflict();
  const prior = await get<EvidenceSource>(q, sources, sourceId(s));
  if (!prior || prior.revision !== expected) return conflict();
  const lifetime = prior.data.context?.lifetime;
  if (lifetime && Date.now() < lifetime.eraseAt) {
    await put(q, sources, sourceId(s), partition(s), expected, {
      ...prior.data,
      active: false,
    });
    return;
  }
  if (lifetime) {
    for (const name of [objects, events]) {
      const stored = await q
        .selectFrom(name)
        .select(['id', 'data', 'revision'])
        .where('partitionId', '=', partition(s))
        .execute();
      for (const row of stored) {
        const item = jsonValue(row.data) as { subject?: string };
        if (item?.subject !== sourceId(s)) continue;
        await q
          .deleteFrom(name)
          .where('id', '=', row.id)
          .where('partitionId', '=', partition(s))
          .where('revision', '=', row.revision)
          .execute();
      }
    }
  }
  await put(q, sources, sourceId(s), partition(s), expected, {
    scope: s,
    active: false,
  });
}
export async function sourceGrant(q: QueryAdapter, s: Scope) {
  const row = await get<EvidenceSource>(q, sources, sourceId(s));
  if (!row || row.partitionId !== partition(s)) return denied();
  const d = row.data;
  if (
    !bound(s, d.scope) ||
    !d.active ||
    d.expiresAt <= Date.now() ||
    !bound(s, d.relation)
  )
    return denied();
  validateContext(d);
  return { d, version: String(row.revision) };
}
function assignmentId(d: EvidenceSource) {
  return hash(
    'assignment',
    d.scope.tenantId,
    d.accountId,
    d.assignment?.providerId,
  );
}
export async function assignmentState(q: QueryAdapter, s: Scope) {
  const { d, version } = await sourceGrant(q, s);
  if (!d.assignment) return;
  const existing = await get<{ selected: string }>(q, events, assignmentId(d));
  if (existing) {
    if (existing.data.selected !== partition(s)) return denied();
    return;
  }
  if (
    !permittedMessages(d).some((m) => m.messageId === d.assignment?.messageId)
  )
    return denied();
  return {
    messageId: d.assignment.messageId,
    token: hash(sourceId(s), version, assignmentId(d)),
  };
}
export async function chooseRelationship(
  q: QueryAdapter,
  s: Scope,
  token: string,
) {
  const { d, version } = await sourceGrant(q, s);
  const pending = await assignmentState(q, s);
  if (!pending || pending.token !== token || !match(d, Date.now(), true))
    return denied();
  await pinEvidence(q, s, version);
  await put(q, events, assignmentId(d), partition(s), 0, {
    selected: partition(s),
    at: Date.now(),
    by: hash(s.userId),
  });
}
export async function authorizedSource(q: QueryAdapter, s: Scope) {
  if (await assignmentState(q, s)) return denied();
  return sourceGrant(q, s);
}
function match(d: EvidenceSource, at: number, write: boolean) {
  const r = resolveIdentity(d.relation, at, d.relations, write);
  return (
    r?.relationshipId === d.scope.relationshipId &&
    r.companyId === d.relation.companyId &&
    r.contactId === d.relation.contactId
  );
}
function historicalRelation(
  d: EvidenceSource,
  m: EvidenceSource['messages'][number],
) {
  if (!m.historical) return;
  const key = {
    ...d.relation,
    address: m.historical.address,
    role: m.historical.role,
    direction: m.direction,
  };
  const relation = resolveIdentity(key, m.at, d.relations, false);
  if (
    relation?.relationshipId !== d.scope.relationshipId ||
    relation.companyId !== d.relation.companyId ||
    relation.contactId !== m.historical.contactId
  )
    return;
  return relation;
}
export function permittedMessages(d: EvidenceSource) {
  return d.messages.filter(
    (m) =>
      d.readMail &&
      bound(d.scope, m) &&
      m.accountId === d.accountId &&
      m.readable &&
      d.rows.includes(m.messageId) &&
      d.folderIds.includes(m.folderId) &&
      (m.historical
        ? historicalRelation(d, m) !== undefined
        : match(d, m.at, false)),
  );
}
function validFiles(d: EvidenceSource) {
  return d.files.filter(
    (f) =>
      d.readFiles &&
      f.readable &&
      bound(d.scope, f) &&
      d.rows.includes(f.id) &&
      f.base64 &&
      createHash('sha256')
        .update(Buffer.from(f.base64, 'base64'))
        .digest('hex') === f.digest,
  );
}
function fieldsOf(d: EvidenceSource, line: Line): Column[] {
  return [line.requestedDateFieldId, line.confirmedDateFieldId].map(
    (id, i) => ({
      id,
      type: 'Datum',
      read: d.fields.includes(id),
      write: i === 0 && line.writable && d.actions.includes('field'),
      protected: i === 1,
    }),
  );
}
function orderRow(d: EvidenceSource, l: Line) {
  return {
    ...d.scope,
    tableId: l.tableId,
    rowId: l.lineId,
    parents: [l.orderId],
    revision: l.revision,
    read: d.rows.includes(l.lineId),
    write: l.writable,
    values: {
      [l.requestedDateFieldId]: l.requestedDate,
      [l.confirmedDateFieldId]: l.confirmedDate,
    },
  };
}
function objectId(s: Scope, op: Op, id: string) {
  return hash(partition(s), op, id);
}
type Target = {
  operation: Op;
  targetId: string;
  businessId: string;
  value: unknown;
};
export async function storedLabel(
  q: QueryAdapter,
  d: EvidenceSource,
  messageId: string,
) {
  const id = objectId(
    d.scope,
    'label',
    hash(d.accountId, messageId, d.labelId),
  );
  return (await get<Target>(q, objects, id))?.data.value as
    { labelId: string; removeInbox: boolean } | undefined;
}
async function linesOf(q: QueryAdapter, d: EvidenceSource) {
  const lines: Line[] = [];
  for (const l of d.lines) {
    if (
      l.tenantId !== d.scope.tenantId ||
      l.profileId !== d.scope.profileId ||
      l.relationshipId !== d.scope.relationshipId ||
      l.companyId !== d.relation.companyId ||
      l.contactId !== d.relation.contactId ||
      !d.rows.includes(l.lineId)
    )
      continue;
    const saved = await get<Target>(
      q,
      objects,
      objectId(d.scope, 'field', l.lineId),
    );
    const value = saved?.data.value as ReturnType<typeof orderRow> | undefined;
    if (
      value &&
      (value.tableId !== l.tableId || value.parents[0] !== l.orderId)
    )
      continue;
    lines.push(
      value && value.revision >= l.revision
        ? {
            ...l,
            revision: value.revision,
            evidenceRevision: l.revision,
            requestedDate: value.values[l.requestedDateFieldId],
          }
        : l,
    );
  }
  return lines;
}
function visibleOrderEvidence(
  d: EvidenceSource,
  messages: Message[],
  files: File[],
) {
  return d.evidence.map((e) => {
    const matches = files.filter(
      (f) =>
        !f.unreadablePages?.length &&
        f.id === e.documentId &&
        f.messageId === e.messageId &&
        f.version === e.version,
    );
    const file = matches.length === 1 ? matches[0] : undefined;
    return {
      ...e,
      orderId: file?.orderId ?? e.orderId,
      readable:
        e.readable &&
        e.accountId === d.accountId &&
        messages.some(
          (m) =>
            m.messageId === e.messageId && !m.automatic && m.direction === 'in',
        ) &&
        (e.documentId === e.messageId
          ? matches.length === 0
          : !!file && (!e.orderId || file.orderId === e.orderId)),
    };
  });
}
function checkedOrders(
  d: EvidenceSource,
  lines: Awaited<ReturnType<typeof linesOf>>,
  messages: Message[],
  files: File[],
) {
  const readable = lines
    .filter((line) => fieldsOf(d, line).every((field) => field.read))
    .map((line) =>
      line.commercial?.cancelled === true ? { ...line, writable: false } : line,
    );
  return reconcileOrders(
    d.scope,
    readable.map((line) => line.lineId),
    visibleOrderEvidence(d, messages, files),
    readable,
  );
}
async function commercialReviews(
  d: EvidenceSource,
  lines: Awaited<ReturnType<typeof linesOf>>,
  messages: Message[],
  originals: File[],
  version: string,
  resolved?: Awaited<ReturnType<typeof resolvePositionFacts>> & {
    readOriginal: ReturnType<typeof readPositionOriginal>;
  },
) {
  const readOriginal = resolved?.readOriginal ?? readPositionOriginal();
  const { facts, blocked } =
    resolved ??
    (await resolvePositionFacts(
      d.facts ?? [],
      lines.filter((l) => {
        const values = projectRow(d.scope, orderRow(d, l), fieldsOf(d, l));
        return values && Object.keys(values).length;
      }),
      originals,
      d.fields,
      readOriginal,
    ));
  // The parsed numbers and the CRM terms must be independent. Check the
  // *current* scope, order line, source versions and read grant on every view.
  // Never expose partial matches or treat a matching price as an approval.
  const review = async (file: File) => {
    if (
      !d.readPrices ||
      !file.pricedRows?.length ||
      file.reviewReason !== 'pricing' ||
      !d.rows.includes(file.orderId) ||
      !file.wishTable ||
      !messages.some(
        (m) =>
          m.messageId === file.messageId &&
          m.direction === 'in' &&
          !m.automatic,
      )
    )
      return { file, rows: [], reason: undefined, issueLocation: undefined };
    const result = [];
    let issueLineId: string | undefined;
    for (const parsed of file.pricedRows) {
      const issue = (reason: string) => {
        const field = reason === 'assignment' ? 'lineNumber' : reason;
        const spot = Object.hasOwn(parsed.fields, field)
          ? parsed.fields[field as keyof OrderProposal['fields']]
          : undefined;
        return {
          file,
          rows: [],
          reason,
          issueLineId,
          issueLocation: spot && {
            position: parsed.wish.lineNumber,
            page: spot.page,
            line: spot.line,
            column: spot.column,
            pagination:
              file.mime === 'application/pdf'
                ? ('pages' as const)
                : ('sections' as const),
          },
        };
      };
      const matches = lines.filter(
        (l) =>
          l.orderId === file.orderId &&
          l.orderNumber === parsed.wish.orderNumber &&
          l.plantId === parsed.wish.plantId &&
          l.lineNumber === parsed.wish.lineNumber,
      );
      if (matches.length !== 1) return issue('assignment');
      const line = matches[0],
        contract = line.commercial;
      // Preserve the generic file warning when the position field is hidden.
      // A position-specific issue needs the same field access as its amounts.
      if (!d.fields.includes(line.requestedDateFieldId))
        return { file, rows: [], reason: 'pricing', issueLocation: undefined };
      issueLineId = line.lineId;
      if (
        !contract ||
        !line.plantId ||
        !line.requestedDate ||
        ![
          contract.deliveries,
          contract.related === undefined ? [] : contract.related,
        ].every(Array.isArray)
      )
        return issue('pricing');
      const {
        price,
        basis,
        currency,
        drawing,
        cancelled,
        deliveries,
        related,
        threshold,
      } = contract;
      const {
        orderId,
        lineId,
        revision,
        sku,
        quantity,
        unit,
        requestedDate,
        plantId,
        orderNumber,
        lineNumber,
      } = line;
      if (
        related?.some((ref) => ref?.financial !== undefined) &&
        !d.fields.includes('Rechnung')
      )
        return { file, rows: [], reason: 'invoice', issueLocation: undefined };
      const deliveryFacts = facts.filter(
        (fact) => fact.kind === 'Lieferung' && fact.lineId === lineId,
      );
      const hasDeliveryFacts = d.facts?.some(
        (fact) => fact.kind === 'Lieferung' && fact.lineId === lineId,
      );
      const effectiveDeliveries: (typeof deliveries)[number][] = [];
      if (hasDeliveryFacts) {
        if (
          blocked.has(lineId) ||
          !deliveryFacts.length ||
          !d.fields.includes('Menge')
        )
          return issue('delivery');
        for (const fact of deliveryFacts) {
          if (!fact.source || fact.source.orderId !== orderId)
            return issue('delivery');
          effectiveDeliveries.push({
            source: {
              kind: 'delivery' as const,
              id: fact.documentId,
              version: fact.version,
              digest: fact.source.digest,
              positionId: fact.source.positionId,
            },
            orderId,
            lineId,
            quantity: fact.quantity,
            unit: fact.unit,
            cancelled: false,
          });
        }
        // A separately supplied commercial receipt must agree with the
        // checked position chain, including any cancellation and version.
        if (
          deliveries.length &&
          (deliveries.length !== effectiveDeliveries.length ||
            effectiveDeliveries.some(
              (active) =>
                !deliveries.some((part) => isDeepStrictEqual(part, active)),
            ))
        )
          return issue('delivery');
      }
      const assessed = assessPosition(
        { id: file.id, orderId, version: file.version, digest: file.digest },
        parsed,
        {
          price,
          basis,
          currency,
          drawing,
          cancelled,
          orderId,
          lineId,
          revision,
          sku,
          quantity,
          unit,
          requestedDate,
          plantId,
          orderNumber,
          lineNumber,
        },
        hasDeliveryFacts ? effectiveDeliveries : deliveries,
        related,
      );
      if (assessed.status !== 'proposal') return issue(assessed.reason);
      const verifiedDeliveries = new Set<string>();
      for (const ref of assessed.sources) {
        const matches = originals.filter(
          (original) =>
            original.id === ref.id &&
            original.version === ref.version &&
            original.digest === ref.digest &&
            original.orderId === orderId &&
            !original.unreadablePages?.length,
        );
        if (matches.length !== 1)
          return issue(ref.kind === 'credit' ? 'credit' : 'reference');
        const financial = related?.find(
          (item) =>
            item.kind === ref.kind &&
            item.id === ref.id &&
            item.positionId === ref.positionId,
        )?.financial;
        if (
          financial &&
          !matchesPositionCells(
            await readOriginal(matches[0]),
            ref.positionId,
            financial.fields?.amount,
            financial.fields?.currency,
          )
        )
          return issue('invoice');
        if (
          ref.kind === 'delivery' &&
          !hasDeliveryFacts &&
          related?.some((item) => item.credit)
        ) {
          const proof = matches[0].deliveryRow;
          const part = deliveries.find(
            ({ source }) =>
              source.id === ref.id && source.positionId === ref.positionId,
          );
          if (
            !proof ||
            !part ||
            proof.orderNumber !== orderNumber ||
            proof.lineNumber !== lineNumber ||
            proof.plantId !== plantId ||
            proof.quantity !== part.quantity ||
            proof.unit !== part.unit ||
            verifiedDeliveries.has(ref.digest)
          )
            return issue('delivery');
          verifiedDeliveries.add(ref.digest);
        }
        if (ref.credit) {
          const proof = matches[0].creditRow;
          if (
            !proof ||
            proof.orderNumber !== orderNumber ||
            proof.lineNumber !== lineNumber ||
            proof.plantId !== plantId ||
            proof.currency !== ref.credit.currency ||
            proof.minor !== ref.credit.minor
          )
            return issue('credit');
        }
      }
      const check = threshold && compareThreshold(assessed, threshold);
      if (check?.status === 'review') return issue(check.reason);
      const settlementSources = (related ?? []).flatMap((ref) =>
        ref.financial
          ? [
              {
                kind: ref.kind,
                id: ref.id,
                version: ref.version,
                digest: ref.digest,
                positionId: ref.positionId,
                fields: ref.financial.fields,
                appliesTo: ref.financial.appliesTo,
              },
            ]
          : [],
      );
      result.push({
        ...(settlementSources.length ? { settlementSources } : {}),
        fileId: file.id,
        version: file.version,
        lineId,
        revision,
        quantities: assessed.quantities,
        amounts: assessed.amounts,
        location: assessed.fields.price,
        pagination:
          file.mime === 'application/pdf'
            ? ('pages' as const)
            : ('sections' as const),
        sources: assessed.sources.map(({ kind, id, version }) => ({
          kind,
          id,
          version,
        })),

        ...(check ? { threshold: check.relation } : {}),
        fingerprint: hash(
          version,
          d.ruleVersion,
          assessed.fingerprint,
          threshold,
        ),
      });
    }
    return { file, rows: result, reason: undefined, issueLocation: undefined };
  };
  const reviews = [];
  for (const file of originals) reviews.push(await review(file));
  return reviews;
}

function priceIssueReason(reason: string): PriceIssue['reason'] {
  switch (reason) {
    case 'assignment':
    case 'drawing':
    case 'currency':
    case 'threshold':
      return reason;
    case 'cancelled':
      return 'storno';
    case 'delivery':
    case 'quantity':
    case 'unit':
      return 'delivery';
    case 'invoice':
    case 'credit':
      return 'settlement';
    case 'reference':
    case 'identity':
      return 'source';
    default:
      return 'pricing';
  }
}

function newestPositionVersion(
  file: File,
  originals: File[],
  received: ReadonlyMap<string, number>,
) {
  const at = received.get(file.messageId);
  if (at === undefined) return false;
  const orderFiles = originals.filter(
    (other) =>
      other.wishTable &&
      other.kind === 'order' &&
      other.orderId === file.orderId,
  );
  const copies = orderFiles.filter((other) => other.digest === file.digest);
  // A resend of the same bytes does not make an older original current again.
  const firstReceived = Math.min(
    at,
    ...copies.map((copy) => received.get(copy.messageId) ?? Infinity),
  );
  const originalIds = new Set(copies.map((copy) => copy.id));
  const names = new Set(
    copies.map((copy) => copy.name.normalize('NFC').toLowerCase()),
  );
  return !orderFiles.some(
    (other) =>
      other.digest !== file.digest &&
      (received.get(other.messageId) ?? -Infinity) >= firstReceived &&
      (originalIds.has(other.id) ||
        names.has(other.name.normalize('NFC').toLowerCase()) ||
        other.pricedRows?.some((candidate) =>
          file.pricedRows?.some(
            (prior) =>
              prior.wish.lineNumber === candidate.wish.lineNumber &&
              prior.wish.plantId === candidate.wish.plantId &&
              prior.wish.orderNumber === candidate.wish.orderNumber,
          ),
        )),
  );
}
type FilePlan = Extract<
  ReturnType<typeof planFiles>[number],
  { status: 'ready' }
>;
function positionTarget(plan: FilePlan) {
  return hash('position-review', plan.key);
}

async function reviewCommercial(
  d: EvidenceSource,
  lines: Line[],
  originals: File[],
  messages: ReturnType<typeof permittedMessages>,
  options: CommercialSelection,
  readOriginal: ReturnType<typeof readPositionOriginal>,
) {
  const request = commercialSelection.safeParse(options);
  if (!request.success) throw new CrmError('invalidInput');
  const input = request.data;
  const now = Date.now();
  const at = input.at ?? now;
  const priceAt = input.priceAt ?? at;
  if (at > now || priceAt > now) throw new CrmError('invalidInput');
  if (
    !d.providerVerified ||
    !d.readMail ||
    !d.readFiles ||
    !d.rows.includes(input.orderId) ||
    !['Lieferung', 'Rechnung', 'Menge'].every((field) =>
      d.fields.includes(field),
    )
  )
    return denied();

  const permitted = lines.filter(
    (line) =>
      bound(d.scope, line) &&
      line.orderId === input.orderId &&
      line.validFrom <= at &&
      (line.validUntil === undefined || at < line.validUntil),
  );
  const received = new Map(
    messages
      .filter((message) => message.direction === 'in' && !message.automatic)
      .map((message) => [message.messageId, message.at]),
  );
  const files = originals.filter(
    (file) =>
      file.orderId === input.orderId &&
      file.kind === 'invoice' &&
      received.has(file.messageId),
  );
  const future = new Set(
    files.flatMap((file) =>
      received.get(file.messageId)! > at
        ? [JSON.stringify([file.id, file.version])]
        : [],
    ),
  );
  const facts = (d.facts ?? []).filter(
    (fact) => !future.has(JSON.stringify([fact.documentId, fact.version])),
  );
  const known = files.filter(
    (file) => !future.has(JSON.stringify([file.id, file.version])),
  );
  const [deliveries, invoices] = await Promise.all([
    resolvePositionFacts(
      facts,
      permitted,
      known,
      d.fields,
      readOriginal,
      'Lieferung',
    ),
    resolvePositionFacts(
      facts,
      permitted,
      known,
      d.fields,
      readOriginal,
      'Rechnung',
    ),
  ]);
  const quotes =
    d.readPrices && input.quoteIds
      ? [...new Set(input.quoteIds)].flatMap((documentId) => {
          if (!d.rows.includes(documentId)) return [];
          const editions = d.editions.filter(
            (candidate) =>
              candidate.relationshipId === d.scope.relationshipId &&
              candidate.userId === d.scope.userId &&
              candidate.tenantId === d.scope.tenantId &&
              candidate.profileId === d.scope.profileId &&
              candidate.documentId === documentId,
          );
          const edition = knowledgeAt(d.scope, documentId, priceAt, editions);
          if (!edition) return [];
          const versions = editions.filter(
            (candidate) => candidate.version === edition.version,
          );
          if (versions.length !== 1) return [];
          const offer = commercialOffer.safeParse(versions[0].offer);
          if (!offer.success || offer.data.orderId !== input.orderId) return [];
          return [
            {
              ...offer.data,
              documentId,
              version: edition.version,
              location: edition.location,
              validFrom: versions[0].validFrom,
              validUntil: versions[0].validUntil,
            },
          ];
        })
      : undefined;
  return commercialReview(input, {
    now,
    lines: permitted.map((line) => ({
      lineId: line.lineId,
      unit: line.unit,
      quantity: line.quantity,
      confirmedDate: d.fields.includes(line.confirmedDateFieldId)
        ? line.confirmedDate
        : null,
      ...(line.commercial
        ? {
            cancellation: {
              full: line.commercial.cancelled === true,
              quantity: line.commercial.cancelledQuantity,
              at: line.commercial.cancelledAt,
            },
          }
        : {}),
    })),
    reports: Array.isArray(d.commercialReports) ? d.commercialReports : [],
    deliveries,
    invoices,
    quotes,
  });
}

export async function evidenceView(
  q: QueryAdapter,
  s: Scope,
  filter: {
    phrase: string;
    party: string;
    threadId?: string;
    documentId?: string;
    at?: number;
    commercial?: CommercialSelection;
  },
) {
  const { d, version } = await authorizedSource(q, s);
  if (!match(d, Date.now(), false) && !permittedMessages(d).length)
    return denied();
  const messages = permittedMessages(d);
  const mail = searchCorrespondence(
    s,
    { ...filter, accountId: d.accountId },
    messages,
    false,
  );
  const lines = await linesOf(q, d);
  const rows = lines.flatMap((l) => {
    const values = projectRow(s, orderRow(d, l), fieldsOf(d, l));
    return values && Object.keys(values).length
      ? [{ orderId: l.orderId, lineId: l.lineId, revision: l.revision, values }]
      : [];
  });
  const containsOffer =
    filter.documentId &&
    d.editions.some(
      (edition) => edition.documentId === filter.documentId && edition.offer !== undefined,
    );
  const knowledge =
    d.readFiles &&
    filter.documentId &&
    d.rows.includes(filter.documentId) &&
    (!containsOffer || d.readPrices)
      ? knowledgeAt(s, filter.documentId, filter.at ?? Date.now(), d.editions)
      : undefined;
  const invitations = (d.invitations ?? [])
    .filter(
      (i) =>
        d.rows.includes(i.externalId) &&
        messages.some((m) => m.messageId === i.messageId),
    )
    .map((i) => ({
      externalId: i.externalId,
      revision: i.revision,
      at: i.at,
      role: i.role,
      visited: i.report?.confirmed === true && i.report.revision === i.revision,
    }));
  const originals = validFiles(d).filter((f) =>
    messages.some((m) => m.messageId === f.messageId),
  );
  const dossier = dossierData(
    d,
    new Set(messages.map((m) => m.messageId)),
    new Set(
      originals
        .filter(
          (f) =>
            !f.unreadablePages?.length &&
            (f.kind === 'order' || f.kind === 'invoice'),
        )
        .map((f) => f.id),
    ),
    Date.now(),
  )?.view;
  const orderIssues = checkedOrders(d, lines, messages, originals).flatMap(
    (assessment) => {
      if (assessment.kind === 'proposal' && !assessment.deviation) return [];
      return [
        {
          lineId: assessment.lineId,
          kind:
            assessment.kind === 'clarify'
              ? ('clarify' as const)
              : ('deviation' as const),
        },
      ];
    },
  );
  const readOriginal = readPositionOriginal();
  const { facts, blocked } = await resolvePositionFacts(
    d.facts ?? [],
    rows,
    originals,
    d.fields,
    readOriginal,
  );
  const checks = await commercialReviews(
    d,
    lines,
    messages,
    originals,
    version,
    { facts, blocked, readOriginal },
  );
  const priceReviews = checks.flatMap(({ file, rows }) =>
    rows.map((row) => {
      const deliverySources = facts.flatMap((fact) =>
        fact.kind === 'Lieferung' &&
        fact.lineId === row.lineId &&
        fact.source?.orderId === file.orderId
          ? [
              {
                id: fact.documentId,
                version: fact.version,
                positionId: fact.source.positionId,
                fields: fact.source.fields,
              },
            ]
          : [],
      );
      return {
        ...row,
        orderId: file.orderId,
        ...(deliverySources.length ? { deliverySources } : {}),
      };
    }),
  );
  const priceIssues: PriceIssue[] = checks.flatMap((check) => {
    const lineId = 'issueLineId' in check ? check.issueLineId : undefined;
    if (!check.reason || (!lineId && check.reason !== 'assignment')) return [];
    return [
      {
        fileId: check.file.id,
        name: check.file.name,
        version: check.file.version,
        orderId: check.file.orderId,
        lineId,
        reason: priceIssueReason(check.reason),
        location: check.issueLocation,
      },
    ];
  });
  const currentMail = new Map(
    messages
      .filter((m) => !m.historical && !m.automatic && m.direction === 'in')
      .map((m) => [m.messageId, m.at]),
  );
  const questions = originals.flatMap((f) => {
    if (f.kind !== 'unknown' && !f.unreadablePages?.length) return [];
    const check = checks.find((item) => item.file === f);
    let reason = check?.reason ?? f.reviewReason;
    if (
      check?.rows.length &&
      d.providerVerified &&
      d.actions.includes('file') &&
      d.services.includes('file')
    ) {
      const [plan] = planFiles(s, d.rootId, [f], d.folders);
      if (!newestPositionVersion(f, originals, currentMail))
        reason = 'superseded';
      else if (plan?.status !== 'ready' || plan.archiveProviderId)
        reason = 'testTarget';
    }
    return [
      {
        fileId: f.id,
        name: f.name,
        version: f.version,
        ...(reason ? { reason } : {}),
        ...(check?.issueLocation ? { location: check.issueLocation } : {}),
        ...(f.unreadablePages?.length ? { pages: f.unreadablePages } : {}),
      },
    ];
  });
  const balances = lines.flatMap<{
    lineId: string;
    unit: string;
    open: number | null;
    excess: number | null;
  }>((line) => {
    if (
      !d.fields.includes('Lieferung') ||
      !d.fields.includes('Menge') ||
      !d.rows.includes(line.lineId)
    )
      return [];
    if (blocked.has(line.lineId) || line.commercial?.cancelled === true)
      return [
        { lineId: line.lineId, unit: line.unit, open: null, excess: null },
      ];
    const receipts = facts.filter(
      (f) => f.lineId === line.lineId && f.kind === 'Lieferung',
    );
    try {
      const result = balance(
        {
          order: line.orderId,
          line: line.lineId,
          quantity: line.quantity,
          unit: line.unit,
        },
        receipts.map((f) => ({
          order: line.orderId,
          line: line.lineId,
          id: JSON.stringify([
            f.documentId,
            f.version,
            f.source?.positionId ?? f.location,
          ]),
          quantity: f.quantity,
          unit: f.unit,
        })),
      );
      return [
        {
          lineId: line.lineId,
          unit: line.unit,
          open: result.open,
          excess: result.excess,
        },
      ];
    } catch {
      return [
        { lineId: line.lineId, unit: line.unit, open: null, excess: null },
      ];
    }
  });
  const delivery = (d.submissions ?? [])
    .filter((item) => d.rows.includes(item.orderId))
    .map((item) => ({
      orderId: item.orderId,
      state: messages.some(
        (m) => m.direction === 'out' && m.messageId === item.messageId,
      )
        ? 'sent'
        : item.state === 'not-sent'
          ? 'not-sent'
          : 'unknown',
    }));
  const savedWork: {
    operation: string;
    targetId: string;
    messageId: string;
    status?: string;
    title?: string;
  }[] = [];
  const stored = await q
    .selectFrom(objects)
    .select('data')
    .where('partitionId', '=', partition(s))
    .execute();
  for (const row of stored) {
    const target = jsonValue(row.data) as Target;
    if (
      !['task', 'reservation', 'note'].includes(target.operation) ||
      !d.actions.includes(target.operation) ||
      !d.services.includes(target.operation)
    )
      continue;
    const value = target.value as {
      request?: string;
      messageId?: string;
      title?: string;
      status?: string;
      reportId?: string;
    };
    const messageId = value.messageId ?? value.request;
    if (!messageId || !messages.some((m) => m.messageId === messageId))
      continue;
    if (value.reportId && !d.rows.includes(value.reportId)) continue;
    savedWork.push({
      operation: target.operation,
      targetId: target.targetId,
      messageId,
      status: value.status,
    });
  }
  // Only serve committed events through the read path. Never redispatch our own changes.
  const changes: {
    lineId: string;
    fieldId: string;
    before: string | null;
    after: string;
    at: number;
  }[] = [];
  if (
    d.actions.includes('field') &&
    d.services.includes('field') &&
    rows.length
  ) {
    const changeset = await q
      .selectFrom(events)
      .select('data')
      .where('partitionId', '=', partition(s))
      .execute();
    for (const entry of changeset) {
      const event = jsonValue(entry.data) as {
        owner?: string;
        registration?: string;
        origin?: string;
        operation?: string;
        targetId: string;
        at: number;
        change?: {
          fieldId: string;
          orderId: string;
          before: string | null;
          after: string;
        };
      };
      const c = event?.change;
      if (
        event?.owner !== s.userId ||
        (event?.origin !== 'office' &&
          !(
            event?.origin === 'provider' &&
            d.context?.registration?.direction === 'in' &&
            event.registration === d.context.registration.id &&
            !d.context.registration.except.includes(event.targetId)
          )) ||
        event.operation !== 'field' ||
        !c
      )
        continue;
      if (
        !rows.some(
          (r) =>
            r.lineId === event.targetId &&
            r.orderId === c.orderId &&
            Object.hasOwn(r.values, c.fieldId),
        )
      )
        continue;
      changes.push({
        lineId: event.targetId,
        fieldId: c.fieldId,
        before: c.before,
        after: c.after,
        at: event.at,
      });
    }
    changes.sort((a, b) => a.at - b.at);
  }
  const archive = [];
  for (const f of originals) {
    const commercial =
      f.reviewReason === 'pricing' && d.providerVerified && d.readPrices;
    if (f.unreadablePages?.length && !commercial) continue;
    const [plan] = planFiles(s, d.rootId, [f], d.folders);
    if (plan?.status !== 'ready') continue;
    const target = commercial
      ? positionTarget(plan)
      : hash(plan.folderId, f.name.normalize('NFC').toLowerCase());
    const row = await get<Target>(q, objects, objectId(s, 'file', target));
    const meta = row?.data.value as
      | {
          digest: string;
          version: string;
          fileId: string;
          folderId: string;
          reviewReceipt?: string;
          base64?: string;
        }
      | undefined;
    if (
      meta &&
      meta.digest === f.digest &&
      meta.fileId === f.id &&
      meta.version === f.version &&
      meta.folderId === plan.folderId &&
      (!commercial || (meta.reviewReceipt && meta.base64 === f.base64))
    )
      archive.push({
        id: f.id,
        name: f.name,
        version: f.version,
        folder: plan.folderId,
        ...(meta.reviewReceipt
          ? { reviewReceipt: meta.reviewReceipt, digest: meta.digest }
          : {}),
      });
  }
  const draftIssues =
    d.providerVerified &&
    d.readMail &&
    d.actions.includes('draft') &&
    d.services.includes('draft')
      ? planDrafts(
          s,
          d.drafts.filter(
            (order) =>
              order.accountId === d.accountId && d.rows.includes(order.orderId),
          ),
          originals.filter((f) => !f.unreadablePages?.length),
        )
          .filter((o) => o.status === 'clarify')
          .map((o) => o.orderId)
      : [];
  const labels = [];
  for (const m of messages) {
    const saved = await storedLabel(q, d, m.messageId);
    if (!saved) continue;
    labels.push({
      messageId: m.messageId,
      labelId: saved.labelId,
      inbox:
        m.folderId === d.inboxId &&
        !(m.direction === 'in' && saved.removeInbox),
    });
  }
  const commercial = filter.commercial
    ? await reviewCommercial(d, lines, originals, messages, filter.commercial, readOriginal)
    : undefined;
  return {
    version,
    rows,
    ...(commercial ? { commercial } : {}),
    priceReviews,
    priceIssues,
    mail,
    knowledge,
    invitations,
    facts,
    archive,
    draftIssues,
    labels,
    questions,
    delivery,
    balances,
    changes,
    savedWork,
    orderIssues,
    dossier,
  };
}
export async function openSeries(q: QueryAdapter, d: EvidenceSource) {
  const pending: { id: string; version: string; recipient: string }[] = [];
  if (!d.providerVerified || !d.actions.includes('draft')) return pending;
  const seen = new Set<string>();
  for (const { work, command: c } of d.casePlans ?? []) {
    if (
      c.kind !== 'series' ||
      work.revoked ||
      work.expires <= Date.now() ||
      !work.allowed.includes('series') ||
      c.policy[1].actor !== d.scope.userId ||
      c.config.sender !== d.alias
    )
      continue;
    for (const packet of c.packets) {
      if (
        !d.rows.includes(packet.id) ||
        packet.sender !== d.alias ||
        packet.recipient.trim().toLowerCase() !==
          d.relation.address.toLowerCase() ||
        !c.config.selected.includes(packet.id) ||
        c.config.sent.includes(packet.id) ||
        c.config.scheduled.includes(reviewKey(packetReview(packet).draft))
      )
        continue;
      const target = hash('series-draft', d.accountId, work.id, packet.id);
      if (seen.has(target)) continue;
      seen.add(target);
      const prior = await get<Target>(
        q,
        objects,
        objectId(d.scope, 'draft', target),
      );
      if (prior?.data.businessId === hash(target, packet.version)) continue;
      pending.push({
        id: packet.id,
        version: packet.version,
        recipient: d.relation.address,
      });
    }
  }
  return pending;
}
export async function prepareTargets(q: QueryAdapter, s: Scope) {
  const { d, version } = await authorizedSource(q, s);
  const effects: Effect[] = [];
  if (!match(d, Date.now(), true)) return effects;
  const messages = permittedMessages(d).filter((m) => !m.historical),
    files = validFiles(d).filter(
      (f) =>
        !f.unreadablePages?.length &&
        messages.some((m) => m.messageId === f.messageId),
    );
  const add = async (
    operation: Op,
    targetId: string,
    businessId: string,
    payload: unknown,
    revision = 0,
  ) => {
    if (
      effects.some(
        (e) =>
          e.operation === operation &&
          e.targetId === targetId &&
          e.businessId === businessId,
      )
    )
      return;
    if (
      !targetId ||
      !businessId ||
      !d.actions.includes(operation) ||
      !d.services.includes(operation)
    )
      return;
    const prev = await get<Target>(
      q,
      objects,
      objectId(s, operation, targetId),
    );
    if (
      prev &&
      operation !== 'field' &&
      operation !== 'label' &&
      operation !== 'reservation'
    )
      return;
    if (prev?.data.businessId === businessId) return;
    effects.push({
      tenantId: s.tenantId,
      userId: s.userId,
      profileId: s.profileId,
      relationshipId: s.relationshipId,
      operation,
      targetId,
      businessId,
      revision: revision || prev?.revision || 0,
      ruleVersion: d.ruleVersion,
      sourceVersion: version,
      payload:
        operation === 'note' && d.noteTarget === 'synthetic-crm'
          ? { ...(payload as object), noteTarget: d.noteTarget }
          : operation === 'task' && d.taskTarget === 'synthetic-crm'
            ? {
                ...(payload as object),
                taskTarget: d.taskTarget,
                companyId: d.relation.companyId,
              }
            : payload,
    });
  };
  const dossier = dossierData(
    d,
    new Set(messages.map((m) => m.messageId)),
    new Set(
      files
        .filter((f) => f.kind === 'order' || f.kind === 'invoice')
        .map((f) => f.id),
    ),
    Date.now(),
  );
  for (const item of dossier?.targets ?? []) {
    const { operation, payload } = item;
    const targetId =
      operation === 'file'
        ? hash(
            payload.folderId,
            String(payload.name).normalize('NFC').toLowerCase(),
          )
        : hash(item.id);
    await add(operation, targetId, hash(item.id, payload), payload);
  }
  const lines = await linesOf(q, d);
  for (const p of checkedOrders(d, lines, messages, files)) {
    if (p.kind !== 'proposal') continue;
    const l = lines.find((r) => r.lineId === p.lineId)!;
    if (
      !fieldsOf(d, l).every((f) => f.read) ||
      l.requestedDate === p.target.value
    )
      continue;
    await add(
      'field',
      p.lineId,
      hash(
        p.original.messageId,
        p.original.documentId,
        p.history[0].version,
        p.lineId,
        p.target.value,
      ),
      {
        target: p.target,
        before: p.previous,
        orderId: p.orderId,
        history: p.history,
      },
      l.revision,
    );
  }
  if (
    d.providerVerified &&
    d.readPrices &&
    d.actions.includes('file') &&
    d.services.includes('file')
  ) {
    const originals = validFiles(d).filter((file) =>
      messages.some((m) => m.messageId === file.messageId),
    );
    const received = new Map(
      messages
        .filter((m) => !m.automatic && m.direction === 'in')
        .map((m) => [m.messageId, m.at]),
    );
    for (const { file, rows: positions } of await commercialReviews(
      d,
      lines,
      messages,
      originals,
      version,
    )) {
      if (
        !positions.length ||
        !safePart(file.name) ||
        !newestPositionVersion(file, originals, received)
      )
        continue;
      const [plan] = planFiles(s, d.rootId, [file], d.folders);
      if (plan?.status !== 'ready' || plan.archiveProviderId) continue;
      const prior = await get<Target>(
        q,
        events,
        hash(partition(s), 'original', plan.key),
      );
      if (prior) continue;
      await add('file', positionTarget(plan), plan.key, {
        fileId: file.id,
        name: file.name,
        version: file.version,
        folderId: plan.folderId,
        digest: file.digest,
        positionReview: positions,
      });
    }
  }
  const planned = files.flatMap((f) => {
    const [plan] = planFiles(s, d.rootId, [f], d.folders);
    if (plan?.status !== 'ready' || !safePart(f.name)) return [];
    return [
      {
        f,
        plan,
        nameId: hash(plan.folderId, f.name.normalize('NFC').toLowerCase()),
      },
    ];
  });
  const queued = new Set<string>();
  for (const { f, plan: p, nameId } of planned) {
    if (
      queued.has(p.key) ||
      planned.some(
        (other) => other.nameId === nameId && other.plan.key !== p.key,
      )
    )
      continue;
    const prior = await get<Target>(
      q,
      events,
      hash(partition(s), 'original', p.key),
    );
    if (prior) continue;
    const collision = await get<Target>(
      q,
      objects,
      objectId(s, 'file', nameId),
    );
    if (collision) continue;
    queued.add(p.key);
    await add('file', nameId, p.key, {
      ...(p.archiveProviderId
        ? { archiveProviderId: p.archiveProviderId, archiveRootId: d.rootId }
        : {}),
      fileId: p.fileId,
      version: p.version,
      folderId: p.folderId,
      name: f.name,
      digest: f.digest,
    });
  }
  for (const p of planDrafts(s, d.drafts, files)) {
    if (
      !d.readMail ||
      p.status !== 'draft' ||
      p.accountId !== d.accountId ||
      !d.alias ||
      !d.rows.includes(p.recipientId) ||
      !d.rows.includes(p.orderId) ||
      d.submissions?.some(
        (item) =>
          item.orderId === p.orderId &&
          (item.state !== 'not-sent' ||
            messages.some(
              (m) => m.direction === 'out' && m.messageId === item.messageId,
            )),
      )
    )
      continue;
    const recipients =
      d.forwarding?.filter((r) => r.orderId === p.orderId) ?? [];
    const recipient = recipients.length === 1 ? recipients[0] : undefined;
    const remote = p.recipientId !== d.relation.contactId;
    if (
      d.providerVerified &&
      (remote || recipients.length) &&
      (!recipient ||
        recipient.contactId !== p.recipientId ||
        !d.rows.includes(recipient.companyId) ||
        recipient.from > Date.now() ||
        recipient.until <= Date.now())
    )
      continue;
    const payload = {
      ...p,
      from: d.alias,
      ...(d.providerVerified
        ? {
            companyId: d.relation.companyId,
            recipientCompanyId: recipient?.companyId ?? d.relation.companyId,
            recipientAddress: recipient?.address ?? d.relation.address,
            recipientRole: recipient?.role ?? d.relation.role,
          }
        : {}),
    };
    const target = hash(d.accountId, p.orderId);
    const prior = d.context?.releaseDrafts
      ? await get<Target>(q, objects, objectId(s, 'draft', target))
      : undefined;
    if (prior) {
      if (!isDeepStrictEqual(prior.data.value, payload)) continue;
      const orderLines = lines.filter(
        (l) => l.orderId === p.orderId && p.lines.includes(l.lineId),
      );
      if (
        orderLines.length !== p.lines.length ||
        orderLines.some(
          (l) =>
            !l.confirmedDate ||
            !d.fields.includes(l.confirmedDateFieldId) ||
            (l.requestedDate && l.requestedDate !== l.confirmedDate),
        )
      )
        continue;
      const dates = orderLines.map((l) => ({
        line: l.lineId,
        date: l.confirmedDate,
      }));
      await add(
        'draft',
        hash('release', target),
        hash('release', target, payload, dates),
        {
          ...payload,
          dates,
          step: 'Versandfreigabe ohne Versand',
          draftId: target,
        },
      );
    } else await add('draft', target, hash(p.orderId, p.attachments), payload);
  }
  for (const p of planLabels(
    s,
    messages,
    d.accountId,
    d.labelId,
    d.inboxId,
    d.move,
    true,
  )) {
    if (p.status !== 'proposal') continue;
    const id = hash(d.accountId, p.messageId, d.labelId);
    if (d.providerVerified) {
      const current = await storedLabel(q, d, p.messageId);
      if (current && (!p.removeInbox || current.removeInbox)) continue;
      p.removeInbox = Boolean(current && p.removeInbox);
    }
    const rights = d.context?.mailRights;
    if (rights && !(p.removeInbox ? rights.remove : rights.label)) continue;
    await add('label', id, hash(p), p);
  }
  for (const m of messages) {
    const task = d.tasks;
    for (const p of taskSuggestions(s, m, task.owner, task.zone, task.owners)) {
      const id = hash(m.accountId, m.messageId, p.index);
      if (task.existing.includes(id) || (p.due && p.instants.length !== 1))
        continue;
      await add('task', id, id, {
        messageId: m.messageId,
        owner: p.owner,
        title: p.title,
        zone: p.zone,
        dueAt: p.instants[0] ?? null,
      });
    }
  }
  for (const { work, command } of d.casePlans ?? []) {
    if (
      work.revoked ||
      work.expires <= Date.now() ||
      !work.allowed.includes(command.kind) ||
      !d.tasks.owners.includes(d.tasks.owner)
    )
      continue;
    if (command.kind === 'series') {
      const completed = await ledgerHead(q, caseStream(s, work));
      if (
        completed?.kind !== 'case-series' ||
        command.config.sender !== d.alias ||
        command.policy[1].actor !== s.userId
      )
        continue;
      const { reviewedDrafts } = completed.entry as {
        reviewedDrafts?: string[];
      };
      if (!reviewedDrafts?.length) continue;
      const drafts = prepareSeries(
        command.packets.filter((p) => {
          const { stamp } = packetReview(p);
          return (
            d.rows.includes(p.id) &&
            p.recipient.trim().toLowerCase() ===
              d.relation.address.toLowerCase() &&
            reviewedDrafts.includes(stamp)
          );
        }),
        command.config,
        command.reviews,
        [
          command.policy[0],
          { ...command.policy[1], now: Date.now() },
          command.policy[2],
        ],
      );
      for (const draft of drafts) {
        if (
          draft.preview.attachments.some(
            (id) => !files.some((f) => f.id === id),
          )
        )
          continue;
        const id = hash('series-draft', d.accountId, work.id, draft.id);
        await add('draft', id, hash(id, draft.preview.version), {
          accountId: d.accountId,
          from: draft.from,
          recipientId: d.relation.contactId,
          recipientAddress: draft.to[0],
          packetId: draft.id,
          packetVersion: draft.preview.version,
          attachments: draft.preview.attachments,
          body: draft.preview.body,
        });
      }
      continue;
    }
    if (command.kind === 'resume') {
      const completed = await ledgerHead(q, caseStream(s, work));
      if (completed?.kind !== 'case-resume' || command.cancel) continue;
      const progress = completed.entry as {
        decision?: string;
        receipt?: string;
        ids: string[];
        wait?: Parameters<typeof followUp>[0];
      };
      if (
        progress.decision !== 'remind' ||
        !progress.receipt ||
        !progress.wait ||
        !progress.ids.length ||
        !progress.ids.every((id) => d.rows.includes(id)) ||
        followUp(progress.wait, command.replies, Date.now()) !== 'remind'
      )
        continue;
      await add('task', progress.receipt, progress.receipt, {
        title: 'Wiedervorlage · ' + progress.wait.object,
        owner: d.tasks.owner,
        zone: d.tasks.zone,
        dueAt: progress.wait.due,
        source: progress.ids[0],
      });
      continue;
    }
    if (
      command.kind !== 'visit' ||
      command.report.subject !== s.relationshipId ||
      !d.rows.includes(command.report.id)
    )
      continue;
    const visit = d.invitations?.find(
      (i) =>
        i.report?.confirmed &&
        i.report.revision === i.revision &&
        i.report.id === command.report.id &&
        i.report.version === command.report.version &&
        d.rows.includes(i.externalId) &&
        messages.some((m) => m.messageId === i.messageId),
    );
    if (!visit) continue;
    const approved = await ledgerHead(q, caseStream(s, work));
    if (approved?.kind !== 'case-visit') continue;
    const { processed, visitReportVersion } = approved.entry as {
      processed: string[];
      visitReportVersion?: string;
    };
    if (visitReportVersion !== command.report.version) continue;
    for (const task of visitTasks(command.report, command.selected)) {
      if (!processed.includes(task.businessId)) continue;
      const id = hash('visit-task', task.businessId);
      await add('task', id, id, {
        title: task.title,
        owner: d.tasks.owner,
        zone: d.tasks.zone,
        dueAt: null,
        messageId: visit.messageId,
        visitId: visit.externalId,
        reportId: task.source,
        reportVersion: task.sourceVersion,
      });
    }
  }
  for (const visit of d.visits) {
    if (
      !messages.some(
        (m) =>
          m.messageId === visit.request &&
          m.direction === 'out' &&
          !m.automatic,
      )
    )
      continue;
    for (const slot of reservations(
      visit.request,
      visit.calendar,
      visit.slots,
      visit.busy,
    ) ?? []) {
      if (!slot.key || slot.issue) continue;
      const id = hash(slot.key);
      const reserved = await get<Target>(
        q,
        objects,
        objectId(s, 'reservation', id),
      );
      const response = visit.response;
      const request = messages.find((m) => m.messageId === visit.request)!;
      const reply = messages.find(
        (m) =>
          m.messageId === response?.messageId &&
          m.direction === 'in' &&
          !m.automatic &&
          m.at > request.at &&
          request.threadId &&
          m.threadId === request.threadId,
      );
      const accepted =
        response?.kind === 'accepted' &&
        visit.slots.some((v) => v.id === response.slotId);
      const resolved = reply && (accepted || response?.kind === 'declined');
      if (!reserved) {
        if (!resolved)
          await add('reservation', id, id, {
            ...slot,
            request: visit.request,
            calendar: visit.calendar,
          });
        continue;
      }
      const saved = reserved.data.value as {
        status: string;
        request: string;
        calendar: string;
        start: number;
        end: number;
      };
      if (
        saved.request !== visit.request ||
        saved.calendar !== visit.calendar ||
        saved.start !== slot.start ||
        saved.end !== slot.end ||
        saved.status === 'released'
      )
        continue;
      if (resolved && response && saved.status === 'tentative') {
        const status =
          accepted && response.slotId === slot.id ? 'confirmed' : 'released';
        await add('reservation', id, hash(id, response.messageId, status), {
          ...slot,
          request: visit.request,
          calendar: visit.calendar,
          status,
          replyId: response.messageId,
        });
      } else {
        await add('note', id, id, {
          reservationId: id,
          externalId: objectId(s, 'reservation', id),
          companyId: d.relation.companyId,
          request: visit.request,
        });
      }
    }
  }
  return effects;
}
export async function reloadTarget(q: QueryAdapter, e: Effect) {
  const { d, version } = await authorizedSource(q, e);
  if (version !== e.sourceVersion || d.ruleVersion !== e.ruleVersion) return;
  const hits = (await prepareTargets(q, e)).filter(
    (x) =>
      x.operation === e.operation &&
      x.targetId === e.targetId &&
      x.businessId === e.businessId,
  );
  if (hits.length !== 1) return;
  if (
    e.operation === 'task' &&
    (e.payload as { priority?: string }).priority === 'Hoch'
  )
    hits[0].payload = { ...(hits[0].payload as object), priority: 'Hoch' };
  return {
    effect: hits[0],
    access: {
      actor: true,
      profile: true,
      service: true,
      row: true,
      field: true,
      source: true,
      expiresAt: d.expiresAt,
    },
  };
}
// Fence a mutation against a concurrent source replacement or withdrawal.
export async function pinEvidence(q: QueryAdapter, s: Scope, version: string) {
  const valid = await q
    .updateTable(sources)
    .set({ partitionId: partition(s) })
    .where('id', '=', sourceId(s))
    .where('revision', '=', Number(version))
    .execute();
  if (!valid.updatedCount) return conflict();
}
export async function commitTarget(
  q: QueryAdapter,
  key: string,
  e: Effect,
  archive?: ReviewedArchiveProvider,
) {
  const fresh = await reloadTarget(q, e);
  if (!fresh || !isDeepStrictEqual(fresh.effect, e)) return conflict();
  const expected = await executeReviewed(
    { confirmedBy: e.userId, effect: e },
    async () => fresh,
    async (k) => k,
  );
  if (!expected || expected !== key) return denied();
  const { d, version } = await authorizedSource(q, e);
  if (version !== e.sourceVersion) return conflict();
  const id = objectId(e, e.operation, e.targetId),
    p = partition(e);
  const old = await get<Target>(q, objects, id);
  if (old?.data.businessId === e.businessId) return conflict();
  await pinEvidence(q, e, version);
  let value = e.payload;
  let fieldChange;
  if (e.operation === 'field') {
    const line = (await linesOf(q, d)).find((l) => l.lineId === e.targetId);
    if (!line) return conflict();
    const row = orderRow(d, line);
    const change = e.payload as {
      target: { fieldId: string; value: string };
      before: string | null;
    };
    const [source] = (
      e.payload as {
        history: {
          messageId: string;
          documentId: string;
          version: string;
          location: string;
        }[];
      }
    ).history;
    const message = d.messages.find(
      (m) => m.messageId === source.messageId && m.accountId === d.accountId,
    );
    if (!message) return conflict();
    const digest =
      source.documentId === source.messageId
        ? createHash('sha256').update(message.text).digest('hex')
        : d.files.find(
            (f) =>
              f.id === source.documentId &&
              f.messageId === source.messageId &&
              f.orderId === line.orderId &&
              f.version === source.version,
          )?.digest;
    if (!digest) return conflict();
    fieldChange = {
      orderId: line.orderId,
      tableId: line.tableId,
      lineRevision: line.revision,
      source: {
        accountId: d.accountId,
        messageId: source.messageId,
        messageRevision: message.revision,
        documentId: source.documentId,
        version: source.version,
        location: source.location,
        digest,
      },
      fieldId: change.target.fieldId,
      before: change.before,
      after: change.target.value,
    };
    value = patchRow(
      d.scope,
      row,
      { id: line.tableId, fields: fieldsOf(d, line) },
      {
        ...d.scope,
        tableId: line.tableId,
        rowId: line.lineId,
        parents: [line.orderId],
        revision: e.revision,
        fieldId: change.target.fieldId,
        type: 'Datum',
        before: change.before,
        value: change.target.value,
      },
    );
    if (!value) return conflict();
  } else if (
    e.operation === 'file' &&
    (e.payload as { packetId?: string }).packetId
  ) {
    const packet = e.payload as { body: string; digest: string };
    const bytes = Buffer.from(packet.body);
    if (createHash('sha256').update(bytes).digest('hex') !== packet.digest)
      return conflict();
    value = { ...packet, base64: bytes.toString('base64') };
  } else if (e.operation === 'file') {
    const meta = e.payload as {
      fileId: string;
      digest: string;
      version: string;
      folderId: string;
      name: string;
      archiveRootId?: string;
      archiveProviderId?: string;
      positionReview?: unknown[];
    };
    const originals = validFiles(d).filter(
      (f) =>
        f.id === meta.fileId &&
        f.version === meta.version &&
        f.digest === meta.digest,
    );
    if (originals.length !== 1) return denied();
    const [original] = originals;
    let providerId: string | undefined;
    if (meta.archiveRootId) {
      if (
        !archive ||
        archive.id !== meta.archiveProviderId ||
        !d.providerVerified
      )
        return denied();
      const unresolved = () =>
        new CrmError(
          'conflict',
          409,
          undefined,
          'Dateiablage ungeklärt. Zielordner und Original prüfen und die bestätigte Ausführung erneut aufrufen.',
        );
      try {
        providerId = await archiveReviewedOriginal(
          archive,
          d.scope,
          meta.archiveRootId,
          meta.folderId,
          e.businessId,
          meta.name,
          original.digest,
          Buffer.from(original.base64, 'base64'),
          () => d.expiresAt > Date.now(),
        );
      } catch {
        throw unresolved();
      }
      if (!providerId) throw unresolved();
    }
    await put(q, events, hash(p, 'original', e.businessId), p, 0, {
      subject: sourceId(e),
      original: id,
    });
    value = {
      ...meta,
      ...(providerId ? { providerId } : {}),
      ...(meta.positionReview ? { reviewReceipt: key } : {}),
      base64: original.base64,
    };
  }
  await put(q, objects, id, p, old?.revision ?? 0, {
    subject: sourceId(e),
    operation: e.operation,
    targetId: e.targetId,
    businessId: e.businessId,
    value,
  });
  await put(q, events, key, p, 0, {
    subject: sourceId(e),
    operation: e.operation,
    targetId: e.targetId,
    sourceVersion: e.sourceVersion,
    ruleVersion: e.ruleVersion,
    before: old?.revision ?? 0,
    after: (old?.revision ?? 0) + 1,
    ...(fieldChange ? { change: fieldChange, owner: e.userId } : {}),
    origin: 'office',
    at: Date.now(),
  });
  return key;
}
export const evidenceTarget = { reload: reloadTarget, apply: commitTarget };

export async function archiveBytes(
  q: QueryAdapter,
  d: EvidenceSource,
  id: string,
  version?: string,
  archive?: ReviewedArchiveProvider,
) {
  const files = validFiles(d).filter(
    (f) =>
      f.id === id &&
      (version === undefined || f.version === version) &&
      permittedMessages(d).some((m) => m.messageId === f.messageId),
  );
  if (files.length !== 1) return denied();
  const [f] = files;
  const [plan] = planFiles(d.scope, d.rootId, [f], d.folders);
  const commercial =
    f.reviewReason === 'pricing' && d.providerVerified && d.readPrices;
  if ((f.unreadablePages?.length && !commercial) || plan?.status !== 'ready')
    return denied();
  const row = await get<Target>(
    q,
    objects,
    objectId(
      d.scope,
      'file',
      commercial
        ? positionTarget(plan)
        : hash(plan.folderId, f.name.normalize('NFC').toLowerCase()),
    ),
  );
  const meta = row?.data.value as
    | {
        base64: string;
        digest: string;
        version: string;
        fileId: string;
        folderId: string;
        archiveProviderId?: string;
        archiveRootId?: string;
        providerId?: string;
        reviewReceipt?: string;
        positionReview?: Awaited<
          ReturnType<typeof commercialReviews>
        >[number]['rows'];
      }
    | undefined;
  if (
    !meta ||
    meta.digest !== f.digest ||
    meta.version !== f.version ||
    meta.fileId !== f.id ||
    meta.folderId !== plan.folderId ||
    meta.base64 !== f.base64
  )
    return denied();
  if (meta.archiveProviderId || plan.archiveProviderId) {
    if (
      !archive ||
      archive.id !== meta.archiveProviderId ||
      archive.id !== plan.archiveProviderId ||
      meta.archiveRootId !== d.rootId ||
      !meta.providerId
    )
      return denied();
    const found = await archive.lookup(
      d.scope,
      d.rootId,
      plan.folderId,
      plan.key,
    );
    if (
      found.status !== 'found' ||
      found.child.id !== meta.providerId ||
      found.child.digest !== f.digest ||
      found.child.name !== f.name
    )
      return denied();
  }
  let positionReview: typeof meta.positionReview;
  if (meta.reviewReceipt && meta.positionReview?.length) {
    const messages = permittedMessages(d);
    const originals = validFiles(d).filter((file) =>
      messages.some((message) => message.messageId === file.messageId),
    );
    const { version } = await authorizedSource(q, d.scope);
    const current = (
      await commercialReviews(
        d,
        await linesOf(q, d),
        messages,
        originals,
        version,
      )
    ).find((check) => check.file === f)?.rows;
    if (current && isDeepStrictEqual(meta.positionReview, current))
      positionReview = meta.positionReview;
  }
  return {
    name: f.name,
    base64: meta.base64,
    version: f.version,
    ...(meta.reviewReceipt
      ? { reviewReceipt: meta.reviewReceipt, digest: meta.digest }
      : {}),
    ...(positionReview ? { positionReview } : {}),
  };
}
