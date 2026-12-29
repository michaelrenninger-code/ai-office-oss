import type { CommercialOffer } from './office-commercial-review.js';
import {
  chooseName,
  safePart,
  type CollisionPolicy,
} from './office-file-rule.js';
// Inputs are authorized server projections, never claims from an action request.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ownText } from './mail-context.js';
import { proposeDeliveryDate } from './order-evidence.js';

type Scope = { tenantId: string; profileId: string; userId: string };
type Binding = Scope & { relationshipId: string };
function same(a: Scope, b: Scope) {
  return (
    !!a.tenantId &&
    !!a.profileId &&
    !!a.userId &&
    a.tenantId === b.tenantId &&
    a.profileId === b.profileId &&
    a.userId === b.userId
  );
}
function related(a: Binding, b: Binding) {
  return (
    same(a, b) && !!a.relationshipId && a.relationshipId === b.relationshipId
  );
}
type Key = Scope & {
  sourceId: string;
  numberRangeId: string;
  customerNumber: string;
  address: string;
  direction: 'in' | 'out';
  role: string;
};
type Relation = Key & {
  relationshipId: string;
  companyId: string;
  contactId: string;
  from: number;
  until?: number;
  archived: boolean;
  mergedInto?: string;
};
export function resolveIdentity(
  key: Key,
  at: number,
  rows: Relation[],
  write = false,
) {
  if (
    !Number.isSafeInteger(at) ||
    ![
      key.sourceId,
      key.numberRangeId,
      key.customerNumber,
      key.role,
      key.address,
    ].every((s) => typeof s === 'string' && s.trim())
  )
    return;
  const hits = rows.filter(
    (r) =>
      same(key, r) &&
      r.sourceId === key.sourceId &&
      r.numberRangeId === key.numberRangeId &&
      r.customerNumber === key.customerNumber &&
      r.address === key.address &&
      r.direction === key.direction &&
      r.role === key.role &&
      r.from <= at &&
      (r.until === undefined || at < r.until),
  );
  const [r] = hits;
  if (
    hits.length !== 1 ||
    !r.relationshipId ||
    !r.companyId ||
    !r.contactId ||
    (write && (r.archived || r.mergedInto))
  )
    return;
  return {
    relationshipId: r.relationshipId,
    companyId: r.companyId,
    contactId: r.contactId,
    mergedInto: r.mergedInto,
  };
}
type Message = Binding & {
  messageId: string;
  accountId: string;
  threadId: string;
  folderId: string;
  direction: 'in' | 'out';
  revision: number;
  text: string;
  automatic: boolean;
  readable: boolean;
  party: string;
};
export function followSource(scope: Binding, m: Message) {
  if (
    !related(scope, m) ||
    !m.readable ||
    m.automatic ||
    !m.accountId ||
    !m.folderId ||
    !m.messageId ||
    !Number.isSafeInteger(m.revision)
  )
    return;
  const text = ownText(m.text, m.text.length);
  if (text)
    return {
      tenantId: m.tenantId,
      userId: m.userId,
      profileId: m.profileId,
      relationshipId: m.relationshipId,
      messageId: m.messageId,
      direction: m.direction,
      revision: m.revision,
      text,
    };
}
// Search the entire permitted projection. Return references only, never raw bodies.
export function searchCorrespondence(
  scope: Binding,
  query: {
    accountId: string;
    threadId?: string;
    party: string;
    phrase: string;
    direction?: Message['direction'];
  },
  messages: Message[],
  complete: boolean,
) {
  const hits = new Map<
    string,
    { messageId: string; revision: number; offset: number }
  >();
  const phrase = query.phrase.trim().toLowerCase();
  if (phrase)
    for (const m of messages) {
      if (
        m.accountId !== query.accountId ||
        (query.threadId !== undefined && m.threadId !== query.threadId) ||
        (query.direction && m.direction !== query.direction) ||
        !m.party.toLowerCase().includes(query.party.trim().toLowerCase())
      )
        continue;
      const source = followSource(scope, m);
      if (!source) continue;
      const offset = source.text.toLowerCase().indexOf(phrase);
      if (offset >= 0)
        hits.set(m.messageId, {
          messageId: m.messageId,
          revision: m.revision,
          offset,
        });
    }
  return {
    hits: [...hits.values()],
    limit: !complete,
    missing: hits.size ? '' : 'Kein Nachweis im geprüften Bereich',
  };
}
type Article = {
  sku: string;
  quantity: number;
  unit: string;
  revision: number;
};
type Evidence = Parameters<typeof proposeDeliveryDate>[0] &
  Article & {
    requestedDate: string;
    readable: boolean;
    quoted: boolean;
    version: string;
    orderId?: string;
  };
