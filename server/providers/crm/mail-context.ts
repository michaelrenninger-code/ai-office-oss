import {
  mailServiceToken,
  type MailMessageSummary,
  type MailFolder,
  type MailMessage,
  type MailOperationContext,
  type MailService,
} from '@nocobase/app-plugin-mail/server';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import type { QueryAdapter, Row } from '@nocobase/db';
import type { ServiceResolver } from '@nocobase/service-provider';
import { createHash } from 'node:crypto';
import { crmActor, type Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import {
  concerns,
  domainOf,
  mailAddress,
  searchTerms,
  type MailTarget,
} from './mail-target.js';
import { CrmError, toText, type Entity } from './schema.js';
import type { CrmService } from './service.js';

// Personal mail for the AI follow-ups. CRM history summarizes business
// correspondence and never grants access to the underlying mailbox.

// How far back, how many messages, and how much of each.
const MAIL_DAYS = 180;
const MAIL_COUNT = 10;
const BODY_LIMIT = 1500;

// Where a quoted earlier message starts, in English and Chinese clients:
// what follows repeats mail already listed, or mail older than the window.
const QUOTE_START = [
  /^>/u,
  /^Am .+ schrieb .+:\s*$/iu,
  /^-{2,}\s*(?:Ursprüngliche Nachricht|Weitergeleitete Nachricht|Forwarded message)\s*-{2,}/iu,
  /^Von:\s.+@/iu,
  /^On .+wrote:\s*$/u,
  /^在.+写道[:：]?\s*$/u,
  /^-{2,}\s*(Original Message|原始邮件)\s*-{2,}/iu,
  /^(From|发件人)[:：]\s/u,
];

// A message's own words: its text without the quoted earlier messages,
// blank lines squeezed, cut to length.
export function ownText(text: string, limit = BODY_LIMIT): string {
  const lines: string[] = [];
  for (const line of text.replace(/\r\n?/gu, '\n').split('\n')) {
    if (QUOTE_START.some((pattern) => pattern.test(line.trim()))) break;
    lines.push(line.trimEnd());
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
    .slice(0, limit);
}

function plain(html: string): string {
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/giu, '')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/giu, '\n')
    .replace(/<[^>]+>/gu, '')
    .replace(/&nbsp;/gu, ' ')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, '&');
}

function whenOf(message: MailMessageSummary): number {
  return Date.parse(message.receivedAt ?? message.sentAt ?? '') || 0;
}

function person(address?: { name?: string; address: string }): string {
  if (!address) return '';
  return address.name && address.name !== address.address
    ? `${address.name} <${address.address}>`
    : address.address;
}

export interface MailRecord {
  entity: Extract<Entity, 'leads' | 'contacts' | 'companies' | 'opportunities'>;
  id: string;
}

// Compatibility with the follow-up callers. Pass the record to reauthorize
// instead of treating historical actors as principals for mailbox reads.
export async function mailboxOwnersOf(
  _database: { query: () => QueryAdapter },
  entity: MailRecord['entity'],
  id: string,
): Promise<MailRecord> {
  return { entity, id };
}

export async function readableMailTarget(
  service: CrmService,
  actor: Actor,
  link: MailRecord,
  query = service.database.query(),
): Promise<MailTarget> {
  const record = await service.get(actor, link.entity, link.id, query);
  if (link.entity === 'leads' || link.entity === 'contacts')
    return {
      addresses:
        record.status === 'converted'
          ? []
          : [mailAddress(record.email)].filter(Boolean),
    };

  if (link.entity === 'opportunities') {
    // When this field is masked, a company-wide fallback would expand scope.
    if (
      !Object.hasOwn(record, 'contacts') ||
      (record.contacts != null && !Array.isArray(record.contacts))
    )
      return { addresses: [] };
    if (Array.isArray(record.contacts) && record.contacts.length) {
      const contacts = await Promise.all(
        record.contacts.map(async (value: { contactId?: string } | null) => {
          if (!value?.contactId) return '';
          const contact = await service
            .get(actor, 'contacts', value.contactId, query)
            .catch((error: unknown) => {
              if (
                error instanceof CrmError &&
                [403, 404].includes(error.status)
              )
                return null;
              throw error;
            });
          return mailAddress(contact?.email);
        }),
      );
      return { addresses: contacts.filter(Boolean) };
    }
  }

  const companyId =
    link.entity === 'companies' ? link.id : toText(record.companyId);
  if (!companyId) return { addresses: [] };
  if (link.entity !== 'companies')
    await service.get(actor, 'companies', companyId, query);

  const domain =
    link.entity === 'companies' ? domainOf(record.website) : undefined;
  const addresses: string[] = [];
  const pageSize = 100;
  for (let page = 1; ; page += 1) {
    const contacts = await service
      .list(actor, 'contacts', { companyId, page, pageSize }, query)
      .catch((error: unknown) => {
        if (error instanceof CrmError && [403, 404].includes(error.status))
          return null;
        throw error;
      });
    if (!contacts) break;
    const { data, total } = contacts;
    addresses.push(
      ...data
        .filter((contact) => contact.companyId === companyId)
        .map((contact) => mailAddress(contact.email))
        .filter(Boolean),
    );
    if (!data.length || page * pageSize >= total) break;
  }
  return { addresses, domain };
}

