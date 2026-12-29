import type { GrantCheck } from './grant-snapshot.js';
import {
  attachmentOptions,
  assertPersonalAccount,
  openProfileAttachment,
  type AttachmentContext,
} from './c-attachments.js';
import { z } from 'zod';
import type {
  AssignedMail,
  ArchiveDownload,
  MailSignatureAction,
  MailSignatureResult,
} from '../../../client/c-contract.js';
import { inspectSignature } from './c-signature-change.js';
import { readOne, verifyInboxMailbox } from './c-inbox.js';
import {
  catalog,
  conflict,
  deny,
  digest,
  ref,
  type Context,
  type Scope,
} from './c-profile.js';

const assignedMail = z.strictObject({
  id: ref,
  account: ref,
  revision: ref,
  profileId: z.uuid(),
});
const readObject = z.strictObject({
  action: z.literal('assignedMail'),
  source: assignedMail,
});
const executeAction = z.strictObject({
  action: z.literal('runMailAction'),
  source: assignedMail,
  actionId: z.literal('mail.signature'),
  version: z.literal(1),
  sourceRevision: ref,
});
const download = z.strictObject({
  action: z.literal('assignedAttachment'),
  source: assignedMail,
  attachmentId: z.hash('sha256'),
});
export const objectCommands = [readObject, download, executeAction] as const;

type ActionContext = {
  workplace: string;
  object: string;
  status: string;
  body: string;
};

const actions = [
  {
    id: 'mail.signature',
    version: 1,
    workplace: 'assignmentHistory',
    object: 'mail',
    status: 'assigned',
    available: ({ body }: ActionContext) => Boolean(body.trim()),
    execute: inspectSignature,
  },
] as const;

async function readAssigned(
  ctx: Context,
  scope: Scope,
  source: z.infer<typeof assignedMail>,
) {
  const profile = scope.result.profiles.find(
    (p) =>
      p.id === source.profileId &&
      !p.draft &&
      p.accounts.includes(source.account),
  );
  if (!profile) deny();

  const personal =
    !scope.team.has(source.account) && !ctx.actor.origin && !ctx.actor.via;
  let options: ReturnType<typeof attachmentOptions> = new Map();
  let omittedAttachments = 0;
  const mail = await readOne(
    ctx,
    scope,
    source.id,
    true,
    source.account,
    (message) => {
      if (!personal) return;
      options = attachmentOptions(message);
      omittedAttachments =
        message.attachments.filter((a) => !a.inline).length - options.size;
    },
  );
  if (mail.location !== profile.id) deny();
  if (mail.row.revision !== source.revision) conflict();
  const live = await ctx.q
    .selectFrom('officeProfileData')
    .select('revision')
    .where('ownerId', '=', ctx.actor.id)
    .where('profileId', '=', profile.id)
    .executeTakeFirst();
  if (!live || Number(live.revision) !== profile.revision) conflict();

  // Bind the available action to the original, profile and text used as evidence.
  const sourceRevision = digest(
    ctx.actor.id,
    profile.id,
    profile.revision,
    mail.row.revision,
    mail.stamp,
  );
  // The provider key stays server-side. Reassignment invalidates even an unchanged file.
  const files = Array.from(options.values(), (file) => ({
    file,
    id: digest(
      'assigned-file',
      sourceRevision,
      profile.scope,
      mail.key,
      mail.state?.operationId ?? '',
      file.id,
      file.version,
    ),
  }));
  return { profile, mail, sourceRevision, files, omittedAttachments };
}

async function verifyOriginalMailbox(
  ctx: AttachmentContext & { verify: GrantCheck },
  scope: Scope,
  account: string,
) {
  await verifyInboxMailbox(ctx, scope, account, ctx.signal);
  await ctx.verify(ctx.q);
  ctx.signal?.throwIfAborted();
}

export async function assignedMailDesk(
  ctx: AttachmentContext & { verify: GrantCheck },
  scope: Scope,
  input: z.infer<(typeof objectCommands)[number]>,
): Promise<ArchiveDownload | AssignedMail | MailSignatureResult> {
  const { source } = input;
  const { profile, mail, sourceRevision, files, omittedAttachments } =
    await readAssigned(ctx, scope, source);
  await verifyOriginalMailbox(ctx, scope, source.account);
  if (input.action === 'assignedAttachment') {
    const entry = files.find((item) => item.id === input.attachmentId);
    if (!entry) deny();
    const { file } = entry;
    await assertPersonalAccount(ctx, source.account);
    await ctx.verify(ctx.q);
    const payload = await openProfileAttachment(
      ctx,
      { account: source.account, messageId: source.id },
      file,
      file.size,
    );
    if (payload.size !== file.size) conflict();
    await ctx.verify(ctx.q);
    await assertPersonalAccount(ctx, source.account);
    const latest = await catalog(ctx);
    const current = await readAssigned(ctx, latest, source);
    await verifyOriginalMailbox(ctx, scope, source.account);
    if (!current.files.some((item) => item.id === entry.id)) conflict();
    ctx.signal?.throwIfAborted();
    return { name: file.name, base64: payload.base64 };
  }
  const context: ActionContext = {
    workplace: 'assignmentHistory',
    object: 'mail',
    status: 'assigned',
    body: mail.body,
  };
  const available = actions.filter(
    (action) =>
      action.workplace === context.workplace &&
      action.object === context.object &&
      action.status === context.status &&
      action.available(context),
  );

  if (input.action === 'runMailAction') {
    const action = available.find(
      ({ id, version }) => id === input.actionId && version === input.version,
    );
    if (!action) deny();
    if (sourceRevision !== input.sourceRevision) conflict();
    const findings = await action.execute(ctx, scope, mail, source);
    const freshScope = await catalog(ctx, scope.boxes);
    const latest = await readAssigned(ctx, freshScope, source);
    if (latest.sourceRevision !== sourceRevision) conflict();
    await verifyOriginalMailbox(ctx, freshScope, source.account);
    return {
      status: 'completed',
      action: action.id,
      version: action.version,
      findings,
    };
  }
  return {
    ...mail.row,
    ...(files.length && {
      attachments: files.map(({ id, file }) => ({
        id,
        name: file.name,
        size: file.size,
      })),
    }),
    ...(omittedAttachments && { omittedAttachments }),
    body: mail.body,
    profile: { id: profile.id, name: profile.name },
    actions: available.map(({ id, version }): MailSignatureAction => ({
      id,
      version,
      status: 'available',
      sourceRevision,
    })),
  };
}