type Line = Binding &
  Parameters<typeof proposeDeliveryDate>[1][number] &
  Article & { requestedDate: string | null; writable: boolean };
export function reconcileOrders(
  scope: Binding,
  selected: string[],
  evidence: Evidence[],
  lines: (Line & { evidenceRevision?: number })[],
) {
  // A chosen row narrows the requested effects, never the evidence search.
  // Distinct internal orders may have the same externally visible line.
  const scopeLines = lines.filter((line) => related(scope, line));
  const candidates = new Map<string, typeof lines>();
  const externalKey = (entry: Line | Evidence) =>
    JSON.stringify([
      entry.sourceId,
      entry.numberRangeId,
      entry.customerNumber,
      entry.plantId,
      entry.orderNumber,
      entry.lineNumber,
    ]);
  for (const line of scopeLines) {
    const key = externalKey(line);
    const group = candidates.get(key) ?? [];
    group.push(line);
    candidates.set(key, group);
  }
  return [...new Set(selected)].map((lineId) => {
    const stop = { lineId, kind: 'clarify' as const };
    const matches = scopeLines.filter((line) => line.lineId === lineId);
    const [row] = matches;
    if (
      matches.length !== 1 ||
      !row.writable ||
      !row.sku ||
      !row.unit ||
      !(row.quantity > 0) ||
      !Number.isSafeInteger(row.revision)
    )
      return stop;
    const sources = evidence
      .filter(
        (e) =>
          !e.quoted &&
          e.tenantId === scope.tenantId &&
          e.profileId === scope.profileId &&
          (e.orderId === undefined || e.orderId === row.orderId) &&
          e.orderNumber === row.orderNumber &&
          e.lineNumber === row.lineNumber,
      )
      .sort((a, b) => b.receivedAt - a.receivedAt);
    const [latest] = sources;
    if (
      !latest ||
      sources.some(
        (e) =>
          !e.readable ||
          !e.version ||
          e.revision !== (row.evidenceRevision ?? row.revision) ||
          e.sku !== row.sku ||
          e.quantity !== row.quantity ||
          e.unit !== row.unit ||
          proposeDeliveryDate(
            e,
            (candidates.get(externalKey(e)) ?? []).filter(
              (line) => e.orderId === undefined || e.orderId === line.orderId,
            ),
            e.requestedDate,
          ).kind !== 'proposal' ||
          (e.receivedAt === latest.receivedAt &&
            e.requestedDate !== latest.requestedDate),
      )
    )
      return stop;
    const result = proposeDeliveryDate(latest, matches, latest.requestedDate);
    if (result.kind !== 'proposal') return stop;
    return {
      ...result,
      lineId,
      revision: row.revision,
      previous: row.requestedDate,
      history: sources.map(
        ({ messageId, documentId, location, version, requestedDate }) => ({
          messageId,
          documentId,
          location,
          version,
          requestedDate,
        }),
      ),
      deviation:
        row.confirmedDate !== null &&
        row.confirmedDate !== latest.requestedDate,
    };
  });
}
type FileRef = Binding & {
  id: string;
  version: string;
  digest: string;
  orderId: string;
  kind: 'order' | 'invoice' | 'logo' | 'unknown';
  readable: boolean;
};
type Folder = Binding & {
  id: string;
  rootId: string;
  kind: 'order' | 'invoice';
  writable: boolean;
  orderId?: string;
  archiveProviderId?: string;
};
export function planFiles(
  scope: Binding,
  rootId: string,
  files: FileRef[],
  folders: Folder[],
) {
  const seen = new Set<string>();
  return files
    .filter((f) => related(scope, f) && f.readable)
    .map((f) => {
      const eligible = folders.filter(
        (t) => related(scope, t) && t.kind === f.kind && t.rootId === rootId,
      );
      const bound = eligible.filter((t) => t.orderId === f.orderId);
      const targets = bound.length
        ? bound
        : eligible.filter((t) => t.orderId === undefined);
      const [t] = targets;
      if (f.kind === 'logo') return { status: 'skip' } as const;
      if (
        !rootId ||
        !f.id ||
        !f.version ||
        !f.digest ||
        !f.orderId ||
        targets.length !== 1 ||
        !t.id ||
        !t.writable ||
        (t.archiveProviderId !== undefined &&
          (typeof t.archiveProviderId !== 'string' ||
            !t.archiveProviderId.trim()))
      )
        return { status: 'clarify' } as const;
      const key = JSON.stringify([
        scope.tenantId,
        scope.profileId,
        scope.relationshipId,
        t.id,
        f.orderId,
        f.digest,
      ]);
      if (seen.has(key)) return { status: 'duplicate' } as const;
      seen.add(key);
      return {
        status: 'ready',
        folderId: t.id,
        fileId: f.id,
        version: f.version,
        key,
        ...(t.archiveProviderId
          ? { archiveProviderId: t.archiveProviderId }
          : {}),
      } as const;
    });
}
type Draft = Binding & {
  orderId: string;
  accountId: string;
  signature: string;
  recipientIds: string[];
  originalIds: string[];
  lines: string[];
};
export function planDrafts(scope: Binding, orders: Draft[], files: FileRef[]) {
  return orders
    .filter((o) => related(scope, o))
    .map((o) => {
      const originals = o.originalIds.map((id) =>
        files.filter(
          (f) =>
            related(scope, f) &&
            f.orderId === o.orderId &&
            f.kind === 'order' &&
            f.readable &&
            f.id === id &&
            id &&
            f.version &&
            f.digest,
        ),
      );
      if (
        !o.orderId ||
        !o.accountId ||
        !o.signature.trim() ||
        o.recipientIds.length !== 1 ||
        !o.recipientIds[0] ||
        !o.lines.length ||
        !originals.length ||
        new Set(o.originalIds).size !== originals.length ||
        originals.some((group) => group.length !== 1)
      )
        return { orderId: o.orderId, status: 'clarify' } as const;
      return {
        status: 'draft',
        orderId: o.orderId,
        relationshipId: o.relationshipId,
        accountId: o.accountId,
        signature: o.signature,
        recipientId: o.recipientIds[0],
        lines: o.lines,
        attachments: originals.map(([f]) => ({
          id: f.id,
          version: f.version,
          digest: f.digest,
        })),
      } as const;
    });
}
export function planLabels(
  scope: Binding,
  messages: Message[],
  accountId: string,
  labelId: string,
  inboxId: string,
  move: boolean,
  connected: boolean,
) {
  return messages
    .filter((m) => related(scope, m) && m.readable && m.accountId === accountId)
    .map((m) =>
      !connected || !accountId || !labelId || !m.messageId
        ? { status: 'open' as const }
        : {
            status: 'proposal' as const,
            messageId: m.messageId,
            accountId,
            labelId,
            removeInbox:
              move &&
              m.direction === 'in' &&
              m.folderId === inboxId &&
              !!inboxId &&
              labelId !== inboxId,
          },
    );
}
type Effect = Binding & {
  operation:
    'draft' | 'label' | 'file' | 'field' | 'task' | 'reservation' | 'note';
  targetId: string;
  businessId: string;
  revision: number;
  ruleVersion: string;
  sourceVersion: string;
  payload: unknown;
};
type Access = {
  actor: boolean;
  profile: boolean;
  service: boolean;
  row: boolean;
  field: boolean;
  source: boolean;
  expiresAt: number;
};
export async function executeReviewed<T extends Effect, R>(
  review: { confirmedBy: string; effect: T },
  reload: () => Promise<{ effect: T; access: Access } | undefined>,
  apply: (key: string, effect: T) => Promise<R>,
) {
  const fresh = await reload();
  if (!fresh) return;
  const { access: a, effect: e } = fresh;
  if (
    !a.actor ||
    !a.profile ||
    !a.service ||
    !a.row ||
    !a.field ||
    !a.source ||
    !(a.expiresAt > Date.now()) ||
    !e.userId ||
    e.userId !== review.confirmedBy ||
    !e.tenantId ||
    !e.profileId ||
    !e.relationshipId ||
    !e.targetId ||
    !e.businessId ||
    !e.sourceVersion ||
    !e.ruleVersion ||
    !Number.isSafeInteger(e.revision) ||
    !isDeepStrictEqual(review.effect, e)
  )
    return;
  // Target must atomically compare the revision and persist this key with its receipt.
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        e.tenantId,
        e.profileId,
        e.relationshipId,
        e.operation,
        e.targetId,
        e.businessId,
      ]),
    )
    .digest('hex');
  return apply(key, e);
}

