import '../../client/styles.css';
import '../../client/pages/settings/office-reference.css';
import '../../client/pages/settings/flow-workspace.css';
import '../../client/pages/settings/office-areas.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { OfficeFlows } from '../../client/pages/settings/office-flows.js';
import de from '../../client/locales/de-DE.ts';
import en from '../../client/locales/en-US.ts';
const session = () => ({
  data: { user: { id: 'local' }, session: { id: 'local' } },
});
const responses = {
  'workspace/accessRevision': 'test',
  'systemSettings/officeFlows': [],
  'systemSettings/officeTables': [],
  'users/me/preferences': {},
  'systemSettings/officeProfile': {
    profileId: 'north',
    model: { tables: [] },
    revision: 1,
  },
};
const german = new URLSearchParams(location.search).has('de');
const workspace = new URLSearchParams(location.search).has('workspace');
window.calls = [];
window.returns = [];
const simulation = new URLSearchParams(location.search).get('simulation');
let review;
const unused = () => {
  throw Error('unexpected navigation');
};
await renderWithApp(
  <AuthenticationProvider>
    <div
      className='office-surface pointer'
      data-section='0'
      data-workspace={workspace || undefined}
    >
      <OfficeFlows
        workspace={workspace}
        subject={new URLSearchParams(location.search).get('subject')}
        returnToSubject={(path) => window.returns.push(path)}
        profileId='north'
        profileName='Northern office'
        profile={<span>Northern office</span>}
        tools={<></>}
        brand={<></>}
        modules={<></>}
        close={unused}
        openHistory={unused}
      />
    </div>
  </AuthenticationProvider>,
  {
    route: location.pathname,
    namespace: 'crm',
    locale: german ? 'de-DE' : 'en-US',
    application: { namespace: 'crm', resources: german ? de : en },
    fetch: answerApi(async ({ method, path, json }) => {
      const proposal = 'systemSettings/officeFlows/proposal';
      if (
        simulation &&
        method === 'POST' &&
        (path === proposal + '/develop' || path === proposal)
      ) {
        const reply = (data) => {
          window.calls.push({ method, path, ok: true });
          return { data };
        };
        if (path === proposal) {
          if (!review || json.changes?.name !== review.definition.name)
            throw Error('Unexpected review');
          return reply({
            ...review,
            proof: simulation === 'stale' ? 'b'.repeat(64) : review.proof,
          });
        }
        const base = {
          version: 1,
          context: 'synthetic-context',
          options: [],
          configured: [],
          effective: [],
        };
        if (!json.goal) return reply({ ...base, status: 'catalog' });
        if (
          json.context !== base.context ||
          json.definition.profileId !== 'north'
        )
          throw Error('Wrong context');
        const changes = await window.localModel(json.goal);
        review = {
          definition: { ...json.definition, ...changes },
          proof: 'a'.repeat(64),
          preview: { ok: true, reason: 'Synthetic', channels: [] },
          schema: {},
          sources: [],
        };
        return reply({ ...base, status: 'preview', changes, review });
      }
      const ok = method === 'GET' && Object.hasOwn(responses, path);
      window.calls.push({ method, path, ok });
      if (!ok) throw Error(method + ' ' + path);
      return { data: responses[path] };
    }),
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
  },
);
