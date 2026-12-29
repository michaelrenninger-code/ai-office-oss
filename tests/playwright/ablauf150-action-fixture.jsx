import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import {
  authenticationClientToken,
  AuthenticationProvider,
} from '@nocobase/app-plugin-authentication/client';
import { DeveloperPreparation } from '../../client/pages/settings/office-developer-preparation.js';
import de from '../../client/locales/de-DE.ts';
const goal = 'Ein geprüftes Statusfeld für die Übergabe vorbereiten.';
const profileId = 'c0d0b188-e8e9-4cec-a841-33d9e8bc5c70';
const context = 'synthetic-context';
const version = {
  flowId: '4c948178-1909-40c3-839c-c290a855cb55',
  revision: 1,
  definition: {
    name: 'Synthetische Übergabeprüfung',
    profileId,
    profileName: 'Prüfprofil Nord',
  },
};
const table = { id: 'profile:stock', label: 'Synthetische Lieferung' };
const questionId = 'synthetic-question';
const proof = 'a'.repeat(64);
const receipt = { revision: 1, originalFlow: true, flowRevision: 1 };
const conflict = new URLSearchParams(location.search).has('conflict');
const session = () => ({
  data: { user: { id: 'local' }, session: { id: 'local' } },
});
window.actions = [];
await renderWithApp(
  <AuthenticationProvider>
    <div className='mx-auto grid max-w-4xl min-w-0 p-4'>
      <DeveloperPreparation
        version={version}
        goal={goal}
        context={context}
        available={{ field: true, agent: false }}
        busy={false}
        onOpen={() => {}}
      />
    </div>
  </AuthenticationProvider>,
  {
    route: location.pathname + location.search,
    locale: 'de-DE',
    namespace: 'crm',
    application: { namespace: 'crm', resources: de },
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
    fetch: answerApi(({ method, path, json }) => {
      if (
        method !== 'POST' ||
        path !== 'systemSettings/officeFlows/proposal/develop'
      )
        throw Error(method + ' ' + path);
      const cmd = json.prepare;
      const reply = (preparation) => ({
        data: { version: 1, context, status: 'catalog', preparation },
      });
      window.actions.push(cmd.action);
      if (cmd.action === 'ask')
        return reply({
          phase: 'question',
          kind: 'field',
          questionId,
          targets: [table],
          choices: [{ id: 'Text', label: 'Text' }],
          existing: [],
          saved: [],
        });
      if (cmd.action === 'later') return reply({ phase: 'deferred' });
      if (cmd.action === 'check')
        return reply({
          phase: 'checked',
          profileId,
          goal,
          flowRevision: 1,
          active: false,
          destination: 'preview',
          source: {
            origin: cmd.field,
            table,
            fieldId: 'new-field',
            name: 'Prüfstatus',
            type: 'Text',
            criteria: 'Prüfstatus weist einen Beleg aus.',
          },
        });
      if (cmd.action === 'accept' && conflict)
        return Response.json(
          { error: { message: 'Synthetic revision changed' } },
          { status: 409 },
        );
      if (cmd.action === 'preview' || cmd.action === 'accept')
        return reply({
          phase: cmd.action === 'preview' ? 'preview' : 'accepted',
          revision: 1,
          active: false,
          profileId,
          questionId,
          goal,
          criteria: cmd.changes.criteria,
          proof,
          receipt: cmd.action === 'accept' ? receipt : undefined,
          draft: {
            kind: 'field',
            table,
            field: { id: 'new-field', name: cmd.changes.name, type: 'Text' },
          },
        });
      throw Error(String(cmd.action));
    }),
  },
);
