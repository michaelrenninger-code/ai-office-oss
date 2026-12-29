import { fenceAssignment } from './c-assignment-shares.js';
import { archiveAccess } from './office-grants.js';
import { previewCasePdf, pdfReviewByteLimit } from './office-beleg-extract.js';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { isUniqueConstraintViolation, type Row } from '@nocobase/db';
import { z } from 'zod';
import {
  catalog,
  conflict,
  deny,
  digest,
  ref,
  type Context,
  type Scope,
} from './c-profile.js';
import { readOne } from './c-inbox.js';
import { jsonValue } from './values.js';
import { toText } from './schema.js';
import type { GrantCheck } from './grant-snapshot.js';
import {
  assertPersonalAccount,
  attachmentChoice,
  attachmentOptions,
  copiedProfileAttachment,
  openProfileAttachment,
  prepareProfileAttachments,
  selectedOptions,
  type AttachmentContext,
} from './c-attachments.js';

const request = z.strictObject({
  sourceId: z.uuid(),
  sourceRevision: z.int().positive(),
  profileId: z.uuid(),
  profileRevision: z.int().positive(),
  messageId: ref,
  account: ref.optional(),
  revision: ref,
  mode: z.enum(['copy', 'share']),
  attachmentIds: attachmentChoice.optional(),
});
const snapshot = z.strictObject({
  subject: z.string(),
  address: z.string(),
  received: z.string(),
  body: z.string().max(250000),
});
const entryFields = { profileId: z.uuid(), id: z.uuid() };
export const historyCommands = [
  z.strictObject({
    action: z.literal('archive'),
    profileId: z.uuid(),
    summary: z.literal(true).optional(),
    entry: z.strictObject({ id: z.uuid(), version: ref }).optional(),
  }),
  z.strictObject({ action: z.literal('inspect'), request }),
  z.strictObject({ action: z.literal('transfer'), request, token: ref }),
  z.strictObject({
    action: z.literal('remove'),
    ...entryFields,
    version: ref.optional(),
  }),
  z.strictObject({
    action: z.literal('attachment'),
    ...entryFields,
    attachmentId: z.uuid(),
    previewPdf: z.literal(true).optional(),
  }),
] as const;
type Input = z.infer<(typeof historyCommands)[number]>;
type HistoryContext = AttachmentContext & { verify?: GrantCheck };
type Request = z.infer<typeof request>;
type Mail = Awaited<ReturnType<typeof readOne>>;
const key = randomBytes(32);

function authorized(scope: Scope, id: string) {
  const p = scope.result.profiles.find((v) => v.id === id && !v.draft);
  if (!p) deny();
  return p;
}
function pair(scope: Scope, x: Request) {
  const src = authorized(scope, x.sourceId),
    dest = authorized(scope, x.profileId);
  if (
    src.personalOnly ||
    dest.personalOnly ||
    src.id === dest.id ||
    src.scope !== dest.scope
  )
    deny();
  if (src.revision !== x.sourceRevision || dest.revision !== x.profileRevision)
    conflict();
  return src;
}

function sourceScope(scope: Scope, account?: string): Scope {
  if (!account) return scope;
  const box = scope.boxes.get(account);
  if (!box) deny();
  return { ...scope, boxes: new Map([[account, box]]) };
}

async function assignedMail(ctx: HistoryContext, scope: Scope, x: Request) {
  const src = pair(scope, x);
  const mail = await readOne(
    ctx,
    sourceScope(scope, x.account),
    x.messageId,
    true,
  );
  if (
    !src.accounts.includes(mail.row.account) ||
    mail.state?.profileId !== src.id
  )
    deny();
  await assertPersonalAccount(ctx, mail.row.account);
  if (mail.row.revision !== x.revision) conflict();
  return mail;
}

