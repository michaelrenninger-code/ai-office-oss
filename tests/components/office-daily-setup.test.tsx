import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi, onTestFinished } from 'vitest';
import { OfficeDailySetup } from '../../client/pages/settings/office-daily-setup.js';
import { chooseTransferOption } from './helpers/transfer-select.js';
it('reviews one selected module, requires confirmation, keeps the saved workflow inactive', async () => {
  const user = userEvent.setup();
  const profileId = '00000000-0000-4000-8000-000000000057';
  const profileName = 'DEMOPOLY';
  const onSaved = vi.fn();
  const submit = vi.fn();
  const definition = {
    profileId,
    profileName,
    name: 'Hersteller prüfen',
    moduleKey: 'acquisition',
    kind: 'workflow',
    instructions: 'Prüfe die Anwendung.',
  };
  const flowId = '00000000-0000-4000-8000-000000000058';
  const input = { flowId, definition, expectedRevision: 0, changes: null };
  const endpoint = 'systemSettings/officeFlows/proposal';
  const api = answerApi(async ({ path, json, query }) => {
    if (path === endpoint + '/daily' && query?.profileId === profileId)
      return {
        data: {
          profileId,
          profileName,
          plans: [
            {
              ...definition,
              flowId,
              skill: 'Recherche',
              choices: [{ agent: 'Rechercheteam', input }],
            },
          ],
        },
      };
    if (path === endpoint)
      return {
        data: { definition, preview: { ok: true }, proof: 'a'.repeat(64) },
      };
    if (path === endpoint + '/save') {
      submit(json);
      return { data: { flowId, revision: 1, definition, active: false } };
    }
    return new Response(null, { status: 404 });
  });
  const app = await renderWithApp(
    <OfficeDailySetup
      profileId={profileId}
      profileName={profileName}
      onSaved={onSaved}
    />,
    {
      locale: 'de-DE',
      fetch: api,
      services(app) {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: { user: { id: 'sample' } } }),
        } as never);
      },
    },
  );
  onTestFinished(() => app.unmount());
  await user.click(
    await screen.findByRole('button', { name: 'Profilvorlagen einrichten' }),
  );
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: 'Vorlage' }),
    /Hersteller prüfen/,
  );
  expect(screen.getByText('Prüfe die Anwendung.')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Entwurf prüfen' }));
  const save = await screen.findByRole('button', { name: 'Inaktiv speichern' });
  expect(submit).not.toHaveBeenCalled();
  await user.click(save);
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    ...input,
    proof: 'a'.repeat(64),
    confirm: true,
  });
});
