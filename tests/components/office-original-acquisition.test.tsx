import { apiClientToken } from '@nocobase/app-client';
import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';

import deDE from '../../client/locales/de-DE.js';
import OfficeAcquisition from '../../client/pages/settings/office-acquisition.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import { flowPath } from '../../client/pages/settings/office-start-options.js';
import { summarizeCompany } from '../../server/providers/crm/acquisition-model.js';

it.each([false, true])(
  'uses the exact acquisition company for permitted originals (project selected: %s)',
  async (projectScoped) => {
    const projectId = '00000000-0000-4000-8000-000000000057';
    const potential = fresh('workflow');
    potential.active = true;
    potential.revision = 3;
    potential.sequence = 4;
    potential.definition.name = 'Teilepotenzial prüfen';
    potential.definition.profileName = 'Testprofil';
    potential.definition.businessCheck = { id: 'demometal-potenzial', version: 1 };
    potential.definition.sourceSettings = {
      ...sourceDefaults,
      akView: '9',
      origin: 'Kunde',
    };
    const campaign = structuredClone(potential);
    campaign.flowId = fresh('workflow').flowId;
    campaign.definition.name = 'Rücklauf prüfen';
    campaign.definition.businessCheck = { id: 'akquise-ruecklauf', version: 1 };
    campaign.definition.sourceSettings = {
      ...sourceDefaults,
      akView: '5',
      origin: 'E-Mail',
    };
    const companies = [
      {
        id: 'e67a7790-41bd-4cea-bc7e-9892d07c5a5a',
        name: 'Synthetische Firma Nord',
      },
      {
        id: '3d6af014-ba2c-4c79-8fca-cb19563b5ed9',
        name: 'Synthetische Firma Süd',
      },
    ];
    const discover = vi.fn();
    const respond = answerApi(async ({ method, path, json, query }) => {
      if (path === 'workspace/accessRevision') return { data: 'test-revision' };
      if (path === 'workspace') return { data: { settingsAccess: true } };
      if (path === 'workspace/acquisition/projects' && projectScoped)
        return {
          data: {
            profiles: [
              {
                id: campaign.definition.profileId,
                name: 'Testprofil',
                mandate: 'synthetic-mandate',
              },
            ],
            projects: [
              {
                id: projectId,
                profileId: campaign.definition.profileId,
                name: 'Prüfprojekt',
                mandate: 'synthetic-mandate',
                revision: 1,
                status: 'active',
              },
            ],
            canManage: false,
          },
        };
      if (path === 'workspace/acquisition/projects')
        return { data: { profiles: [], projects: [], canManage: false } };
      if (path === 'workspace/acquisition' && query?.timeline === '1')
        return { data: [] };
      if (path === 'workspace/acquisition')
        return {
          data: {
            active: 'synthetic-mandate',
            contactsKnown: true,
            nativeInventory: true,
            mandates: [
              { slug: 'synthetic-mandate', label: 'Synthetischer Prüfbereich' },
            ],
            rows: companies.map((company) =>
              summarizeCompany(
                { ...company, industry: 'Hydraulik', description: '' },
                [],
                [],
                [],
              ),
            ),
            opportunities: [],
          },
        };
      if (path === flowPath && method === 'GET')
        return { data: [potential, campaign] };
      if (path === flowPath + '/originals' && method === 'POST') {
        discover(json);
        return { data: [] };
      }
      if (path === 'authorization/permissions')
        return { data: { unrestricted: false, permissions: [] } };
      return new Response(null, { status: 404 });
    });
    const session = () => ({ data: { user: { id: 'test-user' } } });
    const app = await renderWithApp(<OfficeAcquisition />, {
      route: '/kaltakquise' + (projectScoped ? '?projectId=' + projectId : ''),
      locale: 'de-DE',
      application: { namespace: 'crm', resources: deDE },
      fetch: respond,
      services(app) {
        app.container.instance(authenticationClientToken, {
          useSession: { get: session, subscribe: () => () => undefined },
          getSession: async () => session(),
        });
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
      },
    });
    onTestFinished(() => app.unmount());
    const user = userEvent.setup();
    if (projectScoped)
      await screen.findByRole('combobox', { name: 'Arbeitsprofil' });
    const analysis = await screen.findByRole('tab', {
      name: 'Potenzialanalyse',
    });
    await user.click(analysis);
    const count = await screen.findByRole('button', {
      name: /^Unternehmen\s*2$/u,
    });
    await user.click(count);
    expect(
      await screen.findByRole('region', { name: 'Unternehmen' }),
    ).toBeVisible();
    const returnButton = screen
      .getAllByRole('button', { name: 'Zurück' })
      .find((button) => button.classList.contains('acq-back-worklist'));
    if (!returnButton) throw new Error('Missing acquisition return button');
    await user.click(returnButton);
    expect(analysis).toHaveFocus();
    expect(
      await screen.findByRole('button', { name: /^Unternehmen\s*2$/u }),
    ).toBeVisible();
    await user.click(await screen.findByRole('tab', { name: 'Unternehmen' }));
    const company = companies[1];
    const row = within(
      await screen.findByRole('row', { name: new RegExp(company.name, 'u') }),
    );
    await user.click(
      row.getByRole('button', { name: 'Firmenabläufe anzeigen' }),
    );
    const trigger = await row.findByRole('button', {
      name: 'Akquise · Geschäftsabläufe',
    });
    await user.click(trigger);
    expect(
      await screen.findByRole('menuitem', {
        name: /Belege auswerten · Rücklauf/u,
      }),
    ).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: /Isoliert/u })).toBeNull();
    if (projectScoped) {
      expect(
        screen.queryByRole('menuitem', { name: /Teilepotenzial/u }),
      ).toBeNull();
      expect(screen.queryByRole('menuitem', { name: /Verlauf/u })).toBeNull();
    }
    await user.click(
      await screen.findByRole('menuitem', {
        name: projectScoped
          ? /Belege auswerten · Rücklauf/u
          : /Belege auswerten · Teilepotenzial/u,
      }),
    );
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Belege auswerten' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
    expect(await dialog.findByRole('status')).toHaveTextContent(
      projectScoped
        ? /keine aktuelle Fassung verfügbar/u
        : /keine passenden Originale/u,
    );
    const flow = projectScoped ? campaign : potential;
    expect(discover).toHaveBeenCalledExactlyOnceWith({
      flowId: flow.flowId,
      profileId: flow.definition.profileId,
      revision: flow.revision,
      sequence: flow.sequence,
      ...(projectScoped ? { projectId } : {}),
      context: { entity: 'companies', id: company.id },
    });
    await user.click(dialog.getByRole('button', { name: 'Schließen' }));
    await waitFor(() => expect(trigger).toHaveFocus());
  },
);
