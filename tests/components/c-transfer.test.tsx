import { renderWithApp } from '@nocobase/app-testing/client';
import { useImperativeHandle } from 'react';
import {
  ShellDraft,
  type ShellDraftProps,
} from '../../client/routing/shell-draft.js';
import type {
  TransferPlanView,
  TransferPlanClient,
} from '../../client/c-transfer-connections.js';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import Transfer from '../../client/pages/profile-preview/Transfer.js';

const source: Profile = {
  ...blankProfile,
  id: 'existing',
  name: 'Synthetische Quelle',
  revision: 3,
  scope: 'scope',
  draft: false,
  icon: 'factory',
  color: 'copper',
  accounts: ['some-inactive-account'],
  labels: [
    {
      id: 'contact',
      name: 'Synthetische Art',
      active: true,
      kind: 'contact',
      icon: '',
      color: '',
      related: [],
    },
  ],
};
const catalog: Catalog = {
  profiles: [source],
  scopes: [{ id: 'scope', name: 'Synthetischer Bereich' }],
  companies: [],
  contacts: [],
  accounts: [],
};

function fixture() {
  const unrelated = async (): Promise<never> => {
    throw new Error('unexpected effect');
  };
  const save = vi.fn(async (profile: Profile) => ({
    ...profile,
    id: profile.id || 'copied',
    revision: profile.revision + 1,
  }));
  const load = vi.fn(async () => catalog);
  const api: OfficeClient = {
    catalog: load,
    save,
    list: unrelated,
    detail: unrelated,
    preview: unrelated,
    confirm: unrelated,
    undo: unrelated,
    later: unrelated,
    history: unrelated,
  };
  return { api, load, save, done: vi.fn() };
}

it('X11-Plan confirms a native structure copy with an independent label ID and explicit source revision', async () => {
  const { api, save, done } = fixture();
  const user = userEvent.setup();
  await renderWithApp(<Transfer api={api} source={source} onDone={done} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: 'Arbeitsbereich' }),
    'Synthetischer Bereich',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Wie soll das Profil heißen?' }),
    'Kopie',
  );
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  expect(screen.getByText('Synthetische Art')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  await user.click(
    screen.getByRole('button', { name: 'Übernahme bestätigen' }),
  );
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  const [[saved]] = save.mock.calls;
  expect(saved).toMatchObject({
    name: 'Kopie',
    draft: false,
    id: '',
    revision: 0,
    accounts: [],
    labels: [{ name: 'Synthetische Art' }],
  });
  expect(saved.labels[0].id).not.toBe('contact');
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.stringMatching(/^\d+\.[\da-f-]+$/u),
    { sourceId: 'existing', sourceRevision: 3 },
  );
});

it('X11-Plan withdraws a source between preview and confirmation with zero submissions', async () => {
  const { api, load, save, done } = fixture();
  load
    .mockResolvedValueOnce(catalog)
    .mockResolvedValue({ ...catalog, profiles: [] });
  const user = userEvent.setup();
  await renderWithApp(<Transfer api={api} source={source} onDone={done} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: 'Arbeitsbereich' }),
    'Synthetischer Bereich',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Wie soll das Profil heißen?' }),
    'Kopie',
  );
  for (let step = 0; step < 3; step++) {
    await user.click(screen.getByRole('button', { name: 'Weiter' }));
  }
  await user.click(
    screen.getByRole('button', { name: 'Übernahme bestätigen' }),
  );
  await screen.findByRole('alert');
  expect(screen.queryByText('Synthetische Quelle')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});

