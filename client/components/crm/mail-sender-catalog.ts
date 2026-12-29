import type { MailClient } from '@nocobase/app-plugin-mail/client';

function mailboxEntries<T extends { id: string; accountId: string }>(
  entries: readonly T[],
  accountId: string,
): T[] {
  const local = new Map<string, T>();
  const ambiguous = new Set<string>();
  for (const entry of entries) {
    if (entry.accountId !== accountId || !entry.id) continue;
    if (local.has(entry.id)) ambiguous.add(entry.id);
    else local.set(entry.id, entry);
  }
  for (const id of ambiguous) local.delete(id);
  return [...local.values()];
}

export function guardMailSenderCatalog(mail: MailClient): MailClient {
  return new Proxy(mail, {
    get(target, key, receiver) {
      if (key === 'listIdentities')
        return async (accountId: string) =>
          mailboxEntries(await target.listIdentities(accountId), accountId);
      if (key === 'listSignatures')
        return async (accountId: string) => {
          const signatures = await target.listSignatures(accountId);
          const entries = mailboxEntries(signatures, accountId);
          // The native default is shared by the confirmed account's aliases.
          // Keep manual choices when the response has conflicting defaults.
          const defaults = signatures.filter(
            (signature) =>
              signature.accountId === accountId && signature.isDefault,
          );
          if (defaults.length > 1)
            return entries.map((entry) => ({ ...entry, isDefault: false }));
          return entries;
        };
      const member: unknown = Reflect.get(target, key, receiver);
      return member;
    },
  });
}
