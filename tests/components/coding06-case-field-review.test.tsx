import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  caseMappingText,
  type MappingKey,
} from '../../client/locales/office-case-mapping.js';
import {
  caseColumns,
  type CaseInput,
} from '../../client/pages/settings/office-case-mapping.js';
import { TableDraft } from '../../client/pages/settings/office-table-draft.js';
import type {
  Column,
  Table,
  useOfficeProfile,
} from '../../client/pages/settings/use-office-profile.js';

const env = vi.hoisted(() => ({ probe: vi.fn(), locale: 'de-DE' }));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmText: () => ({ language: env.locale, text: (key: string) => key }),
  useCrmApi: () => env.probe,
}));
vi.mock('../../client/components/office/office-date.js', () => ({
  OfficeDate: (props: {
    'aria-label': string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={props['aria-label']}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    />
  ),
}));

const first = 'db838000-0000-4000-8000-000000000001';
const next = 'db838000-0000-4000-8000-000000000002';
const published = 'Eigentümer';
const input: CaseInput = {
  subject: 'Synthetische Akte',
  purpose: 'Belegzuordnung',
  source: 'Testbeleg B',
  section: 'S. 1',
  version: '2',
  day: '2026-03-01',
  expires: '2099-01-01',
};
const options: NonNullable<Column['options']> = {
  visible: ['Leitung'],
  recordValue: '2027-04-04',
  fieldEN: 'deadline',
  legacy: false,
  choices: '',
  mandatory: false,
  currency: '',
  initial: '',
  relation: '',
};
const base: Table = {
  id: 'case-table',
  name: 'Synthetische Akten',
  restricted: published,
  kind: 'Eigene Tabelle',
  fields: [
    {
      id: first,
      name: 'Antwortfrist',
      type: 'Datum',
      read: true,
      write: false,
      options,
    },
    {
      id: next,
      name: 'Mahnfrist',
      type: 'Datum',
      read: true,
      write: false,
      options,
    },
  ],
};

type Settings = ReturnType<typeof useOfficeProfile>;

async function setup({
  additional = true,
  locale = 'de-DE',
  canChangeTables = true,
} = {}) {
  env.locale = locale;
  env.probe
    .mockReset()
    .mockResolvedValue({ data: { revision: 6, fields: 31 } });
  const user = userEvent.setup();
  const label = caseMappingText(locale);
  const close = vi.fn();
  const save = vi.fn<Settings['save']>(async () => true);
  let index = 0;
  const bound = additional
    ? caseColumns(
        'profile',
        base,
        first,
        input,
        () =>
          'db838000-0000-4000-8000-' + String(100 + index++).padStart(12, '0'),
        (key) => label('binding') + ' · ' + label(key as MappingKey),
      )
    : [];
  const table = { ...base, fields: [...base.fields, ...bound] };
  const profile = {
    tables: [table],
    permitted: [table],
    busy: false,
    user: 'test-user',
    save,
    reload: vi.fn(),
    data: {
      profileId: 'profile',
      revision: 6,
      role: published,
      canReadTables: true,
      canChangeTables,
      model: { tables: [table], receipts: [] },
    },
  } as unknown as Settings;
  const surface = (settings: Settings) => (
    <main style={{ width: 320 }}>
      <TableDraft profile={settings} current={table} close={close} />
    </main>
  );
  const app = await renderWithApp(surface(profile), { locale });
  const button = (name: string) =>
    screen.getByRole('button', { name, exact: true });
  const prepare = async () => {
    await user.click(button(label('title')));
    for (const [key, value] of Object.entries(input)) {
      fireEvent.change(
        screen.getByLabelText(label(key as MappingKey), { exact: true }),
        { target: { value } },
      );
    }
    await user.click(button(label('prepare')));
  };
  return {
    user,
    button,
    prepare,
    table,
    profile,
    close,
    save,
    update: (settings: Settings) => app.rerender(surface(settings)),
  };
}

it('suggests editable reasons for matching fields of the explicitly chosen second deadline', async () => {
  const { user, button, prepare, save, table, close } = await setup();
  await prepare();
  expect(screen.getByText('Mahnfrist · 2027-04-04')).toBeVisible();
  expect(button('Struktur prüfen')).toBeDisabled();
  const comparisons = within(
    screen.getByRole('region', { name: 'Ähnliche Felder prüfen' }),
  );
  const [manual, corrected, ...other] = comparisons.getAllByRole('group');
  expect(other.length).toBeGreaterThan(0);
  const editor = (node: HTMLElement) =>
    within(node).getByRole('textbox', { name: 'Grund für das neue Feld' });
  await user.click(
    within(manual).getByRole('button', { name: 'Anderer Zweck …' }),
  );
  await user.type(editor(manual), 'Vom Nutzer geprüfter eigener Zweck.');
  await user.click(button('Eigene Frist begründen'));
  expect(env.probe).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  expect(button('Übernehmen')).toBeDisabled();
  expect(editor(manual)).toHaveValue('Vom Nutzer geprüfter eigener Zweck.');
  const suggestion = (editor(corrected) as HTMLTextAreaElement).value;
  expect(suggestion).toMatch(
    /^Eigener Beleg für Mahnfrist · Aktenbezug · .+ · Mahnfrist$/u,
  );
  expect(
    within(corrected).getByRole('list', { name: 'Passende vorhandene Felder' }),
  ).toBeVisible();
  for (const field of other) {
    expect(
      (editor(field) as HTMLTextAreaElement).value.length,
    ).toBeLessThanOrEqual(180);
  }

  await user.click(
    within(corrected).getByRole('button', { name: 'Abbrechen' }),
  );
  expect(button('Struktur prüfen')).toBeDisabled();
  await user.click(button('Eigene Frist begründen'));
  expect(editor(corrected)).toHaveValue(suggestion);
  await user.clear(editor(corrected));
  await user.type(editor(corrected), 'Vom Nutzer korrigierter Grund.');
  expect(button('Eigene Frist begründen')).toBeDisabled();
  await user.click(button('Struktur prüfen'));
  expect(env.probe).toHaveBeenCalledTimes(1);
  const probe = env.probe.mock.calls[0][2];
  expect(probe.tables[0].fields.slice(0, table.fields.length)).toEqual(
    table.fields,
  );
  expect(Object.values(probe.purposes)).toEqual(
    expect.arrayContaining([
      'Vom Nutzer geprüfter eigener Zweck.',
      'Vom Nutzer korrigierter Grund.',
    ]),
  );
  expect(Object.keys(probe.purposes)).toHaveLength(
    comparisons.getAllByRole('group').length,
  );
  expect(save).not.toHaveBeenCalled();
  await user.click(button('Übernehmen'));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    action: 'schema',
    tables: probe.tables,
    purposes: probe.purposes,
  });
  expect(close).toHaveBeenCalledOnce();
});

