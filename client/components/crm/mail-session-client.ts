import { useService } from '@nocobase/app-client';
import {
  authenticationClientToken,
  type AuthClient,
} from '@nocobase/app-plugin-authentication/client';
import {
  useMailClient,
  type MailClient,
} from '@nocobase/app-plugin-mail/client';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { guardMailDrafts } from './mail-draft-client.js';
import { guardMailSenderCatalog } from './mail-sender-catalog.js';

function mailboxSession(auth: AuthClient) {
  const data = auth.useSession.get().data;
  return data?.user.id && JSON.stringify([data.user.id, data.session.id]);
}

export function useMailboxSessionKey(): string | undefined {
  const auth = useService(authenticationClientToken) as AuthClient;
  const subscribe = useCallback(
    (listener: () => void) => auth.useSession.subscribe(listener),
    [auth],
  );
  return useSyncExternalStore(subscribe, () => mailboxSession(auth));
}

type AuthorizationReceipt = Awaited<
  ReturnType<MailClient['startAuthorization']>
>;
export type MailAuthorizationStarted = (
  getSession: () => string | undefined,
  receipt: AuthorizationReceipt,
) => Promise<void>;

export function guardMailSession(
  mail: MailClient,
  current: () => boolean,
  onAuthorization?: (receipt: AuthorizationReceipt) => Promise<void>,
): MailClient {
  let starting = false;
  function assertCurrent() {
    if (!current())
      throw new DOMException('Mail session changed.', 'AbortError');
  }
  async function startAuthorization(
    input: Parameters<MailClient['startAuthorization']>[0],
  ) {
    assertCurrent();
    if (starting)
      throw new DOMException(
        'Mail authorization already starting.',
        'AbortError',
      );
    starting = true;
    try {
      const receipt = await mail.startAuthorization(input);
      assertCurrent();
      await onAuthorization?.(receipt);
      assertCurrent();
      return receipt;
    } finally {
      starting = false;
    }
  }
  const scoped = new Proxy(mail, {
    get(target, name, receiver) {
      if (name === 'startAuthorization') return startAuthorization;
      const member: unknown = Reflect.get(target, name, receiver);
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]) => {
        assertCurrent();
        const result: unknown = await Reflect.apply(member, target, args);
        // Reply preparation may await a download and then upload it. Neither a
        // late result nor the next request may be used in a different session.
        assertCurrent();
        if (
          name === 'retryMessageContent' &&
          (!result ||
            typeof result !== 'object' ||
            !('accountId' in result) ||
            result.accountId !== args[0] ||
            !('id' in result) ||
            result.id !== args[1])
        )
          throw new Error('Mail source changed.');
        return result;
      };
    },
  });
  return guardMailDrafts(guardMailSenderCatalog(scoped));
}

export function useSessionMailClient(
  onAuthorization?: MailAuthorizationStarted,
) {
  const session = useMailboxSessionKey();
  const auth = useService(authenticationClientToken) as AuthClient;
  const mail = useMailClient();
  return useMemo(
    () =>
      guardMailSession(
        mail,
        () => !!session && mailboxSession(auth) === session,
        onAuthorization
          ? (receipt) =>
              onAuthorization(
                () => (mailboxSession(auth) === session ? session : undefined),
                receipt,
              )
          : undefined,
      ),
    [auth, mail, onAuthorization, session],
  );
}
