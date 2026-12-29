import { ProfileReply } from '../../client/pages/profile-preview/ProfileReply.js';
import { ProfileSourceDecisions } from '../../client/pages/profile-preview/ProfileSourceDecisions.js';
import { profileDialogText } from '../../client/pages/profile-preview/profile-dialog-text.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  chooseTransferOption,
  openTransferSelect,
} from './helpers/transfer-select.js';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  Catalog,
  OfficeClient,
  Profile,
  ProfileSourceDecision,
} from '../../client/c-contract.js';
import Editor from '../../client/pages/profile-preview/Editor.js';
import { ProfileEditor } from '../../client/pages/profile-preview/index.js';
import {
  createProfileFromPreset,
  profilePresets,
} from '../../client/pages/profile-preview/profile-presets.js';
import { editorText } from '../../client/locales/c-editor.js';

vi.mock('../../client/components/crm/api.js', async (original) => ({
  ...(await original<object>()),
  useCrmText: () => ({ language: 'de-DE' }),
  useCrmQuery: () => ({ data: [], isError: false }),
}));
afterEach(cleanup);
const t = editorText();
function fixture(profiles: Profile[] = []) {
  const catalog: Catalog = {
    profiles,
    scopes: [
      { id: 'allowed', name: 'Nord' },
      { id: 'other', name: 'Süd' },
    ],
    companies: [],
    accounts: [],
    contacts: [],
  };
  const save = vi.fn(async (p: Profile) => ({
    ...p,
    id: p.id || 'fresh',
    revision: p.revision + 1,
  }));
  const unused = vi.fn(async (): Promise<never> => {
    throw Error('unexpected service');
  });
  const api: OfficeClient = {
    catalog: async () => catalog,
    save,
    draftPreview: async (p) => p,
    list: unused,
    detail: unused,
    preview: unused,
    confirm: unused,
    undo: unused,
    later: unused,
    history: unused,
  };
  return { api, save, user: userEvent.setup() };
}
const button = (name: string) => screen.getByRole('button', { name });
const reply = () =>
  within(screen.getByRole('region', { name: 'Agentendialog' }));

it.each(profilePresets)(
  'B12-P01 edits the $key preset using a suggested label and a typed name in the native draft',
  async (preset) => {
    const { api, save, user } = fixture();
    render(<Editor api={api} />);
    await user.click(
      await screen.findByRole('button', { name: new RegExp(t(preset.name)) }),
    );
    const input = screen.getByLabelText(/^Profilname/);
    fireEvent.change(input, { target: { value: 'Regionales Profil' } });
    await user.click(input);
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText(/^Profilname/)).toHaveValue(
      'Regionales Profil',
    );
    await chooseTransferOption(
      user,
      screen.getByRole('combobox', { name: /^Mandat/ }),
      'Nord · allowed',
    );
    await user.click(button('Antwort übernehmen und weiter'));
    expect(button('Gestaltung')).toHaveAccessibleDescription('Bestätigt');
    const suggestion = reply().getByRole('list').querySelectorAll('button')[1];
    const label = suggestion.querySelector('strong')!.textContent;
    await user.click(suggestion);
    await user.click(button('Entwurf speichern'));
    const [submitted] = save.mock.calls[0];
    expect(submitted).toMatchObject({
      name: 'Regionales Profil',
      draft: true,
      scope: 'allowed',
      id: '',
      revision: 0,
    });
    expect(submitted.labels).toHaveLength(preset.fields.length + 1);
    expect(submitted.labels.at(-1)).toMatchObject({
      name: label,
      kind: 'field',
      related: [],
    });
  },
);

