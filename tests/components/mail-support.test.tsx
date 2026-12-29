import { ApiClientError } from '@nocobase/app-client';
import { chooseTransferValue } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { MailSupport } from '../../client/pages/crm-mail/mail-support-dialog.js';

const state = vi.hoisted(() => ({ api: vi.fn(), allowed: true }));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useCan: () => ({ can: state.allowed, isPending: false }),
}));
vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<typeof import('../../client/components/crm/api.js')>()),
  useCrmApi: () => state.api,
  useCrmText: () => ({ language: 'de' }),
}));
afterEach(() => {
  cleanup();
  state.api.mockReset();
  sessionStorage.clear();
  state.allowed = true;
});
const profile = {
  id: 'p',
  name: 'A',
  scope: 'one',
  revision: 1,
  accounts: ['a'],
  draft: false,
};
const catalog = {
  accounts: [{ id: 'a' }],
  profiles: [profile],
  scopes: [{ id: 'one' }],
  writeScopes: ['one'],
};
const button = (name: string) => screen.findByRole('button', { name });
async function open() {
  const user = userEvent.setup();
  await renderWithApp(<MailSupport session='session' account='a' />, {
    strictTranslations: false,
  });
  expect(state.api).not.toHaveBeenCalled();
  await user.click(await button('Unterstützung gestalten'));
  return user;
}
it('requires explicit selection for two linked profiles and rechecks the exact link before saving', async () => {
  const linked = {
    ...catalog,
    profiles: [profile, { ...profile, id: 'other', name: 'B' }],
  };
  state.api
    .mockResolvedValueOnce({ data: linked })
    .mockResolvedValueOnce({ data: [] })
    .mockResolvedValueOnce({ data: linked })
    .mockResolvedValueOnce({ data: { ...catalog, profiles: [] } });
  const user = await open();
  const select = await screen.findByRole('combobox');
  expect(select.dataset.value).toBe('');
  expect(screen.queryByRole('textbox')).toBeNull();
  await chooseTransferValue(user, select, 'p');
  await user.click(await button('Studio-Entwurf speichern'));
  expect((await screen.findByRole('alert')).textContent).toContain('Zuordnung');
  expect(state.api.mock.calls.map(([path, method]) => [path, method])).toEqual([
    ['workspace/profileDesk', 'POST'],
    ['systemSettings/officeFlows', 'GET'],
    ['workspace/profileDesk', 'POST'],
    ['workspace/profileDesk', 'POST'],
  ]);
});
it('recovers the exact inactive draft after a lost response without submitting again', async () => {
  let saved: unknown;
  let writes = 0;
  state.api.mockImplementation(async (path, method, payload) => {
    if (path === 'workspace/profileDesk') return { data: catalog };
    if (method === 'GET') return { data: saved ? [saved] : [] };
    writes++;
    saved = { ...payload, revision: 1, active: false };
    throw Error('lost');
  });
  const user = await open();
  await user.click(await button('Studio-Entwurf speichern'));
  await screen.findByRole('alert');
  await user.click(await button('Anfrage wiederholen'));
  expect((await screen.findByRole('status')).textContent).toContain('inaktiv');
  expect(writes).toBe(1);
});
it('retries a failed Studio read and restores focus after keeping or discarding edits', async () => {
  state.api
    .mockRejectedValueOnce(Error('temporary'))
    .mockResolvedValueOnce({ data: catalog })
    .mockResolvedValueOnce({ data: [] })
    .mockResolvedValueOnce({ data: catalog });
  const user = await open();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Studio nicht verfügbar',
  );
  await user.click(await button('Anfrage wiederholen'));
  const task = await screen.findByRole('textbox');
  await user.type(task, ' synthetic');
  await user.keyboard('{Escape}');
  expect(await button('Weiter bearbeiten')).toHaveFocus();
  await user.keyboard('{Escape}');
  expect((task as HTMLTextAreaElement).value).toContain('synthetic');
  await user.click(await button('Zurück zur Mail'));
  await user.click(await button('Änderungen verwerfen'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await button('Unterstützung gestalten')).toHaveFocus();
  expect(state.api.mock.calls.map(([path]) => path)).toEqual([
    'workspace/profileDesk',
    'workspace/profileDesk',
    'systemSettings/officeFlows',
    'workspace/profileDesk',
  ]);
});