type LocalFolder = Pick<
  MailFolder,
  'id' | 'providerFolderId' | 'kind' | 'type' | 'name' | 'synced'
>;

interface MailboxScope {
  id: string;
  address?: string;
  syncFolderIds?: readonly string[];
  folders?: readonly LocalFolder[];
  excluded: Set<string>;
  own: Set<string>;
  key: string;
}

export async function mailboxScopes(
  mail: MailService,
  context: MailOperationContext,
  selection?: string | readonly string[],
  purpose?: 'assignment',
): Promise<Map<string, MailboxScope>> {
  context.signal?.throwIfAborted();
  const ids =
    typeof selection === 'string'
      ? new Set([selection])
      : selection && new Set(selection);
  const accounts = await mail.listAccounts(context);
  const accountCounts = new Map<string, number>();
  for (const { id } of accounts)
    accountCounts.set(id, (accountCounts.get(id) ?? 0) + 1);
  const scopes = await Promise.all(
    accounts
      .filter(
        (account) =>
          accountCounts.get(account.id) === 1 &&
          (!ids || ids.has(account.id)) &&
          account.status === 'active' &&
          account.userId === context.actorId &&
          (account.provider.type !== 'office-gmail' ||
            purpose === 'assignment'),
      )
      .map(async (account) => {
        try {
          const snapshot = {
            id: account.id,
            userId: account.userId,
            address: account.address,
            provider: {
              type: account.provider.type,
              name: account.provider.name,
            },
            scopes: [...account.scopes].sort(),
            syncFolderIds:
              account.syncFolderIds && [...account.syncFolderIds].sort(),
          };
          const [identities, folders] = await Promise.all([
            mail.listIdentities(context, snapshot.id),
            mail.listFolders(context, snapshot.id),
          ]);
          const aliases = identities
            .filter((identity) => identity.accountId === snapshot.id)
            .map(
              (identity) =>
                [identity.id, mailAddress(identity.address)] as const,
            )
            .sort(([a], [b]) => a.localeCompare(b));
          if (new Set(aliases.map(([id]) => id)).size !== aliases.length)
            return null;
          const own = new Set(
            [
              mailAddress(snapshot.address),
              ...aliases.map(([, address]) => address),
            ].filter(Boolean),
          );
          const localFolders = folders
            .filter(({ accountId }) => accountId === snapshot.id)
            .map(({ id, providerFolderId, name, kind, type, synced }) => ({
              id,
              providerFolderId,
              name,
              kind,
              type,
              synced,
            }));
          // MailMessageSummary.folderIds contains provider folder keys.
          const excluded = new Set(
            localFolders
              .filter(({ type }) => ['junk', 'trash'].includes(type))
              .map(({ providerFolderId, id }) => providerFolderId ?? id),
          );
          return {
            id: snapshot.id,
            address: snapshot.address,
            syncFolderIds: snapshot.syncFolderIds,
            folders: localFolders,
            excluded,
            own,
            key:
              (snapshot.provider.type === 'office-gmail' ? 'assignment.' : '') +
              createHash('sha256')
                .update(
                  JSON.stringify([
                    snapshot.userId,
                    snapshot.address,
                    snapshot.provider.type,
                    snapshot.provider.name,
                    snapshot.scopes,
                    snapshot.syncFolderIds,
                    aliases,
                    [...excluded].sort(),
                  ]),
                )
                .digest('hex'),
          };
        } catch {
          return null;
        }
      }),
  );
  return new Map(scopes.flatMap((scope) => (scope ? [[scope.id, scope]] : [])));
}

export function correspondents(
  message: MailMessageSummary,
  own: ReadonlySet<string>,
  internal: ReadonlySet<string> = own,
): string[] {
  const from = mailAddress(message.from?.address);
  const to = [...message.to, ...message.cc].map((person) =>
    mailAddress(person.address),
  );
  if (own.has(from))
    return to.filter((address) => address && !internal.has(address));
  return from && !internal.has(from) && to.some((address) => own.has(address))
    ? [from]
    : [];
}

export async function* mailboxPages(
  mail: MailService,
  context: MailOperationContext,
  scope: { id: string; key: string },
  filters: Pick<
    Parameters<MailService['listMessages']>[1],
    'query' | 'participant'
  > = {},
) {
  let cursor: string | undefined;
  const seen = new Set<string>();
  async function verify() {
    context.signal?.throwIfAborted();
    const current = (await mailboxScopes(mail, context, scope.id)).get(
      scope.id,
    );
    context.signal?.throwIfAborted();
    if (current?.key !== scope.key) throw new CrmError('forbidden', 403);
  }
  await verify();
  do {
    const page = await mail.listMessages(context, {
      ...filters,
      accountIds: [scope.id],
      limit: 100,
      cursor,
    });
    await verify();
    yield page.items.filter((message) => message.accountId === scope.id);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor))
      throw new Error('Mail pagination repeated a cursor');
    if (cursor) seen.add(cursor);
  } while (cursor);
}