async function sharedMail(
  ctx: HistoryContext,
  scope: Scope,
  item: Row,
  mandate: string,
) {
  const source = authorized(scope, toText(item.sourceId));
  if (source.scope !== mandate) deny();
  const target = await ctx.q
    .selectFrom('officeMessageTargets')
    .selectAll()
    .where('id', '=', toText(item.target))
    .where('ownerId', '=', ctx.actor.id)
    .where('profileId', '=', source.id)
    .where('operationId', '=', toText(item.sourceOperation))
    .executeTakeFirst();
  const account = toText(target?.accountId);
  if (!target || !source.accounts.includes(account)) deny();
  await assertPersonalAccount(ctx, account);
  const m = await readOne(
    ctx,
    sourceScope(scope, account),
    toText(target.messageId),
    true,
  );
  if (
    m.location !== source.id ||
    m.state?.operationId !== target.operationId ||
    m.key !== toText(item.target)
  )
    deny();
  return m;
}

async function currentOptions(ctx: HistoryContext, m: Mail) {
  const message = await ctx.mail.getMessage(
    { actorId: ctx.actor.id, signal: ctx.signal },
    m.row.account,
    m.row.id,
  );
  if (
    !message ||
    message.accountId !== m.row.account ||
    message.id !== m.row.id
  )
    deny();
  if (
    digest(
      message.updatedAt,
      message.text ?? '',
      message.replyTo,
      message.attachments,
    ) !== m.stamp
  )
    conflict();
  return attachmentOptions(message);
}

function historyEntry(ctx: Context, profileId: string, id: string) {
  return ctx.q
    .selectFrom('officeProfileHistory')
    .selectAll()
    .where('ownerId', '=', ctx.actor.id)
    .where('profileId', '=', profileId)
    .where('id', '=', id)
    .executeTakeFirst();
}