it('B12-P02 revises an existing label by ID, reopens an edited confirmation and preserves its dependents', async () => {
  const source = {
    ...createProfileFromPreset('workshop'),
    id: 'existing',
    scope: 'allowed',
    revision: 4,
    draft: true,
  };
  const { api, save, user } = fixture([source]);
  render(<Editor api={api} initialProfile={source} />);
  await user.click(
    await screen.findByRole('button', { name: 'Mit Agent gestalten' }),
  );
  await user.click(button('Antwort übernehmen und weiter'));
  await chooseTransferOption(
    user,
    reply().getByRole('combobox', { name: 'Arten und Bezeichnungen' }),
    new RegExp(`^${source.labels[0].name} · `),
  );
  fireEvent.change(reply().getByLabelText('Eigene Antwort'), {
    target: { value: 'Kundendienst' },
  });
  await user.click(reply().getByRole('button', { name: 'Senden' }));
  await user.click(button('Antwort übernehmen und weiter'));
  expect(button('Arten und Bezeichnungen')).toHaveAccessibleDescription(
    'Bestätigt',
  );
  expect(button('Relevanz')).toHaveAccessibleDescription('Offen');
  await user.click(button('Gestaltung'));
  fireEvent.change(screen.getByLabelText(/^Profilname/), {
    target: { value: 'Werkstatt Süd' },
  });
  expect(button('Gestaltung')).toHaveAccessibleDescription('Offen');
  expect(
    within(screen.getByRole('list', { name: 'Unterschritte' })).getByText(
      /Mandat.*Bestätigt/,
    ),
  ).toBeTruthy();
  expect(
    within(screen.getByRole('list', { name: 'Unterschritte' })).getByText(
      'Profilname · Offen',
    ),
  ).toBeTruthy();
  await user.click(button('Entwurf speichern'));
  expect(save.mock.calls[0][0]).toMatchObject({
    id: source.id,
    revision: 4,
    scope: 'allowed',
    labels: [
      { ...source.labels[0], name: 'Kundendienst' },
      ...source.labels.slice(1),
    ],
  });
});

