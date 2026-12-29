import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { Route, Routes, useLocation } from 'react-router';
import { expect, it, vi } from 'vitest';

import { crmDeDE } from '../../client/locales/crm/de-DE.js';
import CrmDetailPage, { RecordDrawer } from '../../client/pages/crm-detail.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { RouteTreeProvider } from '../../client/routing/route-context.js';
import { flowPath } from '../../client/pages/settings/office-start-options.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';
import {
  defaultSettings,
  definitions,
  probabilities,
} from '../../server/providers/crm/schema.js';

vi.mock('../../client/components/crm/mail.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../client/components/crm/mail.js')
  >()),
  useMailSetup: () => ({ can: false, companies: [], loading: false }),
}));

const revision = 'synthetic-access-revision';
const recordId = '10486dde-cc51-4ace-9d64-df137fde07cc';
const otherId = '3964f162-6da4-4db4-b4b2-e61c245c1666';

function buildFlow(check: 'demometal-employer' | 'demometal-follow-up') {
  const followUp = check === 'demometal-follow-up';
  const version = fresh(followUp ? 'chat' : 'automation');
  Object.assign(version, { active: true, revision: 3, sequence: 2 });
  Object.assign(version.definition, {
    name: followUp ? 'Wiedervorlage prüfen' : 'Arbeitgeberwechsel prüfen',
    profileName: 'Arbeitsprofil Test',
    businessCheck: { id: check, version: 1 },
    sourceSettings: {
      ...sourceDefaults,
      akChat: followUp,
      akView: '9',
      origin: 'Kunde',
    },
  });
  return version;
}

async function setup(
  entity: 'companies' | 'contacts',
  {
    allowed = true,
    foundId = recordId,
    drawer = false,
    originalAvailable = true,
  } = {},
) {
  const route = drawer ? '/mail' : '/' + entity + '/' + recordId;
  const title = entity === 'companies' ? 'Testfirma' : 'Testperson';
  const user = userEvent.setup();
  const workflow = buildFlow(
    entity === 'companies' ? 'demometal-follow-up' : 'demometal-employer',
  );
  const check = workflow.definition.businessCheck!.id;
  const sample = practiceCases[check];
  let settingsAccess = allowed;
  let cache: QueryClient | undefined;
  const loaded = vi.fn();
  const searched = vi.fn();
  const evaluated = vi.fn();
  const respond = answerApi(async ({ method, path, json }) => {
    if (path === 'workspace/accessRevision') return { data: revision };
    if (path === 'workspace') {
      return {
        data: {
          settingsAccess,
          settings: defaultSettings,
          definitions,
          probabilities,
          permissions: {
            contacts: {},
            approvals: {},
            opportunities: {},
            tasks: {},
          },
          users: [],
          userId: 'test-user',
        },
      };
    }
    if (path === entity + '/' + recordId) {
      return {
        data: {
          record: { id: foundId, name: title, attachments: [] },
          titles: {},
          names: {},
          related: {},
          history: [],
          permissions: { edit: false, delete: false },
        },
      };
    }
    if (path === flowPath && method === 'GET') {
      loaded();
      return { data: [workflow] };
    }
    if (path === flowPath + '/originals' && method === 'POST') {
      searched(json);
      return {
        data: originalAvailable
          ? [
              {
                kind: 'crm',
                context: { entity, id: recordId },
                id: recordId,
                label: title,
                version: 'v3',
                refs: ['synthetisches-crm-original'],
                token: 'c'.repeat(64),
                source: JSON.stringify(sample.source),
              },
            ]
          : [],
      };
    }
    if (path === flowPath + '/calculate' && method === 'POST') {
      evaluated(json);
      return {
        data: {
          text: 'Synthetisches Ergebnis',
          review: {
            binding: workflow.definition.businessCheck,
            branch: sample.branch,
            references: ['synthetisches-crm-original'],
            digest: 'c'.repeat(64),
            result: '{}',
          },
        },
      };
    }
    return { data: [] };
  });
  function Host() {
    cache = useQueryClient();
    const location = useLocation();
    return (
      <>
        {drawer ? (
          <RecordDrawer
            target={entity + '/' + recordId}
            open={vi.fn()}
            close={vi.fn()}
          />
        ) : (
          <CrmDetailPage />
        )}
        <output data-testid='crm-test-path'>{location.pathname}</output>
      </>
    );
  }
  const registered: AppClientRegisteredRoute = {
    path: '/' + entity + '/:id',
    id: entity + '-detail',
    name: entity,
    packageName: 'test',
    source: 'application',
    auth: 'required',
    authz: 'skip',
    componentLoader: async () => ({ default: () => null }),
  };
  await renderWithApp(
    <RouteTreeProvider routes={[registered]}>
      <Routes>
        <Route path='/:entity/:id/*' element={<Host />} />
        <Route path='/mail' element={<Host />} />
      </Routes>
    </RouteTreeProvider>,
    {
      route,
      locale: 'de-DE',
      application: { namespace: 'crm', resources: { crm: crmDeDE } },
      strictTranslations: false,
      fetch: respond,
      services(app) {
        app.container.instance(authenticationClientToken, {
          useSession: {
            get: () => ({ data: { user: { id: 'test-user' } } }),
            subscribe: () => () => undefined,
          },
          getSession: async () => ({ data: { user: { id: 'test-user' } } }),
        });
      },
    },
  );
  await screen.findByRole('heading', { name: title });
  const switchPermissionOff = () =>
    act(async () => {
      settingsAccess = false;
      await cache?.invalidateQueries({ queryKey: ['crm'] });
    });
  const open = async () => {
    const trigger = await screen.findByRole('button', {
      name: /Geschäftsabläufe/u,
    });
    await user.click(trigger);
    expect(screen.queryByRole('menuitem', { name: /Isoliert/u })).toBeNull();
    await user.click(
      await screen.findByRole('menuitem', {
        name:
          'Belege auswerten · ' +
          workflow.definition.name +
          ' · Arbeitsprofil Test',
      }),
    );
    return {
      trigger,
      dialog: within(
        await screen.findByRole('dialog', { name: 'Belege auswerten' }),
      ),
    };
  };
  return {
    route,
    title,
    user,
    open,
    loaded,
    searched,
    evaluated,
    workflow,
    switchPermissionOff,
  };
}