// Bind the selected reference to its precise source operation. Returning
// to the same source profile after a move is still a new reference.
function archiveVersion(item: Row, destRevision: number) {
  return digest(
    'archive-reference',
    item.id,
    item.mode,
    item.sourceId,
    item.sourceOperation,
    item.target,
    item.profileId,
    destRevision,
  );
}
async function listArchive(
  ctx: HistoryContext,
  scope: Scope,
  input: Extract<Input, { action: 'archive' }>,
) {
  const { profileId, summary, entry } = input;
  if (summary && entry) deny();
  const dest = authorized(scope, profileId);
  let entriesQuery = ctx.q
    .selectFrom('officeProfileHistory')
    .selectAll()
    .where('ownerId', '=', ctx.actor.id)
    .where('profileId', '=', dest.id)
    .orderBy('createdAt', 'desc')
    .orderBy('id');
  if (entry) entriesQuery = entriesQuery.where('id', '=', entry.id);
  const entries = await entriesQuery.execute();
  if (
    entry &&
    (!entries[0] || archiveVersion(entries[0], dest.revision) !== entry.version)
  )
    conflict();
  let filesQuery = ctx.q
    .selectFrom('officeProfileAttachments as file')
    .innerJoin(
      'officeProfileHistory as history',
      'history.id',
      'file.historyId',
    )
    .select([
      'file.historyId',
      'file.id',
      'file.source',
      'file.version',
      'file.name',
      'file.size',
    ])
    .where('history.ownerId', '=', ctx.actor.id)
    .where('history.profileId', '=', dest.id);
  if (entry) filesQuery = filesQuery.where('history.id', '=', entry.id);
  const files = summary ? [] : await filesQuery.execute();
  const allowPdf =
    files.some((file) => /\.pdf$/iu.test(toText(file.name))) &&
    (await archiveAccess(ctx.service.database, ctx.actor, profileId));
  const byHistory = new Map<string, typeof files>();
  for (const file of files) {
    const id = toText(file.historyId);
    const entries = byHistory.get(id);
    if (entries) entries.push(file);
    else byHistory.set(id, [file]);
  }
  const results = [];
  for (const item of entries) {
    const id = toText(item.id);
    const included = byHistory.get(id) ?? [];
    const reference =
      summary || entry ? { version: archiveVersion(item, dest.revision) } : {};
    if (item.mode === 'copy') {
      const attachments = included.map((file) => ({
        id: toText(file.id),
        name: toText(file.name),
        size: Number(file.size),
        ...(allowPdf && /\.pdf$/iu.test(toText(file.name))
          ? {
              pdfPreview:
                Number(file.size) > pdfReviewByteLimit ? 'limit' : 'ready',
            }
          : {}),
      }));
      const copy = snapshot.parse(jsonValue(item.snapshot));
      results.push({
        id,
        mode: 'copy',
        ...reference,
        ...copy,
        body: summary ? '' : copy.body,
        ...(attachments.length ? { attachments } : {}),
      });
      continue;
    }
    try {
      const m = await sharedMail(ctx, scope, item, dest.scope);
      const { subject, address, received } = m.row;
      const options = included.length
        ? await currentOptions(ctx, m)
        : undefined;
      const attachments = included.flatMap((file) => {
        const option = options?.get(toText(file.source));
        return option && option.version === file.version
          ? [{ id: toText(file.id), name: option.name, size: option.size }]
          : [];
      });
      results.push({
        id,
        mode: 'share',
        subject,
        address,
        received,
        body: summary ? '' : m.body,
        ...reference,
        ...(entry && { sourceId: toText(item.sourceId) }),
        ...(attachments.length ? { attachments } : {}),
      });
    } catch {
      continue;
    }
  }
  // The mailbox may take time to respond. Suppress stale archive rows
  // if another tab removed or moved a reference in the meantime.
  await ctx.verify?.(ctx.q);
  if (entries.length) {
    const fresh = await catalog(ctx);
    if (authorized(fresh, dest.id).revision !== dest.revision) conflict();
    let check = ctx.q
      .selectFrom('officeProfileHistory')
      .select([
        'id',
        'mode',
        'sourceId',
        'sourceOperation',
        'target',
        'profileId',
      ])
      .where('ownerId', '=', ctx.actor.id)
      .where('profileId', '=', dest.id);
    if (entry) check = check.where('id', '=', entry.id);
    const live = new Map(
      (await check.execute()).map((r) => [
        r.id,
        archiveVersion(r, dest.revision),
      ]),
    );
    const visible = new Set(results.map((r) => r.id));
    for (const item of entries) {
      if (live.get(item.id) !== archiveVersion(item, dest.revision)) conflict();
      if (item.mode === 'share' && visible.has(toText(item.id))) {
        const sourceId = toText(item.sourceId);
        if (
          authorized(fresh, sourceId).revision !==
          authorized(scope, sourceId).revision
        )
          conflict();
      }
    }
  }
  if (entry && results.length !== 1) deny();
  await ctx.verify?.(ctx.q);
  return results;
}

