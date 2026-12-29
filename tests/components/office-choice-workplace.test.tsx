import { authenticationClientToken } from '@nocobase/app-plugin-authentication/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Workplace as Place } from '../../client/locales/office-workplace.js';
import {
  fresh,
  sourceDefaults,
} from '../../client/pages/settings/office-draft.js';
import type { OfficeOriginalAnchor } from '../../client/pages/settings/office-original-picker.js';
import { Workplace } from '../../client/pages/settings/office-workplace.js';
import {
  checkBindings,
  type CheckId,
} from '../../server/providers/crm/office-check-contract.js';

const firstProfile = '48192736-6c8c-4368-a3ef-b6a8c6651501';
const secondProfile = '73918642-5f16-4629-ab3d-7c368aa381ca';

function activeVersion(check: CheckId, profileId: string, revision: number) {
  const [kind, akView, origin] = checkBindings[check];
  const version = fresh(kind);
  version.active = true;
  version.sequence = revision + 2;
  version.revision = revision;
  version.definition = {
    ...version.definition,
    profileName: 'Prüfung',
    profileId,
    name: 'Belege erfassen',
    businessCheck: { id: check, version: 1 },
    sourceSettings: { ...sourceDefaults, akView, origin },
  };
  return version;
}

async function setup(
  place: Place,
  check: CheckId,
  anchor?: OfficeOriginalAnchor,
) {
  const first = activeVersion(check, firstProfile, 3);
  const second = activeVersion(check, secondProfile, 4);
  const writes = vi.fn();
  const respond = answerApi(async ({ method, path, json }) => {
    if (method === 'POST') writes(path, json);
    if (path === 'workspace/accessRevision') return { data: 'test-access' };
    if (path === 'systemSettings/officeFlows') return { data: [first, second] };
    if (path === 'systemSettings/officeFlows/originals') return { data: [] };
    return new Response(null, { status: 404 });
  });
  const element = (profileId?: string) => (
    <Workplace place={place} anchor={anchor} profileId={profileId} />
  );
  const view = await renderWithApp(element(), {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: { crm: {} } },
    fetch: respond,
    services(app) {
      app.container.instance(authenticationClientToken, {
        useSession: {
          get: () => ({ data: { user: { id: 'synthetic-user' } } }),
          subscribe: () => () => undefined,
        },
      });
    },
  });
  return {
    user: userEvent.setup(),
    first,
    second,
    writes,
    showOnlyFirst: () => view.rerender(element(firstProfile)),
  };
}

it('opens demometal-project on the exact selected mail in a same-name profile and returns to the mail trigger', async () => {
  const anchor = { mail: { accountId: 'mail-account', messageId: 'message' } };
  const { user, second, writes, showOnlyFirst } = await setup(
    'mail',
    'demometal-project',
    anchor,
  );
  const trigger = await screen.findByRole('button', {
    name: 'E-Mail · Geschäftsabläufe',
  });
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  const menu = within(await screen.findByRole('menu'));
  expect(menu.getByText('Zum geöffneten Eintrag')).toBeVisible();
  expect(menu.getAllByRole('menuitem')).toHaveLength(2);
  const action = menu.getByRole('menuitem', {
    name: /Belege auswerten.*Profilkennung 73918642.*V4/u,
  });
  expect(action).toHaveAttribute('data-calculate', second.flowId);
  action.focus();
  await user.keyboard('{Enter}');
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Belege auswerten' }),
  );
  expect(dialog.getByText('Prüfung · Belege erfassen · V4')).toBeVisible();
  expect(writes).not.toHaveBeenCalled();
  await user.click(dialog.getByRole('button', { name: 'Originale suchen' }));
  await waitFor(() =>
    expect(writes).toHaveBeenCalledWith(
      'systemSettings/officeFlows/originals',
      expect.objectContaining({
        ...anchor,
        flowId: second.flowId,
        profileId: secondProfile,
        revision: 4,
      }),
    ),
  );
  await dialog.findByRole('region');
  await user.keyboard('{Escape}');
  await waitFor(() =>
    expect(
      dialog.getByRole('button', { name: 'Originale suchen' }),
    ).toHaveFocus(),
  );
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.keyboard('{Enter}');
  expect(
    within(await screen.findByRole('menu')).getByText('Zuletzt geöffnet'),
  ).toBeVisible();
  showOnlyFirst();
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  await user.click(
    await screen.findByRole('button', { name: 'E-Mail · Geschäftsabläufe' }),
  );
  const limited = within(await screen.findByRole('menu'));
  expect(limited.queryByText('Zuletzt geöffnet')).toBeNull();
  expect(limited.getAllByRole('menuitem')).toHaveLength(1);
});

it('keeps np-batch evaluation, isolated review and history distinct at the document workplace', async () => {
  const { user, first, writes } = await setup('documents', 'np-batch');
  const trigger = await screen.findByRole('button', {
    name: 'Dokumente · Geschäftsabläufe',
  });
  await user.click(trigger);
  const menu = within(await screen.findByRole('menu'));
  const action = menu.getByRole('menuitem', {
    name: /Belege auswerten.*Profilkennung 48192736.*V3/u,
  });
  expect(action).toHaveAttribute('data-calculate', first.flowId);
  expect(
    menu.getByRole('menuitem', {
      name: /Isolierte Prüfung starten.*48192736/u,
    }),
  ).toHaveAttribute('data-run', first.flowId);
  expect(
    menu.getByRole('menuitem', { name: /Isolierter Prüfverlauf.*48192736/u }),
  ).toHaveAttribute('data-history-for', first.flowId);
  await user.click(action);
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Belege auswerten' }),
  );
  expect(dialog.getByText('Prüfung · Belege erfassen · V3')).toBeVisible();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(writes).not.toHaveBeenCalled();
});
