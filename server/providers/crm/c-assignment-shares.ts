import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { fenceFlow } from './office-editor-ledger.js';
import type {
  MailRow,
  RetainedShare,
  Selection,
} from '../../../client/c-contract.js';
import { conflict, digest, type Context, type Scope } from './c-profile.js';
import { toText } from './schema.js';

// Assignment and archive writes can originate in different tabs. Agree
// on one revision before checking which references the operation owns.
export async function fenceAssignment(
  q: QueryAdapter,
  owner: string,
  operation: string,
) {
  try {
    await fenceFlow(q, owner, 'mail-assignment:' + operation);
  } catch (error) {
    if (error instanceof Error && isUniqueConstraintViolation(error.cause))
      conflict();
    throw error;
  }
}
// Preserve existing live references only. Never read a snapshot or a file
// payload to describe the reach of a profile change.
export async function assignmentLinks(ctx: Context, operation?: string) {
  let query = ctx.q
    .selectFrom('officeProfileHistory as h')
    .leftJoin('officeProfileAttachments as f', 'f.historyId', 'h.id')
    .select([
      'h.sourceOperation',
      'h.id',
      'h.mode',
      'h.target',
      'h.sourceId',
      'h.profileId',
      'f.id as fileId',
      'f.source as fileSource',
      'f.version as fileVersion',
    ])
    .where('h.ownerId', '=', ctx.actor.id);
  if (operation) query = query.where('h.sourceOperation', '=', operation);
  const records = await query.orderBy('h.id').orderBy('f.id').execute();
  const links = new Map<string, typeof records>();
  for (const record of records) {
    const key = toText(record.sourceOperation),
      entries = links.get(key) ?? [];
    entries.push(record);
    links.set(key, entries);
  }
  return links;
}
type Links = Awaited<ReturnType<typeof assignmentLinks>>;
function describe(
  ctx: Context,
  scope: Scope,
  links: Links,
  operation: string,
  sourceId: string,
  account: string,
  ids: string[],
) {
  const records = links.get(operation);
  if (!records) return;
  const source = scope.result.profiles.find((p) => p.id === sourceId);
  if (
    !source ||
    source.draft ||
    source.personalOnly ||
    !scope.access.write.has(source.scope) ||
    scope.team.has(account) ||
    !source.accounts.includes(account)
  )
    return;
  const originals = new Map(
    ids.map((id) => [digest(ctx.actor.id, account, id), id]),
  );
  const recipients = new Map<string, RetainedShare>();
  const evidence: unknown[] = [];
  for (const entry of records) {
    const profileId = toText(entry.profileId);
    const target = scope.result.profiles.find((p) => p.id === profileId);
    const message = originals.get(toText(entry.target));
    if (
      !message ||
      entry.mode !== 'share' ||
      entry.sourceId !== sourceId ||
      profileId === sourceId ||
      !target ||
      target.draft ||
      target.personalOnly ||
      target.scope !== source.scope
    )
      return;
    const share = recipients.get(profileId) ?? {
      profileId,
      revision: target.revision,
      messageIds: [] as string[],
      files: 0,
    };
    if (!share.messageIds.includes(message)) share.messageIds.push(message);
    if (entry.fileId) share.files++;
    recipients.set(profileId, share);
    evidence.push([
      entry.id,
      entry.target,
      profileId,
      target.revision,
      entry.fileId,
      entry.fileSource,
      entry.fileVersion,
    ]);
  }
  return {
    version: digest('live-assignment-shares', evidence),
    shares: [...recipients.values()],
  };
}
export function attachAssignmentLinks(
  ctx: Context,
  scope: Scope,
  links: Links,
  rows: MailRow[],
) {
  const groups = new Map<string, MailRow[]>();
  for (const row of rows) {
    if (!row.operationId || !links.has(row.operationId)) continue;
    const group = groups.get(row.operationId) ?? [];
    group.push(row);
    groups.set(row.operationId, group);
  }
  for (const [operation, group] of groups) {
    const first = group[0];
    const reviewed =
      first.move &&
      group.length === first.groupSize &&
      group.every((r) => r.move && r.account === first.account) &&
      describe(
        ctx,
        scope,
        links,
        operation,
        first.move.from.profileId,
        first.account,
        group.map((r) => r.id),
      );
    for (const row of group) {
      if (!row.move || !reviewed) {
        delete row.move;
        continue;
      }
      row.move.targets = row.move.targets.filter(
        (t) => !reviewed.shares.some((p) => p.profileId === t.id),
      );
      if (!row.move.targets.length) {
        delete row.move;
        continue;
      }
      row.move.from.shareVersion = reviewed.version;
      row.move.shares = reviewed.shares;
    }
  }
}
export async function verifyAssignmentLinks(
  ctx: Context,
  scope: Scope,
  x: Selection,
  completed?: string,
) {
  const from = x.moveFrom;
  if (!from) return;
  const operation = completed ?? from.operationId;
  const links = await assignmentLinks(ctx, operation);
  if (!links.has(operation)) {
    if (from.shareVersion || x.retainShares) conflict();
    return;
  }
  if (!from.shareVersion || !x.retainShares) conflict();
  const current = describe(
    ctx,
    scope,
    links,
    operation,
    completed ? x.profileId : from.profileId,
    from.account,
    [x.id, ...(x.more ?? [])],
  );
  if (
    !current ||
    current.version !== from.shareVersion ||
    current.shares.some((s) => s.profileId === x.profileId)
  )
    conflict();
  return current;
}
export async function retainAssignmentLinks(
  ctx: Context,
  scope: Scope,
  x: Selection,
  next: string,
) {
  const from = x.moveFrom;
  if (!from) return;
  const current = await verifyAssignmentLinks(ctx, scope, x);
  if (!current) return;
  const updated = await ctx.q
    .updateTable('officeProfileHistory')
    .set({ sourceId: x.profileId, sourceOperation: next })
    .where('ownerId', '=', ctx.actor.id)
    .where('sourceId', '=', from.profileId)
    .where('sourceOperation', '=', from.operationId)
    .where('mode', '=', 'share')
    .execute();
  if (
    Number(updated.updatedCount) !==
    current.shares.reduce((n, r) => n + r.messageIds.length, 0)
  )
    conflict();
  await verifyAssignmentLinks(ctx, scope, x, next);
}