it('makes the inspected fields editable after an explicit rejection before accepting the revised draft', async () => {
  let saved: unknown;
  let writes = 0;
  state.api.mockImplementation(async (path, method, payload) => {
    if (path === 'workspace/profileDesk') return { data: catalog };
    if (method === 'GET') return { data: saved ? [saved] : [] };
    if (++writes === 1)
      throw new ApiClientError('fixture input rejected', {
        status: 400,
        method: 'POST',
        url: '/systemSettings/officeFlows',
      });
    saved = { ...payload, revision: 1, active: false };
    return { data: saved };
  });
  const user = await open();
  const task = await screen.findByRole('textbox');
  await user.clear(task);
  await user.type(task, 'Erster Entwurf');
  await user.click(await button('Studio-Entwurf speichern'));
  await screen.findByRole('alert');
  expect(task).toBeEnabled();
  await user.clear(task);
  await user.type(task, 'Fachlich korrigiert');
  await user.click(await button('Studio-Entwurf speichern'));
  expect(await screen.findByRole('status')).toHaveTextContent('inaktiv');
  expect(saved).toMatchObject({
    definition: { instructions: 'Fachlich korrigiert', profileId: 'p' },
  });
  expect(writes).toBe(2);
});

it('does not acknowledge or rewrite an inactive Studio version whose source changed after a lost response', async () => {
  let saved: unknown;
  let writes = 0;
  state.api.mockImplementation(async (path, method, payload) => {
    if (path === 'workspace/profileDesk') return { data: catalog };
    if (method === 'GET') return { data: saved ? [saved] : [] };
    writes++;
    saved = {
      ...payload,
      revision: 1,
      active: false,
      definition: {
        ...payload.definition,
        sourceSettings: { ...payload.definition.sourceSettings, akChat: true },
      },
    };
    throw Error('lost');
  });
  const user = await open();
  await user.click(await button('Studio-Entwurf speichern'));
  await screen.findByRole('alert');
  await user.click(await button('Anfrage wiederholen'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Zuordnung');
  expect(screen.queryByRole('status')).toBeNull();
  expect(writes).toBe(1);
});

it('reopens the same pending Studio draft and obtains its receipt after leaving the dialog', async () => {
  let saved: unknown;
  let writes = 0;
  state.api.mockImplementation(async (path, method, payload) => {
    if (path === 'workspace/profileDesk') return { data: catalog };
    if (method === 'GET') return { data: saved ? [saved] : [] };
    writes++;
    saved = { ...payload, revision: 1, active: false };
    throw Error('reply was lost');
  });
  const user = await open();
  const task = await screen.findByRole('textbox');
  await user.clear(task);
  await user.type(task, 'Unveränderte synthetische Anweisung');
  await user.click(await button('Studio-Entwurf speichern'));
  await screen.findByRole('alert');
  await user.click(await button('Zurück zur Mail'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(await button('Unterstützung gestalten'));
  expect(await screen.findByRole('textbox')).toHaveValue(
    'Unveränderte synthetische Anweisung',
  );
  await user.click(await button('Anfrage wiederholen'));
  const receipt = await screen.findByRole('status');
  expect(receipt).toHaveTextContent('inaktiv');
  expect(receipt).toHaveFocus();
  expect(writes).toBe(1);
});

it('closes the Studio and ignores a late workflow snapshot after profile access withdrawal', async () => {
  const versions = Promise.withResolvers<{ data: unknown[] }>();
  state.api.mockImplementation((path) =>
    path === 'workspace/profileDesk'
      ? Promise.resolve({ data: catalog })
      : versions.promise,
  );
  await open();
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.queryByRole('combobox')).toBeNull();
  act(() => withdrawTrialAccess(profile.id));
  await act(async () =>
    versions.resolve({
      data: [
        {
          flowId: 'stale-flow',
          revision: 1,
          definition: { name: 'Synthetische Altversion' },
        },
      ],
    }),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('Synthetische Altversion')).toBeNull();
  expect(
    state.api.mock.calls.filter(
      ([path, method]) =>
        path === 'systemSettings/officeFlows' && method === 'POST',
    ),
  ).toHaveLength(0);
});

it('hides an old audience when the linked profile changes scope while loading Studio versions', async () => {
  const versions = Promise.withResolvers<{ data: unknown[] }>();
  state.api
    .mockResolvedValueOnce({ data: catalog })
    .mockReturnValueOnce(versions.promise)
    .mockResolvedValueOnce({
      data: {
        ...catalog,
        scopes: [{ id: 'two' }],
        writeScopes: ['two'],
        profiles: [{ ...profile, scope: 'two' }],
      },
    });
  await open();
  await act(async () =>
    versions.resolve({
      data: [
        {
          flowId: 'old-audience',
          revision: 1,
          definition: {
            name: 'Alter vertraulicher Entwurf',
            profileId: profile.id,
          },
        },
      ],
    }),
  );
  expect(await screen.findByRole('status')).toBeVisible();
  expect(screen.queryByText('Alter vertraulicher Entwurf')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(state.api).toHaveBeenCalledTimes(3);
});
