import '../../client/styles.css';
import { renderWithApp, answerApi } from '@nocobase/app-testing/client';
import { OfficeTrial } from '../../client/pages/settings/office-trial.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import locale from '../../client/locales/de-DE.ts';

const version = { ...fresh('workflow'), revision: 3 };
const entries = [
  {
    eventId: 'original',
    status: 'completed',
    reason: 'Frühere Probe',
    at: '2026-03-30T09:00:00Z',
    outputs: [
      { goal: 'O1', channel: 'Anzeige', text: 'SYNTHETISCH'.repeat(20) },
    ],
  },
  {
    eventId: 'blocked',
    hasOlder: true,
    status: 'blocked',
    reason: 'Quelle fehlt',
    at: '2026-03-30T08:00:00Z',
    outputs: [],
  },
];
let revoked = false;
window.revokeTrial = () => {
  revoked = true;
  withdrawTrialAccess(version.definition.profileId);
};

await renderWithApp(
  <div className='profile-desk mx-auto max-w-3xl p-4'>
    <OfficeTrial expanded version={version} />
  </div>,
  {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: locale },
    fetch: answerApi(({ method, path, query, json }) => {
      if (path === 'users/me/preferences') return { data: {} };
      if (path !== 'systemSettings/officeFlows/trial' || revoked)
        return new Response(null, { status: 403 });
      if (
        method === 'POST' &&
        json?.profileId === version.definition.profileId
      ) {
        const updated = {
          ...entries[0],
          eventId: json.eventId,
          reason: 'Neue Probe',
          outputs: [],
        };
        entries.unshift(updated);
        return { data: updated };
      }
      if (
        query.flowId === version.flowId &&
        query.profileId === version.definition.profileId &&
        Number(query.revision) === version.revision
      ) {
        if (query.beforeEventId === 'blocked')
          return {
            data: [
              { ...entries[0], eventId: 'earlier', reason: 'Ältere Probe' },
            ],
          };
        return { data: entries };
      }
      return new Response(null, { status: 404 });
    }),
  },
);
