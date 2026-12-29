import { createElement, useContext, useSyncExternalStore } from 'react';
import { ClientApplicationContext } from '@nocobase/app-client';
import { mailClientToken } from '../../node_modules/@nocobase/app-plugin-mail/client/runtime.js';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { Sheet, SheetContent, SheetTitle } from '#components/ui/sheet';
import { MailRecordAside } from '../../client/pages/crm-mail/mail-record-aside.js';

const nativeProvider = document.body.dataset.nativeMailProvider === 'true';
const own = 'me@example.test';
const other = 'buyer@example.test';
const peer = 'seller@example.test';
const companyId = '2424a6cd-3fb2-4092-a455-5cc21c4ed203';
const contactId = 'f7be31bb-1f54-4420-b6aa-16c0997f80bf';
const companyName = 'Synthetic Trading';
const contactName = 'Synthetic Correspondent';
const directory = {
  companies: { [companyId]: { name: companyName, website: '' } },
  contacts: {
    [contactId]: { name: contactName, companyId, email: peer },
  },
};
const ownAlias = 'billing@example.test';
const make = (id, from, to, subject, folder = 'INBOX') => ({
  id,
  providerMessageId: id,
  conversationId: 'mixed',
  accountId: 'box',
  folderIds: [folder],
  read: nativeProvider || id !== '6',
  draft: folder === 'DRAFT',
  from: { address: from },
  to: [{ address: to }],
  cc: [],
  bcc: [],
  subject,
  receivedAt: '2026-01-0' + id + 'T12:00:00Z',
  preview: 'Preview ' + subject,
  text: 'Full text ' + subject,
  labelIds: [],
  attachments: [],
  references: [],
  replyTo: [],
});
const incoming = make('6', peer, ownAlias, 'Selected');
const different = make('5', other, own, 'Other sender');
const outward = make('4', ownAlias, peer, 'Our reply', 'ProviderSentFolder');
const wrongRecipient = make('8', peer, other, 'Addressed to someone else');
const copied = {
  ...make('8', peer, ownAlias, 'Copied to someone else'),
  id: 'copied',
  cc: [{ address: other }],
};
const spoofedSent = {
  ...make('8', other, peer, 'Foreign sender in Sent', 'SENT'),
  id: 'spoofed',
};
const wrong = make('3', own, other, 'Private forward', 'SENT');
const previous = {
  ...make('2', peer, own, 'Earlier topic'),
  conversationId: 'second',
  hasAttachments: true,
  attachments: [
    {
      id: 'terms',
      fileName: 'terms.txt',
      contentType: 'text/plain',
      inline: false,
    },
  ],
};
const single = {
  ...make('1', 'one@example.test', own, 'Single'),
  conversationId: undefined,
};
const fail = { ...single, id: 'error', subject: 'Fail' };
const draft = {
  ...make('7', own, other, 'Draft', 'DRAFT'),
  to: [{ address: peer }, { address: other }],
};
const account = {
  id: 'box',
  userId: 'synthetic',
  address: own,
  status: 'active',
  scopes: [],
  provider: nativeProvider
    ? { type: 'imap', name: 'fixture-imap' }
    : { type: 'office-gmail', name: 'office-gmail' },
};
const secondAccount = {
  ...account,
  id: 'secondary',
  address: 'secondary@example.test',
};
const secondInbox = {
  ...make('6', peer, secondAccount.address, 'Secondary inbox'),
  accountId: secondAccount.id,
  conversationId: undefined,
};
const secondSessionAccount = { ...account, userId: 'different-user' };
const secondSessionInbox = {
  ...make('6', peer, own, 'Second session inbox'),
  conversationId: undefined,
};
const renewedInbox = {
  ...single,
  subject: 'Renewed session',
  text: 'Renewed session body',
};
const replyAccount = { ...account, id: 'reply-account', userId: 'reply-owner' };
const replyInbox = {
  ...make('6', peer, own, 'Reply attachment fixture'),
  accountId: replyAccount.id,
  read: true,
  conversationId: undefined,
  html: '<p>Quoted source <img src="cid:picture"></p>',
  attachments: [
    {
      id: 'reply-inline',
      messageId: '6',
      contentId: 'picture',
      inline: true,
      fileName: 'inline.png',
      contentType: 'image/png',
    },
    {
      id: 'reply-document',
      messageId: '6',
      inline: false,
      fileName: 'document.txt',
      contentType: 'text/plain',
    },
  ],
};
const attachmentCalls = [];
const uploadCalls = [];
let lastComposerRequest;
const older = {
  ...previous,
  id: 'older',
  subject: 'Older purchase',
  receivedAt: '2025-01-02T10:00:00Z',
};
let firstPageAttempt = true;
function mailboxes({ user, secondAccountVisible }) {
  if (user === secondSessionAccount.userId) return [secondSessionAccount];
  if (user === replyAccount.userId) return [replyAccount];
  if (user !== account.userId) return [];
  return secondAccountVisible ? [account, secondAccount] : [account];
}
const mail = {
  listAccounts: async () => {
    const snapshot = session;
    await wait('accounts:' + snapshot.user);
    return mailboxes(snapshot);
  },
  listProviders: async () =>
    session.user === replyAccount.userId
      ? [{ type: 'fixture', name: 'fixture', capabilities: { send: true } }]
      : [],
  listLabels: async () => [],
  listIdentities: async (accountId) => {
    if (accountId !== account.id || session.user !== account.userId) return [];
    if (session.aliasLookupFails)
      throw Error('Synthetic identity lookup failed.');
    return [
      {
        id: 'mail-alias',
        accountId,
        address: session.aliasRotated ? 'new-alias@example.test' : ownAlias,
        isPrimary: false,
        canSend: true,
      },
      {
        id: 'other-alias',
        accountId: secondAccount.id,
        address: other,
        isPrimary: false,
        canSend: true,
      },
    ];
  },
  listFolders: async () => [],
  listMessages: async ({ participant, accountId, folderId, pageToken, q }) => {
    const { user, renewed, historyProbe } = session;
    if (renewed) return { items: [renewedInbox], total: 1 };
    if (q === 'synthetic search') {
      if (pageToken === 'search-two') {
        await wait('search:page-two');
        return { items: [previous], total: 2 };
      }
      return { items: [incoming], total: 2, nextCursor: 'search-two' };
    }
    const folder = String(folderId).toLowerCase();
    if (user === secondSessionAccount.userId)
      return { items: [secondSessionInbox], total: 1 };
    if (user === replyAccount.userId) return { items: [replyInbox], total: 1 };
    if (accountId === secondAccount.id)
      return { items: [secondInbox], total: 1 };
    if (participant === peer && pageToken === 'more') {
      if (firstPageAttempt && !historyProbe) {
        firstPageAttempt = false;
        throw Error('temporary');
      }
      await wait('history:' + peer);
      return {
        items: [
          previous,
          older,
          {
            ...older,
            id: 'wrong-account',
            accountId: 'other',
            subject: 'Other mailbox',
          },
        ],
      };
    }
    if (participant)
      return {
        nextCursor: participant === peer ? 'more' : undefined,
        items: [
          previous,
          different,
          wrong,
          draft,
          wrongRecipient,
          copied,
          spoofedSent,
          selectedFor(participant),
        ],
      };
    const items = folder.includes('sent')
      ? [outward, wrong]
      : folder.includes('draft')
        ? [draft]
        : [incoming, different, single, fail];
    return { items, total: items.length };
  },
  getMessage: async (accountId, id) => {
    const { user, renewed } = session;
    await wait('detail:' + accountId + ':' + id);
    if (renewed && accountId === account.id && id === renewedInbox.id)
      return renewedInbox;
    if (user === secondSessionAccount.userId && id === secondSessionInbox.id)
      return secondSessionInbox;
    if (
      user === replyAccount.userId &&
      accountId === replyAccount.id &&
      id === replyInbox.id
    )
      return replyInbox;
    if (accountId === secondAccount.id && id === secondInbox.id)
      return secondInbox;
    if (id === 'error') throw Error('unavailable');
    return [
      single,
      older,
      previous,
      wrong,
      outward,
      different,
      incoming,
      draft,
    ].find((m) => m.id === id);
  },
  listConversationMessages: async (accountId, id) => {
    await wait('thread:' + accountId + ':' + id);
    return {
      items:
        id === 'mixed'
          ? [
              wrong,
              outward,
              different,
              incoming,
              wrongRecipient,
              copied,
              spoofedSent,
            ]
          : [previous],
    };
  },
  downloadAttachment: async (...ids) => {
    attachmentCalls.push(ids);
    await wait('attachment:' + ids[2]);
    return new Response('synthetic attachment').body;
  },
  uploadAttachment: async (file) => {
    uploadCalls.push(file.name);
    throw Error('Unexpected attachment upload after a session change');
  },
  updateMessage: async () => {
    throw Error('unexpected write');
  },
};
function selectedFor(person) {
  return person === peer ? incoming : different;
}
export const t = (key, opts) =>
  String(opts?.defaultValue ?? key).replace(
    /{{(\w+)}}/g,
    (_, name) => opts?.[name] ?? '',
  );
