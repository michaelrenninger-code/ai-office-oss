import type {
  MailAccountView,
  MailIdentity,
  MailMessageSummary,
} from '@nocobase/app-plugin-mail/client';
import {
  concerns,
  mailAddress,
  type MailTarget,
} from '../../../server/providers/crm/mail-target.js';

// Ambiguous entries cannot establish an account or provider identity.
export function unambiguousMailEntries<T>(
  entries: readonly T[],
  keyOf: (entry: T) => string,
): T[] {
  const keys = new Map<string, number>();
  for (const entry of entries) {
    const key = keyOf(entry);
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  return entries.filter((entry) => keys.get(keyOf(entry)) === 1);
}

export function activeMailAccount(
  id: string,
  accounts: readonly MailAccountView[],
) {
  const matches = accounts.filter((account) => account.id === id);
  return matches.length === 1 && matches[0].status === 'active'
    ? matches[0]
    : undefined;
}

export function mailAccountScope(accounts: readonly MailAccountView[]): string {
  return JSON.stringify(
    accounts
      .map(({ id, userId, address, provider, status, scopes, syncFolderIds }) =>
        JSON.stringify([
          id,
          userId,
          address,
          provider?.type,
          provider?.name,
          status,
          scopes?.toSorted(),
          syncFolderIds?.toSorted(),
        ]),
      )
      .sort(),
  );
}

export function mailCorrespondentScope(
  account: Pick<MailAccountView, 'id' | 'address'>,
  identities: readonly MailIdentity[],
) {
  const aliases = identities
    .filter(({ accountId }) => accountId === account.id)
    .map(({ id, address }) => ({ id, address: mailAddress(address) }));
  const own = new Set(
    [
      mailAddress(account.address),
      ...aliases.map(({ address }) => address),
    ].filter(Boolean),
  );
  return {
    own,
    stamp: JSON.stringify(
      aliases.map(({ id, address }) => JSON.stringify([id, address])).sort(),
    ),
  };
}

export function isRecordMessage(
  target: MailTarget,
  message: MailMessageSummary,
): boolean {
  return (
    !message.draft &&
    [message.from, ...(message.to ?? []), ...(message.cc ?? [])].some(
      (address) => concerns(target, address?.address),
    )
  );
}

export function preferredReplySender(
  message: MailMessageSummary,
  identities: readonly MailIdentity[],
) {
  const local = unambiguousMailEntries(
    identities.filter(({ accountId }) => accountId === message.accountId),
    ({ id }) => id,
  ).filter(({ canSend, address }) => canSend && !!mailAddress(address));
  const addresses = new Set(
    (message.to ?? []).map(({ address }) => mailAddress(address)),
  );
  const from = mailAddress(message.from?.address);
  const ownSender = local.filter(
    ({ address }) => mailAddress(address) === from,
  );
  const candidates = ownSender.length
    ? ownSender
    : local.filter(({ address }) => addresses.has(mailAddress(address)));
  return candidates.length === 1 ? candidates[0] : undefined;
}

// A provider thread can contain unrelated forwards, copied recipients and
// replies from a different person. Only a direct pair extends a personal history.
export function directMailPeer(
  message: MailMessageSummary,
  own: ReadonlySet<string>,
): string | undefined {
  const from = mailAddress(message.from?.address);
  const to = message.to.length === 1 ? mailAddress(message.to[0]?.address) : '';
  if (
    message.draft ||
    !from ||
    !to ||
    (message.cc?.length ?? 0) ||
    (message.bcc?.length ?? 0)
  )
    return;
  if (own.has(from)) return own.has(to) ? undefined : to;
  if (own.has(to)) return from;
}

export function sameMailParticipants(
  selected: MailMessageSummary,
  message: MailMessageSummary,
): boolean {
  const participants = (item: MailMessageSummary) =>
    JSON.stringify([
      mailAddress(item.from?.address),
      ...[item.to, item.cc, item.bcc].map((addresses) =>
        (addresses ?? []).map(({ address }) => mailAddress(address)).sort(),
      ),
    ]);
  return participants(selected) === participants(message);
}