it('B12-P03 saves an independent structural copy with a different name, fresh references and no source connections', async () => {
  const source = {
    ...createProfileFromPreset('workshop'),
    id: 'source',
    scope: 'allowed',
    revision: 4,
    draft: false,
    accounts: ['private-account'],
    companies: ['company'],
    contacts: ['contact'],
    domains: ['example.test'],
    excluded: ['private.example.test'],
    tasks: ['task'],
  };
  const { api, save, user } = fixture([source]);
  await renderWithApp(<ProfileEditor api={api} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await user.click(
    await screen.findByRole('button', { name: /Werkstatt.*Aktiv/ }),
  );
  await user.click(button('Als neues Profil speichern'));
  const name = await screen.findByRole('textbox', {
    name: 'Wie soll das Profil heißen?',
  });
  const scope = screen.getByRole('combobox', { name: 'Arbeitsbereich' });
  expect(scope).toHaveTextContent('Bitte wählen');
  const options = await openTransferSelect(user, scope);
  expect(options.queryByRole('option', { name: 'Süd' })).toBeNull();
  await user.click(options.getByRole('option', { name: 'Nord', exact: true }));
  fireEvent.change(name, { target: { value: source.name } });
  expect(button('Weiter')).toBeDisabled();
  fireEvent.change(name, { target: { value: 'Eigenständiger Service' } });
  await user.click(button('Weiter'));
  expect(screen.queryByText(/Vorlage für spätere/)).toBeNull();
  await user.click(button('Entwurf speichern'));
  const [p] = save.mock.calls[0];
  expect(p).toMatchObject({
    id: '',
    revision: 0,
    name: 'Eigenständiger Service',
    scope: 'allowed',
    accounts: [],
    companies: [],
    contacts: [],
    domains: [],
    excluded: [],
    draft: true,
  });
  expect(p.tasks ?? []).toEqual([]);
  expect(p.labels.map((l) => l.id)).not.toContain(source.labels[0].id);
  for (const [i, label] of p.labels.entries()) {
    expect(source.labels.map((l) => l.id)).not.toContain(label.id);
    expect(label.related).toEqual(
      source.labels[i].related.map(
        (id) => p.labels[source.labels.findIndex((l) => l.id === id)].id,
      ),
    );
  }
  expect(save).toHaveBeenCalledWith(p, expect.any(String), {
    sourceId: source.id,
    sourceRevision: 4,
  });
});

it('B12-P04 undoes an accepted reply and refuses a duplicate name within the chosen kind', async () => {
  const source = {
    ...createProfileFromPreset('demopoly'),
    id: 'existing',
    scope: 'allowed',
    revision: 4,
    draft: true,
  };
  const { api, save, user } = fixture([source]);
  render(<Editor api={api} initialProfile={source} />);
  await user.click(
    await screen.findByRole('button', { name: 'Mit Agent gestalten' }),
  );
  await user.click(button('Arten und Bezeichnungen'));
  const box = reply().getByLabelText('Eigene Antwort');
  fireEvent.change(box, { target: { value: 'Zusatzfeld' } });
  await user.click(reply().getByRole('button', { name: 'Senden' }));
  await user.click(reply().getByRole('button', { name: 'Zurücksetzen' }));
  const existing = source.labels.find((label) => label.kind === 'field')!;
  fireEvent.change(reply().getByLabelText('Eigene Antwort'), {
    target: { value: existing.name },
  });
  await user.click(reply().getByRole('button', { name: 'Senden' }));
  expect(reply().getByRole('alert')).toHaveTextContent(
    'Bezeichnung bereits vorhanden.',
  );
  await user.click(button('Entwurf speichern'));
  expect(save.mock.calls[0][0].labels).toEqual(source.labels);
});

it('B13-P submits native choices across five stations and reopens individual decisions', async () => {
  const { api, save, user } = fixture();
  const catalog = await api.catalog();
  catalog.accounts.push({ id: 'inbox', name: 'Eingang' });
  catalog.companies.push(
    { id: 'c', name: 'Dreherei', scope: 'allowed' },
    { id: 'private', name: 'Andere Firma', scope: 'other' },
  );
  render(<Editor api={api} onDone={vi.fn()} />);
  await user.click(
    await screen.findByRole('button', { name: 'Mit Agent gestalten' }),
  );
  async function send(text: string) {
    fireEvent.change(reply().getByLabelText('Eigene Antwort'), {
      target: { value: text },
    });
    await user.click(reply().getByRole('button', { name: 'Senden' }));
  }
  async function choose(label: string) {
    await user.click(
      within(reply().getByRole('list')).getByRole('button', {
        name: new RegExp(label),
      }),
    );
  }
  await send('Fertigungsplanung');
  await send('Schichtübergabe');
  await send('Unbekanntes Mandat');
  expect(reply().getByRole('alert')).toBeVisible();
  await choose('Nord');
  await choose('Forum');
  await send('Maschinennummer');
  await choose('beibehalten');
  await send('Eingang');
  await choose('beibehalten');
  expect(reply().queryByText('Andere Firma')).toBeNull();
  await choose('Dreherei');
  await choose('beibehalten');
  await send('dreherei.example');
  await send('privat@dreherei.example');
  expect(
    reply().getByText('Welchen Schritt möchtest du prüfen?'),
  ).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  await send('Gestaltung');
  await send('Fertigungsplanung Nord');
  await user.click(button('Entwurf speichern'));
  expect(save.mock.calls[0][0]).toMatchObject({
    name: 'Fertigungsplanung Nord',
    subtitle: 'Schichtübergabe',
    scope: 'allowed',
    motif: 3,
    labels: [{ kind: 'field', name: 'Maschinennummer' }],
    accounts: ['inbox'],
    companies: ['c'],
    domains: ['dreherei.example'],
    excluded: ['privat@dreherei.example'],
    draft: true,
  });
});

it('B13-P keeps an existing mandate locked and disambiguates two equal contact names', async () => {
  const profile = {
    ...createProfileFromPreset('workshop'),
    id: 'workshop',
    revision: 3,
    scope: 'allowed',
  };
  const { api, user, save } = fixture([profile]);
  const catalog = await api.catalog();
  catalog.contacts.push(
    ...['first', 'second'].map((id) => ({
      id,
      name: 'Alex',
      scope: profile.scope,
      companyId: '',
      email: '',
    })),
  );
  render(<Editor api={api} initialProfile={profile} />);
  await user.click(
    await screen.findByRole('button', { name: 'Mit Agent gestalten' }),
  );
  await user.click(screen.getByRole('button', { name: /^Mandat .* · Offen/ }));
  expect(reply().queryByText('Süd')).toBeNull();
  const send = async (value: string) => {
    fireEvent.change(reply().getByLabelText('Eigene Antwort'), {
      target: { value },
    });
    await user.click(reply().getByRole('button', { name: 'Senden' }));
  };
  await send('Süd');
  expect(reply().getByRole('alert')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /^Kontakte · Offen/ }));
  await send('Alex');
  expect(reply().getByRole('alert')).toBeVisible();
  await send('3');
  await user.click(button('Entwurf speichern'));
  expect(save.mock.calls[0][0]).toMatchObject({
    id: profile.id,
    scope: 'allowed',
    contacts: ['second'],
  });
});

