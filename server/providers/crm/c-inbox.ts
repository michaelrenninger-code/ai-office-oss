import {
  assignmentLinks,
  fenceAssignment,
  attachAssignmentLinks,
  verifyAssignmentLinks,
  retainAssignmentLinks,
} from './c-assignment-shares.js';
import { moveLabels } from '../../../shared/office-assignment-move.js';
import { originalAccount } from './acquisition-mail-access.js';
import { CrmError } from './schema.js';
import { localHidden } from './mail-local-decisions.js';
import { acquisitionTimeline } from './acquisition.js';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { z } from 'zod';
import type {
  MailMessage,
  MailMessageSummary,
} from '@nocobase/app-plugin-mail/server';
import { isUniqueConstraintViolation, type Row } from '@nocobase/db';
import type {
  MailRow,
  Receipt,
  Profile,
  Selection,
} from '../../../client/c-contract.js';
import {
  conflict,
  catalog,
  knownMailboxContacts,
  saveProfile,
  deny,
  digest,
  ref,
  type Context,
  type Scope,
} from './c-profile.js';
import { assertPersonalAccount } from './c-attachments.js';
import { recommend, signaturePreview } from './c-help.js';
import { canonicalDomain, senderDomain } from './mail-domain-policy.js';
import { domainOf, mailAddress } from './mail-target.js';
import { jsonValue } from './values.js';
import { toText } from './schema.js';
import { grantSnapshot } from './grant-snapshot.js';
import { teamScope } from './c-team.js';
import { mandateAccess } from './acquisition-access.js';
import { mailboxScopes } from './mail-context.js';

const secret = randomBytes(32);
const sign = (...args: unknown[]) =>
  createHmac('sha256', secret).update(JSON.stringify(args)).digest('base64url');
const moveFields = z.strictObject({
  roleId: z.uuid().optional(),
  contactType: z.uuid().optional(),
  companyType: z.uuid().optional(),
  contactId: ref.optional(),
  companyId: ref.optional(),
});
// The stored stamp binds membership, while the review also binds each
// current revision. Never infer a group from a shared sender alone.
const ruleDate = z.iso.datetime();
const storedMove = moveFields.extend({
  batch: ref.optional(),
  binding: ref.optional(),
  ruleSince: ruleDate.optional(),
});
const batchStamp = (ids: string[]) =>
  ids.length > 1 ? digest('assigned-batch', ids.slice().sort()) : undefined;
const groupVersion = (rows: MailRow[]) =>
  rows.length > 1
    ? digest(
        'move-batch',
        rows
          .map((r) => [r.id, r.revision])
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      )
    : undefined;
const selection = z.strictObject({
  afterAssignment: z.uuid().optional(),
  transferRule: z.literal(true).optional(),
  retainShares: z.literal(true).optional(),
  moveFrom: z
    .strictObject({
      account: ref,
      profileId: z.uuid(),
      profileRevision: z.int().positive(),
      operationId: z.uuid(),
      ...moveFields.shape,
      linkVersion: ref.optional(),
      groupVersion: ref.optional(),
      shareVersion: ref.optional(),
      ruleSince: ruleDate.optional(),
    })
    .optional(),
  id: ref,
  revision: ref,
  profileId: z.uuid(),
  profileRevision: z.int().positive(),
  roleId: z.uuid().optional(),
  contactId: ref.optional(),
  companyId: ref.optional(),
  contactType: z.uuid().optional(),
  companyType: z.uuid().optional(),
  newContact: ref.optional(),
  newCompany: ref.optional(),
  phone: ref.optional(),
  jobTitle: ref.optional(),
  website: z
    .url({ protocol: /^https?$/ })
    .max(300)
    .optional(),
  address: z.string().trim().min(1).max(300).optional(),
  future: z.boolean().optional(),
  more: z.array(ref).max(30).optional(),
});
const list = z.strictObject({
  action: z.literal('list'),
  countOnly: z.literal(true).optional(),
  account: z.string().max(160).optional(),
  search: z.string().max(160).optional(),
  filter: z.enum(['open', 'later', 'ambiguous']).optional(),
  cursor: ref.optional(),
});
export const reads = [
  list,
  z.strictObject({
    action: z.literal('detail'),
    afterAssignment: z.uuid().optional(),
    id: ref,
    signature: z.boolean().optional(),
    revision: ref.optional(),
  }),
  z.strictObject({
    action: z.literal('history'),
    profileId: z.uuid(),
    moves: z.boolean().optional(),
    roleMoves: z.boolean().optional(),
    linkedMoves: z.boolean().optional(),
    groupMoves: z.boolean().optional(),
    ruleMoves: z.boolean().optional(),
    shareMoves: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal('preview'), selection }),
] as const;
export const writes = [
  z.strictObject({ action: z.literal('confirm'), selection, token: ref }),
  z.strictObject({
    action: z.literal('later'),
    id: ref,
    revision: ref,
    until: z.iso.datetime(),
    zone: ref,
  }),
  z.strictObject({ action: z.literal('undo'), id: z.uuid() }),
  z.strictObject({ action: z.literal('revokeRule'), id: z.uuid() }),
] as const;
type Read = z.infer<(typeof reads)[number]>;
type Write = z.infer<(typeof writes)[number]>;
const keyOf = (actor: string, account: string, id: string) =>
  digest(actor, account, id);
function match(scope: Scope, row: MailRow) {
  const address = mailAddress(row.address);
  const profiles = scope.result.profiles.filter(
    (p) =>
      !p.draft &&
      (!p.personalOnly || !scope.team.has(row.account)) &&
      p.accounts.includes(row.account) &&
      !p.excluded.some(
        (x) =>
          x.toLowerCase() === address ||
          Boolean(
            senderDomain(row.address) &&
            canonicalDomain(x) === senderDomain(row.address),
          ),
      ),
  );
  const matches = recommend(scope.result, row, profiles);
  return { profiles, matches };
}
function eligible(
  message: MailMessageSummary,
  inbox: Set<string>,
  blocked: Set<string>,
  own: Set<string>,
) {
  return (
    !message.draft &&
    !message.scheduledSend &&
    message.receivedAt &&
    message.providerMessageId &&
    message.folderIds.some((id) => inbox.has(id)) &&
    !message.folderIds.some((id) => blocked.has(id)) &&
    !own.has(mailAddress(message.from?.address))
  );
}
async function source(ctx: Context, scope: Scope, box: string) {
  const b = scope.boxes.get(box);
  if (!b) deny();
  const folders = scope.team.has(box)
    ? await ctx.mail.listManagedFolders({ actorId: ctx.actor.id }, box)
    : await ctx.mail.listFolders({ actorId: ctx.actor.id }, box);
  const archive = new Set<string>(),
    inbox = new Set<string>(),
    blocked = new Set<string>();
  for (const f of folders) {
    if (f.accountId !== box) continue;
    if (f.type === 'archive') archive.add(f.providerFolderId);
    if (f.type === 'inbox') inbox.add(f.providerFolderId);
    if (
      ['junk', 'trash', 'sent', 'drafts'].includes(f.type) ||
      f.name === 'AI Office Quarantine'
    )
      blocked.add(f.providerFolderId);
  }
  // Match the native mail timeline by exact message ID, never by thread or sender.
  const linked = new Set<string>();
  if (b.key.startsWith('assignment.')) {
    const seen = new Set<string>();
    for (const event of await acquisitionTimeline(ctx.service, ctx.actor)) {
      if (originalAccount(event) !== box) continue;
      if (seen.has(event.gmailId)) linked.delete(event.gmailId);
      else if (event.companyId) linked.add(event.gmailId);
      seen.add(event.gmailId);
    }
  }
  return { b, inbox, blocked, archive, linked };
}
type Source = Awaited<ReturnType<typeof source>>;
function project(
  ctx: Context,
  s: Source,
  message: MailMessageSummary,
  state?: Row,
) {
  if (
    message.accountId !== s.b.id ||
    (!state?.profileId && s.linked.has(message.providerMessageId)) ||
    !eligible(
      message,
      state ? new Set([...s.inbox, ...s.archive]) : s.inbox,
      s.blocked,
      s.b.own,
    )
  )
    return;
  const aliases = [
    ...new Set(
      [...message.to, ...message.cc]
        .map((a) => mailAddress(a.address))
        .filter((a) => s.b.own.has(a)),
    ),
  ];
  const row: MailRow = {
    id: message.id,
    revision: digest(
      ctx.actor.id,
      s.b.key,
      message.providerMessageId,
      message.id,
      message.subject,
      message.from,
      message.to,
      message.cc,
      message.receivedAt,
      state?.revision ?? 0,
    ),
    account: s.b.id,
    alias: aliases.length === 1 ? aliases[0] : '',
    sender: message.from?.name ?? '',
    address: message.from?.address ?? '',
    subject: message.subject,
    received: message.receivedAt!,
    ambiguous: false,
    ...(s.b.key.startsWith('assignment.') ||
    s.b.key.startsWith('team.') ||
    !domainOf(senderDomain(message.from?.address ?? '')) ||
    /^(?:info|contact|kontakt|sales|support|office|noreply|no-reply|service|billing|admin)@/iu.test(
      message.from?.address ?? '',
    ) ||
    /^(?:fw|fwd|wg|weiterleitung)\s*:/iu.test(message.subject.trim())
      ? { manualOnly: true }
      : {}),
    ...(state?.due ? { later: toText(state.due) } : {}),
  };
  return row;
}
async function states(ctx: Context, scope: Scope) {
  const keys = [...scope.boxes.keys()];
  if (!keys.length) return new Map<string, Row>();
  const rows = await ctx.q
    .selectFrom('officeMessageTargets')
    .selectAll()
    .where('accountId', 'in', keys)
    .execute();
  return new Map(rows.map((r) => [toText(r.id), r]));
}
function visibleState(
  rows: Map<string, Row>,
  key: string,
  user: string,
  box: string,
  id: string,
) {
  const shared = rows.get(key);
  if (shared?.profileId || shared?.ownerId === user) return shared;
  const personal = rows.get(keyOf(user, box, id));
  if (personal?.ownerId === user) return personal;
  if (shared) return { ...shared, due: '', zone: '' };
  return undefined;
}
function rulesOf(rows: Map<string, Row>) {
  const rules = new Map<string, Row[]>();
  for (const state of rows.values()) {
    if (!state.profileId) continue;
    const { binding: rule, ruleSince } = z
      .object({ binding: ref.optional(), ruleSince: ruleDate.optional() })
      .parse(jsonValue(state.selection));
    if (rule)
      rules.set(rule, [
        ...(rules.get(rule) ?? []),
        ruleSince ? { ...state, at: ruleSince } : state,
      ]);
  }
  return rules;
}
const binding = (row: MailRow) =>
  digest(
    row.account,
    row.alias,
    row.address.trim().split('@')[0],
    senderDomain(row.address),
  );
