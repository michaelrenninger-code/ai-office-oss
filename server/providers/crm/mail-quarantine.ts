import { createHash, randomUUID } from 'node:crypto';
import type {
  MailFolder,
  MailMessage,
  MailOperationContext,
  MailService,
} from '@nocobase/app-plugin-mail/server';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { mailAddress } from './mail-target.js';
import type {
  MailQuarantineRequest,
  MailQuarantineResult,
} from './mail-quarantine-contract.js';
import {
  committedQuarantineMove,
  moveEvidenceSchema,
  quarantineSource,
  type MoveEvidence,
} from './mail-quarantine-evidence.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const QUARANTINE_FOLDER = 'AI Office Quarantine';
const PREVIEW_TTL = 5 * 60_000;
const digest = (...parts: readonly unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

const decision = z.enum(['quarantine', 'restore']);
const receipt = z.enum(['excepted', 'quarantined', 'restored']);
const recordSchema = z.strictObject({
  ticket: z
    .strictObject({
      id: z.uuid(),
      session: z.string(),
      authority: z.string(),
      until: z.number(),
      action: decision,
      version: z.string(),
    })
    .optional(),
  pending: z.uuid().optional(),
  evidence: moveEvidenceSchema.optional(),
  placement: z
    .strictObject({
      account: z.string(),
      original: z.string(),
      quarantine: z.string(),
      content: z.string(),
    })
    .optional(),
  exception: z.string().optional(),
  result: z
    .strictObject({ ticket: z.uuid(), session: z.string(), status: receipt })
    .optional(),
});
type Entry = z.infer<typeof recordSchema>;
type Target = Pick<MailQuarantineRequest, 'accountId' | 'messageId'>;
type Mail = Pick<
  MailService,
  | 'listAccounts'
  | 'listProviders'
  | 'listFolders'
  | 'listIdentities'
  | 'getMessage'
  | 'moveMessage'
>;

type Options = {
  db: DatabaseManager;
  mail: Mail;
  context: MailOperationContext;
  session: string;
  authority: string;
  verifySession: () => Promise<void>;
  verify: (query: QueryAdapter) => Promise<void>;
};

function contentOf(message: MailMessage) {
  return digest(
    message.internetMessageId,
    message.from,
    message.to,
    message.cc,
    message.bcc,
    message.subject,
    message.text,
    message.html,
    message.receivedAt,
    message.sentAt,
    message.replyTo,
    message.inReplyTo,
    message.references,
    message.attachments.map(
      ({ fileName, contentType, size, contentId, inline }) => [
        fileName,
        contentType,
        size,
        contentId,
        inline,
      ],
    ),
  );
}

function only<T>(items: readonly T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined;
}

function isFolder(folder: MailFolder, accountId: string): boolean {
  return (
    folder.accountId === accountId &&
    folder.kind === 'folder' &&
    folder.synced !== false
  );
}

class QuarantineUnavailable extends Error {
  constructor(readonly status: 'unavailable' | 'protected' | 'changed') {
    super(status);
  }
}

async function current(
  { mail, context }: Options,
  { accountId, messageId }: Target,
  entry: Entry,
  pending = false,
) {
  const account = (await mail.listAccounts(context)).find(
    (item) => item.id === accountId && item.userId === context.actorId,
  );
  if (!account) throw new CrmError('notFound', 404);
  const message = await mail.getMessage(context, accountId, messageId);
  if (!message || message.accountId !== accountId || message.id !== messageId) {
    if (pending) throw new QuarantineUnavailable('changed');
    throw new CrmError('notFound', 404);
  }
  if (account.status !== 'active' || account.provider.type !== 'imap-smtp')
    throw new QuarantineUnavailable('unavailable');

  const [providers, folders, identities] = await Promise.all([
    mail.listProviders(),
    mail.listFolders(context, accountId),
    mail.listIdentities(context, accountId),
  ]);
  if (
    !providers.some(
      (provider) =>
        provider.type === account.provider.type &&
        provider.name === account.provider.name &&
        provider.capabilities.moveMessage,
    )
  )
    throw new QuarantineUnavailable('unavailable');

  const own = new Set([
    mailAddress(account.address),
    ...identities
      .filter((identity) => identity.accountId === accountId)
      .map((identity) => mailAddress(identity.address)),
  ]);
  const sender = mailAddress(message.from?.address);
  const recipient = mailAddress(only(message.to)?.address);
  // Group mail and outgoing mail stay in place. A thread ID never authorizes
  // a move of any of its other messages.
  if (
    !sender ||
    !recipient ||
    own.has(sender) ||
    !own.has(recipient) ||
    message.cc.length ||
    message.bcc.length ||
    message.draft ||
    message.scheduledSend
  )
    throw new QuarantineUnavailable('protected');
  if (
    message.contentStatus !== 'complete' ||
    !message.updatedAt ||
    !message.providerMessageId
  )
    throw new QuarantineUnavailable('unavailable');

  const usable = folders.filter((folder) => isFolder(folder, accountId));
  const quarantine = only(
    usable.filter(
      (folder) => folder.type === 'custom' && folder.name === QUARANTINE_FOLDER,
    ),
  );
  const inbox = only(usable.filter((folder) => folder.type === 'inbox'));
  if (
    !quarantine ||
    !inbox ||
    quarantine.providerFolderId === inbox.providerFolderId
  )
    throw new QuarantineUnavailable('unavailable');

  const accountVersion = digest(account.id, account.address, account.provider);
  const content = contentOf(message);
  const action = entry.placement ? 'restore' : 'quarantine';
  const [from, to] =
    action === 'restore' ? [quarantine, inbox] : [inbox, quarantine];
  if (
    only(message.folderIds) !== from.providerFolderId ||
    (entry.placement &&
      (entry.placement.account !== accountVersion ||
        entry.placement.original !== inbox.providerFolderId ||
        entry.placement.quarantine !== quarantine.providerFolderId ||
        entry.placement.content !== content))
  )
    throw new QuarantineUnavailable('changed');

  return {
    message,
    action,
    account: accountVersion,
    mailbox: account.address,
    sender,
    recipient,
    from,
    to,
    content,
    version: digest(
      accountVersion,
      message,
      from.id,
      from.providerFolderId,
      to.id,
      to.providerFolderId,
    ),
  } as const;
}

async function lock(
  query: QueryAdapter,
  id: string,
): Promise<Entry | undefined> {
  await query
    .updateTable('crmSettings')
    .set({ id })
    .where('id', '=', id)
    .execute();
  return read(query, id);
}

async function read(
  query: QueryAdapter,
  id: string,
): Promise<Entry | undefined> {
  const row = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', id)
    .executeTakeFirst();
  return row ? recordSchema.parse(jsonValue(row.value)) : undefined;
}

async function store(
  query: QueryAdapter,
  id: string,
  entry: Entry,
  exists: boolean,
) {
  const fields = {
    value: JSON.stringify(entry),
    updatedAt: new Date().toISOString(),
  };
  if (exists)
    await query
      .updateTable('crmSettings')
      .set(fields)
      .where('id', '=', id)
      .execute();
  else
    await query
      .insertInto('crmSettings')
      .values({ id, ...fields })
      .execute();
}

function completedMove(
  ticket: string,
  evidence: MoveEvidence,
): Entry & { result: NonNullable<Entry['result']> } {
  const status = evidence.direction === 'restore' ? 'restored' : 'quarantined';
  return {
    evidence,
    ...(status === 'quarantined'
      ? {
          placement: {
            account: evidence.account,
            original: evidence.from.path,
            quarantine: evidence.to.path,
            content: evidence.content,
          },
        }
      : {}),
    result: { ticket, session: evidence.session, status },
  };
}

async function reconcile(
  options: Options,
  target: Target,
  id: string,
  snapshot: Entry | undefined,
): Promise<MailQuarantineResult> {
  const pending = snapshot?.pending;
  const evidence = snapshot?.evidence;
  const settled = snapshot?.result?.status;
  const ticket = pending ?? snapshot?.result?.ticket;
  const { db, verify, verifySession } = options;
  // A different session may read an outcome, but never inherit the old
  // session's confirmation ticket. Unknown legacy entries stay blocked.
  if (
    !evidence ||
    !ticket ||
    (!pending && settled !== 'quarantined' && settled !== 'restored')
  ) {
    const account = (await options.mail.listAccounts(options.context)).find(
      (item) =>
        item.id === target.accountId &&
        item.userId === options.context.actorId &&
        item.status === 'active',
    );
    if (!account) throw new CrmError('notFound', 404);
    let status: 'pending' | 'excepted' | 'notRecorded' | 'unavailable' =
      'pending';
    if (!pending) {
      const original = await options.mail.getMessage(
        options.context,
        target.accountId,
        target.messageId,
      );
      if (
        !original ||
        original.accountId !== target.accountId ||
        original.id !== target.messageId
      )
        throw new CrmError('notFound', 404);
      status = 'notRecorded';
      if (settled === 'excepted' && snapshot?.exception === contentOf(original))
        status = 'excepted';
      else if (settled === 'quarantined' || settled === 'restored')
        status = 'unavailable'; // Legacy receipt without native move evidence.
    }
    await verifySession();
    await verify(db.query());
    return { status };
  }

  const recovered = completedMove(ticket, evidence);
  let currentState: Awaited<ReturnType<typeof current>>;
  try {
    // At the expected destination the only allowed next move is the reverse.
    currentState = await current(options, target, recovered, Boolean(pending));
  } catch (error) {
    if (pending && error instanceof QuarantineUnavailable) {
      await verifySession();
      await verify(db.query());
      return { status: 'pending' };
    }
    throw error;
  }
  await verifySession();
  const status = await db.transaction(async ({ query }) => {
    const existing = await lock(query, id);
    if (JSON.stringify(existing) !== JSON.stringify(snapshot))
      throw new CrmError('conflict', 409);
    await verify(query);
    if (
      currentState.account !== evidence.account ||
      currentState.content !== evidence.content ||
      currentState.from.id !== evidence.to.id ||
      currentState.from.providerFolderId !== evidence.to.path ||
      currentState.to.id !== evidence.from.id ||
      currentState.to.providerFolderId !== evidence.from.path
    )
      return pending ? 'pending' : 'changed';
    if (!pending) return recovered.result.status;
    if (
      !(await committedQuarantineMove(
        query,
        target,
        evidence,
        currentState.message,
      ))
    )
      return 'pending';
    await store(query, id, recovered, true);
    return recovered.result.status;
  });
  await verifySession();
  await verify(db.query());
  return { status };
}

function previewResult(
  state: Awaited<ReturnType<typeof current>>,
  ticket: string,
): MailQuarantineResult {
  return {
    status: 'ready',
    action: state.action,
    ticket,
    mailbox: state.mailbox,
    fromFolder: state.from.name,
    toFolder: state.to.name,
    sender: state.sender,
    recipient: state.recipient,
    subject: state.message.subject,
  };
}

export async function controlMailQuarantine(
  options: Options,
  request: MailQuarantineRequest,
): Promise<MailQuarantineResult> {
  const { db, context, mail, verify, verifySession } = options;
  const authority = digest(options.authority);
  const id = digest(
    'office-mail-quarantine',
    context.actorId,
    request.accountId,
    request.messageId,
  );
  const session = digest('office-mail-quarantine-session', options.session);
  await verifySession();
  await verify(db.query());
  try {
    const snapshot = await read(db.query(), id);
    const entry = snapshot ?? {};
    if (request.action === 'reconcile')
      return await reconcile(options, request, id, snapshot);
    const previous =
      request.action !== 'preview' && entry.result?.ticket === request.ticket
        ? entry.result
        : undefined;
    if (entry.pending || previous) {
      // Even progress and receipts are private to the currently allowed mailbox.
      const account = (await mail.listAccounts(context)).some(
        (item) =>
          item.id === request.accountId &&
          item.userId === context.actorId &&
          item.status === 'active',
      );
      if (!account) throw new CrmError('notFound', 404);
      await verifySession();
      await verify(db.query());
      if (previous && previous.session !== session)
        throw new CrmError('conflict', 409);
      return { status: previous?.status ?? 'pending' };
    }
    // Native reads can use the same SQLite database. Keep them outside the
    // write transaction, then compare the receipt under its database lock.
    const state = await current(options, request, entry);
    await verifySession();
    const prepared = await db.transaction<
      | { result: MailQuarantineResult }
      | { ticket: NonNullable<Entry['ticket']>; evidence: MoveEvidence }
    >(async ({ query }) => {
      const existing = await lock(query, id);
      if (JSON.stringify(existing) !== JSON.stringify(snapshot))
        throw new CrmError('conflict', 409);
      await verify(query);
      if (!entry.placement && entry.exception === state.content)
        return { result: { status: 'excepted' } } as const;
      if (request.action === 'preview') {
        const ticket = {
          id: randomUUID(),
          session,
          authority,
          until: Date.now() + PREVIEW_TTL,
          action: state.action,
          version: state.version,
        };
        await store(query, id, { ...entry, ticket }, !!existing);
        return { result: previewResult(state, ticket.id) } as const;
      }
      const ticket = entry.ticket;
      if (
        !ticket ||
        ticket.id !== request.ticket ||
        ticket.session !== session ||
        ticket.authority !== authority ||
        ticket.until <= Date.now() ||
        ticket.version !== state.version ||
        (request.action === 'except'
          ? state.action !== 'quarantine'
          : state.action !== request.action)
      )
        throw new CrmError('conflict', 409);

      if (request.action === 'except') {
        await store(
          query,
          id,
          {
            exception: state.content,
            result: { ticket: ticket.id, session, status: 'excepted' },
          },
          true,
        );
        return { result: { status: 'excepted' } } as const;
      }
      const evidence: MoveEvidence = {
        account: state.account,
        content: state.content,
        direction: state.action,
        from: { id: state.from.id, path: state.from.providerFolderId },
        to: { id: state.to.id, path: state.to.providerFolderId },
        session,
        source: await quarantineSource(
          query,
          request,
          state.from.providerFolderId,
        ),
      };
      await store(
        query,
        id,
        { ...entry, pending: ticket.id, ticket: undefined, evidence },
        true,
      );
      return { ticket, evidence };
    });
    if ('result' in prepared) {
      await verifySession();
      await verify(db.query());
      return prepared.result;
    }
    const { ticket, evidence } = prepared;
    try {
      const latest = await current(options, request, entry);
      if (latest.version !== state.version || ticket.until <= Date.now())
        throw new CrmError('conflict', 409);
      await verifySession();
      await verify(db.query());
      context.signal?.throwIfAborted();
    } catch (error) {
      // The provider has not been called, so a fresh preview is safe.
      await db.transaction(async ({ query }) => {
        if ((await lock(query, id))?.pending === ticket.id)
          await store(query, id, { ...entry, ticket: undefined }, true);
      });
      throw error;
    }
    const moved = await mail.moveMessage(context, {
      accountId: request.accountId,
      messageId: request.messageId,
      sourceProviderFolderId: state.from.providerFolderId,
      providerFolderId: state.to.providerFolderId,
    });
    if (
      moved.accountId !== request.accountId ||
      moved.id !== request.messageId ||
      only(moved.folderIds) !== state.to.providerFolderId ||
      contentOf(moved) !== state.content
    ) {
      await verifySession();
      await verify(db.query());
      return { status: 'pending' };
    }
    const completed = completedMove(ticket.id, evidence);
    const status = completed.result.status;
    await db.transaction(async ({ query }) => {
      const existing = await lock(query, id);
      if (
        existing?.result?.ticket === ticket.id &&
        existing.result.status === status
      )
        return; // A separate read may have already confirmed the native move.
      if (existing?.pending !== ticket.id) throw new CrmError('conflict', 409);
      await store(query, id, completed, true);
    });
    await verifySession();
    await verify(db.query());
    return { status };
  } catch (error) {
    if (error instanceof QuarantineUnavailable) {
      await verifySession();
      await verify(db.query());
      return { status: error.status };
    }
    throw error;
  }
}