const translation = { i18n: { language: 'en' }, t };
export const useTranslation = () => translation;
export { resolveMailTemplateVariables } from '../../node_modules/@nocobase/app-plugin-mail/client/extensions.js';
export function useMailClient() {
  return useContext(ClientApplicationContext).services.resolve(mailClientToken);
}
const empty = { list: () => [] };
const extensions = {
  slots: {
    workspaceActions: empty,
    messageAside: {
      list: () =>
        nativeProvider
          ? [{ name: 'crm.record-links', component: MailRecordAside }]
          : [],
    },
  },
};
export const useMailExtensions = () => extensions;
export const useMailInvalidations = () => {};
export const useRealtimeRefresh = () => ({ retry: () => {} });
export const PageHeader = ({ actions }) => actions;
export const MailReview = () => null;
export const MailInventory = () => null;
export const MailTransfer = () => null;
export function MailWorkspaceComposer({ request, onClose }) {
  lastComposerRequest = request;
  return createElement(
    'button',
    { type: 'button', onClick: onClose },
    'Close fixture composer',
  );
}

const listeners = new Set();
let session = {
  user: 'synthetic',
  permission: 'allowed',
  crmOriginalAvailable: true,
  secondAccountVisible: document.body.dataset.mailRecordNavigation === 'true',
  recordNavigation: document.body.dataset.mailRecordNavigation === 'true',
};
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const useSession = () => useSyncExternalStore(subscribe, () => session);
const auth = {
  useSession: {
    subscribe,
    get: () => ({
      data: session.user
        ? {
            user: { id: session.user },
            session: {
              id:
                'login:' +
                session.user +
                ':' +
                (session.renewed ? 'two' : 'one'),
            },
          }
        : null,
    }),
  },
};
export const mailReadingApp = {
  services: {
    has(token) {
      return token === authenticationClientToken || token === mailClientToken;
    },
    resolve(token) {
      if (token === authenticationClientToken) return auth;
      if (token === mailClientToken) return mail;
      throw new Error('Unexpected browser fixture service');
    },
    resolveIfCreated(token) {
      return this.has(token) ? this.resolve(token) : undefined;
    },
  },
};
const pending = new Map();
const wait = (key) => {
  const request = pending.get(key);
  if (!request) return undefined;
  request.started = true;
  return request.response;
};
window.mailFixture = {
  setSession: (update) => {
    session = { ...session, ...update };
    for (const listener of listeners) listener();
  },
  hold: (key) => {
    const { promise: response, resolve } = Promise.withResolvers();
    pending.set(key, { response, resolve, started: false });
  },
  started: (key) => pending.get(key)?.started ?? false,
  attachmentCalls: () => attachmentCalls,
  uploadCalls: () => uploadCalls,
  lastComposerRequest: () => lastComposerRequest,
  release: (key) => {
    pending.get(key)?.resolve();
    pending.delete(key);
  },
};