function destination(
  row: MailRow,
  state: Row | undefined,
  rules: Map<string, Row[]>,
  scope: Scope,
) {
  if (state?.profileId) {
    const target = scope.result.profiles.find(
      (p) =>
        p.id === state.profileId &&
        !p.draft &&
        p.accounts.includes(row.account),
    );
    if (!target) return 'unavailable';
    const link = z
      .object({ contactId: ref.optional(), companyId: ref.optional() })
      .parse(jsonValue(state.selection));
    if (
      (link.contactId && !target.contacts.includes(link.contactId)) ||
      (link.companyId && !target.companies.includes(link.companyId))
    )
      return 'unavailable';
    return target.id;
  }
  if (!row.alias || !mailAddress(row.address)) return '';
  const candidates = (rules.get(binding(row)) ?? []).filter(
    (r) => Date.parse(toText(r.at)) < Date.parse(row.received),
  );
  if (!candidates.length) return '';
  const ids = new Set(candidates.map((r) => toText(r.profileId)));
  if (
    [...ids].some(
      (id) =>
        !scope.result.profiles.some(
          (p) => p.id === id && !p.draft && p.accounts.includes(row.account),
        ),
    )
  )
    return 'unavailable';
  if (ids.size !== 1 || row.manualOnly) {
    row.ambiguous = true;
    return '';
  }
  const id = [...ids][0];
  return match(scope, row).profiles.some((p) => p.id === id) ? id : '';
}
function includesOriginals(p: Profile, links: z.infer<typeof moveFields>) {
  return (
    (!links.companyId || p.companies.includes(links.companyId)) &&
    (!links.contactId || p.contacts.includes(links.contactId))
  );
}
function moveOriginals(
  scope: Scope,
  source: Profile,
  links: z.infer<typeof moveFields>,
) {
  if (!links.companyId || !includesOriginals(source, links)) return;
  const companies = scope.result.companies.filter(
    (c) => c.scope === source.scope && c.id === links.companyId,
  );
  const people = links.contactId
    ? scope.result.contacts.filter(
        (c) => c.scope === source.scope && c.id === links.contactId,
      )
    : [];
  if (
    companies.length !== 1 ||
    (links.contactId &&
      (people.length !== 1 || people[0].companyId !== links.companyId))
  )
    return;
  const company = companies[0],
    person = people[0];
  return {
    linkVersion: digest(
      source.scope,
      company.id,
      company.name,
      person?.id,
      person?.name,
      person?.email,
    ),
    originals: {
      company: company.name,
      ...(person && { contact: person.name }),
    },
  };
}
// Before membership stamps, each confirmation wrote one log entry per
// original in the same transaction. Only use a complete, unchanged set.
// Read by owner and transaction time in batches, never by sender or subject.
const historicalReceipt = moveFields.extend({
  action: z.literal('confirm'),
  operationId: z.uuid(),
  profileId: z.uuid(),
  revision: z.int().positive(),
  binding: ref.optional(),
});
async function historicalBatches(ctx: Context, entries: Row[]) {
  const byOperation = new Map<string, Row[]>();
  for (const state of entries) {
    if (state.ownerId !== ctx.actor.id || !state.profileId) continue;
    const op = toText(state.operationId);
    const members = byOperation.get(op) ?? [];
    members.push(state);
    byOperation.set(op, members);
  }
  const candidates = new Map<string, Row[]>();
  for (const [op, members] of byOperation) {
    if (
      members.length < 2 ||
      members.length > 31 ||
      !ruleDate.safeParse(members[0].at).success
    )
      continue;
    if (
      members.every((m) => {
        const stored = storedMove.safeParse(jsonValue(m.selection));
        return (
          m.at === members[0].at &&
          m.accountId === members[0].accountId &&
          m.profileId === members[0].profileId &&
          m.id ===
            keyOf(ctx.actor.id, toText(m.accountId), toText(m.messageId)) &&
          stored.success &&
          !stored.data.batch &&
          !stored.data.ruleSince
        );
      })
    )
      candidates.set(op, members);
  }
  const result = new Map<string, string>();
  const times = [
    ...new Set([...candidates.values()].map((rows) => toText(rows[0].at))),
  ];
  for (let i = 0; i < times.length; i += 200) {
    const at = times.slice(i, i + 200);
    const logs = await ctx.q
      .selectFrom('officeAssignmentLog')
      .select(['at', 'target', 'effect'])
      .where('ownerId', '=', ctx.actor.id)
      .where('at', 'in', at)
      .execute();
    const byTime = new Map<string, Row[]>();
    for (const log of logs) {
      const key = toText(log.at),
        list = byTime.get(key) ?? [];
      list.push(log);
      byTime.set(key, list);
    }
    for (const [op, members] of candidates) {
      const logs = byTime.get(toText(members[0].at));
      if (!logs || logs.length !== members.length) continue;
      const remaining = new Map(members.map((m) => [m.id, m]));
      for (const log of logs) {
        const row = remaining.get(log.target);
        const receipt = historicalReceipt.safeParse(jsonValue(log.effect));
        if (!row || !receipt.success) break;
        const data = receipt.data,
          fields = storedMove.parse(jsonValue(row.selection));
        if (
          data.operationId !== op ||
          data.revision !== Number(row.revision) ||
          data.profileId !== row.profileId ||
          data.binding !== fields.binding ||
          !sameFields(data, fields)
        )
          break;
        remaining.delete(log.target);
      }
      if (!remaining.size)
        result.set(op, batchStamp(members.map((m) => toText(m.messageId)))!);
    }
  }
  return result;
}
// No new CRM membership or inferred employer. Rules, groups and shares
// require their own decisions and never travel with an individual message.
function moveOptions(
  ctx: Context,
  scope: Scope,
  row: MailRow,
  state: Row,
  groupSize: number | undefined,
  roleMoves = false,
  linkedMoves = false,
  checks = new Map<string, boolean>(),
  grouped = false,
  activeRules?: Map<string, Row[]>,
  historical?: Map<string, string>,
): MailRow['move'] {
  const saved = storedMove.safeParse(jsonValue(state.selection));
  if (!saved.success) return;
  const { batch, binding: rule, ruleSince: since, ...fields } = saved.data;
  const ruleSince = rule ? (since ?? toText(state.at)) : undefined;
  if (since && !rule) return;
  if (rule) {
    const matches = activeRules?.get(rule);
    if (
      !matches ||
      matches.length !== 1 ||
      matches[0].id !== state.id ||
      !ruleDate.safeParse(ruleSince).success ||
      rule !== binding(row) ||
      row.manualOnly ||
      !row.alias ||
      !mailAddress(row.address)
    )
      return;
  }
  const { roleId, companyId, contactId, contactType, companyType } = fields;
  if (
    (companyId && !linkedMoves) ||
    ((contactId || companyType) && !companyId) ||
    (contactType && !contactId)
  )
    return;
  if (
    (groupSize === 1
      ? !!batch
      : !grouped ||
        !(batch ?? historical?.get(toText(state.operationId))) ||
        !groupSize ||
        groupSize > 31) ||
    scope.team.has(row.account) ||
    state.ownerId !== ctx.actor.id ||
    (roleId && !roleMoves)
  )
    return;
  const source = scope.result.profiles.find(
    (p) =>
      p.id === state.profileId && !p.draft && p.accounts.includes(row.account),
  );
  if (!source || source.personalOnly || !scope.access.write.has(source.scope))
    return;
  const links = moveOriginals(scope, source, fields);
  if (companyId && !links) return;
  // The label graph is fixed for this catalog read. Check each distinct
  // source combination and target shape only once across a long mailbox.
  function compatible(profile: Profile, origin: boolean) {
    if (!roleId && !companyType && !contactType) return true;
    const key = origin
      ? JSON.stringify([profile.id, roleId, contactType, companyType])
      : JSON.stringify([profile.id, !!roleId, !!contactType, !!companyType]);
    const prior = checks.get(key);
    if (prior !== undefined) return prior;
    const choices = moveLabels(profile, fields, origin ? fields : undefined);
    const valid = origin ? choices.valid : choices.possible;
    checks.set(key, valid);
    return valid;
  }
  if (!compatible(source, true)) return;
  const { profiles, matches } = match(scope, row);
  const targets = profiles
    .filter(
      (p) =>
        !p.personalOnly &&
        p.id !== source.id &&
        p.scope === source.scope &&
        includesOriginals(p, fields) &&
        compatible(p, false),
    )
    .map((p) => ({
      id: p.id,
      name: p.name,
      revision: p.revision,
      suggested: matches.some((m) => m.profileId === p.id),
    }));
  if (!targets.length) return;
  return {
    from: {
      account: row.account,
      profileId: source.id,
      profileRevision: source.revision,
      operationId: toText(state.operationId),
      ...fields,
      ...(ruleSince && { ruleSince }),
      ...(links && { linkVersion: links.linkVersion }),
    },
    ...(links && { originals: links.originals }),
    targets,
  };
}
function groupChoices(
  ctx: Context,
  results: MailRow[],
  statesById: Map<string, Row>,
  historical?: Map<string, string>,
) {
  const grouped = new Map<string, MailRow[]>();
  for (const row of results) {
    if (!row.operationId || !row.groupSize || row.groupSize <= 1) continue;
    const rows = grouped.get(row.operationId) ?? [];
    rows.push(row);
    grouped.set(row.operationId, rows);
  }
  for (const rows of grouped.values()) {
    const first = rows[0],
      source = first.move;
    const stamp = batchStamp(rows.map((r) => r.id));
    if (
      !source ||
      rows.length !== first.groupSize ||
      !stamp ||
      rows.some((r) => {
        const state = statesById.get(keyOf(ctx.actor.id, r.account, r.id));
        const saved = storedMove.safeParse(jsonValue(state?.selection));
        return (
          !saved.success ||
          (saved.data.batch ?? historical?.get(first.operationId!)) !== stamp ||
          !r.move ||
          binding(r) !== binding(first) ||
          !sameFields(r.move.from, source.from) ||
          r.move.from.profileId !== source.from.profileId
        );
      })
    ) {
      for (const r of rows) delete r.move;
      continue;
    }
    const targets = source.targets
      .filter((p) =>
        rows.every((r) => r.move?.targets.some((t) => t.id === p.id)),
      )
      .map((p) => ({
        ...p,
        suggested: rows.every((r) =>
          r.move?.targets.some((t) => t.id === p.id && t.suggested),
        ),
      }));
    const previous =
      source.previous &&
      rows.every(
        (r) =>
          JSON.stringify(r.move?.previous) === JSON.stringify(source.previous),
      )
        ? source.previous
        : undefined;
    const ruleSince = rows.find((r) => r.hasRule)?.move?.from.ruleSince;
    if (ruleSince && rows.some((r) => r.manualOnly)) {
      for (const r of rows) delete r.move;
      continue;
    }
    const version = groupVersion(rows);
    for (const r of rows) {
      if (!targets.length || !r.move) {
        delete r.move;
        continue;
      }
      r.move.targets = targets;
      r.move.previous = previous;
      r.move.from.groupVersion = version;
      if (ruleSince) r.move.from.ruleSince = ruleSince;
    }
  }
}
// A previous destination is only a shortcut to a new review. Resolve it
// from the current receipt, never from a matching name or a prior owner.
const moveReceipt = z.object({
  action: z.literal('confirm'),
  operationId: z.uuid(),
  profileId: z.uuid(),
  revision: z.int().positive(),
  ...moveFields.shape,
  moveFrom: selection.shape.moveFrom.unwrap(),
});
async function previousDestinations(
  ctx: Context,
  result: MailRow[],
  statesById: Map<string, Row>,
) {
  const byTarget = new Map(
    result
      .filter((r) => r.move)
      .map((r) => [keyOf(ctx.actor.id, r.account, r.id), r]),
  );
  const keys = [...byTarget.keys()];
  for (let i = 0; i < keys.length; i += 200) {
    const batch = keys.slice(i, i + 200);
    const current = await ctx.q
      .selectFrom('officeMessageTargets')
      .select(['id', 'revision', 'operationId', 'profileId'])
      .where('ownerId', '=', ctx.actor.id)
      .where('id', 'in', batch)
      .execute();
    if (
      current.length !== batch.length ||
      current.some((t) => {
        const expected = statesById.get(toText(t.id));
        return (
          !expected ||
          expected.revision !== t.revision ||
          expected.operationId !== t.operationId ||
          expected.profileId !== t.profileId
        );
      })
    )
      conflict();
    const logs = await ctx.q
      .selectFrom('officeAssignmentLog')
      .select(['target', 'effect'])
      .where('ownerId', '=', ctx.actor.id)
      .where('target', 'in', batch)
      .execute();
    const seen = new Set<string>();
    for (const log of logs) {
      const target = toText(log.target),
        move = byTarget.get(target)?.move;
      const parsed = moveReceipt.safeParse(jsonValue(log.effect));
      if (!move || !parsed.success) continue;
      const saved = parsed.data;
      if (
        saved.operationId !== move.from.operationId ||
        saved.revision !== Number(statesById.get(target)?.revision)
      )
        continue;
      if (seen.has(target)) {
        delete move.previous;
        continue;
      }
      seen.add(target);
      const old = saved.moveFrom;
      if (
        saved.profileId !== move.from.profileId ||
        saved.roleId !== move.from.roleId ||
        saved.contactType !== move.from.contactType ||
        saved.companyType !== move.from.companyType ||
        saved.companyId !== move.from.companyId ||
        saved.contactId !== move.from.contactId ||
        old.contactId !== saved.contactId ||
        old.companyId !== saved.companyId ||
        old.linkVersion !== move.from.linkVersion ||
        old.shareVersion !== move.from.shareVersion ||
        Boolean(old.contactType) !== Boolean(saved.contactType) ||
        Boolean(old.companyType) !== Boolean(saved.companyType) ||
        old.account !== move.from.account ||
        Boolean(old.roleId) !== Boolean(saved.roleId) ||
        !move.targets.some(
          (p) => p.id === old.profileId && p.revision === old.profileRevision,
        )
      )
        continue;
      move.previous = {
        profileId: old.profileId,
        ...(old.roleId && { roleId: old.roleId }),
        ...(old.contactType && { contactType: old.contactType }),
        ...(old.companyType && { companyType: old.companyType }),
      };
    }
  }
}
// A retry may recover a lost receipt. It cannot certify a destination
// that another tab has already changed, even when both profiles still exist.
export async function verifyMoveReceipt(
  ctx: Context,
  fresh: Scope,
  selection: Selection,
  operationId: string,
) {
  const from = selection.moveFrom;
  if (!from) return;
  const target = fresh.result.profiles.find(
    (p) => p.id === selection.profileId && !p.draft,
  );
  if (
    !target ||
    target.personalOnly ||
    !fresh.access.write.has(target.scope) ||
    fresh.team.has(from.account) ||
    !target.accounts.includes(from.account) ||
    !fresh.boxes.has(from.account)
  )
    deny();
  if (target.revision !== selection.profileRevision) conflict();
  await verifyAssignmentLinks(ctx, fresh, selection, operationId);
  const ids = [selection.id, ...(selection.more ?? [])];
  const stamp = batchStamp(ids);
  const current = await ctx.q
    .selectFrom('officeMessageTargets')
    .select([
      'id',
      'messageId',
      'accountId',
      'selection',
      'operationId',
      'profileId',
    ])
    .where('ownerId', '=', ctx.actor.id)
    .where('operationId', '=', operationId)
    .limit(32)
    .execute();
  if (
    current.length !== ids.length ||
    !moveLabels(target, from, selection).valid ||
    moveOriginals(fresh, target, selection)?.linkVersion !== from.linkVersion
  )
    conflict();
  const remaining = new Set(ids);
  let active = 0;
  const rules = selection.transferRule
    ? rulesOf(await states(ctx, fresh))
    : undefined;
  for (const item of current) {
    const id = toText(item.messageId);
    const stored = storedMove.safeParse(jsonValue(item.selection));
    if (stored.success && stored.data.binding) {
      const matches = rules?.get(stored.data.binding);
      if (
        !matches ||
        matches.length !== 1 ||
        matches[0].id !== item.id ||
        stored.data.ruleSince !== from.ruleSince
      )
        conflict();
      active++;
    }
    if (
      !remaining.delete(id) ||
      item.accountId !== from.account ||
      item.id !== keyOf(ctx.actor.id, from.account, id) ||
      item.profileId !== target.id ||
      !stored.success ||
      stored.data.batch !== stamp ||
      !sameFields(stored.data, selection)
    )
      conflict();
  }
  if (active !== (selection.transferRule ? 1 : 0)) conflict();
}
function sameFields(
  a: z.infer<typeof moveFields>,
  b: z.infer<typeof moveFields>,
) {
  return (
    a.roleId === b.roleId &&
    a.companyId === b.companyId &&
    a.contactId === b.contactId &&
    a.companyType === b.companyType &&
    a.contactType === b.contactType
  );
}
type FiledLinks = { contactId?: string; companyId?: string };
// Keep stored selections off public history rows. Only the module projection
// resolves these keys against the current profile's permitted record set.
export async function profileMailHistory(
  ctx: Context,
  scope: Scope,
  profileId: string,
) {
  // Read only the active accounts of this profile. Other mailboxes must
  // neither contribute records nor make this result appear incomplete.
  const profile = scope.result.profiles.find(
    (p) => p.id === profileId && !p.draft,
  );
  if (!profile) deny();
  const accounts = new Set(profile.accounts);
  const boxes = new Map([...scope.boxes].filter(([id]) => accounts.has(id)));
  const links = new Map<MailRow, FiledLinks>();
  const status = { complete: false };
  const rows = await page(
    ctx,
    { ...scope, boxes },
    { action: 'history', profileId },
    { links, status },
  );
  if (!Array.isArray(rows)) deny();
  return {
    rows,
    links,
    complete: status.complete && boxes.size === accounts.size,
  };
}