it('U03 explains the current decision and defers without accepting the suggested name', async () => {
  const { api, save, user } = fixture();
  render(<Editor api={api} />);
  await user.click(
    await screen.findByRole('button', {
      name: new RegExp(t(profilePresets[0].name)),
    }),
  );
  const name = screen.getByLabelText(/^Profilname/) as HTMLInputElement;
  const original = name.value;
  expect(reply().getByText(/Der Name erscheint/)).toBeVisible();
  await user.click(reply().getByRole('button', { name: 'Später entscheiden' }));
  expect(reply().getByText(/Welche Kurzbeschreibung/)).toBeVisible();
  expect(name).toHaveValue(original);
  expect(save).not.toHaveBeenCalled();
});

it('requires a separate decision and confirmation before saving a free-form profile', async () => {
  const { api, save, user } = fixture();
  const proposal = (name: string) => {
    const profile = {
      ...createProfileFromPreset('workshop'),
      scope: 'allowed',
      id: '',
      revision: 0,
      name,
      draft: true,
    };
    const area = profile.labels.find((label) => label.kind === 'area')!;
    return {
      label: name,
      consequence: name + ' verwalten',
      profile,
      review: {
        proof: name,
        context: 'test',
        columns: profile.labels
          .filter((label) => label.kind === 'field')
          .map(({ id }) => ({ id, area: area.id, type: 'Text' })),
      },
    };
  };
  const first = proposal('Fahnen'),
    second = proposal('Banner');
  const develop = vi.fn(async () => ({
    status: 'question' as const,
    question: 'Für welche Stücke?',
    reason: 'Eigene Zuordnung',
    recommended: 0,
    choices: [first, second],
  }));
  api.developProfile = develop;
  const check = vi.fn(
    async (
      profile: Profile,
      context: string,
      columns: import('../../client/c-contract.js').ProfileReview['columns'],
    ) => ({ profile, review: { context, columns, proof: 'validated' } }),
  );
  api.recheckProfile = check;
  await renderWithApp(<Editor api={api} onDone={() => {}} />, {
    locale: 'de-DE',
    strictTranslations: false,
  });
  await user.click(
    await screen.findByRole('button', { name: t('guidedCreate') }),
  );
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: /^Mandat/ }),
    'Nord · allowed',
  );
  const input = screen.getByLabelText('Was soll das neue Profil abbilden?');
  fireEvent.change(input, { target: { value: 'Textilatelier' } });
  expect(develop).not.toHaveBeenCalled();
  await user.click(button('Profil mit KI entwerfen'));
  await user.click(button('Banner'));
  expect(save).not.toHaveBeenCalled();
  await user.click(button('Auswahl ändern · Banner'));
  await user.click(button('Fahnen · Empfohlen'));
  await user.click(button('Profilentwurf zurückstellen'));
  expect(save).not.toHaveBeenCalled();
  await user.click(button('Profil mit KI entwerfen'));
  await user.click(button('Banner'));
  await user.click(button('Entwurf Schritt für Schritt bearbeiten'));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText(/Ursprüngliches Ziel · Textilatelier/)).toBeVisible();
  const next = () => user.click(button('Bereich prüfen und weiter'));
  await next();
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: new RegExp(t('cfgSignoff')) }),
    'Datum',
  );
  await next();
  await next();
  await next();
  expect(button('Geprüften Profilentwurf speichern')).toBeEnabled();
  const progress = within(screen.getByRole('navigation', { name: t('edit') }));
  await user.click(progress.getByRole('button', { name: t('design') }));
  fireEvent.change(screen.getByLabelText(/^Profilname/), {
    target: { value: 'Fahnen und Banner' },
  });
  await user.click(button(t('review')));
  expect(button('Geprüften Profilentwurf speichern')).toBeDisabled();
  await user.click(button('Noch zu prüfen · ' + t('design')));
  await next();
  expect(check).toHaveBeenCalledTimes(3);
  expect(check.mock.calls.at(-1)?.[2].some((c) => c.type === 'Datum')).toBe(
    true,
  );
  expect(develop).toHaveBeenCalledTimes(2);
  await user.click(button('Geprüften Profilentwurf speichern'));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: 'Fahnen und Banner',
      scope: 'allowed',
      draft: true,
    }),
    expect.any(String),
    undefined,
    expect.objectContaining({ proof: 'validated' }),
    undefined,
  );
});

