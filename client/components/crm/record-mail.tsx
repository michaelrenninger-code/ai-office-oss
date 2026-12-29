import {
  mailErrorMessage,
  type MailMessage,
  type MailMessageSummary,
} from '@nocobase/app-plugin-mail/client';
import { MailConversationView } from '@nocobase/app-plugin-mail/client/components';
import { useTranslation } from '@nocobase/i18n/client';
import { useInfiniteQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { ApiClientError, useToaster } from '@nocobase/app-client';
import { AtSign, Mail, Paperclip, PenLine } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router';
import { navigationDestination } from '../../routing/navigation-destination.js';
import { useRouteAccess, useRouteTree } from '../../routing/route-context.js';
import { Button, buttonVariants } from '../ui/button.js';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog.js';
import { crmMailLocation } from './mail-record-trail.js';
import { useRecordDrawer } from './record-drawer.js';
import { flash } from './flash.js';
import { useRecordMailLabels } from './record-mail-labels.js';
import { useSessionMailClient } from './mail-session-client.js';
import {
  directMailPeer,
  isRecordMessage,
  mailAccountScope,
  mailCorrespondentScope,
  sameMailParticipants,
} from './mail-correspondence.js';
import {
  useColleaguesMail,
  type ColleagueConversation,
} from './colleagues-mail.js';
import {
  localDate,
  toText,
  useCrmText,
  useCrmScopeKey,
  useMetadata,
  type Entity,
} from './api.js';
import {
  uniqueMessages,
  useMailSent,
  useMailComposer,
  useMailSetup,
  useRecordMessages,
} from './mail.js';
import {
  concerns,
  searchTerms,
  type MailTarget,
} from '../../../server/providers/crm/mail-target.js';

// A record's mail on its page, built on the CRM's mail helpers (mail.tsx)
// and the Mail plugin's components.

function addressLine(message: MailMessageSummary, unknown: string): string {
  return message.from?.name || message.from?.address || unknown;
}

// How a record's Mail tab names whose mail it lists, when that is more than
// one address: a company by its name, its contacts and its domain; a deal
// by its contacts, or its company's while it names none. The addresses
// themselves show on hover. A lead or a contact is named by its address.
export type MailScope =
  | { readonly kind: 'company'; readonly name: string }
  | { readonly kind: 'opportunity'; readonly fromCompany: boolean };

// A record's Mail tab: the reader's own conversations with the record, newest
// first, each a row led by its latest message; one opens below its row as the
// whole conversation, with reply. Shown only to whoever has the mail
// workspace.
interface RecordMailProps {
  readonly historyAddress?: string;
  readonly target: MailTarget;
  readonly record?: { entity: Entity; id: string };
  readonly scope?: MailScope;
  // A conversation to open from the timeline (accountId:conversationId).
  readonly focus?: string;
}

type MessageKey = { accountId: string; messageId: string };
// Only browser history needs this hint. The return link carries its own state.
const postDepartures = new WeakMap<QueryClient, Map<string, MessageKey>>();

// The installed Mail patch adds these slots to the client source. The
// published declarations are from before the patch.
const RecordConversationView: ComponentType<
  ComponentProps<typeof MailConversationView> & {
    anchorId?: string;
    badge?: (message: MailMessageSummary) => ReactNode;
  }
> = MailConversationView;

function returnedMessage(state: unknown): MessageKey | undefined {
  if (!state || typeof state !== 'object' || !('crmMailReturn' in state)) return;
  const message = state.crmMailReturn;
  if (
    !message ||
    typeof message !== 'object' ||
    !('accountId' in message) ||
    typeof message.accountId !== 'string' ||
    !('messageId' in message) ||
    typeof message.messageId !== 'string'
  )
    return;
  return { accountId: message.accountId, messageId: message.messageId };
}

function crmMailPath(record: RecordMailProps['record']): string | undefined {
  if (!record?.id || record.entity === 'tasks' || record.entity === 'approvals')
    return;
  return `/${record.entity}/${encodeURIComponent(record.id)}/mail`;
}

function crmMailContext(search: string, hash: string) {
  const input = new URLSearchParams(search);
  const context = new URLSearchParams();
  for (const key of ['scope', 'view']) {
    const value = input.get(key);
    if (value === 'mine' || value === 'team' || value === 'all')
      context.set(key, value);
  }
  const query = context.toString();
  return {
    search: query ? `?${query}` : '',
    hash: hash === '#mail' ? hash : '',
  };
}

export function RecordMailPanel(props: RecordMailProps): ReactElement {
  const setup = useMailSetup();
  const reader = useCrmScopeKey();
  const { historyAddress, target, record } = props;
  const lookup =
    historyAddress && !target.addresses.length
      ? { ...target, addresses: [historyAddress] }
      : target;
  const key = JSON.stringify([
    reader,
    setup.readScope,
    setup.can,
    mailAccountScope(setup.accounts),
    record?.entity,
    record?.id,
    searchTerms(lookup),
  ]);
  return (
    <RecordMailContent
      key={key}
      {...props}
      lookup={lookup}
      setup={setup}
      cacheScope={key}
    />
  );
}

function RecordMailContent({
  target,
  scope,
  focus,
  record,
  lookup,
  setup,
  cacheScope,
}: RecordMailProps & {
  readonly lookup: MailTarget;
  readonly setup: ReturnType<typeof useMailSetup>;
  readonly cacheScope: string;
}): ReactElement {
  const { text } = useCrmText();
  const { t } = useTranslation('@nocobase/app-plugin-mail');
  const labels = useRecordMailLabels();
  const location = useLocation();
  const routes = useRouteTree();
  const access = useRouteAccess();
  const drawer = useRecordDrawer();
  const mailbox = navigationDestination('/mail', routes, access);
  const accountsDestination = navigationDestination(
    '/mail/accounts',
    routes,
    access,
  );
  const originPath = crmMailPath(record);
  const directOrigin = location.pathname === originPath;
  const locationState: unknown = location.state;
  const queryClient = useQueryClient();
  const departureKey = JSON.stringify([location.key, cacheScope]);
  const fromPost = directOrigin
    ? returnedMessage(locationState) ?? postDepartures.get(queryClient)?.get(departureKey)
    : undefined;
  const { data: meta } = useMetadata();
  const mail = useSessionMailClient();
  const terms = searchTerms(lookup);
  const connected = setup.can && setup.accounts.length > 0;
  const {
    data: threads = [],
    isLoading,
    error,
  } = useRecordMessages(lookup, connected);
  const colleagues = useColleaguesMail(setup.can ? record : undefined);
  const { available, compose, reply, composer } = useMailComposer();
  const log = useMailSent();
  const [selected, setSelected] = useState<string>();
  const replyScope = JSON.stringify([
    record?.entity,
    record?.id,
    terms,
    selected,
  ]);
  const activeReplyScope = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    activeReplyScope.current = replyScope;
    return () => { activeReplyScope.current = undefined; };
  }, [replyScope]);
  // Only restore an exact match in the actor's current record mail.
  const restored =
    connected && !setup.loading && !error && !isLoading && fromPost &&
    setup.accounts.some(({ id }) => id === fromPost.accountId)
      ? threads.find(({ latest, messageIds }) =>
          latest.accountId === fromPost.accountId && messageIds.includes(fromPost.messageId),
        )?.key
      : undefined;
  const focused = restored ?? (
    focus ? threads.find(({ key, latest }) =>
      key === focus || `${latest.accountId}:${latest.internetMessageId}` === focus,
    )?.key : undefined
  );
  // Unfolded once when it arrives; the person may fold it again.
  const arrival = restored ? JSON.stringify([location.key, restored]) : focused;
  const [arrived, setArrived] = useState<string>();
  if (focused && arrival !== arrived) {
    setArrived(arrival);
    setSelected(focused);
  }
  useEffect(() => {
    const node = focused && document.getElementById(`mail-${focused}`);
    if (!node) return;
    node.scrollIntoView?.({ block: 'nearest' });
    flash([node]);
  }, [arrival, focused]);
  const selectedThread = threads.find((thread) => thread.key === selected);
  const selectedMessage = selectedThread?.latest;
  const account = setup.accounts.find(
    (a) => a.id === selectedMessage?.accountId,
  );
  const requestedAnchor = selected === restored ? fromPost?.messageId : undefined;
  const threadKey = [
    'mail',
    'conversation',
    cacheScope,
    selectedMessage?.id,
    selected,
    requestedAnchor,
  ] as const;
  type Page = { items: readonly MailMessage[]; nextCursor?: string };
  const conversation = useInfiniteQuery({
    queryKey: threadKey,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }): Promise<Page> => {
      if (!selectedMessage || !account) return { items: [] };
      const { accountId, conversationId, id } = selectedMessage;
      const readScope = async () => {
        signal.throwIfAborted();
        const latest = await mail.listIdentities(accountId);
        signal.throwIfAborted();
        return mailCorrespondentScope(account, latest);
      };
      const { own, stamp } = await readScope();
      const verifyScope = async () => {
        if ((await readScope()).stamp !== stamp)
          throw new Error('Mail correspondent scope changed');
      };
      const candidate = directMailPeer(selectedMessage, own);
      const peer = concerns(lookup, candidate) ? candidate : undefined;
      if (conversationId && peer) {
        const page = await mail.listConversationMessages(
          accountId,
          conversationId,
          {
            pageSize: 50,
            pageToken: pageParam,
          },
        );
        signal.throwIfAborted();
        const matches = (item: MailMessage) =>
          item.accountId === accountId &&
          item.conversationId === conversationId &&
          directMailPeer(item, own) === peer;
        const items = page.items.filter(matches);
        if (!pageParam && requestedAnchor && !items.some(({ id }) => id === requestedAnchor)) {
          const anchor = await mail.getMessage(accountId, requestedAnchor).catch((cause: unknown) => {
            if (cause instanceof ApiClientError && cause.status === 404) return;
            throw cause;
          });
          signal.throwIfAborted();
          if (anchor?.id === requestedAnchor && matches(anchor)) items.unshift(anchor);
        }
        await verifyScope();
        return { ...page, items };
      }
      const message = await mail.getMessage(accountId, id);
      signal.throwIfAborted();
      const matches =
        message?.accountId === accountId &&
        message.id === id &&
        isRecordMessage(lookup, message) &&
        sameMailParticipants(selectedMessage, message);
      await verifyScope();
      return { items: matches ? [message] : [] };
    },
    getNextPageParam: (last, _pages, _param, params) =>
      last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
    enabled: Boolean(setup.can && account && selectedMessage),
    refetchOnWindowFocus: 'always',
    retry: false,
    gcTime: 0,
  });
  const repliesRefreshing = conversation.isRefetching && !conversation.isFetchingNextPage;
  const messages =
    setup.can && !setup.loading && account &&
    !conversation.isError && !conversation.isPaused && !repliesRefreshing
      ? uniqueMessages(conversation.data?.pages.flatMap((page) => page.items) ?? [])
      : [];
  const returnAnchor = selected === restored && fromPost && messages.some(
    ({ accountId, id }) => accountId === fromPost.accountId && id === fromPost.messageId,
  ) ? fromPost.messageId : undefined;
  const conversationRoot = useRef<HTMLDivElement>(null);
  const revealedReturn = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!returnAnchor || !restored || conversation.isFetching || revealedReturn.current === arrival) return;
    const anchor = conversationRoot.current?.querySelector('article[data-anchor="true"]');
    if (!anchor) return;
    revealedReturn.current = arrival;
    // The view exposes an anchor but owns its expanded state. Use its own
    // control once, so the visitor can still collapse the message afterward.
    anchor.querySelector<HTMLButtonElement>(
      ':scope > button.mail-history-summary[aria-expanded="false"], :scope > header > button[aria-expanded="false"]',
    )?.click();
    const frame = requestAnimationFrame(() => {
      const target = conversationRoot.current?.querySelector('article[data-anchor="true"]');
      const link = target?.querySelector<HTMLAnchorElement>('[data-record-mail-post-link]');
      const row = document.getElementById(`mail-${restored}`)?.querySelector('button');
      // A person who already moved focus in the CRM keeps that focus.
      if (document.activeElement === document.body)
        (link ?? row)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [arrival, conversation.isFetching, restored, returnAnchor]);

  const listedIds = new Set(selectedThread?.messageIds);
  const drawerMessages = drawer?.inDrawer
    ? new Map(messages.map((item) => [item.id, item]))
    : undefined;
  function postLink(message: MailMessageSummary) {
    if (
      !mailbox || !originPath || !account || account.id !== message.accountId ||
      setup.loading || message.draft || message.scheduledSend ||
      conversation.isPaused || conversation.isFetching ||
      !listedIds.has(message.id) || !isRecordMessage(lookup, message)
    ) return null;
    const triggerClass = 'min-h-11 max-w-full whitespace-normal [article:has(>header>button[aria-expanded=false])_&]:hidden';
    // Navigating away from a drawer would discard its host's search and
    // selection. Bind this reader to the already verified conversation row.
    if (drawerMessages) {
      const current = drawerMessages.get(message.id);
      if (!current || current.accountId !== message.accountId) return null;
      return (
        <Dialog>
          <DialogTrigger render={<Button type='button' variant='ghost' className={triggerClass} />}>
            {text('mail.openInMailbox')}
          </DialogTrigger>
          <DialogContent className='h-[90dvh] grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-hidden p-3 sm:max-w-4xl sm:p-5'>
            <DialogTitle className='pe-10'>{text('mail.openInMailbox')}</DialogTitle>
            <div className='min-h-0 min-w-0 overflow-hidden rounded-xl border bg-card'>
              <RecordConversationView
                anchorId={current.id}
                labels={labels}
                messages={[current]}
                subject={current.subject}
                onLoadMore={() => undefined}
              />
            </div>
          </DialogContent>
        </Dialog>
      );
    }
    const context = directOrigin
      ? crmMailContext(location.search, location.hash)
      : { search: '', hash: '' };
    return (
      <Link
        className={buttonVariants({
          variant: 'ghost',
          className: triggerClass,
        })}
        to={mailbox}
        data-record-mail-post-link=''
        onClick={(event) => {
          if (
            event.defaultPrevented || event.button !== 0 || event.altKey ||
            event.ctrlKey || event.metaKey || event.shiftKey
          ) return;
          const departures = postDepartures.get(queryClient) ?? new Map<string, MessageKey>();
          postDepartures.set(queryClient, departures);
          departures.set(departureKey, {
            accountId: message.accountId,
            messageId: message.id,
          });
          if (departures.size > 16) {
            const oldest = departures.keys().next().value;
            if (oldest) departures.delete(oldest);
          }
        }}
        state={{ crmMailOrigin: {
          pathname: originPath,
          ...context,
          accountId: message.accountId,
          messageId: message.id,
        } }}
      >
        {text('mail.openInMailbox')}
      </Link>
    );
  }
  function changeMessages(change: (items:readonly MailMessage[])=>readonly MailMessage[]) {
    queryClient.setQueryData<InfiniteData<Page>>(threadKey,current=> current && ({
      ...current,pages:current.pages.map(page=>({...page,items:change(page.items)}))
    }));
  }
  // A change to one of the conversation's messages, as the Mail plugin's
  // workspace makes it: the message the API returns replaces the one shown
  // (a fetch right after can still read the mailbox as it was), and the
  // record's list, with its unread marks, is read again.
  const toaster = useToaster();
  const refreshList = (): Promise<void> =>
    queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === 'mail' && query.queryKey[1] !== 'conversation',
    });
  const failed = (cause: unknown): void => {
    toaster.show({
      type: 'error',
      title: mailErrorMessage(
        cause,
        // The CRM's own wording: the Mail plugin has no such key (the
        // default value showed in every language until 2.0.0-beta.13's
        // locale check found it).
        toText(text('mail.updateFailed')),
      ),
    });
  };
  const replaced = (updated: MailMessage): void => {
    changeMessages((items) =>
      items.flatMap((message) => {
        if (
          message.id !== updated.id ||
          message.accountId !== updated.accountId
        )
          return [message];
        return sameMailParticipants(message, updated) ? [updated] : [];
      }),
    );
    void refreshList();
  };
  // Deleting moves a message to the mailbox's trash, where its provider can
  // move messages; it is never deleted outright from here.
  const canMove = (message: MailMessage): boolean => {
    const account = setup.accounts.find((a) => a.id === message.accountId);
    const provider = setup.providers.find(
      (p) => p.name === account?.provider.name,
    );
    return Boolean(
      !message.scheduledSend && provider?.capabilities.moveMessage,
    );
  };
  const timeZone = toText(meta?.settings.timeZone ?? 'UTC');
  const count = target.addresses.length;
  const scopeLine = (): string => {
    if (scope?.kind === 'company' && scope.name) {
      const parts = [
        count ? toText(text('mail.scopeContacts', { count })) : '',
        target.domain
          ? toText(text('mail.scopeDomain', { domain: target.domain }))
          : '',
      ].filter(Boolean);
      return [
        toText(text('mail.scopeCompany', { name: scope.name })),
        parts.join(toText(text('mail.scopeAnd'))),
      ]
        .filter(Boolean)
        .join(' · ');
    }
    if (scope?.kind === 'opportunity')
      return toText(
        text(scope.fromCompany ? 'mail.scopeDealCompany' : 'mail.scopeDeal', {
          count,
        }),
      );
    return toText(text('mail.scope', { terms: terms.join(', ') }));
  };

  let body: ReactNode;
  if (!connected && !setup.loading)
    body = (
      <Empty icon={<AtSign />} title={toText(text('mail.noAccount'))}>
        {accountsDestination && (
          <Button
            size='sm'
            variant='outline'
            render={
              <Link
                to={accountsDestination}
                state={{
                  officeMailboxReturn: crmMailLocation.safeParse({
                    pathname: originPath,
                    ...(directOrigin
                      ? crmMailContext(location.search, location.hash)
                      : { search: '', hash: '' }),
                  }).data,
                }}
              />
            }
            nativeButton={false}
          >
            {toText(text('mail.connect'))}
          </Button>
        )}
      </Empty>
    );
  else if (terms.length === 0)
    body = <Empty icon={<Mail />} title={toText(text('mail.noAddress'))} />;
  else if (isLoading || setup.loading)
    body = (
      <p className='py-6 text-sm text-muted-foreground'>
        {toText(text('loading'))}
      </p>
    );
  else if (error)
    body = (
      <p className='py-6 text-sm text-destructive'>
        {mailErrorMessage(error, toText(text('mail.loadFailed')))}
      </p>
    );
  else if (threads.length === 0)
    body = <Empty icon={<Mail />} title={toText(text('mail.empty'))} />;
  else
    // A white card, as the Tasks tab's list is.
    body = (
      <ul className='divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-xs'>
        {threads.map(({ key, latest: message, unread }) => {
          const open = key === selected;
          return (
            <li key={key} id={`mail-${key}`}>
              <Button variant='ghost' data-office-action=''
                type='button'
                aria-expanded={open}
                className={`flex w-full min-w-0 items-start gap-2 border-l-2 px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 md:py-2 ${open ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-hover'}`}
                onClick={() => setSelected(open ? undefined : key)}
              >
                <span
                  aria-hidden
                  className={`mt-1.5 size-2 shrink-0 rounded-full ${unread ? 'bg-primary' : 'bg-transparent'}`}
                />
                <span className='min-w-0 flex-1'>
                  <span className='flex items-baseline gap-2'>
                    <span
                      className={`min-w-0 truncate text-sm ${unread ? 'font-semibold' : ''}`}
                      title={message.from?.address || addressLine(message, labels.unknownSender)}
                    >
                      {addressLine(message, labels.unknownSender)}
                      {message.from?.name && message.from.address && message.from.name !== message.from.address && (
                        <span className='ml-1.5 text-xs font-normal text-muted-foreground'>
                          {message.from.address}
                        </span>
                      )}
                    </span>
                    <span className='ml-auto shrink-0 text-xs text-muted-foreground'>
                      {localDate(
                        message.receivedAt ?? message.sentAt,
                        '',
                        timeZone,
                      )}
                    </span>
                  </span>
                  <span className='flex items-center gap-1.5 text-sm'>
                    <span className='min-w-0 break-words font-medium' title={message.subject || labels.noSubject}>
                      {message.subject || labels.noSubject}
                    </span>
                    {message.hasAttachments && (
                      <Paperclip
                        aria-hidden
                        className='size-3.5 shrink-0 text-muted-foreground'
                      />
                    )}
                  </span>
                  {(message.to?.length ?? 0) > 0 && (
                    <span
                      className='block truncate text-xs text-muted-foreground'
                      title={message.to.map((address) => address.address).join(', ')}
                    >
                      {t('workspace.to', { defaultValue: 'To' })}: {message.to.map((address) => address.name || address.address).join(', ')}
                    </span>
                  )}
                  {message.preview && (
                    <span className='block truncate text-xs text-muted-foreground'>
                      {message.preview}
                    </span>
                  )}
                </span>
              </Button>
              {/* The open conversation on a tinted tray that carries on
                  from its row, the plugin's white conversation set on it as
                  a card, so it reads apart from the rows around it. */}
              {open && (
                <div className='bg-muted px-2 pb-2'>
                  <div ref={conversationRoot} className='overflow-hidden rounded-md border border-border shadow-sm'>
                    {conversation.isError && (
                      <div className='flex flex-wrap items-center gap-2 p-2'>
                        <p role='alert'>{text('mail.loadFailed')}</p>
                        <Button
                          type='button'
                          variant='outline'
                          disabled={conversation.isFetching}
                          onClick={() => void conversation.refetch()}
                        >
                          {text('globalSearch.retry')}
                        </Button>
                      </div>
                    )}
                    <RecordConversationView
                      anchorId={returnAnchor}
                      badge={postLink}
                      labels={labels}
                      loading={
                        conversation.isLoading ||
                        conversation.isFetchingNextPage ||
                        repliesRefreshing
                      }
                      messages={messages}
                      nextCursor={conversation.hasNextPage ? conversation.data?.pages.at(-1)?.nextCursor : undefined}
                      onLoadMore={() => {
                        if (conversation.hasNextPage && !conversation.isFetching) void conversation.fetchNextPage();
                      }}
                      subject={message.subject}
                      actions={
                        available && account && account.provider.type !== 'office-gmail'
                          ? {
                              reply: (source) =>
                                reply(
                                  source,
                                  log,
                                  () => activeReplyScope.current === replyScope,
                                ),
                              delete: (source) =>
                                void mail
                                  .deleteMessage(
                                    source.accountId,
                                    source.id,
                                    false,
                                  )
                                  .then(() => {
                                    changeMessages(items=>items.filter(m=>m.id !== source.id));
                                    return refreshList();
                                  })
                                  .catch(failed),
                              canDelete: canMove,
                              toggleRead: (source) =>
                                void mail
                                  .updateMessage({
                                    accountId: source.accountId,
                                    messageId: source.id,
                                    read: !source.read,
                                  })
                                  .then(replaced)
                                  .catch(failed),
                              toggleStarred: (source) =>
                                void mail
                                  .updateMessage({
                                    accountId: source.accountId,
                                    messageId: source.id,
                                    starred: !source.starred,
                                  })
                                  .then(replaced)
                                  .catch(failed),
                            }
                          : undefined
                      }
                      actionLabels={{
                        archive: t('workspace.archive', {
                          defaultValue: 'Archive',
                        }),
                        delete: t('workspace.delete', {
                          defaultValue: 'Delete',
                        }),
                        download: t('workspace.download', {
                          defaultValue: 'Download',
                        }),
                        reply: t('workspace.reply', { defaultValue: 'Reply' }),
                        forward: t('workspace.forward', {
                          defaultValue: 'Forward',
                        }),
                        markRead: t('workspace.markRead', {
                          defaultValue: 'Mark as read',
                        }),
                        markUnread: t('workspace.markUnread', {
                          defaultValue: 'Mark as unread',
                        }),
                        star: t('workspace.star', { defaultValue: 'Star' }),
                        unstar: t('workspace.unstar', {
                          defaultValue: 'Remove star',
                        }),
                      }}
                    />
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );

  // After what the reader's own mailboxes hold, the conversations with the
  // record that only colleagues' mailboxes hold; when those are all there
  // is, without the empty state of the reader's own.
  if (setup.can && colleagues?.length) {
    if (threads.length === 0 && connected && terms.length > 0 && !error)
      body = null;
    body = (
      <>
        {body}
        <ColleaguesMail conversations={colleagues} timeZone={timeZone} />
      </>
    );
  }
  return (
    <div className='ai-office-record-mail space-y-3'>
      {connected && mailbox && terms.length > 0 && (
        <div className='flex flex-wrap gap-2'>
          {terms.map((term) => (
            <Link
              className='text-xs underline'
              key={term}
              to={{ ...mailbox, hash: '#participant=' + encodeURIComponent(term) }}
            >
              {t('workspace.mailboxNavigation', { defaultValue: 'Mail' })} · {term}
            </Link>
          ))}
        </div>
      )}
      {available && (
        <div className='flex items-center gap-2'>
          {/* Whose mail this is, only when the record has an address to
              name: the empty state below says when it has none. */}
          <p
            className='min-w-0 flex-1 truncate text-xs text-muted-foreground'
            title={terms.length > 0 ? terms.join(', ') : undefined}
          >
            {terms.length > 0 && scopeLine()}
          </p>
          <Button
            variant='contrast'
            onClick={() => compose({ to: target.addresses.join(', ') }, log)}
          >
            <PenLine />
            {toText(text('mail.write'))}
          </Button>
        </div>
      )}
      {body}
      {composer}
    </div>
  );
}

function Empty({
  icon,
  title,
  children,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <div className='flex flex-col items-center gap-3 py-10 text-center'>
      <span className='text-muted-foreground [&_svg]:size-5'>{icon}</span>
      <p className='text-sm text-muted-foreground'>{title}</p>
      {children}
    </div>
  );
}

// Those conversations, after the reader's own: a heading saying whose they
// are, and a row each laid out as the reader's own rows (who wrote last and
// when, the subject, then how many messages and whose mailbox), not opened.
function ColleaguesMail({
  conversations,
  timeZone,
}: {
  conversations: readonly ColleagueConversation[];
  timeZone: string;
}): ReactElement | null {
  const { text } = useCrmText();
  const toaster = useToaster();
  if (!conversations.length) return null;
  return (
    <section className='space-y-2'>
      {/* Worded and set as the line over the reader's own mail, but whole:
          it says why these rows do not open, which a phone's width would
          cut off. */}
      <p className='text-xs text-muted-foreground'>
        {text('mail.inColleagues', { count: conversations.length })}
      </p>
      <ul className='divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-xs'>
        {conversations.map((conversation) => (
          <li key={conversation.key}>
            {/* Its summary is all there is to read here, so a click says why
                rather than doing nothing. */}
            <Button variant='ghost' data-office-action=''
              type='button'
              className='flex w-full min-w-0 items-start gap-2 px-3 py-2.5 text-left transition-colors md:py-1.5 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset'
              onClick={() =>
                toaster.show({
                  type: 'info',
                  title: toText(
                    text('mail.colleagueOnly', { name: conversation.owner }),
                  ),
                })
              }
            >
              <span aria-hidden className='mt-1.5 size-2 shrink-0' />
              <span className='min-w-0 flex-1'>
                <span className='flex items-baseline gap-2'>
                  <span className='truncate text-sm'>
                    {conversation.lastFrom || conversation.owner}
                  </span>
                  <span className='ml-auto shrink-0 text-xs text-muted-foreground'>
                    {localDate(conversation.at, '', timeZone)}
                  </span>
                </span>
                <span className='block truncate text-sm'>
                  {conversation.subject || toText(text('feed.mail.noSubject'))}
                </span>
                <span className='block truncate text-xs text-muted-foreground'>
                  {toText(
                    conversation.count === 1
                      ? text('feed.mail.countOne')
                      : text('feed.mail.count', { count: conversation.count }),
                  )}
                  {' · '}
                  {text('mail.mailboxOf', { name: conversation.owner })}
                </span>
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