async function page(
  ctx: Context,
  scope: Scope,
  input: Extract<Read, { action: 'list' | 'history' }>,
  projection?: {
    links: Map<MailRow, FiledLinks>;
    status: { complete: boolean };
  },
) {
  const history = input.action === 'history';
  const countOnly = !history && input.countOnly;
  if (
    countOnly &&
    (input.account !== undefined ||
      input.search !== undefined ||
      input.cursor !== undefined ||
      input.filter !== 'open')
  )
    throw new CrmError('invalidInput', 400);
  const profile = history
    ? scope.result.profiles.find((p) => p.id === input.profileId && !p.draft)
    : undefined;
  if (history && !profile) deny();
  const accounts = profile ? new Set(profile.accounts) : undefined;
  const sourceBoxes = [...scope.boxes].filter(
    ([id]) => !accounts || accounts.has(id),
  );
  const grants = profile && (await grantSnapshot(ctx.q, ctx.actor.id));
  const rows = await states(ctx, scope),
    rules = rulesOf(rows),
    seen = new Set<string>();
  const linked =
    history && input.moves ? await assignmentLinks(ctx) : undefined;
  const historical =
    history && input.moves && input.groupMoves
      ? await historicalBatches(
          ctx,
          [...rows.values()].filter((r) => r.profileId === input.profileId),
        )
      : undefined;
  const moveChecks = new Map<string, boolean>();
  const groups = new Map<string, number>();
  for (const entry of rows.values()) {
    const id = toText(entry.operationId);
    groups.set(id, (groups.get(id) ?? 0) + 1);
  }
  const result: MailRow[] = [];
  const balance = { assigned: 0, later: 0, open: 0, visible: 0 };
  let count = 0,
    complete = sourceBoxes.length > 0;
  const knownSenders =
    history || !scope.boxes.size
      ? new Set<string>()
      : knownMailboxContacts(scope);
  const now = Date.now();
  for (const [box] of sourceBoxes) {
    try {
      const s = await source(ctx, scope, box);
      const hidden =
        history || scope.team.has(box)
          ? undefined
          : await localHidden(ctx.q, ctx.actor.id, box, s.b.key);
      if (!s.inbox.size) {
        complete = false;
        continue;
      }
      let cursor: string | undefined;
      const visited = new Set<string>();
      do {
        const current = scope.team.has(box)
          ? await ctx.mail.listManagedMessages(
              { actorId: ctx.actor.id },
              { accountIds: [box], limit: 100, cursor },
              scope.team.get(box)?.owner,
            )
          : await ctx.mail.listMessages(
              { actorId: ctx.actor.id },
              { accountIds: [box], limit: 100, cursor },
            );
        for (const m of current.items) {
          const key = keyOf(
            scope.team.get(box)?.owner ?? ctx.actor.id,
            box,
            m.id,
          );
          const state = visibleState(rows, key, ctx.actor.id, box, m.id);
          const row = project(ctx, s, m, state);
          if (!row || seen.has(key)) continue;
          if (
            !scope.team.has(box) &&
            knownSenders.has(mailAddress(row.address))
          )
            continue;
          seen.add(key);
          const target = destination(row, state, rules, scope);
          if (history) {
            if (
              target === input.profileId &&
              scope.result.profiles.some(
                (p) => p.id === target && p.accounts.includes(box),
              )
            ) {
              if (state?.profileId === target) {
                const stored = z
                  .object({
                    contactId: ref.optional(),
                    companyId: ref.optional(),
                    roleId: z.uuid().optional(),
                    binding: ref.optional(),
                  })
                  .parse(jsonValue(state.selection));
                if (
                  projection &&
                  state.ownerId === ctx.actor.id &&
                  state.accountId === box &&
                  state.messageId === row.id &&
                  m.accountId === box
                )
                  projection.links.set(row, {
                    contactId: stored.contactId,
                    companyId: stored.companyId,
                  });
                row.operationId = toText(state.operationId);
                row.roleId = stored.roleId;
                row.hasRule = Boolean(stored.binding);
                row.groupSize = groups.get(row.operationId);
                if (
                  row.groupSize === 1 &&
                  state.ownerId === ctx.actor.id &&
                  !scope.team.has(row.account) &&
                  z.strictObject({}).safeParse(jsonValue(state.selection))
                    .success &&
                  match(scope, row).profiles.some(
                    (p) =>
                      p.id === target &&
                      scope.access.write.has(p.scope) &&
                      p.labels.some((l) => l.active && l.kind === 'contact'),
                  )
                )
                  row.canAddContact = true;
                if (
                  linked &&
                  (input.shareMoves || !linked.has(row.operationId))
                )
                  row.move = moveOptions(
                    ctx,
                    scope,
                    row,
                    state,
                    row.groupSize,
                    input.roleMoves,
                    input.linkedMoves,
                    moveChecks,
                    input.groupMoves,
                    input.ruleMoves ? rules : undefined,
                    historical,
                  );
              }
              result.push(row);
            }
            continue;
          }
          if (target === 'unavailable') continue;
          if (!target && !state?.due && hidden?.(m)) continue;
          balance.visible++;
          if (target) {
            balance.assigned++;
            continue;
          }
          const later = Boolean(row.later && Date.parse(row.later) > now);
          if (!later) {
            count++;
            balance.open++;
          } else balance.later++;
          if (countOnly) continue;
          if (
            (input.account && input.account !== box) ||
            later !== (input.filter === 'later')
          )
            continue;
          if (
            input.search &&
            ![row.subject, row.address, row.sender]
              .join(' ')
              .toLowerCase()
              .includes(input.search.trim().toLowerCase())
          )
            continue;
          row.ambiguous ||= match(scope, row).matches.length > 1;
          if (input.filter === 'ambiguous' && !row.ambiguous) continue;
          result.push(row);
        }
        cursor = current.nextCursor;
        if (cursor && visited.has(cursor)) {
          if (
            history &&
            (input.linkedMoves || input.ruleMoves || input.shareMoves)
          )
            conflict();
          complete = false;
          break;
        }
        if (cursor) visited.add(cursor);
      } while (cursor);
    } catch {
      // An interrupted search cannot establish an empty assignment history.
      if (history && (input.linkedMoves || input.ruleMoves || input.shareMoves))
        conflict();
      complete = false;
    }
  }
  if (history && input.shareMoves && linked)
    attachAssignmentLinks(ctx, scope, linked, result);
  if (history && input.moves && (input.roleMoves || input.groupMoves))
    await previousDestinations(ctx, result, rows);
  if (history && input.moves && input.groupMoves)
    groupChoices(ctx, result, rows, historical);
  if (
    history &&
    input.linkedMoves &&
    result.some((r) => r.move?.from.companyId)
  ) {
    const fresh = await catalog(ctx, scope.boxes);
    for (const row of result) {
      const from = row.move?.from;
      if (!from?.companyId) continue;
      const source = fresh.result.profiles.find((p) => p.id === from.profileId);
      if (
        !source ||
        !fresh.access.write.has(source.scope) ||
        moveOriginals(fresh, source, from)?.linkVersion !== from.linkVersion
      )
        conflict();
    }
  }
  const delegated = sourceBoxes.filter(([id]) => scope.team.has(id));
  if (delegated.length) {
    const current = await teamScope(ctx);
    if (
      delegated.some(([id, source]) => {
        const account = current.get(id);
        return !account || 'team.' + digest(account) !== source.key;
      })
    )
      deny();
  }
  if (profile) {
    const personal = sourceBoxes.filter(([id]) => !scope.team.has(id));
    if (personal.length) {
      const current = await mailboxScopes(
        ctx.mail,
        { actorId: ctx.actor.id },
        personal.map(([id]) => id),
        'assignment',
      );
      if (personal.some(([id, source]) => current.get(id)?.key !== source.key))
        deny();
    }
    const access = await mandateAccess(ctx.q, ctx.actor);
    if (!access.read.some(({ id }) => id === profile.scope)) deny();
    // A mailbox read can span many pages. A renamed or removed destination
    // must not survive the read as a suggestion or a return shortcut.
    const moves = history && input.moves && result.some((r) => r.move);
    let query = ctx.q
      .selectFrom('officeProfileData')
      .select(['profileId', 'revision'])
      .where('ownerId', '=', ctx.actor.id);
    if (!moves) query = query.where('profileId', '=', profile.id);
    const revisions = new Map(
      (await query.execute()).map((p) => [
        toText(p.profileId),
        Number(p.revision),
      ]),
    );
    if (moves)
      for (const row of result) {
        if (!row.move) continue;
        if (
          row.move.shares?.some(
            (s) => revisions.get(s.profileId) !== s.revision,
          )
        )
          conflict();
        row.move.targets = row.move.targets.filter(
          (p) => revisions.get(p.id) === p.revision,
        );
        if (!row.move.targets.length) delete row.move;
        else if (
          row.move.previous &&
          !row.move.targets.some((p) => p.id === row.move?.previous?.profileId)
        )
          delete row.move.previous;
      }
    if (history && input.ruleMoves && moves) {
      // A rule affects future matches too. Only identify already visible
      // examples when their sole explicit rule is itself in this history.
      const offered = new Map<string, string>();
      for (const row of result)
        if (row.hasRule && row.move?.from.ruleSince)
          offered.set(binding(row), row.move.from.operationId);
      if (offered.size) {
        const latest = rulesOf(await states(ctx, scope));
        for (const [key, operation] of offered) {
          const current = latest.get(key),
            prior = rules.get(key)?.[0];
          if (
            current?.length !== 1 ||
            current[0].operationId !== operation ||
            current[0].revision !== prior?.revision ||
            current[0].profileId !== profile.id ||
            toText(current[0].at) !== toText(prior?.at)
          )
            conflict();
        }
        for (const row of result) {
          if (row.operationId) continue;
          const source = offered.get(binding(row));
          if (source) row.viaRule = source;
        }
      }
    }
    if (
      revisions.get(profile.id) !== profile.revision ||
      grants !== (await grantSnapshot(ctx.q, ctx.actor.id))
    )
      conflict();
  }
  if (countOnly) return complete ? { complete, count } : { complete: false };
  // The keyset remains usable when another tab moves the boundary row.
  const positions = new Map(result.map((r) => [r, digest(r.account, r.id)]));
  const compare = (r: MailRow, time: number, tie: string) =>
    time - Date.parse(r.received) || tie.localeCompare(positions.get(r)!);
  result.sort((a, b) => compare(a, Date.parse(b.received), positions.get(b)!));
  if (projection) projection.status.complete = complete;
  if (history) return result;
  const bind = (pos: string) =>
    sign(ctx.actor.id, input.account, input.filter, input.search, pos);
  const stamp = (r: MailRow) => {
    const pos = Date.parse(r.received) + '.' + positions.get(r);
    return pos + '.' + bind(pos);
  };
  let start = 0;
  if (input.cursor) {
    const [time, tie, proof, ...rest] = input.cursor.split('.');
    if (
      rest.length ||
      !Number.isSafeInteger(Number(time)) ||
      !tie ||
      proof !== bind(time + '.' + tie)
    )
      conflict();
    start = result.findIndex((r) => compare(r, Number(time), tie) > 0);
    if (start < 0) start = result.length;
  }
  const items = result.slice(start, start + 40);
  return {
    rows: items,
    ...(complete ? { balance } : {}),
    count,
    complete,
    asOf: new Date(now).toISOString(),
    cursor:
      start + items.length < result.length
        ? stamp(items[items.length - 1])
        : undefined,
  };
}
export async function readOne(
  ctx: Context,
  scope: Scope,
  id: string,
  assigned = false,
  account?: string,
  inspect?: (message: MailMessage) => void,
) {
  const rows = await states(ctx, scope);
  for (const box of account ? [account] : scope.boxes.keys()) {
    const s = await source(ctx, scope, box);
    const m = scope.team.has(box)
      ? await ctx.mail.getManagedMessage({ actorId: ctx.actor.id }, box, id)
      : await ctx.mail.getMessage({ actorId: ctx.actor.id }, box, id);
    if (!m || m.id !== id) continue;
    const key = keyOf(scope.team.get(box)?.owner ?? ctx.actor.id, box, id),
      state = visibleState(rows, key, ctx.actor.id, box, id);
    const row = project(ctx, s, m, state);
    if (!row) deny();
    if (
      !assigned &&
      !scope.team.has(box) &&
      knownMailboxContacts(scope).has(mailAddress(row.address))
    )
      conflict();
    if (state?.profileId && state.ownerId !== ctx.actor.id) conflict();
    const location = destination(row, state, rulesOf(rows), scope);
    if (location === 'unavailable') deny();
    if (!assigned && location) conflict();
    if (m.accountId !== box) deny();
    inspect?.(m);
    const body = m.text ?? '';
    return {
      key,
      row,
      state,
      location,
      body,
      replyTo: m.replyTo.map((a) => a.address).join(', '),
      stamp: digest(m.updatedAt, body, m.replyTo, m.attachments),
    };
  }
  deny();
}
type Message = Awaited<ReturnType<typeof readOne>>;
function validate(scope: Scope, row: MailRow, x: Selection) {
  const p = match(scope, row).profiles.find((p) => p.id === x.profileId);
  if (!p) deny();
  if (
    p.personalOnly &&
    (x.companyId ||
      x.companyType ||
      x.newCompany ||
      x.future ||
      x.more ||
      x.moveFrom ||
      (x.newContact && !x.afterAssignment))
  )
    deny();
  if (x.profileRevision !== p.revision || x.revision !== row.revision)
    conflict();
  for (const [kind, id] of [
    ['role', x.roleId],
    ['company', x.companyType],
    ['contact', x.contactType],
  ] as const)
    if (id && !p.labels.some((l) => l.kind === kind && l.active && l.id === id))
      deny();
  const company = scope.result.companies.find(
    (c) =>
      c.scope === p.scope && c.id === x.companyId && p.companies.includes(c.id),
  );
  const contact = scope.result.contacts.find(
    (c) =>
      c.scope === p.scope && c.id === x.contactId && p.contacts.includes(c.id),
  );
  if (
    (x.companyId && !company) ||
    (x.contactId && !contact) ||
    (contact && company && contact.companyId !== company.id)
  )
    deny();
  if (
    ((x.phone || x.jobTitle) && !x.newContact) ||
    ((x.address || x.website) && !x.newCompany)
  )
    deny();
  if (
    x.newCompany &&
    scope.result.companies.some(
      (c) =>
        c.scope === p.scope &&
        c.name.trim().toLowerCase() === x.newCompany?.trim().toLowerCase(),
    )
  )
    conflict();
  if (x.newCompany || x.newContact) {
    if (
      !scope.access.write.has(p.scope) ||
      (x.newCompany && company) ||
      (x.newContact && contact) ||
      (x.newCompany && contact) ||
      !mailAddress(row.address) ||
      (!x.roleId && !x.contactType && !x.companyType) ||
      !x.newContact ||
      (!company &&
        !x.newCompany &&
        (!x.contactType || x.companyType || scope.team.has(row.account)))
    )
      deny();
    if (
      scope.result.contacts.some(
        (c) =>
          c.scope === p.scope &&
          mailAddress(c.email) === mailAddress(row.address),
      )
    )
      conflict();
  }
  if ((x.future || x.transferRule) && row.manualOnly) deny();
  if (
    (x.future || x.transferRule || x.more?.length) &&
    (!row.alias || !mailAddress(row.address))
  )
    deny();
  if (x.newContact) {
    for (const kind of ['company', 'contact', 'role'] as const) {
      if (!company && !x.newCompany && kind !== 'contact') continue;
      const chosen =
        kind === 'company'
          ? x.companyType
          : kind === 'contact'
            ? x.contactType
            : x.roleId;
      if (!chosen && p.labels.some((l) => l.active && l.kind === kind)) deny();
    }
    const contactKind = p.labels.find((l) => l.id === x.contactType);
    const allowedCompanies = p.labels.filter(
      (l) =>
        l.active && l.kind === 'company' && contactKind?.related.includes(l.id),
    );
    if (
      (company || x.newCompany) &&
      allowedCompanies.length &&
      !allowedCompanies.some((l) => l.id === x.companyType)
    )
      deny();
  }
  const role = p.labels.find((l) => l.id === x.roleId);
  for (const kind of ['company', 'contact'] as const) {
    const required = role?.related.filter((id) =>
      p.labels.some((l) => l.kind === kind && l.id === id),
    );
    const value = kind === 'company' ? x.companyType : x.contactType;
    if (required?.length && (!value || !required.includes(value))) deny();
  }
  return { p, company, contact };
}
// Contact care is a separate decision on a single, previously filed original.
// A change of owner, profile, receipt or message state invalidates the proposal.
async function contactSource(
  ctx: Context,
  scope: Scope,
  m: Message,
  operation: string,
) {
  const state = m.state;
  if (
    !state ||
    state.ownerId !== ctx.actor.id ||
    state.operationId !== operation ||
    !state.profileId ||
    state.profileId !== m.location ||
    scope.team.has(m.row.account)
  )
    deny();
  const profile = match(scope, m.row).profiles.find(
    (p) => p.id === state.profileId,
  );
  if (!profile || !scope.access.write.has(profile.scope)) deny();
  if (
    Object.keys(
      z.record(z.string(), z.unknown()).parse(jsonValue(state.selection)),
    ).length
  )
    conflict();
  const targets = await ctx.q
    .selectFrom('officeMessageTargets')
    .select('id')
    .where('operationId', '=', operation)
    .limit(2)
    .execute();
  if (targets.length !== 1) conflict();
  return profile;
}
async function previewStamp(
  ctx: Context,
  scope: Scope,
  x: Selection,
  messages: Message[],
  until: number,
) {
  if (!!x.retainShares !== !!x.moveFrom?.shareVersion) deny();
  if (!!x.transferRule !== !!x.moveFrom?.ruleSince) deny();
  if (x.afterAssignment) {
    if (
      x.moveFrom ||
      x.more ||
      x.future ||
      Boolean(x.newContact) === Boolean(x.contactId) ||
      !x.contactType ||
      messages.length !== 1
    )
      deny();
    const profile = await contactSource(
      ctx,
      scope,
      messages[0],
      x.afterAssignment,
    );
    if (profile.id !== x.profileId) deny();
    if (x.contactId) {
      // A shared sender address is not an identity. Bind only the explicitly
      // selected current profile member and never change their master data.
      const { contact } = validate(scope, messages[0].row, x);
      if (
        !contact ||
        !mailAddress(contact.email) ||
        mailAddress(contact.email) !== mailAddress(messages[0].row.address)
      )
        deny();
      if (!contact.companyId) {
        const membership = await ctx.q
          .selectFrom('officeContactProfiles')
          .select('contactType')
          .where('ownerId', '=', ctx.actor.id)
          .where('mandateId', '=', profile.scope)
          .where('profileId', '=', profile.id)
          .where('contactId', '=', x.contactId)
          .executeTakeFirst();
        if (
          !membership ||
          membership.contactType !== x.contactType ||
          x.companyType
        )
          deny();
      }
    }
  }
  if (x.moveFrom) {
    const from = x.moveFrom;
    const grouped = messages.length > 1;
    if (
      Boolean(from.groupVersion) !== grouped ||
      Boolean(x.more) !== grouped ||
      x.future !== undefined ||
      Boolean(from.roleId) !== Boolean(x.roleId) ||
      x.contactId !== from.contactId ||
      x.companyId !== from.companyId ||
      x.phone ||
      x.jobTitle ||
      x.website ||
      x.address ||
      x.newContact ||
      x.newCompany
    )
      deny();
    const group = await ctx.q
      .selectFrom('officeMessageTargets')
      .selectAll()
      .where('operationId', '=', from.operationId)
      .limit(32)
      .execute();
    if (
      group.length !== messages.length ||
      from.groupVersion !== groupVersion(messages.map((m) => m.row))
    )
      conflict();
    await verifyAssignmentLinks(ctx, scope, x);
    const stamp = batchStamp(messages.map((m) => m.row.id));
    const checks = new Map<string, boolean>();
    const historical = grouped
      ? await historicalBatches(ctx, group)
      : undefined;
    const currentRules = x.transferRule
      ? rulesOf(await states(ctx, scope))
      : undefined;
    let active = 0;
    for (const m of messages) {
      const live = group.find((item) => item.id === m.key);
      if (
        !m.state ||
        m.location !== from.profileId ||
        m.state.operationId !== from.operationId ||
        m.row.account !== from.account ||
        !live ||
        live.revision !== m.state.revision ||
        live.ownerId !== ctx.actor.id ||
        live.profileId !== from.profileId
      )
        conflict();
      const saved = storedMove.safeParse(jsonValue(live.selection));
      if (
        !saved.success ||
        (saved.data.batch ?? historical?.get(from.operationId)) !== stamp
      )
        deny();
      const allowed = moveOptions(
        ctx,
        scope,
        m.row,
        m.state,
        group.length,
        !!from.roleId,
        !!from.companyId,
        checks,
        grouped,
        currentRules,
        historical,
      );
      if (allowed?.from.ruleSince) {
        if (allowed.from.ruleSince !== from.ruleSince) conflict();
        active++;
      }
      if (
        !allowed ||
        !sameFields(allowed.from, from) ||
        !sameFields(saved.data, from) ||
        !allowed.targets.some((p) => p.id === x.profileId)
      )
        deny();
      if (
        allowed.from.profileRevision !== from.profileRevision ||
        allowed.from.linkVersion !== from.linkVersion
      )
        conflict();
    }
    if (active !== (x.transferRule ? 1 : 0)) conflict();
    const target = scope.result.profiles.find((p) => p.id === x.profileId);
    if (!target || !moveLabels(target, from, x).valid) deny();
  }
  const evidence = messages.map((m) => [
    validate(scope, m.row, {
      ...x,
      revision: m === messages[0] ? x.revision : m.row.revision,
    }),
    m.row.revision,
    m.stamp,
  ]);
  return sign(
    ctx.actor.id,
    await grantSnapshot(ctx.q, ctx.actor.id),
    x,
    evidence,
    until,
  );
}
async function group(
  ctx: Context,
  scope: Scope,
  x: Selection,
  assigned = false,
) {
  if (
    x.moveFrom &&
    (!scope.boxes.has(x.moveFrom.account) ||
      !!x.more !== !!x.moveFrom.groupVersion)
  )
    deny();
  const ids = [x.id, ...(x.more ?? [])];
  if (new Set(ids).size !== ids.length) conflict();
  const messages: Message[] = [];
  for (const id of ids) {
    const m = await readOne(
      ctx,
      scope,
      id,
      assigned || !!x.moveFrom || !!x.afterAssignment,
      x.moveFrom?.account,
    );
    if (messages.length && binding(m.row) !== binding(messages[0].row)) deny();
    if (
      (x.future || x.transferRule) &&
      m.replyTo &&
      mailAddress(m.replyTo) !== mailAddress(m.row.address)
    )
      deny();
    messages.push(m);
  }
  // The mail service uses its own connection. Check account ownership
  // before the write transaction, then recheck grants and versions inside it.
  if (x.moveFrom) await assertPersonalAccount(ctx, x.moveFrom.account);
  return messages;
}
export async function verifyInboxMailbox(
  ctx: Context,
  scope: Scope,
  account: string,
  signal?: AbortSignal,
) {
  const prior = scope.boxes.get(account);
  if (!prior) deny();
  const delegated = scope.team.get(account);
  const currentKey = delegated
    ? await teamScope(ctx).then((teams) => {
        const current = teams.get(account);
        return current && 'team.' + digest(current);
      })
    : await mailboxScopes(
        ctx.mail,
        { actorId: ctx.actor.id, signal },
        account,
        'assignment',
      ).then((boxes) => boxes.get(account)?.key);
  if (currentKey !== prior.key) deny();
  signal?.throwIfAborted();
}