it('X05 native holds a withdrawn dependency until a compatible replacement is explicitly chosen', async () => {
  const { api, load, save, done } = fixture();
  const base = [
    {
      ...source.labels[0],
      kind: 'field' as const,
      id: 'template-field',
      name: 'Pflichtfeld',
    },
  ];
  const target: Profile = {
    ...source,
    id: 'target',
    revision: 5,
    name: 'Abonniertes Ziel',
    labels: [
      { ...base[0], id: 'existing-field' },
      { ...base[0], id: 'new-field', name: 'Ersatzfeld' },
      {
        ...source.labels[0],
        id: 'target-contact',
        name: 'Lokaler Filter',
        related: ['existing-field'],
      },
    ],
  };
  load.mockResolvedValue({
    ...catalog,
    profiles: [
      target,
      { ...source, revision: 4, labels: [{ ...base[0], active: false }] },
    ],
    templateLinks: {
      target: {
        sourceId: source.id,
        sourceRevision: 3,
        labelMap: { 'template-field': 'existing-field' },
        base,
      },
    },
  });
  const user = userEvent.setup();
  await renderWithApp(<Transfer api={api} target={target} onDone={done} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await user.click(await screen.findByRole('button', { name: 'Weiter' }));
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  expect(screen.getByText('Lokaler Filter · Pflichtfeld')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  expect(
    screen.getByRole('button', { name: 'Übernahme bestätigen' }),
  ).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Nur offene Punkte' }));
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', {
      name: 'Was soll stattdessen verwendet werden?',
    }),
    'Ersatzfeld',
  );
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  await user.click(
    screen.getByRole('button', { name: 'Übernahme bestätigen' }),
  );
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  const [[saved]] = save.mock.calls;
  expect(saved.labels).toContainEqual(
    expect.objectContaining({ id: 'target-contact', related: ['new-field'] }),
  );
  expect(target.labels[2].related).toEqual(['existing-field']);
});

it('retains the copied label ID and explicit selection across reassessment and a keyboard return', async () => {
  const { api, load, save, done } = fixture();
  const revised = { ...catalog, profiles: [{ ...source, revision: 4 }] };
  load.mockResolvedValueOnce(catalog).mockResolvedValue(revised);
  const user = userEvent.setup();
  await renderWithApp(<Transfer api={api} source={source} onDone={done} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: 'Arbeitsbereich' }),
    'Synthetischer Bereich',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Wie soll das Profil heißen?' }),
    'Kopie',
  );
  const advance = async () =>
    user.click(screen.getByRole('button', { name: 'Weiter' }));
  const draft = async () =>
    user.click(screen.getByRole('button', { name: 'Entwurf speichern' }));
  await advance();
  expect(screen.getByRole('heading', { name: /Kopie/ })).toHaveFocus();
  await draft();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Die verfügbare Auswahl hat sich geändert.',
  );
  expect(save).not.toHaveBeenCalled();
  await draft();
  await screen.findByText(
    'Profilentwurf gespeichert. Du kannst hier weiterarbeiten.',
  );
  const [first] = save.mock.calls[0];
  load.mockResolvedValue({
    ...revised,
    profiles: [...revised.profiles, { ...first, id: 'copied', revision: 1 }],
  });
  screen.getByRole('button', { name: 'Zurück' }).focus();
  await user.keyboard('{Enter}');
  await user.click(screen.getByRole('button', { name: /Synthetische Quelle/ }));
  await advance();
  await advance();
  await advance();
  await user.click(
    screen.getByRole('button', { name: 'Übernahme bestätigen' }),
  );
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(save.mock.calls[1][0]).toMatchObject({
    id: 'copied',
    revision: 1,
    labels: first.labels,
  });
});

