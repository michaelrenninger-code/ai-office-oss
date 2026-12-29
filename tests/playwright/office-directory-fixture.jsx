import { FieldLabelProvider } from '../../client/components/crm/field-label-provider.tsx';
import { mailClientToken } from '@nocobase/app-plugin-mail/client';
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
import { Route, Routes } from 'react-router';
import Legacy from '../../client/pages/crm-legacy-redirect.tsx';
import Detail from '../../client/pages/crm-detail.tsx';
import { Shell } from './office-test-shell.jsx';
import { ChatProvider } from '@nocobase/app-plugin-agents/client/chat';
import { OfficeBStartCatalog } from '../../client/pages/settings/office-b-start.tsx';
import { OfficeControl } from '../../client/pages/settings/office-control.tsx';
import Reports from '../../client/pages/crm-reports.tsx';
import Profiles from '../../client/pages/profile-preview/index.tsx';
import List from '../../client/pages/crm-list.tsx';
import {
  currencies,
  employeeRanges,
  definitions,
  defaultSettings,
  probabilities,
} from '../../server/providers/crm/schema.ts';
import en from '../../client/locales/en-US.ts';
const actor = {
  id:
    window.reportShell && location.search.includes('otherUser')
      ? 'observer'
      : 'rep',
  name: 'Sample reader',
  roles: [],
  disabled: false,
  canApprove: false,
};
const session = () => ({ data: { user: actor, session: { id: 'synthetic' } } });
const common = {
  createdAt: '2026-01-01T10:00:00Z',
  updatedAt: '2026-01-02T10:00:00Z',
  ownerId: actor.id,
  createdById: actor.id,
};
const company = {
  ...common,
  id: 'firm',
  status: 'customer',
  name: 'Test Workshop',
  country: 'DE',
};
const contact = {
  ...common,
  id: 'person',
  companyId: company.id,
  name: 'Test Buyer',
  country: 'AT',
};
const directory = {
  companies: {
    firm: {
      ...company,
      contacts: ['person'],
      website: '',
      location: 'Exampletown',
      description: 'Sample machinery',
      products: 'Samples',
      decision: '',
      segment: '',
      sourceKey: 'test',
    },
  },
  contacts: {
    person: {
      ...contact,
      primary: true,
      job: 'Purchasing',
      phone: '',
      email: '',
      historical: false,
      original: '',
      candidate: '',
      proof: '',
      status: '',
      personStatus: '',
      responsibility: '',
      sourceKey: 'test',
    },
  },
};
const read = { read: { fields: '*', all: true } };
const metadata = {
  userId: actor.id,
  users: [actor],
  definitions,
  probabilities,
  settings: defaultSettings,
  demometalDirectory: true,
  permissions: {
    companies: read,
    contacts: read,
    opportunities: {},
    approvals: {},
    tasks: {},
    leads: {},
  },
  assistant: false,
  chat: false,
  export: false,
  assign: false,
  approve: false,
  settingsAccess: false,
};
const titles = {
  titles: { firm: company.name, person: contact.name },
  names: { rep: actor.name },
};
const list = (record) => ({
  data: [record],
  meta: { ...titles, total: 1, page: 1, pageSize: 20 },
});
const detail = (record) => ({
  data: {
    ...titles,
    record,
    permissions: { edit: false, delete: false, approve: false },
    history: [],
    historyTotal: 0,
    related: { contacts: record === company ? [contact] : [] },
    relatedTotals: {},
  },
});
const responses = {
  'workspace/fieldLabels': { data: {} },
  'companies/firm/signals': {
    data: {
      available: false,
      watched: false,
      inDailyCheck: false,
      checkedAt: null,
      canEdit: false,
      total: 0,
      open: 0,
      fresh: 0,
      page: 1,
      pageSize: 3,
      signals: [],
    },
  },
  'companies/firm/comments/attachments': { data: [] },
  'contacts/person/comments/attachments': { data: [] },
  'authorization/permissions': {
    data: { unrestricted: false, permissions: [] },
  },
  'workspace/accessRevision': { data: 'sample-version' },
  workspace: { data: metadata },
  'workspace/next/directory': { data: directory },
  companies: list(company),
  contacts: list(contact),
  'companies/firm': detail(company),
  'contacts/person': detail(contact),
};
const extra = {
  leads: {
    ...common,
    id: 'lead',
    name: 'Sample lead',
    company: company.name,
    status: 'new',
  },
  opportunities: {
    ...common,
    id: 'deal',
    name: 'Sample deal',
    companyId: 'firm',
    stage: 'proposal',
    currency: 'USD',
    amount: 120,
  },
  tasks: {
    ...common,
    id: 'task',
    name: 'Sample task',
    status: 'open',
    companyId: 'firm',
    dueAt: '2026-02-10T12:00:00Z',
  },
  approvals: {
    ...common,
    id: 'review',
    name: 'Sample approval',
    status: 'pending',
    opportunityId: 'deal',
    approverId: 'other',
    topic: 'discount',
    submittedAt: common.createdAt,
  },
};
if (
  window.reportShell ||
  Object.keys(extra).some((entity) =>
    location.pathname.split('/').includes(entity),
  )
) {
  metadata.demometalDirectory = false;
  Object.assign(responses, {
    'leads/lead/evaluations/latest': { data: null },
    'leads/lead/duplicates': { data: [] },
    'opportunities/deal/evaluations/latest': { data: null },
    'tasks/task/preparations/latest': { data: null },
    'approvals/review/reviews/latest': { data: null },
    'workspace/next': { data: { rows: [], more: false } },
  });
  titles.titles.deal = extra.opportunities.name;
  for (const [entity, record] of Object.entries(extra)) {
    metadata.permissions[entity] = read;
    responses[entity] = list(record);
    const key = entity + '/' + record.id;
    responses[key] = detail(record);
    responses[key + '/comments/attachments'] = { data: [] };
  }
}
const routes = [
  ['companies', 'crm-companies', 'Sample companies', List],
  ['companies/:id/:tab?', 'crm-company-detail', null, Detail],
  ['jobs', 'sample-jobs', null, OfficeBStartCatalog],
  ...['leads', 'tasks', 'approvals'].map((entity) => [
    entity,
    'crm-' + entity,
    null,
    List,
  ]),
  ['reports', 'crm-reports', 'Sample reports', Reports],
  ['arbeitsprofile', 'profile-preview', null, Profiles],
  ['opportunities', 'crm-opportunities', 'Sample deals', List],
  ['ablaeufe', 'office-flows', 'Design', () => null],
  [
    'settings',
    'settingsHome',
    null,
    window.returnShell ? OfficeControl : () => null,
  ],
  ...(window.returnShell
    ? [
        ['inbox', 'inbox', null, OfficeBStartCatalog],
        ['crm/*', 'legacy', null, Legacy],
      ]
    : []),
  ['settings/schedules', 'schedules', 'Schedules', () => null],
  ['settings/crm', 'crm-settings', 'CRM settings', () => null],
].map(([path, name, title, component]) => ({
  ...(path.startsWith('settings') && { surface: 'systemSettings' }),
  path: '/' + path,
  name,
  id: name,
  auth: 'required',
  packageName: 'crm',
  source: 'application',
  authz:
    name === 'inbox'
      ? 'skip'
      : {
          resource: {
            type: 'page',
            id: name === 'crm-company-detail' ? 'crm-companies' : name,
          },
          action: 'access',
        },
  ...(title && { navigation: { title } }),
  componentLoader: async () => ({ default: component }),
}));
let revision = 1;
const workProfile = (id, name, personalOnly = false) => ({
  id,
  name,
  scope: id,
  revision: 1,
  ...(personalOnly && { personalOnly: true }),
  icon: 'private',
  color: 'sand',
  draft: false,
  labels: [],
  domains: [],
  accounts: [],
  contacts: [],
  companies: [],
  excluded: [],
});
let workProfiles = ['north', 'south'].map((id) =>
  workProfile(id, id === 'north' ? 'North sample' : 'South sample'),
);
if (window.reportShell) {
  metadata.demometalDirectory = true;
  window.grants = (
    allowReport = true,
    allowCountry = true,
    allowJobs = true,
  ) => {
    revision++;
    metadata.settingsAccess = allowJobs;
    responses['workspace/accessRevision'].data = 'local-' + revision;
    metadata.permissions.companies = allowCountry
      ? read
      : { read: { fields: ['name', 'status', 'ownerId'], all: true } };
    responses['authorization/permissions'].data.permissions = routes
      .filter(
        (r) =>
          r.authz !== 'skip' &&
          (allowReport || r.name !== 'crm-reports') &&
          (allowJobs || r.name !== 'sample-jobs'),
      )
      .map((r) => ({ resource: r.authz.resource, actions: ['access'] }));
    responses['authorization/permissions'].data.permissions.push({
      resource: { type: 'crm', id: 'settings' },
      actions: ['manage'],
    });
    window.refresh?.();
  };
  window.grants();
  Object.assign(responses, {
    'systemSettings/officeDirectory': {
      data: [
        { profileId: 'north', name: 'North sample', bound: true },
        { profileId: 'south', name: 'South sample', bound: true },
      ],
    },
    'geography/subdivisions': { data: [] },
    'agents/chatAgents': { data: [], meta: { chatAgentsAvailable: false } },
    'systemSettings/officeFlows': {
      data: ['north', 'south'].map((profileId) => ({
        flowId: 'job-' + profileId,
        revision: 1,
        sequence: 1,
        active: true,
        definition: {
          name: 'Review ' + profileId,
          profileId,
          profileName: 'Profile ' + profileId,
          instructions: 'Synthetic only',
          kind: 'automation',
          start: 'manual',
          goals: ['O1'],
        },
      })),
    },
    'opportunities/statistics': {
      data: { members: { open: ['deal'], wonThisMonth: ['deal'] } },
    },
    'leads/statistics': {
      data: {
        members: { newThisMonth: ['lead'], convertedThisMonth: ['lead'] },
      },
    },
    'companies/statistics': {
      data: { members: { customers: ['firm'], churnedThisMonth: ['firm'] } },
    },
    'approvals/statistics': {
      data: {
        members: {
          approvedThisMonth: ['review'],
          rejectedThisMonth: ['review'],
        },
      },
    },
    'tasks/statistics': { data: { members: { completedThisMonth: ['task'] } } },
    dashboard: { data: {} },
  });
}
if (window.returnShell) {
  // Emulate the permissions returned on a new document after the user loses a profile.
  const profiles = ['private', 'demometal'].map((id, index) => ({
    ...workProfile(id, index ? 'DEMOMETAL sample' : 'Private sample', !index),
    private: !index,
    kind: index ? 0 : 1,
    subtitle: 'Scope ' + id,
  }));
  window.changeScope = (id) => {
    sessionStorage.setItem('test-grant', id);
    const visible = profiles.filter((p) => id === 'both' || p.id === id);
    workProfiles = visible;
    responses['systemSettings/officeDirectory'].data = visible.map((p) => ({
      ...p,
      profileId: p.id,
      bound: true,
    }));
    responses['systemSettings/officeFlows'].data = visible.map((p) => ({
      flowId: p.id,
      revision: 1,
      sequence: 1,
      active: true,
      definition: {
        name: (id === 'both' ? 'Check ' : 'Current check ') + p.id,
        profileId: p.id,
        profileName: p.name,
        instructions: 'Read ' + p.id,
        kind: 'automation',
        start: 'manual',
        goals: ['O1'],
      },
    }));
    responses['workspace/profileDesk'] = {
      data: {
        profiles: visible,
        companies: [],
        contacts: [],
        accounts: [],
        scopes: visible,
      },
    };
    window.grants(true, id !== 'private');
    return revision;
  };
  window.changeScope(sessionStorage.getItem('test-grant') || 'both');
}
window.calls = [];
await renderWithApp(
  <AuthenticationProvider>
    <FieldLabelProvider>
      {window.reportShell ? (
        <ChatProvider available={false}>
          <Shell routes={routes} profileNavigation />
        </ChatProvider>
      ) : (
        <Routes>
          <Route path='/crm/*' element={<Legacy />} />
          {Object.keys(extra).map((entity) => (
            <Route key={entity} path={'/' + entity} element={<List />} />
          ))}
          {Object.keys(extra).map((entity) => (
            <Route
              key={entity + '-detail'}
              path={'/' + entity + '/:id/:tab?'}
              element={<Detail />}
            />
          ))}
          <Route path='/companies' element={<List />} />
          <Route path='/contacts' element={<List />} />
          <Route path='/companies/:id/:tab?' element={<Detail />} />
          <Route path='/contacts/:id/:tab?' element={<Detail />} />
        </Routes>
      )}
    </FieldLabelProvider>
  </AuthenticationProvider>,
  {
    namespace: 'crm',
    application: {
      namespace: 'crm',
      resources: {
        ...en,
        'Sample companies': 'Sample companies',
        'Sample reports': 'Sample reports',
        'Sample deals': 'Sample deals',
        Design: 'Design',
        crm: {
          ...en.crm,
          options: {
            ...en.crm.options,
            ...Object.fromEntries(
              [...employeeRanges, ...currencies].map((v) => [v, v]),
            ),
          },
        },
      },
    },
    fetch: answerApi(({ method, path, query, json }) => {
      if (
        window.reportShell &&
        path === 'workspace/profileDesk' &&
        method === 'POST'
      ) {
        const ok = ['catalog', 'workProfiles', 'profileModules'].includes(
          json?.action,
        );
        window.calls.push({ method, path, ok, action: json?.action, revision });
        if (!ok) throw Error('Only read-only profile commands are allowed');
        if (json.action === 'workProfiles') {
          const selection = json.select;
          return {
            data: workProfiles
              .filter(
                (p) =>
                  !selection ||
                  (p.id === selection.id && p.revision === selection.revision),
              )
              .map(({ id, name, revision, personalOnly }) => ({
                id,
                name,
                revision,
                personalOnly,
              })),
          };
        }
        if (json.action === 'profileModules') {
          if (
            !workProfiles.some(
              ({ id, revision }) =>
                id === json.profileId && revision === json.profileRevision,
            )
          )
            return new Response(null, { status: 403 });
          return { data: { rows: [], total: 0 } };
        }
        if (responses[path]) return responses[path];
        return {
          data: {
            profiles: workProfiles,
            companies: [],
            contacts: [],
            scopes: [],
            accounts: [],
          },
        };
      }
      if (
        method === 'GET' &&
        path === 'workspace/next' &&
        query?.field === 'contactId' &&
        query.value === 'person'
      ) {
        window.calls.push({ method, path, ok: true });
        const values = Array(31).fill('');
        values[8] = 'sample@example.test';
        return {
          data: {
            rows:
              query.profile === '1'
                ? [{ id: 'sample', work: { changes: {} }, values }]
                : [],
            more: false,
          },
        };
      }
      if (
        window.reportShell &&
        method === 'GET' &&
        path === 'systemSettings/officeProfile/nativeLinks' &&
        query?.entity === 'companies' &&
        query.id === 'firm'
      ) {
        window.calls.push({ method, path, ok: true, query, revision });
        return { data: { rows: [] } };
      }
      const forbiddenFilter =
        window.reportShell &&
        path === 'companies' &&
        metadata.permissions.companies !== read &&
        Boolean(query?.country);
      const ok =
        method === 'GET' && !forbiddenFilter && Object.hasOwn(responses, path);
      window.calls.push({ method, path, ok, query, revision });
      if (!ok) throw Error(method + ' ' + path);
      if (window.reportShell && path === 'dashboard')
        return {
          data: {
            business: { newLeads: query.scope === 'mine' ? 3 : 7 },
            sellers: [
              { id: 'one', name: 'Sample seller ' + revision, uncontacted: 1 },
            ],
            sources: [{ source: 'customerReferral', leads: 2 }],
          },
        };
      if (window.paged && (path === 'companies' || path === 'contacts')) {
        const record = path === 'companies' ? company : contact;
        const page = Number(query?.page ?? 1);
        const pageSize = Number(query?.pageSize ?? 20);
        const records = [
          ...Array.from({ length: 20 }, (_, i) => ({
            ...record,
            id: 'local-' + i,
            name: 'Local row ' + (i + 1),
          })),
          record,
        ].filter((row) => row.name.includes(query?.q ?? ''));
        return {
          data: records.slice((page - 1) * pageSize, page * pageSize),
          meta: { ...titles, page, pageSize, total: records.length },
        };
      }
      if (Object.hasOwn(extra, path)) {
        const record = extra[path],
          status = record.stage ?? record.status;
        if (
          (query?.status && query.status !== status) ||
          query?.excludeStatus === status
        )
          return {
            data: [],
            meta: { ...titles, total: 0, page: 1, pageSize: 20 },
          };
      }
      return responses[path];
    }),
    services: (app) => {
      app.container.instance(mailClientToken, Object.freeze({}));
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      });
      app.container.singleton(authorizationClientToken, (r) => {
        const client = new AuthorizationClient(r.resolve(apiClientToken));
        if (window.reportShell) window.refresh = () => client.invalidate();
        return client;
      });
    },
  },
);