type Edition = Scope & {
  relationshipId?: string;
  documentId: string;
  version: string;
  approvedAt: number | null;
  validFrom: number;
  validUntil?: number;
  allowed: boolean;
  location: string;
  text: string;
  // Structured terms are authored with the approved edition.
  offer?: CommercialOffer;
};
export function knowledgeAt(
  scope: Scope,
  documentId: string,
  at: number,
  versions: Edition[],
) {
  if (!documentId || !Number.isSafeInteger(at)) return;
  const eligible = versions
    .filter(
      (v) =>
        same(scope, v) &&
        v.documentId === documentId &&
        v.approvedAt !== null &&
        v.approvedAt <= at &&
        v.validFrom <= at &&
        (v.validUntil === undefined || v.validUntil > at),
    )
    .sort(
      (a, b) =>
        b.validFrom - a.validFrom ||
        Number(b.approvedAt) - Number(a.approvedAt),
    );
  const [v, other] = eligible;
  if (
    !v?.allowed ||
    !v.location ||
    !v.version ||
    !v.text ||
    (other?.validFrom === v.validFrom && other.approvedAt === v.approvedAt)
  )
    return;
  return { documentId, version: v.version, location: v.location, text: v.text };
}

type Column = {
  id: string;
  type: string;
  read: boolean;
  write: boolean;
  protected?: boolean;
  archived?: boolean;
  options?: { mandatory: boolean; choices?: string; currency?: string };
};
type Value = string | number | boolean | null;
type RecordRow = Binding & {
  tableId: string;
  rowId: string;
  parents: string[];
  revision: number;
  values: Record<string, Value>;
  read: boolean;
  write: boolean;
};
type Mapping = Binding & {
  tableId: string;
  rowId: string;
  parents: string[];
  revision: number;
  fieldId: string;
  type: string;
  before: Value;
  value: Value;
};
function accepts(
  type: string,
  value: Value,
  options?: Column['options'],
): boolean {
  switch (type) {
    case 'Text':
      return typeof value === 'string' && value.length <= 4096;
    case 'Datum':
      return (
        typeof value === 'string' &&
        /^\d{4}-\d\d-\d\d$/.test(value) &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value
      );
    case 'Datum und Uhrzeit':
      return (
        typeof value === 'string' &&
        accepts('Datum', value.slice(0, 10)) &&
        /^T([01]\d|2[0-3]):[0-5]\d$/.test(value.slice(10))
      );
    case 'Ganzzahl':
      return Number.isSafeInteger(value);
    case 'Auswahlliste':
    case 'Mehrfachauswahl': {
      if (typeof value !== 'string' || !options?.choices) return false;
      const items = value.split(',').map((t) => t.trim()),
        allowed = options.choices.split(',').map((t) => t.trim());
      return (
        (type === 'Mehrfachauswahl' || items.length === 1) &&
        new Set(items).size === items.length &&
        items.every((t) => t && allowed.includes(t))
      );
    }
    case 'Währung':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        /^[A-Z]{3}$/.test(options?.currency ?? '')
      );
    case 'Betrag':
    case 'Dezimalzahl':
    case 'Zahl':
      return typeof value === 'number' && Number.isFinite(value);
    case 'Ja / Nein':
    case 'Ja/Nein':
      return typeof value === 'boolean';
    default:
      return false;
  }
}
export function projectRow(scope: Binding, row: RecordRow, fields: Column[]) {
  if (!related(scope, row) || !row.read) return;
  return Object.fromEntries(
    fields
      .filter((f) => f.read && !f.archived && Object.hasOwn(row.values, f.id))
      .map((f) => [f.id, row.values[f.id]]),
  );
}
// Called inside the target transaction, after checking table and ancestor grants.
export function patchRow(
  scope: Binding,
  row: RecordRow,
  table: { id: string; fields: Column[]; key?: string[] },
  change: Mapping,
) {
  if (
    !related(scope, row) ||
    !related(scope, change) ||
    !row.read ||
    !row.write ||
    !row.rowId ||
    !table.id ||
    table.id !== row.tableId ||
    row.tableId !== change.tableId ||
    row.rowId !== change.rowId ||
    row.parents.some((id) => !id.trim()) ||
    !isDeepStrictEqual(row.parents, change.parents) ||
    !Number.isSafeInteger(row.revision) ||
    row.revision !== change.revision
  )
    return;
  const fields = table.fields.filter((f) => f.id === change.fieldId);
  const [f] = fields;
  if (
    fields.length !== 1 ||
    !f.read ||
    !f.write ||
    f.archived ||
    f.protected ||
    f.type !== change.type ||
    table.key?.includes(f.id) ||
    !Object.hasOwn(row.values, f.id) ||
    row.values[f.id] !== change.before ||
    !accepts(f.type, change.value, f.options)
  )
    return;
  const values = { ...row.values, [f.id]: change.value };
  if (
    table.fields.some(
      (c) =>
        !c.archived &&
        (c.options?.mandatory || table.key?.includes(c.id)) &&
        (!Object.hasOwn(values, c.id) ||
          values[c.id] == null ||
          String(values[c.id]).trim() === ''),
    )
  )
    return;
  return { ...row, values, revision: row.revision + 1 };
}