it('filters private sources and leaves cross-workspace targets unavailable for a provenance-bound copy', async () => {
  const { api, load, done } = fixture();
  load.mockResolvedValue({
    ...catalog,
    scopes: [...catalog.scopes, { id: 'other', name: 'Anderer Bereich' }],
    profiles: [
      ...catalog.profiles,
      {
        ...source,
        personalOnly: true,
        id: 'private',
        name: 'Privater Bestand',
      },
    ],
  });
  const user = userEvent.setup();
  await renderWithApp(<Transfer api={api} source={source} onDone={done} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  const workspace = await screen.findByRole('combobox', {
    name: 'Arbeitsbereich',
  });
  expect(screen.queryByRole('button', { name: /Privater Bestand/ })).toBeNull();
  const options = await openTransferSelect(user, workspace);
  expect(options.queryByRole('option', { name: 'Anderer Bereich' })).toBeNull();
  expect(
    options.getByRole('option', { name: 'Synthetischer Bereich' }),
  ).toBeVisible();
});

it('protects the independent replacement draft across transfer steps, shell navigation, unresolved saves and a repeated check', async () => {
  const { api, done, save } = fixture();
  const user = userEvent.setup();
  const view: TransferPlanView = {
    profileId: 'copied',
    profileRevision: 1,
    sourceId: source.id,
    sourceRevision: 3,
    revision: 0,
    requiresField: false,
    fields: [],
    sources: [],
    accounts: [],
    choices: {
      inbox: { mode: 'later' },
      drafts: { mode: 'later' },
      filing: { mode: 'later' },
    },
    states: { inbox: 'open', filing: 'open', drafts: 'open' },
  };
  const pending = Promise.withResolvers<TransferPlanView>();
  const transferPlan = vi
    .fn<TransferPlanClient['transferPlan']>()
    .mockResolvedValueOnce(view)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(view);
  const approved = vi.fn((go: () => void) => go());
  function Guard({ dirty, busy, approved: ref }: ShellDraftProps) {
    useImperativeHandle(ref, () => approved);
    return (
      <output data-testid='guard'>
        {busy ? 'busy' : dirty ? 'dirty' : 'clean'}
      </output>
    );
  }
  await renderWithApp(
    <ShellDraft.Provider value={Guard}>
      <Transfer
        api={Object.assign(api, { transferPlan })}
        source={source}
        onDone={done}
      />
    </ShellDraft.Provider>,
    { locale: 'de-DE', strictTranslations: false },
  );
  const button = (name: string) => screen.getByRole('button', { name });
  const guard = () => screen.getByTestId('guard');
  await chooseTransferOption(
    user,
    await screen.findByRole('combobox', { name: 'Arbeitsbereich' }),
    'Synthetischer Bereich',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Wie soll das Profil heißen?' }),
    'Kopie',
  );
  expect(guard()).toHaveTextContent('dirty');
  await user.click(button('Weiter'));
  await user.click(button('Entwurf speichern'));
  await screen.findByText(
    'Profilentwurf gespeichert. Du kannst hier weiterarbeiten.',
  );
  expect(guard()).toHaveTextContent('clean');
  await user.click(button('Weiter'));
  await chooseTransferOption(
    user,
    (await screen.findAllByRole('combobox', { name: 'Entscheidung' }))[0],
    'Funktion deaktivieren',
  );
  expect(guard()).toHaveTextContent('dirty');
  expect(button('Zurück')).toBeDisabled();
  await user.click(button('Weiter'));
  expect(button('Übernahme bestätigen')).toBeDisabled();
  await user.click(button('Abbrechen'));
  expect(guard()).toHaveTextContent('busy');
  await user.click(button('Weiter bearbeiten'));
  await user.click(button('Ersatzentwurf speichern'));
  expect(guard()).toHaveTextContent('busy');
  expect(button('Abbrechen')).toBeDisabled();
  await act(async () => pending.reject(Error('lost')));
  expect(guard()).toHaveTextContent('dirty');
  await user.click(button('Berechtigungen neu prüfen'));
  await screen.findByText('Auswahl wieder aufnehmen');
  expect(guard()).toHaveTextContent('dirty');
  expect(button('Ersatzentwurf speichern')).toBeDisabled();
  await user.click(button('Auswahl verwerfen'));
  expect(guard()).toHaveTextContent('clean');
  await user.click(button('Abbrechen'));
  expect(done).toHaveBeenCalledOnce();
  expect(approved).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledOnce();
  expect(transferPlan).toHaveBeenCalledTimes(3);
});
