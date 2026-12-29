import { useToaster } from '@nocobase/app-client';
import {
  useAuthorizationRevision,
  useCan,
} from '@nocobase/app-plugin-authorization/client';
import {
  prepareMailReply,
  type MailMessage,
  type MailAccountView,
  type MailMessageSummary,
  type MailProviderView,
  type MailSubmissionLogView,
} from '@nocobase/app-plugin-mail/client';
import {
  EMPTY_MAIL_COMPOSER,
  MailWorkspaceComposer,
  type MailComposerRequest,
  type MailComposerState,
} from '@nocobase/app-plugin-mail/client/components';
import { useTranslation } from '@nocobase/i18n/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  searchTerms,
  type MailTarget,
} from '../../../server/providers/crm/mail-target.js';
import {
  useCrmScopeKey,
  toText,
  useCrmApi,
  useCrmText,
  useRefresh,
  type Data,
} from './api.js';

import {
  guardMailSession,
  useMailboxSessionKey,
  useSessionMailClient,
} from './mail-session-client.js';
import { MailSessionClient } from './mail-session-scope.js';
import {
  activeMailAccount,
  isRecordMessage,
  mailAccountScope,
  preferredReplySender,
  unambiguousMailEntries,
} from './mail-correspondence.js';

// The Mail plugin as the CRM uses it: who has mail and their mailboxes, the
// plugin's composer opened over a page, the email task logged for what is
// sent from a record, and how a record's addresses are found. Raw mail stays
// in the plugin; nothing is sent but by the person pressing Send, and an AI
// draft only fills the composer. The record's Mail tab and the planned
// email's Send button are in record-mail.tsx.

const MAIL_WORKSPACE = {
  resource: { type: 'page', id: 'mail.workspace' },
  action: 'access',
} as const;

export function useMailWorkspaceAccess() {
  const { can, isPending } = useCan(MAIL_WORKSPACE);
  const scope = useMailboxSessionKey();
  return { can: can && Boolean(scope), loading: isPending, scope };
}

export function emailsOf(records: readonly Data[]): string[] {
  return records.map((record) => toText(record.email).trim()).filter(Boolean);
}

// Mail's own sendable accounts: connected, active and on a provider that sends.
function sendable(
  accounts: readonly MailAccountView[],
  providers: readonly MailProviderView[],
): MailAccountView[] {
  return accounts.filter(
    (account) =>
      account.status === 'active' &&
      account.provider.type !== 'office-gmail' &&
      providers.some(
        (provider) =>
          provider.type === account.provider.type &&
          provider.name === account.provider.name &&
          provider.configured !== false &&
          provider.capabilities.send === true,
      ),
  );
}

function accountVersion(id: string, accounts: readonly MailAccountView[]) {
  const found = accounts.find((account) => account.id === id);
  return found && mailAccountScope([found]);
}
// Whether this user has mail at all, and their mailboxes. Undefined data while
// it loads; none for a user without the mail workspace.
export function useMailSetup(): {
  readonly can: boolean;
  readonly readScope: string;
  readonly accounts: readonly MailAccountView[];
  readonly providers: readonly MailProviderView[];
  readonly senders: readonly MailAccountView[];
  readonly loading: boolean;
} {
  const { can, scope, loading: checking } = useMailWorkspaceAccess();
  const { i18n } = useTranslation('crm');
  const revision = useAuthorizationRevision();
  const readScope = JSON.stringify([scope, revision]);
  const mail = useSessionMailClient();
  const { data, isFetching, isLoading, isError } = useQuery({
    queryKey: ['mail', 'setup', readScope, i18n.language, can],
    queryFn: async () => {
      const [accounts, providers] = await Promise.all([
        mail.listAccounts(),
        mail.listProviders(),
      ]);
      return {
        accounts: unambiguousMailEntries(accounts, ({ id }) => id),
        providers: unambiguousMailEntries(providers, ({ type, name }) =>
          JSON.stringify([type, name]),
        ),
      };
    },
    enabled: can,
    gcTime: 0,
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
  });
  const accounts =
    can && !isError
      ? (data?.accounts ?? []).filter(
          (account) =>
            account.status !== 'suspended' && account.status !== 'removing',
        )
      : [];
  const providers = can && !isError ? (data?.providers ?? []) : [];
  return {
    can,
    readScope,
    accounts,
    providers,
    senders: sendable(accounts, providers),
    loading: checking || (can && (isLoading || isFetching)),
  };
}

function receivedOf(message: MailMessageSummary): number {
  return Date.parse(message.receivedAt ?? message.sentAt ?? '') || 0;
}