it('does not offer a shared reason for the first mapping or a standard field draft', async () => {
  const { prepare } = await setup({ additional: false });
  expect(
    screen.queryByRole('button', { name: 'Eigene Frist begründen' }),
  ).toBeNull();
  await prepare();
  expect(
    screen.queryByRole('button', { name: 'Eigene Frist begründen' }),
  ).toBeNull();
});

it('retires reasons and disables submission when the prepared mapping is stale', async () => {
  const { user, button, prepare, profile, update } = await setup();
  await prepare();
  await user.click(button('Eigene Frist begründen'));
  await user.click(button('Struktur prüfen'));
  expect(button('Übernehmen')).toBeEnabled();
  update({ ...profile, data: { ...profile.data!, revision: 7 } });
  expect(
    screen.queryByRole('button', { name: 'Eigene Frist begründen' }),
  ).toBeNull();
  expect(
    screen.queryByRole('textbox', { name: 'Grund für das neue Feld' }),
  ).toBeNull();
  expect(button('Übernehmen')).toBeDisabled();
});

it.each([
  [
    'en-US',
    'Suggest reasons for a separate deadline',
    /^Separate evidence for Mahnfrist/u,
  ],
  ['zh-CN', '为单独的期限填写理由', /^Mahnfrist的独立凭证/u],
] as const)('localizes a proposal in %s', async (locale, title, reason) => {
  const { user, button, prepare } = await setup({ locale });
  await prepare();
  await user.click(button(title));
  expect(
    screen
      .getAllByRole('textbox')
      .some(
        (item) =>
          item instanceof HTMLTextAreaElement && reason.test(item.value),
      ),
  ).toBe(true);
});

it('only suggests reasons for a deadline the owner may still see and edit', async () => {
  const { prepare, profile, table, update } = await setup();
  await prepare();
  expect(
    screen.getByRole('button', { name: 'Eigene Frist begründen' }),
  ).toBeVisible();
  update({ ...profile, data: { ...profile.data!, canChangeTables: false } });
  expect(
    screen.queryByRole('button', { name: 'Eigene Frist begründen' }),
  ).toBeNull();
  update({
    ...profile,
    permitted: [
      { ...table, fields: table.fields.filter(({ id }) => id !== next) },
    ],
  });
  expect(
    screen.queryByRole('button', { name: 'Eigene Frist begründen' }),
  ).toBeNull();
});
