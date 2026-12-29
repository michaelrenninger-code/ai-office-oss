import type { inspectExportPreview } from '../../server/providers/crm/mail-export-inventory.js';

type Context = Parameters<typeof inspectExportPreview>[0];
export function exportContext() {
  const account = {
    id: 'preview',
    userId: 'self',
    address: 'me@example.test',
    provider: { type: 'imap-smtp', name: 'test' },
    status: 'active',
    scopes: [],
  };
  const state = {
    actorId: 'self',
    allowed: true,
    revision: 1,
    alias: 'alias@example.test',
    checks: 0,
  };
  const db = {
    selectFrom: () => db,
    select: () => db,
    where: () => db,
    orderBy: () => db,
    executeTakeFirst: async () => ({ id: 'self' }),
    execute: async () => [{ revision: state.revision }],
  };
  const mail = {
    listAccounts: async () => [account],
    listIdentities: async () => [
      { id: 'alias', accountId: account.id, address: state.alias },
    ],
    listFolders: async () => [],
  };
  const context: Context = {
    accountId: account.id,
    query: () => db as unknown as ReturnType<Context['query']>,
    mail: mail as unknown as Context['mail'],
    session: async () => {
      state.checks++;
      return {
        id: state.actorId,
        scope: { can: async () => state.allowed },
      } as unknown as Awaited<ReturnType<Context['session']>>;
    },
  };
  return { account, context, mail, state };
}