// Provider IDs only. The provider rechecks containment and access when committing.
type Child = { id: string; name: string; digest?: string };
export interface ArchiveProvider {
  resolveWithinRoot(
    scope: Binding,
    rootId: string,
    folderId: string,
  ): Promise<boolean>;
  listChildren(
    scope: Binding,
    rootId: string,
    folderId: string,
  ): Promise<Child[]>;
  createChild(
    scope: Binding,
    rootId: string,
    parentId: string,
    name: string,
  ): Promise<string>;
  createIfAbsent(
    scope: Binding,
    rootId: string,
    folderId: string,
    key: string,
    name: string,
    bytes: Uint8Array,
  ): Promise<Child>;
}
export async function archiveOriginal(
  provider: ArchiveProvider,
  scope: Binding,
  rootId: string,
  folder: Folder,
  file: FileRef,
  bytes: Uint8Array,
  name: string,
  policy: CollisionPolicy = 'Zur Prüfung vorlegen',
) {
  const [plan] = planFiles(scope, rootId, [file], [folder]);
  if (plan?.status !== 'ready' || !safePart(name) || !bytes.length) return;
  const copy = Uint8Array.from(bytes);
  if (
    createHash('sha256').update(copy).digest('hex') !== file.digest ||
    !(await provider.resolveWithinRoot(scope, rootId, folder.id))
  )
    return;
  const children = await provider.listChildren(scope, rootId, folder.id);
  const duplicate = children.find((child) => child.digest === file.digest);
  if (duplicate) return duplicate.id;
  const choice = chooseName(
    name,
    children.map((child) => child.name),
    policy,
  );
  if (
    choice.status !== 'ready' ||
    !(await provider.resolveWithinRoot(scope, rootId, folder.id))
  )
    return;
  const receipt = await provider.createIfAbsent(
    scope,
    rootId,
    folder.id,
    plan.key,
    choice.name,
    copy,
  );
  if (
    !receipt.id ||
    receipt.digest !== file.digest ||
    receipt.name !== choice.name ||
    !(await provider.resolveWithinRoot(scope, rootId, folder.id))
  )
    return;
  const confirmed = await provider.listChildren(scope, rootId, folder.id);
  if (
    confirmed.some(
      (child) =>
        child.id === receipt.id &&
        child.digest === file.digest &&
        child.name === choice.name,
    )
  )
    return receipt.id;
}