it('keeps only dependencies of final source decisions and never assumes shared mailbox access', async () => {
  const user = userEvent.setup(),
    accept = vi.fn();
  const company = { id: 'a', name: 'Werkstatt' };
  render(
    <ProfileSourceDecisions
      profile={createProfileFromPreset('workshop')}
      requests={[
        {
          id: 'one',
          name: 'Abholung',
          kind: 'tasks',
          overflow: false,
          options: [
            { id: 'early', name: 'Abholung', company },
            { id: 'late', name: 'Abholung' },
          ],
        },
        {
          id: 'two',
          name: 'Team',
          kind: 'accounts',
          overflow: false,
          options: [{ id: 'team', name: 'Team', team: true }],
        },
      ]}
      words={profileDialogText()}
      t={t}
      disabled={false}
      accept={accept}
    />,
  );
  const start = () => button('Entwurf Schritt für Schritt bearbeiten');
  expect(start()).toBeDisabled();
  await user.click(button('Abholung · early · Mit Firma Werkstatt'));
  expect(screen.getByText(/Wer sonst Zugriff/)).toBeVisible();
  await user.click(
    button('Später entscheiden und ohne diese Quelle fortfahren'),
  );
  await user.click(button('Auswahl ändern · Abholung'));
  await user.click(button('Abholung · late'));
  await user.click(start());
  expect(accept).toHaveBeenCalledWith(
    expect.objectContaining({ tasks: ['late'], companies: [], accounts: [] }),
  );
});

it('rechecks source identity and requires confirmation for a team mailbox even with a suggested ID', async () => {
  const user = userEvent.setup();
  const accept = vi.fn();
  const profile = createProfileFromPreset('workshop');
  const first: ProfileSourceDecision = {
    id: 'mail',
    name: 'Werkstatt',
    kind: 'accounts',
    overflow: false,
    selected: 'same-mail-id',
    options: [{ id: 'same-mail-id', name: 'Werkstatt', team: true }],
  };
  const page = (request: ProfileSourceDecision) => (
    <ProfileSourceDecisions
      profile={profile}
      requests={[request]}
      words={profileDialogText()}
      t={t}
      disabled={false}
      accept={accept}
    />
  );
  const view = render(page(first));
  const start = () => button('Entwurf Schritt für Schritt bearbeiten');
  expect(start()).toBeDisabled();
  await user.click(button('Werkstatt · same-mai · Teampostfach'));
  expect(start()).toHaveFocus();
  view.rerender(
    page({
      ...first,
      options: [
        { id: 'same-mail-id', name: 'Werkstatt', team: true },
        { id: 'same-mail-alternative', name: 'Werkstatt', team: true },
      ],
    }),
  );
  expect(start()).toBeDisabled();
  await user.click(button('Werkstatt · same-mail-alternative · Teampostfach'));
  fireEvent.click(start());
  fireEvent.click(start());
  expect(accept).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accounts: ['same-mail-alternative'] }),
  );
});

it('does not apply typed answers to a different profile or change an unavailable label into a new label', async () => {
  const user = userEvent.setup();
  const { api } = fixture();
  const catalog = await api.catalog();
  const profile = { ...createProfileFromPreset('workshop'), id: 'profile-a' };
  const accept = vi.fn();
  const page = (current: Profile) => (
    <ProfileReply
      field='kinds'
      profile={current}
      catalog={catalog}
      t={t}
      language='de-DE'
      accept={accept}
      go={vi.fn()}
      disabled={false}
      lockedScope={false}
    />
  );
  const view = render(page(profile));
  const selected = profile.labels[1];
  await chooseTransferOption(
    user,
    screen.getByRole('combobox', { name: t('kinds') }),
    selected.name + ' · ' + t(selected.kind),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Eigene Antwort' }),
    'Ersatz',
  );
  view.rerender(
    page({
      ...profile,
      labels: profile.labels.filter((row) => row.id !== selected.id),
    }),
  );
  await user.click(button('Senden'));
  expect(screen.getByRole('alert')).toHaveTextContent(/Wähle eine Antwort/);
  expect(accept).not.toHaveBeenCalled();
  view.rerender(page({ ...profile, id: 'profile-b' }));
  expect(screen.getByRole('textbox', { name: 'Eigene Antwort' })).toHaveValue(
    '',
  );
  expect(button('Senden')).toBeDisabled();
});
