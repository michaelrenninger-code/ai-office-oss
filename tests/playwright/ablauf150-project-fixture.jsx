import { useState } from 'react';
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
import { PreviewCheck } from '../../client/pages/settings/office-preview-check.js';
import {
  sourceDefaults,
  step,
} from '../../client/pages/settings/office-draft.js';
import { Button } from '../../client/components/ui/button.js';
import { DeveloperStages } from '../../client/pages/settings/office-developer-stages.js';
import { flowDifferences } from '../../client/pages/settings/office-flow-changes.js';
import { profileId } from './office-launch-data.js';
import de from '../../client/locales/de-DE.ts';

const session = () => ({
  data: {
    user: { id: 'local', name: 'Synthetische Sachbearbeitung' },
    session: { id: 'local' },
  },
});
const alternate =
  new URLSearchParams(location.search).get('case') === 'np-visit-change';
const definition = {
  profileId,
  profileName: 'Projektprüfung Nord',
  kind: 'workflow',
  name: 'Synthetische Projektprüfung',
  start: 'manual',
  event: '',
  instructions:
    'Freigabe und offene Projektmenge anhand der vorliegenden Belege prüfen.',
  goals: ['O1'],
  mapping: [],
  businessCheck: { id: 'demometal-project', version: 1, requireReleaseDate: false },
  sourceSettings: { ...sourceDefaults, akView: '5', origin: 'E-Mail' },
};
if (alternate)
  Object.assign(definition, {
    businessCheck: { id: 'np-visit-change', version: 1 },
    sourceSettings: { ...sourceDefaults, akView: '12', origin: 'Termin' },
    profileName: 'Terminplanung Süd',
    name: 'Besuchsverschiebung',
    instructions:
      'Terminüberschneidung mit der bestätigten Besuchsplanung vergleichen.',
  });
const draft = {
  ...definition,
  businessCheck: alternate
    ? definition.businessCheck
    : { ...definition.businessCheck, requireReleaseDate: true },
};
const version = {
  flowId: '4c948178-1909-40c3-839c-c290a855cb55',
  revision: 1,
  definition,
};
const proposal = {
  flowId: version.flowId,
  expectedRevision: 1,
  definition,
  changes: { checkSettings: { requireReleaseDate: true } },
};
const historyTrial = new URLSearchParams(location.search).has('history');
const revisions = [
  {
    ...version,
    revision: 2,
    definition: {
      ...draft,
      name: 'Projektabgleich mit ergänzender Prüfung des Freigabedatums und der vorhandenen Belege',
    },
  },
  version,
];
const responses = {
  'workspace/accessRevision': 'test',
  'systemSettings/officeFlows': historyTrial ? revisions : [version],
  'systemSettings/officeTables': [],
  'systemSettings/officeProfile': {
    profileId,
    model: { tables: [] },
    revision: 1,
  },
  'users/me/preferences': {},
};
const mode = new URLSearchParams(location.search).get('mode') ?? '';
window.requests = [];
const deniedAgent = mode === 'agent-denied' || mode === 'agent-invalid';
const source = {
  id: 'test-source-archive',
  label: 'Freigegebenes synthetisches Projektarchiv',
};
const agentDraft = {
  ...draft,
  name: alternate
    ? 'Verschiebung prüfen'
    : 'Synthetische Prüfung mit Fachagent',
  sourceSettings: { ...draft.sourceSettings, readTables: [source.id] },
  steps: [
    {
      ...step(
        'Agent',
        'Belege für die offene Projektmenge abgleichen',
        'Projektprüfer',
      ),
      id: 'test-project-step',
      agentSlot: 'test-project-agent',
    },
  ],
};
const agentReview = {
  definition: deniedAgent
    ? {
        ...definition,
        instructions:
          mode === 'agent-invalid'
            ? ''
            : alternate
              ? 'Kalender für den verschobenen Besuch prüfen'
              : 'Belege für die offene Projektmenge abgleichen',
      }
    : agentDraft,
  proof: deniedAgent ? undefined : 'a'.repeat(64),
  preview: {
    ok: !deniedAgent,
    reason:
      mode === 'agent-invalid'
        ? 'Ungültiger Vorschlag. Arbeitsschritte prüfen.'
        : deniedAgent
          ? 'Quellzugriff entzogen. Entwurf muss erneut geprüft werden.'
          : '',
  },
  sources: deniedAgent ? [] : [source],
};
export function ProjectConflict() {
  const [changed, setChanged] = useState(false);
  const [reopened, setReopened] = useState(false);
  const latest = {
    ...version,
    revision: 2,
    definition: { ...draft, name: 'Projektabgleich der Fachabteilung Nord' },
  };
  return (
    <div className='office-surface pointer' data-section='0' data-workspace>
      {reopened ? (
        <OfficeFlows
          workspace
          initial={latest}
          profileId={profileId}
          profileName={definition.profileName}
          profile={<span>{definition.profileName}</span>}
          tools={<></>}
          brand={<></>}
          modules={<></>}
          close={() => {}}
          openHistory={() => {}}
        />
      ) : (
        <div className='office-island office-settings r14-plan mx-auto w-full max-w-4xl min-w-0 p-4'>
          <PreviewCheck
            draft={draft}
            plan={version}
            proposal={proposal}
            latest={changed ? latest : version}
            reopen={() => setReopened(true)}
            blocked={false}
            onSaved={() => {
              throw Error('Unexpected save');
            }}
            refresh={async () => setChanged(true)}
          />
        </div>
      )}
    </div>
  );
}
const element =
  mode === 'conflict' ? (
    <ProjectConflict />
  ) : mode.startsWith('agent') ? (
    <div className='office-surface' data-workspace>
      <div className='office-island mx-auto w-full max-w-4xl min-w-0 p-4'>
        <div className='guide-main guide-body min-w-0 p-4'>
          <DeveloperStages
            review={agentReview}
            goal={
              alternate
                ? 'Verschiebungen nur anhand freigegebener Termine prüfen'
                : 'Freigabedatum in der Projektprüfung auf einen Beleg stützen'
            }
            goals={[{ id: 'O1', label: 'Anzeige' }]}
            diff={flowDifferences(definition, agentReview.definition)}
            busy={false}
            recheck={(next) => {
              window.requests.push('recheck');
              next();
            }}
          >
            <Button type='button' disabled={deniedAgent}>
              Entwurf übernehmen
            </Button>
          </DeveloperStages>
        </div>
      </div>
    </div>
  ) : mode ? (
    <div className='office-surface' data-workspace>
      <div className='office-island mx-auto block w-full max-w-4xl min-w-0 p-4'>
        <div className='office-island office-settings r14-plan'>
          <div className='min-w-0'>
            <div className='kr-footer min-w-0'>
              <PreviewCheck
                plan={version}
                draft={draft}
                proposal={proposal}
                latest={
                  mode === 'stale'
                    ? { ...version, revision: 2, definition: draft }
                    : undefined
                }
                reopen={() => window.requests.push('reopen')}
                blocked={false}
                onSaved={() => {}}
                refresh={async () => {}}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  ) : (
    <div className='office-surface pointer' data-section='0' data-workspace>
      <OfficeFlows
        workspace
        initial={historyTrial ? revisions[0] : version}
        profileId={profileId}
        profileName={definition.profileName}
        profile={<span>{definition.profileName}</span>}
        tools={<></>}
        brand={<></>}
        modules={<></>}
        close={() => {}}
        openHistory={() => {}}
      />
    </div>
  );