// A provider must look up this exact key inside the authorized root and folder.
// The ID identifies the same backend across restarts. createIfAbsent must
// enforce the key and name atomically within the authorized folder.
// Only an authoritative missing result authorizes a new attempt.
export interface ReviewedArchiveProvider extends Pick<
  ArchiveProvider,
  'resolveWithinRoot' | 'createIfAbsent'
> {
  readonly id: string;
  lookup(
    scope: Binding,
    rootId: string,
    folderId: string,
    key: string,
  ): Promise<
    { status: 'missing' | 'unknown' } | { status: 'found'; child: Child }
  >;
}

export async function archiveReviewedOriginal(
  provider: ReviewedArchiveProvider,
  scope: Binding,
  rootId: string,
  folderId: string,
  key: string,
  name: string,
  digest: string,
  bytes: Buffer,
  mayWrite: () => boolean,
) {
  const within = () => provider.resolveWithinRoot(scope, rootId, folderId);
  const lookup = () => provider.lookup(scope, rootId, folderId, key);
  const matches = (child: Child) =>
    child.id.trim() && child.digest === digest && child.name === name;
  const original = Buffer.from(bytes);
  if (
    !safePart(name) ||
    !original.length ||
    createHash('sha256').update(original).digest('hex') !== digest ||
    !mayWrite() ||
    !(await within())
  )
    return;
  let found = await lookup();
  if (found.status === 'missing') {
    if (!(await within()) || !mayWrite()) return;
    const accepted = await provider.createIfAbsent(
      scope,
      rootId,
      folderId,
      key,
      name,
      original,
    );
    if (!matches(accepted)) return;
    found = await lookup();
    if (found.status !== 'found' || found.child.id !== accepted.id) return;
  }
  if (
    found.status === 'found' &&
    matches(found.child) &&
    (await within()) &&
    mayWrite()
  )
    return found.child.id;
}
