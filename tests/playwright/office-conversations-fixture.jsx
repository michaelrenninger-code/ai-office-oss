import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { ChatProvider } from '@nocobase/app-plugin-agents/client/chat';
import { FieldLabelProvider } from '../../client/components/crm/field-label-provider.tsx';
import Agents from '../../client/pages/crm-agent-chat/index.tsx';
import Messages from '../../client/pages/crm-whatsapp/index.tsx';
import Thread from '../../client/pages/crm-whatsapp/conversation.tsx';
import Tab from '../../client/pages/crm-record-tab.tsx';
import en from '../../client/locales/en-US.ts';
import { Shell } from './office-test-shell.jsx';

const user = {
  id: 'reader',
  name: 'Sample reader',
  roles: [],
  disabled: false,
};
const session = () => ({ data: { user, session: { id: 'local' } } });
const routes = [
  ['agent-chat', Agents, Tab],
  ['whatsapp', Messages, Thread],
].map(([path, page, detail]) => {
  const name = 'crm-' + path;
  return {
    path: '/' + path,
    name,
    id: name,
    packageName: 'crm',
    source: 'application',
    auth: 'required',
    authz: { resource: { type: 'page', id: name }, action: 'access' },
    componentLoader: async () => ({ default: page }),
    children: [
      {
        name: name + '-conversation',
        path: '/' + path + '/:conversationId',
        id: name + '-conversation',
        packageName: 'crm',
        source: 'application',
        authz: 'skip',
        componentLoader: async () => ({ default: detail }),
      },
    ],
  };
});
const at = '2026-01-03T08:00:00Z';
const customer = {
  id: 'w1',
  name: 'Synthetic visitor',
  phone: null,
  username: 'sample',
  profileName: 'Synthetic visitor',
  state: 'unlinked',
  leadId: null,
  contactId: null,
  matchedBy: null,
};
const inbound = {
  id: 'm1',
  conversationId: 'c1',
  direction: 'in',
  origin: 'customer',
  type: 'text',
  text: 'Local visitor note',
  caption: null,
  media: null,
  replyTo: null,
  status: null,
  errorCode: null,
  sentById: null,
  occurredAt: at,
};
// The preview is intentionally distinct so a list row cannot pass a detail assertion.
const preview = { ...inbound, id: 'm2', text: 'Latest preview' };
const chat = {
  id: 'c1',
  title: 'Synthetic consultation',
  titleSource: 'agent',
  category: 'chat',
  source: 'crm',
  mode: 'online',
  agent: {
    id: 'sample',
    name: 'Sample agent',
    avatar: null,
    nameText: null,
    archived: true,
  },
  fallbackFrom: null,
  model: null,
  read: true,
  lastMessageAt: at,
  archivedAt: null,
  createdAt: at,
  updatedAt: at,
  run: null,
  execution: { status: 'idle' },
};
const empty = location.search.includes('empty');
const responses = {
  'workspace/accessRevision': { data: 'test' },
  'workspace/fieldLabels': { data: {} },
  workspace: {
    data: {
      userId: user.id,
      users: [user],
      settings: { timeZone: 'UTC' },
      permissions: { leads: {} },
      assistant: false,
      chat: false,
      settingsAccess: true,
      whatsapp: { configured: true },
    },
  },
  'agents/models': { data: [] },
  'agents/conversations/c1/config': {
    data: {
      selectedModel: null,
      scope: [],
      tool: [],
      toolVersions: {},
      systemPrompt: '',
    },
  },
  'agents/chatAgents': { data: [], meta: { chatAgentsAvailable: false } },
  'agents/conversations/c1': { data: chat },
  'agents/conversations/c1/messages': {
    data: [
      {
        id: 'm1',
        role: 'assistant',
        metadata: { conversationId: 'c1', createdAt: at, revision: 1, seq: 1 },
        parts: [{ type: 'text', text: 'Local agent note', state: 'done' }],
      },
    ],
    meta: { lastSeq: 1, nextPageToken: null },
  },
  plans: { data: [], meta: { total: 0 } },
  'whatsapp/numbers': { data: [] },
  'whatsapp/conversations': {
    data: empty
      ? []
      : [
          {
            ...customer,
            id: 'c1',
            waContactId: 'w1',
            lastMessageAt: at,
            lastDirection: 'in',
            unreadCount: 0,
            last: preview,
          },
        ],
    meta: { total: empty ? 0 : 1 },
  },
  'whatsapp/conversations/c1': {
    data: {
      id: 'c1',
      lastInboundAt: at,
      unreadCount: 0,
      contact: customer,
      record: null,
      messages: [inbound, preview],
      more: false,
    },
  },
};
window.calls = [];
let allowed = true;
await renderWithApp(
  <AuthenticationProvider>
    <FieldLabelProvider>
      <ChatProvider available={false}>
        <Shell routes={routes} />
      </ChatProvider>
    </FieldLabelProvider>
  </AuthenticationProvider>,
  {
    namespace: 'crm',
    application: { namespace: 'crm', resources: en },
    fetch: answerApi(({ method, path, query }) => {
      window.calls.push(method + ' ' + path);
      if (method === 'GET') {
        if (
          location.search.includes('failure') &&
          ['whatsapp/conversations', 'agents/conversations'].includes(path) &&
          !window.recover
        )
          return Response.json(
            { error: { message: 'Local read failure' } },
            { status: 503 },
          );
        if (path === 'authorization/permissions')
          return {
            data: {
              unrestricted: false,
              permissions: allowed
                ? routes.map((r) => ({
                    resource: r.authz.resource,
                    actions: ['access'],
                  }))
                : [],
            },
          };
        if (path === 'agents/conversations')
          return {
            data: empty || query?.archived === 'true' ? [] : [chat],
            meta: { nextPageToken: null },
          };
        if (Object.hasOwn(responses, path)) return responses[path];
      }
      window.calls.push('Unexpected ' + method + ' ' + path);
      throw Error(method + ' ' + path);
    }),
    services(app) {
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      });
      app.container.singleton(authorizationClientToken, (r) => {
        const client = new AuthorizationClient(r.resolve(apiClientToken));
        let revision = 1;
        window.grant = (value, manage = false) => {
          allowed = value;
          responses.workspace.data.settingsAccess = manage;
          responses['workspace/accessRevision'].data = 'test-' + ++revision;
          client.invalidate();
        };
        return client;
      });
    },
  },
);
