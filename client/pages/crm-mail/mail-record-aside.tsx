import {
  useMailClient,
  type MailMessageAsideProps,
} from '@nocobase/app-plugin-mail/client';
import { useQuery } from '@tanstack/react-query';
import { useContext } from 'react';
import { mailAddress } from '../../../server/providers/crm/mail-target.js';
import {
  activeMailAccount,
  mailAccountScope,
  mailCorrespondentScope,
  unambiguousMailEntries,
} from '../../components/crm/mail-correspondence.js';
import { useMailSetup } from '../../components/crm/mail.js';
import { MailLinksContext } from './mail-links-context.js';

export function MailRecordAside({ message }: MailMessageAsideProps) {
  const links = useContext(MailLinksContext);
  const setup = useMailSetup();
  const mail = useMailClient();
  const account = activeMailAccount(message.accountId, setup.accounts);
  // Archive badges use provider references. Native badges use current envelope
  // participants, with all currently authorized own addresses excluded.
  const allowed =
    links &&
    setup.can &&
    !setup.loading &&
    account?.status === 'active' &&
    account.provider.type !== 'office-gmail' &&
    !message.draft &&
    !message.scheduledSend &&
    (!message.contentStatus || message.contentStatus === 'complete');
  const scope = mailAccountScope(setup.accounts);
  const identities = useQuery({
    queryKey: ['mail', 'record-aside-identities', setup.readScope, scope],
    enabled: Boolean(allowed),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const own = await Promise.all(
        setup.accounts
          .filter(({ status }) => status === 'active')
          .map(async (account) => {
            const aliases = (await mail.listIdentities(account.id)).filter(
              (alias) => alias.accountId === account.id,
            );
            signal.throwIfAborted();
            if (
              unambiguousMailEntries(aliases, ({ id }) => id).length !==
              aliases.length
            )
              throw Error('Ambiguous mailbox aliases');
            return [
              account.id,
              mailCorrespondentScope(account, aliases).own,
            ] as const;
          }),
      );
      const current = unambiguousMailEntries(
        await mail.listAccounts(),
        ({ id }) => id,
      ).filter(({ status }) => status !== 'suspended' && status !== 'removing');
      signal.throwIfAborted();
      if (mailAccountScope(current) !== scope)
        throw Error('Mailbox access changed');
      return new Map(own);
    },
  });
  const own = identities.data?.get(message.accountId);
  if (
    !allowed ||
    !identities.isSuccess ||
    identities.isFetching ||
    identities.isPaused ||
    !own
  )
    return null;
  const from = mailAddress(message.from?.address);
  const to = [...message.to, ...message.cc].map(({ address }) =>
    mailAddress(address),
  );
  const recipients = own.has(from)
    ? to
    : to.some((address) => own.has(address))
      ? [from]
      : [];
  const observed = [...new Set(recipients)].filter(
    (address) =>
      address &&
      ![...identities.data.values()].some((addresses) =>
        addresses.has(address),
      ),
  );
  return observed.length ? (
    <span
      key={JSON.stringify([setup.readScope, scope, message.id])}
      data-mail-record-anchor=''
    >
      {links(undefined, true, observed)}
    </span>
  ) : null;
}
