import { useMailClient } from '@nocobase/app-plugin-mail/client';
import { useTranslation } from '@nocobase/i18n/client';
import { ArrowLeft } from 'lucide-react';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from '#components/ui/button';
import {
  mailAccountScope,
  unambiguousMailEntries,
} from '../../components/crm/mail-correspondence.js';
import { MailAccountsContent } from './accounts.js';

type MailClient = ReturnType<typeof useMailClient>;

async function readAccountAccess(
  mail: MailClient,
): Promise<string | undefined> {
  try {
    const accounts = await mail.listAccounts();
    if (
      unambiguousMailEntries(accounts, ({ id }) => id).length !==
      accounts.length
    )
      return;
    const revision = mailAccountScope(accounts);
    const access = await Promise.all(
      accounts.map(async (account) => {
        const { id, userId, address, provider, status, scopes, syncFolderIds } =
          account;
        const identities =
          status === 'active' ? await mail.listIdentities(id) : [];
        const aliases = identities.filter(
          (identity) => identity.accountId === id,
        );
        if (
          unambiguousMailEntries(aliases, ({ id }) => id).length !==
          aliases.length
        )
          throw Error('Ambiguous mailbox aliases');
        return JSON.stringify([
          id,
          userId,
          address,
          provider.type,
          provider.name,
          status,
          scopes.toSorted(),
          syncFolderIds?.toSorted(),
          aliases
            .map(({ id, address, displayName, isPrimary, canSend }) =>
              JSON.stringify([id, address, displayName, isPrimary, canSend]),
            )
            .sort(),
        ]);
      }),
    );
    const latest = await mail.listAccounts();
    if (mailAccountScope(latest) !== revision) return;
    return JSON.stringify(access.sort());
  } catch {
    return undefined;
  }
}

const OpenAccountsContext = createContext<
  ((event: MouseEvent<HTMLAnchorElement>) => void) | undefined
>(undefined);

export function MailboxAccountsLink(props: ComponentProps<typeof Link>) {
  const open = useContext(OpenAccountsContext);
  return (
    <Link
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        open?.(event);
      }}
      data-mail-accounts-trigger=''
    />
  );
}

/** Account management covers the workspace without discarding the native reading session. */
export function MailboxAccountsJourney({
  allowed,
  children,
}: {
  allowed: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const mail = useMailClient();
  const location = useLocation();
  const navigate = useNavigate();
  const back = useRef<HTMLButtonElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const focusAfterReturn = useRef<{
    trigger: HTMLAnchorElement;
  }>(null);
  const journey = useRef<{
    trigger: HTMLAnchorElement;
    before?: Promise<string | undefined>;
  }>(undefined);
  const state: unknown = location.state;
  const accountOrigin =
    state && typeof state === 'object' && 'officeMailboxAccounts' in state
      ? state.officeMailboxAccounts
      : undefined;
  const [originKey, setOriginKey] = useState<string>();
  const active = Boolean(allowed && originKey && accountOrigin === originKey);
  const [checking, setChecking] = useState(false);
  const [workspaceKey, setWorkspaceKey] = useState(0);

  // Remount the reader before rendering the first frame with reduced access.
  if (!allowed && originKey !== undefined) {
    setOriginKey(undefined);
    setWorkspaceKey((key) => key + 1);
    setChecking(false);
  } else if (active && !checking) setChecking(true);

  useLayoutEffect(() => {
    const departure = journey.current;
    if (!departure) return;
    if (!allowed) {
      journey.current = undefined;
      focusAfterReturn.current = { trigger: departure.trigger };
      return;
    }
    if (active) {
      departure.before ??= readAccountAccess(mail);
      back.current?.focus({ preventScroll: true });
      return;
    }
    if (!departure.before) return;
    let live = true;
    void Promise.all([departure.before, readAccountAccess(mail)]).then(
      ([before, after]) => {
        if (!live) return;
        departure.before = undefined;
        if (before === undefined || before !== after)
          setWorkspaceKey((key) => key + 1);
        focusAfterReturn.current = { trigger: departure.trigger };
        setChecking(false);
      },
    );
    return () => {
      live = false;
    };
  }, [active, allowed, location.key, mail, workspaceKey]);

  useLayoutEffect(() => {
    const previous = focusAfterReturn.current;
    if (active || checking || !previous) return;
    focusAfterReturn.current = null;
    const trigger =
      previous.trigger.isConnected &&
      !previous.trigger.closest('[hidden], [inert], [aria-disabled="true"]')
        ? previous.trigger
        : workspace.current?.querySelector<HTMLAnchorElement>(
            '[data-mail-accounts-trigger]',
          );
    const focus =
      trigger ??
      workspace.current?.querySelector<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled])',
      );
    focus?.focus({ preventScroll: true });
  }, [active, checking, workspaceKey]);

  function openAccounts(event: MouseEvent<HTMLAnchorElement>) {
    if (
      !allowed ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    setOriginKey(location.key);
    journey.current = {
      trigger: event.currentTarget,
      before: readAccountAccess(mail),
    };
    void navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      },
      {
        preventScrollReset: true,
        state: {
          ...(state && typeof state === 'object' ? state : {}),
          officeMailboxAccounts: location.key,
        },
      },
    );
  }

  return (
    <>
      <div
        key={workspaceKey}
        ref={workspace}
        className={active || checking ? 'hidden' : 'contents'}
        hidden={active || checking}
        inert={active || checking}
      >
        <OpenAccountsContext value={openAccounts}>
          {children}
        </OpenAccountsContext>
      </div>
      {!active && checking && (
        <p role='status' className='p-4 text-sm text-muted-foreground'>
          {t('actions.loading', { defaultValue: 'Loading…' })}
        </p>
      )}
      {active && (
        <div
          className='contents'
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            // Popups keep their own Escape handling. The hidden reader must
            // never see Escape from settings, including a nested popup.
            event.stopPropagation();
            if (
              !event.defaultPrevented &&
              event.target instanceof Element &&
              !event.target.closest(
                '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [aria-expanded="true"], input, textarea, select',
              )
            ) {
              event.preventDefault();
              void navigate(-1);
            }
          }}
        >
          <MailAccountsContent
            returnOrigin={{
              pathname: '/mail',
              search: location.search,
              hash: location.hash,
            }}
            back={
              <Button
                ref={back}
                variant='ghost'
                className='min-h-11 w-fit px-0 font-normal text-muted-foreground hover:bg-transparent hover:text-foreground'
                onClick={() => void navigate(-1)}
              >
                <ArrowLeft data-icon='inline-start' />
                {t('navigation.back', { defaultValue: 'Back' })}
              </Button>
            }
          />
        </div>
      )}
    </>
  );
}