// One copy of each message. Over IMAP, Gmail shows a message in every folder
// its labels put it in (the inbox, All Mail, Important, Sent), and the plugin
// keeps each folder's copy as a message of its own; the copies share their
// Message-ID, which tells them apart from distinct messages.
export function uniqueMessages<T extends MailMessageSummary>(
  messages: readonly T[],
): T[] {
  const seen = new Map<string, T>();
  for (const message of messages) {
    const key = `${message.accountId}:${message.internetMessageId ?? message.id}`;
    if (!seen.has(key)) seen.set(key, message);
  }
  return [...seen.values()];
}

// A conversation on a record's Mail tab: its newest message stands for it,
// with how many of its messages concern the record and whether one is unread.
export interface MailThread {
  readonly key: string;
  readonly latest: MailMessageSummary;
  readonly messageIds: readonly string[];
  readonly count: number;
  readonly unread: boolean;
}

// Messages grouped into their conversations (the provider's thread, from
// Gmail's thread or the RFC references over IMAP; a message without one is
// its own), newest conversation first.
export function threadsOf(
  messages: readonly MailMessageSummary[],
): MailThread[] {
  const groups = new Map<string, MailMessageSummary[]>();
  for (const message of uniqueMessages(messages)) {
    const key = `${message.accountId}:${message.conversationId ?? message.id}`;
    const group = groups.get(key);
    if (group) group.push(message);
    else groups.set(key, [message]);
  }
  return [...groups.entries()]
    .map(([key, group]) => {
      const sorted = [...group].sort((a, b) => receivedOf(b) - receivedOf(a));
      return {
        key,
        latest: sorted[0],
        messageIds: sorted.map(({ id }) => id),
        count: sorted.length,
        unread: sorted.some((message) => !message.read),
      };
    })
    .sort((a, b) => receivedOf(b.latest) - receivedOf(a.latest));
}

// Domain queries include subdomains. A subject match by itself never
// associates a message with a customer. Continue past the first 100 hits.
export function useRecordMessages(target: MailTarget, enabled: boolean) {
  const mail = useSessionMailClient();
  const setup = useMailSetup();
  const active = setup.accounts.filter(({ status }) => status === 'active');
  const mailboxRevision = mailAccountScope(active);
  const terms = searchTerms(target);
  const scope = useCrmScopeKey();
  const ready = enabled && setup.can && active.length > 0 && terms.length > 0;
  const query = useQuery({
    queryKey: [
      'mail',
      scope,
      'record',
      setup.readScope,
      mailboxRevision,
      terms,
    ],
    queryFn: async ({ signal }) => {
      const byId = new Map<string, MailMessageSummary>();
      const accounts = new Set(active.map(({ id }) => id));
      for (const q of terms) {
        let pageToken: string | undefined;
        const seen = new Set<string>();
        do {
          signal.throwIfAborted();
          const page = await mail.listMessages({ q, pageSize: 100, pageToken });
          signal.throwIfAborted();
          const current = unambiguousMailEntries(
            await mail.listAccounts(),
            ({ id }) => id,
          ).filter(({ status }) => status === 'active');
          signal.throwIfAborted();
          if (mailAccountScope(current) !== mailboxRevision)
            throw new Error('Mail account scope changed');
          for (const message of page.items) {
            if (
              accounts.has(message.accountId) &&
              isRecordMessage(target, message)
            )
              byId.set(
                JSON.stringify([message.accountId, message.id]),
                message,
              );
          }
          pageToken = page.nextCursor;
          if (pageToken && seen.has(pageToken))
            throw new Error('Invalid mail cursor');
          if (pageToken) seen.add(pageToken);
        } while (pageToken);
      }
      return threadsOf([...byId.values()]);
    },
    enabled: ready,
    gcTime: 0,
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: 'always',
  });
  return {
    ...query,
    isLoading: ready && (query.isLoading || query.isFetching),
    data:
      ready &&
      !setup.loading &&
      query.isSuccess &&
      !query.isFetching &&
      !query.isPaused
        ? query.data
        : undefined,
  };
}