export async function inspectInbox(ctx: Context, scope: Scope, input: Read) {
  if (input.action === 'list' || input.action === 'history')
    return page(ctx, scope, input);
  if (input.action === 'detail') {
    const grants = await grantSnapshot(ctx.q, ctx.actor.id);
    const message = await readOne(
      ctx,
      scope,
      input.id,
      !!input.afterAssignment,
    );
    const { row, body, replyTo } = message;
    await verifyInboxMailbox(ctx, scope, row.account);
    const currentScope = await catalog(ctx, scope.boxes);
    const box = currentScope.boxes.get(row.account);
    if (!box || box.key !== scope.boxes.get(row.account)?.key) deny();
    const currentRows = await states(ctx, {
      ...currentScope,
      boxes: new Map([[row.account, box]]),
    });
    const currentState = visibleState(
      currentRows,
      message.key,
      ctx.actor.id,
      row.account,
      row.id,
    );
    const location = destination(
      { ...row },
      currentState,
      rulesOf(currentRows),
      currentScope,
    );
    if (location === 'unavailable') deny();
    if (
      location !== message.location ||
      digest(currentState) !== digest(message.state)
    )
      conflict();

    if (input.afterAssignment) {
      const profile = await contactSource(
        ctx,
        currentScope,
        { ...message, state: currentState, location },
        input.afterAssignment,
      );
      if (grants !== (await grantSnapshot(ctx.q, ctx.actor.id))) conflict();
      return {
        ...row,
        body,
        replyTo,
        profiles: [profile],
        matches: [],
        signature: signaturePreview(body),
      };
    }
    const options = match(currentScope, row);
    if (input.signature && input.revision !== row.revision) conflict();
    if (grants !== (await grantSnapshot(ctx.q, ctx.actor.id))) conflict();
    return {
      ...row,
      ...options,
      body,
      replyTo,
      ...(input.signature ? { signature: signaturePreview(body) } : {}),
    };
  }
  const until = Date.now() + 300000;
  const messages = await group(ctx, scope, input.selection);
  return {
    selection: input.selection,
    token:
      until +
      '.' +
      (await previewStamp(ctx, scope, input.selection, messages, until)),
  };
}
export async function prepareWrite(ctx: Context, scope: Scope, input: Write) {
  if (input.action === 'confirm')
    return group(ctx, scope, input.selection, true);
  if (input.action === 'later') return [await readOne(ctx, scope, input.id)];
  const rows = await ctx.q
    .selectFrom('officeMessageTargets')
    .select(['messageId', 'accountId'])
    .where('ownerId', '=', ctx.actor.id)
    .where('operationId', '=', input.id)
    .execute();
  if (!rows.length) conflict();
  const messages: Message[] = [];
  for (const row of rows) {
    const account = toText(row.accountId);
    if (!scope.boxes.has(account)) deny();
    messages.push(
      await readOne(ctx, scope, toText(row.messageId), true, account),
    );
  }
  return messages;
}
async function createContact(
  ctx: Context,
  p: Profile,
  x: Selection,
  row: MailRow,
) {
  let { companyId, contactId } = x;
  if (!x.newContact) return { companyId, contactId };
  const { q, service, actor } = ctx;
  const mandateId = p.scope;
  if (x.newCompany) {
    companyId = (
      await service.save(
        actor,
        'companies',
        {
          name: x.newCompany,
          ...(x.website && { website: x.website }),
          ...(x.address && { address: x.address }),
        },
        undefined,
        q,
      )
    ).id;
    const externalId = randomUUID();
    await q
      .insertInto('officeAcqMembers')
      .values({
        id: digest(mandateId, externalId),
        mandateId,
        companyId,
        externalId,
        industry: '',
      })
      .execute();
  }
  contactId = (
    await service.save(
      actor,
      'contacts',
      {
        name: x.newContact,
        email: row.address,
        companyId: companyId ?? null,
        ...(x.phone && { phone: x.phone }),
        ...(x.jobTitle && { jobTitle: x.jobTitle }),
      },
      undefined,
      q,
      !companyId && x.contactType
        ? { profileId: p.id, contactType: x.contactType }
        : undefined,
    )
  ).id;
  if (!companyId) {
    if (!x.contactType) deny();
    await q
      .insertInto('officeContactProfiles')
      .values({
        id: randomUUID(),
        ownerId: actor.id,
        mandateId,
        profileId: p.id,
        contactId,
        contactType: x.contactType,
        accountId: row.account,
        messageId: row.id,
        revision: p.revision + 1,
        confirmedAt: new Date().toISOString(),
      })
      .execute();
    return { companyId, contactId };
  }
  const externalId = randomUUID();
  await q
    .insertInto('officeAcqPeople')
    .values({
      id: digest(mandateId, externalId),
      mandateId,
      companyId,
      contactId,
      externalId,
    })
    .execute();
  return { companyId, contactId };
}
export async function applyInbox(
  ctx: Context,
  scope: Scope,
  input: Write,
  messages: Message[],
): Promise<Receipt> {
  const { q, actor } = ctx;
  const first = messages[0],
    now = new Date().toISOString(),
    operationId = randomUUID();
  const previous =
    input.action === 'confirm'
      ? input.selection.moveFrom?.operationId
      : input.action === 'undo' || input.action === 'revokeRule'
        ? input.id
        : undefined;
  if (previous) await fenceAssignment(q, actor.id, previous);
  const membership = batchStamp(messages.map((m) => m.row.id));
  const live = await states(ctx, scope),
    rules = rulesOf(live);
  const historical =
    membership && (input.action === 'undo' || input.action === 'revokeRule')
      ? await historicalBatches(
          ctx,
          [...live.values()].filter((r) => r.operationId === input.id),
        )
      : undefined;
  for (const m of messages) {
    if (!scope.boxes.has(m.row.account)) deny();
    const state = visibleState(live, m.key, actor.id, m.row.account, m.row.id);
    if (state?.revision !== m.state?.revision || state?.id !== m.state?.id)
      conflict();
    if (input.action === 'undo' || input.action === 'revokeRule') {
      if (
        !state ||
        state.ownerId !== actor.id ||
        state.operationId !== input.id ||
        !scope.result.profiles.some(
          (p) => p.id === state.profileId && p.accounts.includes(m.row.account),
        )
      )
        deny();
      const savedBatch = z
        .object({ batch: ref.optional() })
        .parse(jsonValue(state.selection)).batch;
      if (
        savedBatch
          ? savedBatch !== membership
          : input.action === 'undo' && historical?.get(input.id) !== membership
      )
        conflict();
    } else if (input.action === 'confirm' && input.selection.afterAssignment) {
      if (
        !state ||
        state.operationId !== input.selection.afterAssignment ||
        state.profileId !== input.selection.profileId
      )
        conflict();
    } else if (input.action === 'confirm' && input.selection.moveFrom) {
      const from = input.selection.moveFrom;
      if (
        !state ||
        state.ownerId !== actor.id ||
        state.operationId !== from.operationId ||
        destination(m.row, state, rules, scope) !== from.profileId
      )
        conflict();
    } else if (destination(m.row, state, rules, scope)) conflict();
  }
  if (input.action === 'revokeRule') {
    const source = messages.find(
      (m) =>
        z
          .object({ binding: ref.optional() })
          .parse(jsonValue(m.state?.selection)).binding,
    );
    if (!source?.state) conflict();
    const saved = z
      .record(z.string(), z.unknown())
      .parse(jsonValue(source.state.selection));
    delete saved.binding;
    delete saved.ruleSince;
    // A verified old set would lose its matching revision when revoking
    // the rule. Record the proven membership in the same transaction.
    const recovered = historical?.get(input.id);
    if (recovered) {
      saved.batch = recovered;
      for (const member of messages) {
        if (member === source) continue;
        if (!member.state) conflict();
        const fields = storedMove.parse(jsonValue(member.state.selection));
        if (fields.binding) conflict();
        const revision = Number(member.state.revision);
        const changed = await q
          .updateTable('officeMessageTargets')
          .set({
            selection: JSON.stringify({ ...fields, batch: recovered }),
            revision: revision + 1,
          })
          .where('id', '=', member.key)
          .where('revision', '=', revision)
          .where('operationId', '=', input.id)
          .execute();
        if (!changed.updatedCount) conflict();
      }
    }
    const update = await q
      .updateTable('officeMessageTargets')
      .set({
        selection: JSON.stringify(saved),
        revision: Number(source.state.revision) + 1,
      })
      .where('id', '=', source.key)
      .where('revision', '=', Number(source.state.revision))
      .execute();
    if (!update.updatedCount) conflict();
    const profileId = toText(source.state.profileId);
    await q
      .insertInto('officeAssignmentLog')
      .values({
        id: operationId,
        target: source.key,
        ownerId: actor.id,
        at: now,
        effect: JSON.stringify({
          action: input.action,
          operationId: input.id,
          profileId,
        }),
      })
      .execute();
    return { id: operationId, profileId, messageId: source.row.id };
  }
  let profileId = '',
    contactId: string | undefined,
    companyId: string | undefined;
  if (input.action === 'confirm') {
    const x = input.selection;
    const until = Number(input.token.split('.')[0]);
    if (
      !Number.isSafeInteger(until) ||
      until < Date.now() ||
      input.token !==
        until + '.' + (await previewStamp(ctx, scope, x, messages, until))
    )
      conflict();
    const { p } = validate(scope, first.row, x);
    profileId = p.id;
    ({ contactId, companyId } = await createContact(ctx, p, x, first.row));
    if (x.newContact && contactId) {
      const updated = await catalog(ctx, scope.boxes);
      await saveProfile(ctx, updated, {
        action: 'save',
        profile: {
          ...p,
          companies:
            x.newCompany && companyId
              ? [...p.companies, companyId]
              : p.companies,
          contacts: [...p.contacts, contactId],
        },
      });
    }
  } else if (input.action === 'later') {
    if (
      first.row.revision !== input.revision ||
      Date.parse(input.until) <= Date.now()
    )
      conflict();
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.zone });
    } catch {
      conflict();
    }
  }
  const batch = input.action === 'confirm' ? membership : undefined;
  for (const m of messages) {
    const targetKey =
      input.action === 'later'
        ? keyOf(actor.id, m.row.account, m.row.id)
        : m.key;
    const x = input.action === 'confirm' ? input.selection : undefined;
    // Keep the rule on its original message even when another member
    // opens the group review. Its start time is independent of the move.
    const retained =
      x?.transferRule &&
      storedMove.parse(jsonValue(m.state?.selection)).binding;
    const selection = {
      batch,
      ruleSince: retained ? x?.moveFrom?.ruleSince : undefined,
      contactId,
      companyId,
      roleId: x?.roleId,
      contactType: x?.contactType,
      companyType: x?.companyType,
      binding: x?.future && m === first ? binding(m.row) : retained,
    };
    const values = {
      ownerId: actor.id,
      messageId: m.row.id,
      accountId: m.row.account,
      // Preserve the original lookup until the next decision so an undo receipt can be replayed after a lost response.
      operationId:
        input.action === 'undo'
          ? input.id
          : (x?.afterAssignment ?? operationId),
      profileId,
      at: now,
      revision: Number(live.get(targetKey)?.revision ?? 0) + 1,
      selection: JSON.stringify(selection),
      due: input.action === 'later' ? input.until : '',
      zone: input.action === 'later' ? input.zone : '',
    };
    const prior = live.get(targetKey);
    if (prior) {
      const update = await q
        .updateTable('officeMessageTargets')
        .set(values)
        .where('id', '=', targetKey)
        .where('revision', '=', Number(prior.revision))
        .execute();
      if (!update.updatedCount) conflict();
    } else {
      try {
        await q
          .insertInto('officeMessageTargets')
          .values({ ...values, id: targetKey })
          .execute();
      } catch (e) {
        if (isUniqueConstraintViolation(e)) conflict();
        throw e;
      }
    }
    await q
      .insertInto('officeAssignmentLog')
      .values({
        id: randomUUID(),
        target: targetKey,
        ownerId: actor.id,
        at: now,
        effect: JSON.stringify({
          operationId,
          action: x?.afterAssignment ? 'contact' : input.action,
          afterAssignment: x?.afterAssignment,
          profileId,
          revision: values.revision,
          ...selection,
          undo: input.action === 'undo' ? input.id : undefined,
          moveFrom: x?.moveFrom,
        }),
      })
      .execute();
  }
  if (input.action === 'confirm' && input.selection.moveFrom)
    await retainAssignmentLinks(ctx, scope, input.selection, operationId);
  return {
    ...(input.action === 'confirm' &&
      input.selection.retainShares && {
        shareVersion: input.selection.moveFrom?.shareVersion,
      }),
    id:
      input.action === 'confirm'
        ? (input.selection.afterAssignment ?? operationId)
        : operationId,
    profileId,
    messageId: first.row.id,
    ...(input.action === 'confirm' &&
      input.selection.transferRule && {
        ruleSince: input.selection.moveFrom?.ruleSince,
      }),
    ...(input.action === 'confirm' &&
      input.selection.moveFrom &&
      batch && { movedIds: messages.map((m) => m.row.id) }),
    contactId,
    companyId,
  };
}
