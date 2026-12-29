import { MailTransfer } from '#components/crm/mail-transfer';
import { MailInventory } from '#components/crm/mail-inventory';
import { MailReview } from '#components/crm/mail-review';
import { MailAccountsPage } from '@nocobase/app-plugin-mail/client';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router';
import { z } from 'zod';
import { BackButton } from '../../components/back-button.js';
import { MailSession } from './mail-session.js';

import { MailSessionClient } from '../../components/crm/mail-session-scope.js';
import {
  useMailboxSessionKey,
  type MailAuthorizationStarted,
} from '../../components/crm/mail-session-client.js';
import { useMailSetup } from '../../components/crm/mail.js';
import {
  activeMailAccount,
  mailAccountScope,
} from '../../components/crm/mail-correspondence.js';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import {
  consumeMailboxAccountReturn,
  discardMailboxAccountReturn,
  mailboxAuthorizationReturn,
  mailboxReturnLocation,
  saveMailboxAccountReturn,
  type MailboxReturnLocation,
} from './mailbox-account-return.js';

const mailboxReturn = z.object({ officeMailboxReturn: mailboxReturnLocation });

// The Mail plugin's account page: connect a mailbox (an IMAP/SMTP server from
// `mail.providers`, or Google and Microsoft through OAuth, which return here
// through `mail.oauthReturnUrl`), set its first sync date, signatures,
// templates and labels, and suspend or remove it. Credentials stay on the
// server; the page shows none. It is reached from the Mailbox page, without a
// menu entry of its own, so it leads back there above the plugin's page (in
// the plugin page's own padding, the page pulled up under it). The plugin's
// page ends with little room at its bottom; 6rem more lets its last row
// scroll above the assistant's dock.
export default function CrmMailAccountsPage(): ReactElement {
  const location = useLocation();
  const state: unknown = location.state;
  const direct = useMemo(
    () => mailboxReturn.safeParse(state).data?.officeMailboxReturn,
    [state],
  );
  const session = useMailboxSessionKey();
  const callback = useMemo(
    () => mailboxAuthorizationReturn(location.search),
    [location.search],
  );
  const setup = useMailSetup();
  const account =
    callback?.status === 'success'
      ? activeMailAccount(callback.account, setup.accounts)
      : undefined;
  const callbackKey =
    session && callback
      ? JSON.stringify([
          session,
          setup.readScope,
          location.key,
          location.search,
          account && mailAccountScope([account]),
        ])
      : undefined;
  const returning = useRef<{
    key: string;
    pending: Promise<MailboxReturnLocation | undefined>;
  }>(undefined);
  const [restored, setRestored] = useState<{
    key: string;
    origin: MailboxReturnLocation;
  }>();
  const confirmedCallback =
    callback &&
    setup.can &&
    !setup.loading &&
    (callback.status === 'failure' || account?.status === 'active');
  // Drop a consumed return before rendering another session or a denied
  // account. A later grant must not resurrect the former navigation target.
  if (
    restored &&
    (restored.key !== callbackKey || (!setup.loading && !confirmedCallback))
  )
    setRestored(undefined);
  useLayoutEffect(() => {
    if (!callback) discardMailboxAccountReturn();
  }, [callback, location.key, session]);
  useLayoutEffect(() => {
    if (returning.current?.key !== callbackKey) returning.current = undefined;
    if (!callback) return;
    if (!session || !callbackKey || setup.loading) return;
    if (!confirmedCallback) {
      discardMailboxAccountReturn();
      returning.current = undefined;
      return;
    }
    if (returning.current?.key !== callbackKey)
      returning.current = {
        key: callbackKey,
        pending: consumeMailboxAccountReturn(session),
      };
    let live = true;
    void returning.current.pending.then((origin) => {
      if (live && origin) setRestored({ key: callbackKey, origin });
    });
    return () => {
      live = false;
    };
  }, [callback, callbackKey, confirmedCallback, session, setup.loading]);
  const origin = callback
    ? confirmedCallback && restored?.key === callbackKey
      ? restored?.origin
      : undefined
    : direct;
  const routes = useRouteTree();
  const access = useRouteAccess();
  const destination = origin && navigationDestination(origin, routes, access);
  return (
    <MailSession>
      <MailAccountsContent
        returnOrigin={destination ? origin : undefined}
        back={<BackButton className='min-h-11' to={destination ?? '/mail'} />}
      />
    </MailSession>
  );
}

export function MailAccountsContent({
  back,
  returnOrigin,
}: {
  back: ReactNode;
  returnOrigin?: MailboxReturnLocation;
}) {
  const active = useRef(false);
  const returnKey = returnOrigin && JSON.stringify(returnOrigin);
  const liveReturnKey = useRef(returnKey);
  useLayoutEffect(() => {
    liveReturnKey.current = returnKey;
  }, [returnKey]);
  const cancelReturn = useRef<() => void>(undefined);
  const [accountsVersion, setAccountsVersion] = useState(0);
  useLayoutEffect(() => {
    active.current = true;
    function resume(event: PageTransitionEvent) {
      if (!event.persisted || !cancelReturn.current) return;
      cancelReturn.current();
      cancelReturn.current = undefined;
      // The native page keeps the provider start in progress until navigation.
      setAccountsVersion((version) => version + 1);
    }
    window.addEventListener('pageshow', resume);
    return () => {
      active.current = false;
      window.removeEventListener('pageshow', resume);
    };
  }, []);
  const onAuthorization = useCallback<MailAuthorizationStarted>(
    async (getSession, { expiresAt }) => {
      const current = () => (active.current ? getSession() : undefined);
      if (!current())
        throw new DOMException('Mail account screen closed.', 'AbortError');
      const unchanged = () =>
        liveReturnKey.current === returnKey ? current() : undefined;
      const discard = unchanged()
        ? await saveMailboxAccountReturn(unchanged, returnOrigin, expiresAt)
        : undefined;
      if (!current()) {
        discard?.();
        throw new DOMException('Mail account screen closed.', 'AbortError');
      }
      cancelReturn.current = discard ?? (() => undefined);
    },
    [returnKey, returnOrigin],
  );

  return (
    <>
      <div className='flex min-w-0 flex-wrap items-center justify-between gap-3 px-(--office-region-inset) pt-(--office-region-inset)'>
        {back}
        <div
          className='flex min-w-0 flex-wrap items-center gap-2'
          data-office-region='actions'
        >
          <MailInventory data-office-cluster='dialog' />
          <MailTransfer data-office-cluster='dialog' />
          <MailReview />
        </div>
      </div>
      <div className='ai-office-mail-accounts min-w-0 pb-24 md:-mt-2'>
        <MailSessionClient onAuthorization={onAuthorization}>
          <MailAccountsPage key={accountsVersion} />
        </MailSessionClient>
      </div>
    </>
  );
}