export const useLiveSessionUserId = () => useSession().user;
export const useCan = () => {
  const { permission } = useSession();
  return { can: permission === 'allowed', isPending: permission === 'pending' };
};
export const useDirectory = () => ({
  accessScope: useSession().recordNavigation ? 'fixture' : undefined,
  data: useSession().recordNavigation ? directory : undefined,
});
const taskId = 'f1d27f61-49af-47f1-b11a-6fdac80dfbb2';
export function RecordDrawer({ target, close, initialTab, open, back }) {
  const record =
    target === 'companies/' + companyId
      ? companyName
      : target === 'tasks/' + taskId
        ? 'Synthetic follow-up'
        : target === 'contacts/' + contactId
          ? contactName
          : undefined;
  return createElement(
    Sheet,
    { open: Boolean(record), onOpenChange: (open) => !open && close() },
    createElement(
      SheetContent,
      { showCloseButton: false, 'data-fixture-record-tab': initialTab },
      createElement(SheetTitle, null, record),
      back &&
        createElement(
          'button',
          { type: 'button', onClick: back.onClick },
          back.label,
        ),
      initialTab === 'tasks' &&
        createElement(
          'button',
          { type: 'button', onClick: () => open('tasks', taskId) },
          'Open follow-up',
        ),
      target === 'tasks/' + taskId &&
        createElement(
          'button',
          {
            type: 'button',
            onClick: () => open('companies', companyId, 'mail'),
          },
          'Read company mail',
        ),
      createElement('button', { type: 'button', onClick: close }, 'Close CRM'),
    ),
  );
}
export const CompanyName = ({ name }) => name;
export const MailCompanyStyles = () => null;
export const AcquisitionChronology = () => null;
export const useNativeWorkspaceToolbar = () => {};
export const useCrmText = () => ({ language: 'en', text: t });
export const useMailSetup = () => {
  const snapshot = useSession();
  return {
    can: snapshot.permission === 'allowed',
    loading: snapshot.permission === 'pending',
    accounts: mailboxes(snapshot),
    readScope: snapshot.user,
  };
};
export const useRecordMailLabels = () => ({
  attachmentCount: (count) => count + ' attachments',
  loadMore: 'Load earlier',
  noSubject: 'No subject',
  selectMessage: 'Select a message',
  unknownSender: 'Unknown sender',
  close: 'Close',
});
export const useMetadata = () => ({});
export const useEvidenceQuery = () => ({});
export const toText = String;
export const useNavigationGuard = () => {};
export const NamespaceScope = ({ children }) => children;
export const RouteChildPageHost = NamespaceScope;
export const RouteChildPageHostBoundary = NamespaceScope;
export const RouteOverlayHost = NamespaceScope;
export const RouteOverlayHostBoundary = NamespaceScope;
export const useCrmApi = () => async (path) => {
  if (path === 'companies?ids=' + companyId + '&pageSize=1')
    return { data: session.crmOriginalAvailable ? [{ id: companyId }] : [] };
  if (path === 'contacts?ids=' + contactId + '&pageSize=1')
    return {
      data: [{ id: contactId, email: session.crmContactAddress ?? peer }],
    };
  throw Error('Unexpected request in mail fixture');
};
if (document.body.dataset.holdCrmOriginal === 'true')
  window.mailFixture.hold('detail:box:2');

export const MailAccountsPage = () =>
  createElement('h1', null, 'Fixture account management');