// Only the receipt returned for this composer can identify its operation.
// The newest mailbox log entry could belong to another window.
type MailReceipt = Pick<MailSubmissionLogView, 'id' | 'accountId' | 'status'>;
type OnMailSent = (receipt: MailReceipt | undefined) => Promise<void> | void;
export function useMailComposer(): {
  readonly available: boolean;
  readonly compose: (
    value: Partial<MailComposerState>,
    onSent?: OnMailSent,
    accountId?: string,
  ) => void;
  readonly reply: (
    source: MailMessage,
    onSent: OnMailSent,
    isCurrent: () => boolean,
  ) => void;
  readonly composer: ReactNode;
} {
  const scope = useMailboxSessionKey();
  const mail = useSessionMailClient();
  const toaster = useToaster();
  const queryClient = useQueryClient();
  const { t } = useTranslation('@nocobase/app-plugin-mail');
  const { text } = useCrmText();
  const { providers, senders } = useMailSetup();
  const liveSenders = useRef(senders);
  useLayoutEffect(() => {
    liveSenders.current = senders;
  }, [senders]);
  const [open, setOpen] = useState<{
    scope: string;
    request: MailComposerRequest;
    activeAccountId: string;
    activeAccountVersion: string;
    opener?: HTMLElement;
    onSent?: OnMailSent;
  }>();
  const current = useRef<typeof open>(undefined);
  const returnFocus = useRef<HTMLElement>(undefined);
  const pendingReply = useRef<string | undefined>(undefined);
  const live = useRef<typeof scope>(undefined);
  const visible = Boolean(
    open &&
    scope &&
    open.scope === scope &&
    accountVersion(open.activeAccountId, senders) === open.activeAccountVersion,
  );
  if (open && !visible) setOpen(undefined);
  useLayoutEffect(() => {
    live.current = scope;
    return () => {
      live.current = undefined;
    };
  }, [scope]);
  useLayoutEffect(() => {
    current.current = visible ? open : undefined;
    return () => {
      current.current = undefined;
    };
  }, [open, visible]);
  useLayoutEffect(() => {
    if (visible && open) {
      returnFocus.current = open.opener;
      return;
    }
    const opener = returnFocus.current;
    returnFocus.current = undefined;
    if (
      opener?.isConnected &&
      opener.ownerDocument.activeElement === opener.ownerDocument.body &&
      !opener.closest('[inert], [hidden], [aria-disabled="true"], :disabled')
    )
      opener.focus({ preventScroll: true });
  }, [open, visible]);
  const openRequest = useCallback(
    (
      request: MailComposerRequest,
      onSent?: OnMailSent,
      opener?: HTMLElement,
    ) => {
      if (!scope || live.current !== scope) return;
      const version = accountVersion(request.accountId, liveSenders.current);
      if (!version) {
        toaster.show({
          type: 'error',
          title: toText(text('emailStep.noIdentity')),
        });
        return;
      }
      setOpen(
        (existing) =>
          existing ?? {
            scope,
            request,
            opener,
            onSent,
            activeAccountId: request.accountId,
            activeAccountVersion: version,
          },
      );
    },
    [scope, text, toaster],
  );
  const compose = useCallback(
    (
      value: Partial<MailComposerState>,
      onSent?: OnMailSent,
      accountId = senders[0]?.id,
    ) => {
      if (!accountId) {
        toaster.show({
          type: 'error',
          title: toText(text('emailStep.noIdentity')),
        });
        return;
      }
      const active = document.activeElement;
      openRequest(
        {
          accountId,
          value: { ...EMPTY_MAIL_COMPOSER, ...value },
          attachments: [],
        },
        onSent,
        active instanceof HTMLElement && active !== document.body
          ? active
          : undefined,
      );
    },
    [openRequest, senders, text, toaster],
  );
  const reply = (
    source: MailMessage,
    onSent: OnMailSent,
    isCurrent: () => boolean,
  ) => {
    if (
      !scope ||
      pendingReply.current === scope ||
      current.current ||
      !senders.some((sender) => sender.id === source.accountId)
    )
      return;
    const version = accountVersion(source.accountId, senders);
    const active = document.activeElement;
    const opener =
      active instanceof HTMLElement && active !== document.body
        ? active
        : undefined;
    const sameAccount = () =>
      live.current === scope &&
      !!version &&
      accountVersion(source.accountId, liveSenders.current) === version &&
      isCurrent();
    pendingReply.current = scope;
    const scoped = guardMailSession(mail, sameAccount);
    const checkAccount = async () => {
      const account = activeMailAccount(
        source.accountId,
        await scoped.listAccounts(),
      );
      if (!account || mailAccountScope([account]) !== version)
        throw Error('Mail reply account changed');
    };
    void (async () => {
      await checkAccount();
      const confirmed =
        source.contentStatus && source.contentStatus !== 'complete'
          ? await scoped.retryMessageContent(source.accountId, source.id)
          : source;
      if (
        confirmed.id !== source.id ||
        confirmed.accountId !== source.accountId ||
        (confirmed.contentStatus && confirmed.contentStatus !== 'complete')
      )
        throw Error('Mail reply source is unavailable');
      const sender = preferredReplySender(
        confirmed,
        await scoped.listIdentities(confirmed.accountId),
      );
      const request = await prepareMailReply(scoped, confirmed);
      const replySender = preferredReplySender(
        confirmed,
        await scoped.listIdentities(confirmed.accountId),
      );
      if (
        replySender?.id !== sender?.id ||
        replySender?.address !== sender?.address
      )
        throw Error('Mail reply sender changed');
      await checkAccount();
      if (sender) {
        return {
          ...request,
          value: { ...request.value, fromAddress: sender.address },
        };
      }
      return request;
    })()
      .then((request) => {
        if (sameAccount()) openRequest(request, onSent, opener);
      })
      .catch(() => {
        if (isCurrent() && live.current === scope)
          toaster.show({
            type: 'error',
            title: toText(text('mail.loadFailed')),
          });
      })
      .finally(() => {
        if (pendingReply.current === scope) pendingReply.current = undefined;
      });
  };
  const composer =
    open && visible ? (
      <MailSessionClient>
        <MailWorkspaceComposer
          request={open.request}
          accounts={senders}
          providers={providers}
          onSelectAccount={(activeAccountId) => {
            if (current.current?.request !== open.request) return;
            const activeAccountVersion = accountVersion(
              activeAccountId,
              liveSenders.current,
            );
            if (!activeAccountVersion) return;
            current.current = {
              ...current.current,
              activeAccountId,
              activeAccountVersion,
            };
            setOpen((existing) =>
              existing?.request === open.request
                ? { ...existing, activeAccountId, activeAccountVersion }
                : existing,
            );
          }}
          onClose={() =>
            setOpen((existing) =>
              existing?.request === open.request ? undefined : existing,
            )
          }
          onComplete={(result, rejected, _error, details) => {
            const active = current.current;
            if (active?.request !== open.request) return;
            const resultAccount =
              details?.kind === 'draft'
                ? details.draft.accountId
                : details?.input.accountId;
            if (resultAccount && resultAccount !== active.activeAccountId)
              return;
            current.current = undefined;
            const onSent = open.onSent;
            setOpen(undefined);
            void queryClient.invalidateQueries({ queryKey: ['mail'] });
            if (result === 'accepted' || result === 'partial') {
              void (async () => {
                try {
                  const receipt =
                    details?.kind === 'normal' &&
                    details.submissions.length === 1 &&
                    details.input.accountId === active.activeAccountId
                      ? details.submissions[0]
                      : undefined;
                  if (
                    !receipt?.id ||
                    receipt.accountId !== active.activeAccountId ||
                    (receipt.error &&
                      (result !== 'partial' ||
                        receipt.error.code !== 'SMTP_RECIPIENTS_REJECTED')) ||
                    (result === 'partial' &&
                      (receipt.status !== 'accepted' || !rejected?.length)) ||
                    !['accepted', 'pending', 'submitting', 'queued'].includes(
                      receipt.status,
                    )
                  ) {
                    toaster.show({
                      type: 'warning',
                      title: toText(text('mail.unknown')),
                    });
                    return;
                  }
                  await onSent?.({
                    id: receipt.id,
                    accountId: receipt.accountId,
                    status: receipt.status,
                  });
                  if (receipt.status !== 'accepted') {
                    toaster.show({
                      type: 'info',
                      title: toText(text('plans.mail.pending')),
                    });
                    return;
                  }
                  toaster.show({
                    type: result === 'partial' ? 'warning' : 'success',
                    title: toText(text('mail.sent')),
                    description:
                      result === 'partial'
                        ? toText(
                            text('mail.partial', {
                              recipients: (rejected ?? []).join(', '),
                            }),
                          )
                        : onSent
                          ? toText(text('mail.logged'))
                          : undefined,
                  });
                } catch {
                  toaster.show({
                    type: 'error',
                    title: toText(text('mail.sent')),
                    description: toText(text('mail.logFailed')),
                  });
                }
              })();
            } else if (result === 'unknown' || result === 'failed')
              toaster.show({
                type: 'error',
                title: toText(text(`mail.${result}`)),
              });
            else if (result === 'draft')
              toaster.show({
                type: 'info',
                title: t('workspace.draftSaved', {
                  defaultValue: 'Draft saved.',
                }),
              });
            else if (result === 'scheduled')
              toaster.show({
                type: 'info',
                title: t('workspace.scheduledSaved', {
                  defaultValue: 'Scheduled.',
                }),
              });
          }}
        />
      </MailSessionClient>
    ) : null;
  return { available: senders.length > 0, compose, reply, composer };
}

// A message sent from a record: the record's timeline is brought up to date
// at once (the server's mail sync, which otherwise runs every minute), so
// the conversation shows there; nothing else is written for it.
export function useMailSent() {
  const api = useCrmApi();
  const refresh = useRefresh();
  return useCallback(
    async (sent: MailReceipt | undefined): Promise<void> => {
      if (!sent) return;
      await api('mailTimeline/sync', 'POST', {});
      await refresh();
    },
    [api, refresh],
  );
}