await renderWithApp(
  <AuthenticationProvider>{element}</AuthenticationProvider>,
  {
    route: location.pathname + location.search,
    locale: 'de-DE',
    namespace: 'crm',
    application: { namespace: 'crm', resources: de },
    fetch: answerApi(({ method, path, json }) => {
      if (method === 'GET' && Object.hasOwn(responses, path))
        return { data: responses[path] };
      window.requests.push(path);
      if (
        historyTrial &&
        method === 'POST' &&
        path === 'systemSettings/officeFlows/checkRevision'
      )
        return Response.json(
          {
            error: {
              status: 'FORBIDDEN',
              message: 'Synthetic permission withdrawn',
            },
          },
          { status: 403 },
        );
      if (method === 'POST' && path === 'systemSettings/officeFlows/audit')
        return {
          data: !json.instructions
            ? [{ field: 'flow-steps', code: 'emptyInstructions' }]
            : json.businessCheck.requireReleaseDate
              ? [{ field: 'source', code: 'missingGrant' }]
              : [],
        };
      if (method === 'POST' && path === 'systemSettings/officeFlows/proposal') {
        const mismatch = mode === 'difference';
        const rejected = mode === 'denied';
        return {
          data: {
            definition: mismatch ? definition : draft,
            proof: 'a'.repeat(64),
            preview: {
              ok: !rejected,
              reason: rejected
                ? 'Der belegte Zugriff auf das Freigabedatum fehlt. Prüfung angehalten.'
                : 'Synthetisches Freigabedatum belegt.',
              foreign: true,
              ambiguous: true,
              duplicate: true,
              channels: ['Anzeige (O1)'],
            },
            sources: [],
          },
        };
      }
      if (
        mode === 'conflict' &&
        method === 'POST' &&
        path === 'systemSettings/officeFlows/proposal/save'
      )
        return Response.json(
          { error: { status: 'CONFLICT', message: 'Conflict' } },
          { status: 409 },
        );
      throw Error(method + ' ' + path);
    }),
    services: (app) =>
      app.container.instance(authenticationClientToken, {
        getSession: async () => session(),
        useSession: { get: session, subscribe: () => () => {} },
      }),
  },
);