async function downloadAttachment(
  ctx: HistoryContext,
  scope: Scope,
  input: Extract<Input, { action: 'attachment' }>,
) {
  const dest = authorized(scope, input.profileId);
  const item = await historyEntry(ctx, dest.id, input.id);
  if (!item) deny();
  const file = await ctx.q
    .selectFrom('officeProfileAttachments')
    .selectAll()
    .where('historyId', '=', input.id)
    .where('id', '=', input.attachmentId)
    .executeTakeFirst();
  if (!file) deny();

  if (input.previewPdf) {
    // Shares must never cause provider access through the preview action.
    if (item.mode !== 'copy') deny();
    const grant = await archiveAccess(ctx.service.database, ctx.actor, dest.id);
    if (!grant) deny();
    const local = copiedProfileAttachment(file);
    if (!/\.pdf$/iu.test(local.name)) deny();
    const preview = await previewCasePdf(Buffer.from(local.base64, 'base64'));
    if (
      ctx.signal?.aborted ||
      (await historyEntry(ctx, dest.id, input.id))?.mode !== 'copy'
    )
      deny();
    const latest = await ctx.q
      .selectFrom('officeProfileAttachments')
      .selectAll()
      .where('historyId', '=', input.id)
      .where('id', '=', input.attachmentId)
      .executeTakeFirst();
    if (
      !latest ||
      latest.version !== file.version ||
      latest.name !== file.name ||
      copiedProfileAttachment(latest).base64 !== local.base64
    )
      deny();
    const current = await archiveAccess(
      ctx.service.database,
      ctx.actor,
      dest.id,
    );
    if (current?.role !== grant.role || current.actions !== grant.actions)
      deny();
    await ctx.verify?.(ctx.q);
    return { sheets: 'sheets' in preview ? preview.sheets : [] };
  }
  let download;
  if (item.mode === 'copy') {
    download = copiedProfileAttachment(file);
  } else {
    const m = await sharedMail(ctx, scope, item, dest.scope);
    const selected = (await currentOptions(ctx, m)).get(toText(file.source));
    if (!selected || selected.version !== file.version) deny();
    const content = await openProfileAttachment(
      ctx,
      {
        account: m.row.account,
        messageId: m.row.id,
      },
      selected,
    );
    // A revoke may complete while the provider response is streaming.
    const live = await catalog(ctx);
    const currentDest = authorized(live, dest.id);
    const current = await sharedMail(ctx, live, item, currentDest.scope);
    if (current.stamp !== m.stamp) conflict();
    download = { name: selected.name, base64: content.base64 };
  }
  if (!(await historyEntry(ctx, dest.id, input.id))) deny();
  await ctx.verify?.(ctx.q);
  return download;
}

