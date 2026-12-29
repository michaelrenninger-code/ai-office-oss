import type {
  MailProviderAdapter,
  MailProviderDefinition,
  NormalizedMailMessage,
} from '@nocobase/app-plugin-mail/server';
import { mailPolicy } from './mail-domain-policy.js';

const capabilities = {
  receive: true,
  folders: true,
  incrementalSync: true,
  send: false,
  labels: false,
  drafts: false,
  pushNotifications: false,
  moveMessage: false,
  aliases: false,
  downloadOriginal: false,
};
type Rules = { address: string; since: string; blocked: string[] };
type ReadRules = () => Promise<Rules>;
const denied = {
  ok: false,
  error: {
    code: 'OFFICE_GMAIL_POLICY',
    message: 'Mailbox unavailable under the current import policy.',
    category: 'configuration',
    retryable: false,
  },
} as const;
export function importAllowed(rules: Rules) {
  const since = Date.parse(rules.since);
  const protectedDomains = process.env.OFFICE_GMAIL_PROTECTED?.split(',') ?? [];
  const classify = mailPolicy(rules.blocked, [], protectedDomains);
  if (!Number.isFinite(since)) throw Error('Missing mailbox start date');
  return (message: NormalizedMailMessage) => {
    const labels = message.providerFolderIds;
    const state = classify(message.from?.address ?? '');
    return (
      !message.draft &&
      !labels.some((l) => ['TRASH', 'SPAM', 'DRAFT'].includes(l)) &&
      labels.some((l) => ['INBOX', 'SENT'].includes(l)) &&
      Date.parse(message.receivedAt ?? message.sentAt ?? '') >= since &&
      (state === 'company' || state === 'other')
    );
  };
}
// Local projection only. Never change Gmail labels or duplicate sent mail.
export function officeFolder(message: NormalizedMailMessage) {
  const source = process.env.OFFICE_GMAIL_CAMPAIGN_LABEL;
  const ids = message.providerFolderIds;
  if (
    !source ||
    !/^Label_\d+$/.test(source) ||
    !ids.includes(source) ||
    ids.includes('INBOX') ||
    ids.includes('SENT')
  )
    return message;
  return { ...message, providerFolderIds: [...ids, 'INBOX'] };
}
export function filterGmail(
  adapter: MailProviderAdapter,
  read: ReadRules,
): MailProviderAdapter {
  const list = adapter.listMessages?.bind(adapter);
  const changes = adapter.listChanges?.bind(adapter);
  const get = adapter.getMessage?.bind(adapter);
  if (!list || !changes || !get)
    throw Error('Required Gmail read methods unavailable');
  const wrapped: MailProviderAdapter = {
    identity: adapter.identity,
    capabilities,
    refreshAuthorization: adapter.refreshAuthorization?.bind(adapter),
    listFolders: adapter.listFolders?.bind(adapter),
    getCurrentSyncCursor: adapter.getCurrentSyncCursor?.bind(adapter),
    reconcileSyncCursor: adapter.reconcileSyncCursor?.bind(adapter),
    async listMessages(input) {
      const rules = await read();
      const receivedAfter =
        Date.parse(input.receivedAfter ?? '') > Date.parse(rules.since)
          ? input.receivedAfter
          : rules.since;
      const result = await list({ ...input, receivedAfter });
      if (!result.ok) return result;
      const allow = importAllowed(await read());
      return {
        ok: true,
        value: {
          ...result.value,
          messages: result.value.messages.map(officeFolder).filter(allow),
        },
      };
    },
    async listChanges(input) {
      const result = await changes(input);
      if (!result.ok) return result;
      const allow = importAllowed(await read());
      return {
        ok: true,
        value: {
          ...result.value,
          messages: result.value.messages.map(officeFolder).filter(allow),
        },
      };
    },
    async getMessage(id, signal) {
      const result = await get(id, signal);
      if (!result.ok) return result;
      const value = officeFolder(result.value);
      return importAllowed(await read())(value) ? { ok: true, value } : denied;
    },
  };
  return wrapped;
}
export function filteredProvider(
  gmail: MailProviderDefinition,
  read: ReadRules,
): MailProviderDefinition {
  const auth = gmail.authorization;
  if (!auth) throw Error('Gmail OAuth unavailable');
  return {
    type: 'office-gmail',
    label: 'Gmail (AI OFFICE)',
    capabilities,
    authorization: {
      async start(ctx, config, input) {
        importAllowed(await read());
        return auth.start(ctx, config, input);
      },
      async complete(ctx, config, input) {
        const result = await auth.complete(ctx, config, input);
        if (!result.ok) return result;
        if (result.value.address.toLowerCase() !== (await read()).address) {
          await ctx.credentials.delete(result.value.credentialReference);
          return denied;
        }
        return result;
      },
    },
    async createAdapter(ctx, config, account) {
      const rules = await read();
      if (account.address.toLowerCase() !== rules.address)
        throw Error('Wrong mailbox');
      return filterGmail(await gmail.createAdapter(ctx, config, account), read);
    },
  };
}