it.each(['companies', 'contacts'] as const)(
  'passes the exact %s record identity through discovery and evaluation and returns to its control',
  async (entity) => {
    const ui = await setup(entity);
    const { trigger, dialog } = await ui.open();
    expect(ui.searched).not.toHaveBeenCalled();
    await ui.user.click(
      dialog.getByRole('button', { name: 'Originale suchen' }),
    );
    await ui.user.click(
      await dialog.findByRole('button', { name: 'Übernehmen · ' + ui.title }),
    );
    await ui.user.click(
      dialog.getByRole('button', { name: 'Vorschau prüfen' }),
    );
    await ui.user.click(
      dialog.getByRole('button', { name: 'Jetzt auswerten' }),
    );
    await ui.user.click(
      await dialog.findByRole('button', { name: 'Details und Belege' }),
    );
    await ui.user.click(
      await dialog.findByRole('button', { name: 'Ausführliche Begründung' }),
    );
    await dialog.findByText('Synthetisches Ergebnis');
    const flow = {
      flowId: ui.workflow.flowId,
      profileId: ui.workflow.definition.profileId,
      revision: 3,
      sequence: 2,
      context: { entity, id: recordId },
    };
    expect(ui.searched.mock.calls).toEqual([[flow], [flow]]);
    expect(ui.evaluated).toHaveBeenCalledExactlyOnceWith({
      ...flow,
      original: 'c'.repeat(64),
    });
    await ui.user.click(dialog.getByRole('button', { name: 'Schließen' }));
    await ui.user.click(
      dialog.getByRole('button', { name: 'Verwerfen und schließen' }),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(screen.getByTestId('crm-test-path')).toHaveTextContent(ui.route);
  },
);

it.each([{ allowed: false }, { foundId: otherId }])(
  'hides the workplace and skips flow discovery without permission or a matching record (%j)',
  async (options) => {
    const ui = await setup('contacts', options);
    expect(
      screen.queryByRole('button', { name: /Geschäftsabläufe/u }),
    ).toBeNull();
    expect(ui.loaded).not.toHaveBeenCalled();
  },
);

it('removes the record workflow and selected evidence when settings access is revoked', async () => {
  const ui = await setup('companies');
  const { dialog } = await ui.open();
  await ui.user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
  await ui.user.click(
    await dialog.findByRole('button', {
      name: 'Fassung und Fundstellen · ' + ui.title,
    }),
  );
  expect(await dialog.findByText('synthetisches-crm-original')).toBeVisible();
  await ui.switchPermissionOff();
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Belege auswerten' }),
    ).toBeNull(),
  );
  expect(screen.queryByText('synthetisches-crm-original')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Geschäftsabläufe/u }),
  ).toBeNull();
});

it('returns from a contact calculation to the same contact drawer over mail', async () => {
  const ui = await setup('contacts', { drawer: true });
  const { trigger, dialog } = await ui.open();
  await ui.user.click(dialog.getByRole('button', { name: 'Schließen' }));
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.getByTestId('crm-test-path')).toHaveTextContent(ui.route);
  expect(screen.getByRole('heading', { name: ui.title })).toBeVisible();
});

it('opens a freshly checked native CRM original and restores the same original control', async () => {
  const ui = await setup('companies');
  const { dialog } = await ui.open();
  await ui.user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
  await ui.user.click(
    await dialog.findByRole('button', { name: 'Übernehmen · ' + ui.title }),
  );
  await ui.user.click(dialog.getByRole('button', { name: 'Vorschau prüfen' }));
  const control = dialog.getByRole('button', { name: 'CRM-Original öffnen' });
  await ui.user.click(control);
  const drawer = within(
    await screen.findByRole('dialog', { name: 'Unternehmen' }),
  );
  expect(drawer.getByRole('heading', { name: ui.title })).toBeVisible();
  expect(ui.searched).toHaveBeenCalledTimes(2);
  await ui.user.click(drawer.getByRole('button', { name: 'Schließen' }));
  await waitFor(() => expect(control).toHaveFocus());
  await ui.user.click(
    dialog.getByRole('button', { name: 'Fassung und Fundstellen' }),
  );
  expect(dialog.getByText('synthetisches-crm-original')).toBeVisible();
});