export async function mailOf(
  container: ServiceResolver,
  ownerId: string,
  target: MailTarget,
  timeZone: string,
  options: {
    now?: Date;
    signal?: AbortSignal;
    readers?: MailRecord;
  } = {},
): Promise<Row[]> {
  if (
    !ownerId ||
    (!options.readers && !searchTerms(target).length) ||
    !container.has(mailServiceToken)
  )
    return [];
  try {
    const mail = container.resolve(mailServiceToken);
    const context = { actorId: ownerId, signal: options.signal };
    const since =
      (options.now ?? new Date()).getTime() - MAIL_DAYS * 86_400_000;
    const link = options.readers;
    let currentTarget = async () => target;
    if (link) {
      const { crmToken } = await import('./index.js');
      const crm = container.resolve(crmToken);
      const query = crm.database.query();
      const grants = await bindGrants(query, ownerId);
      currentTarget = async () => {
        const actor = crmActor(crm.authz, { id: ownerId });
        if (!(await actor.scope.can(MAIL_ACCESS.workspace)))
          throw new CrmError('forbidden', 403);
        const current = await readableMailTarget(crm, actor, link, query);
        await grants(query);
        return current;
      };
    }
    const initial = await currentTarget();
    const terms = searchTerms(initial);
    if (!terms.length) return [];
    const scopes = await mailboxScopes(mail, context);
    const internal = new Set(
      [...scopes.values()].flatMap((scope) => [...scope.own]),
    );
    const found = new Map<string, MailMessageSummary>();
    for (const [id, scope] of scopes) {
      const accountMessages: MailMessageSummary[] = [];
      try {
        for (const term of terms) {
          if (scope.own.has(term)) continue;
          // A domain's subdomains also match the CRM company. The plugin's
          // exact domain filter would omit them; validate all results locally.
          const filters = term.startsWith('@')
            ? { query: term.slice(1) }
            : { participant: term };
          for await (const page of mailboxPages(
            mail,
            context,
            scope,
            filters,
          )) {
            for (const message of page) {
              if (
                !message.draft &&
                !message.folderIds.some((folder) =>
                  scope.excluded.has(folder),
                ) &&
                whenOf(message) >= since &&
                correspondents(message, scope.own, internal).some((address) =>
                  concerns(initial, address),
                )
              )
                accountMessages.push(message);
            }
            if (page.some((message) => whenOf(message) < since)) break;
          }
        }
      } catch {
        continue;
      }
      for (const message of accountMessages)
        found.set(JSON.stringify([id, message.id]), message);
    }

    const beforeRead = await currentTarget();
    const full: MailMessage[] = [];
    const readIds = new Set<string>();
    for (const message of [...found.values()].sort(
      (a, b) => whenOf(b) - whenOf(a),
    )) {
      const expected = scopes.get(message.accountId);
      if (
        !expected ||
        !correspondents(message, expected.own, internal).some((address) =>
          concerns(beforeRead, address),
        )
      )
        continue;
      const key =
        message.internetMessageId ??
        JSON.stringify([message.accountId, message.id]);
      if (readIds.has(key)) continue;
      context.signal?.throwIfAborted();
      try {
        const scope = (
          await mailboxScopes(mail, context, message.accountId)
        ).get(message.accountId);
        if (!scope || scope.key !== expected.key) continue;
        const body = await mail.getMessage(
          context,
          message.accountId,
          message.id,
        );
        if (
          !body ||
          body.id !== message.id ||
          body.accountId !== message.accountId ||
          body.draft ||
          body.folderIds.some((folder) => scope.excluded.has(folder)) ||
          whenOf(body) < since ||
          !correspondents(body, scope.own, internal).some((address) =>
            concerns(initial, address),
          )
        )
          continue;
        full.push(body);
        readIds.add(key);
        if (full.length === MAIL_COUNT) break;
      } catch {
        // A summary is no fallback when the read itself fails.
      }
    }

    const after = await mailboxScopes(mail, context);
    const current = await currentTarget();
    context.signal?.throwIfAborted();
    const time = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    return full.flatMap((message) => {
      const scope = after.get(message.accountId);
      if (
        !scope ||
        scope.key !== scopes.get(message.accountId)?.key ||
        !correspondents(message, scope.own, internal).some((address) =>
          concerns(current, address),
        )
      )
        return [];
      return [
        {
          at: time.format(new Date(whenOf(message))),
          direction: scope.own.has(mailAddress(message.from?.address))
            ? 'toCustomer'
            : 'fromCustomer',
          from: person(message.from) || null,
          to: message.to.map(person).filter(Boolean),
          subject: message.subject || null,
          text:
            ownText(
              message.text ?? (message.html ? plain(message.html) : ''),
            ) ||
            message.preview?.slice(0, 300) ||
            null,
          attachments: message.hasAttachments,
        },
      ];
    });
  } catch {
    return [];
  }
}