export async function archiveDesk(
  ctx: HistoryContext,
  scope: Scope,
  input: Input,
) {
  const { actor, service } = ctx;
  if (input.action === 'archive') return listArchive(ctx, scope, input);
  if (input.action === 'attachment')
    return downloadAttachment(ctx, scope, input);

  if (input.action === 'remove') {
    authorized(scope, input.profileId);
    return service.mutate(
      { ...actor, quiet: true },
      async (prepared, tx) => {
        await ctx.verify?.(tx);
        const txCtx = { ...ctx, actor: prepared, q: tx };
        const destination = authorized(
          await catalog(txCtx, scope.boxes),
          input.profileId,
        );
        const item = await historyEntry(txCtx, input.profileId, input.id);
        if (!item) deny();
        if (
          input.version &&
          input.version !== archiveVersion(item, destination.revision)
        )
          conflict();
        await fenceAssignment(tx, actor.id, toText(item.sourceOperation));
        const removed = await tx
          .deleteFrom('officeProfileHistory')
          .where('ownerId', '=', actor.id)
          .where('profileId', '=', input.profileId)
          .where('sourceOperation', '=', item.sourceOperation)
          .where('id', '=', input.id)
          .execute();
        if (!removed.deletedCount) conflict();
        await tx
          .insertInto('officeAssignmentLog')
          .values({
            id: randomUUID(),
            target: item.target,
            ownerId: actor.id,
            at: new Date().toISOString(),
            effect: JSON.stringify({
              action: 'remove',
              id: input.id,
              profileId: input.profileId,
            }),
          })
          .execute();
        return { id: input.id };
      },
      submission(ctx, input),
    );
  }
  const x = input.request;
  if (
    x.attachmentIds?.length &&
    (!x.account || !scope.access.write.has(pair(scope, x).scope))
  )
    deny();
  const m = await assignedMail(ctx, scope, x);
  const { subject, address, received } = m.row;
  const data = snapshot.parse({ subject, address, received, body: m.body });
  const until =
    input.action === 'inspect'
      ? Date.now() + 300000
      : Number(input.token.split('.')[0]);
  const token =
    until +
    '.' +
    createHmac('sha256', key)
      .update(JSON.stringify([actor.id, x, m.stamp, until]))
      .digest('base64url');

  if (input.action === 'inspect') {
    const mayTransfer =
      x.account && scope.access.write.has(pair(scope, x).scope);
    const options: Awaited<ReturnType<typeof currentOptions>> = mayTransfer
      ? await currentOptions(ctx, m)
      : new Map<string, never>();
    selectedOptions(options, x.attachmentIds ?? []);
    const attachments = Array.from(options.values(), ({ id, name, size }) => ({
      id,
      name,
      size,
    }));
    return { token, body: m.body, ...(mayTransfer ? { attachments } : {}) };
  }
  if (
    !Number.isSafeInteger(until) ||
    Date.now() > until ||
    token !== input.token
  )
    conflict();

  const files = x.attachmentIds?.length
    ? selectedOptions(await currentOptions(ctx, m), x.attachmentIds)
    : [];
  const attachments = await prepareProfileAttachments(
    ctx,
    {
      account: m.row.account,
      messageId: m.row.id,
    },
    files,
    x.mode,
  );
  const fresh = attachments.length ? await catalog(ctx) : scope;
  if (attachments.length) {
    const current = await assignedMail(ctx, fresh, x);
    if (
      current.stamp !== m.stamp ||
      !fresh.access.write.has(pair(fresh, x).scope)
    )
      conflict();
  }
  ctx.signal?.throwIfAborted();

  return service.mutate(
    { ...actor, quiet: true },
    async (prepared, tx) => {
      await ctx.verify?.(tx);
      const current = await catalog(
        { ...ctx, actor: prepared, q: tx },
        fresh.boxes,
      );
      const src = pair(current, x);
      if (attachments.length && !current.access.write.has(src.scope)) deny();
      if (!m.state?.operationId) conflict();
      await fenceAssignment(tx, actor.id, toText(m.state.operationId));
      const source = await tx
        .selectFrom('officeMessageTargets')
        .selectAll()
        .where('id', '=', m.key)
        .where('ownerId', '=', actor.id)
        .where('profileId', '=', x.sourceId)
        .executeTakeFirst();
      if (
        !source ||
        !m.state ||
        source.operationId !== m.state.operationId ||
        source.revision !== m.state.revision
      )
        conflict();
      const id = randomUUID(),
        createdAt = new Date().toISOString();
      try {
        await tx
          .insertInto('officeProfileHistory')
          .values({
            id,
            ownerId: actor.id,
            sourceId: x.sourceId,
            profileId: x.profileId,
            sourceOperation: source.operationId,
            target: m.key,
            mode: x.mode,
            createdAt,
            snapshot: x.mode === 'copy' ? JSON.stringify(data) : null,
          })
          .execute();
        // Keep the content and its effect receipt in the same transaction.
        for (const file of attachments)
          await tx
            .insertInto('officeProfileAttachments')
            .values({ ...file, historyId: id })
            .execute();
      } catch (e) {
        if (isUniqueConstraintViolation(e)) conflict();
        throw e;
      }
      await tx
        .insertInto('officeAssignmentLog')
        .values({
          id: randomUUID(),
          target: m.key,
          ownerId: actor.id,
          at: createdAt,
          effect: JSON.stringify({
            action: x.mode,
            id,
            profileId: x.profileId,
            sourceId: x.sourceId,
            sourceRevision: x.sourceRevision,
            ...(attachments.length
              ? {
                  attachments: attachments.map(({ id, source }) => ({
                    id,
                    source,
                  })),
                }
              : {}),
          }),
        })
        .execute();
      ctx.signal?.throwIfAborted();
      return { id };
    },
    submission(ctx, input),
  );
}
function submission(ctx: HistoryContext, input: Input) {
  if (!ctx.operation) deny();
  const authorize = async () => {
    if (ctx.actor.origin || ctx.actor.via) deny();
    await ctx.verify?.(ctx.q);
  };
  return {
    key: ctx.operation,
    input,
    operation: 'profileDesk.' + input.action,
    authorize,
    authorizeReplay: authorize,
  };
}
