import {
  chooseTransferValue,
  chooseTransferOption,
} from './helpers/transfer-select.js';
import { useState } from 'react';
import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  caseMappingText,
  type MappingKey,
} from '../../client/locales/office-case-mapping.js';
import { CaseMappingForm } from '../../client/pages/settings/office-case-mapping-form.js';
import type { CaseInput } from '../../client/pages/settings/office-case-mapping.js';
import type {
  Column,
  Table,
} from '../../client/pages/settings/use-office-profile.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => api,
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

const table: Table = {
  id: 'area',
  name: 'Synthetische Akte',
  restricted: 'Eigentümer',
  kind: 'Eigene Tabelle',
  fields: [
    {
      id: 'deadline',
      name: 'Antwortfrist',
      type: 'Datum',
      read: true,
      write: false,
      options: {
        visible: ['Leitung'],
        recordValue: '2027-04-04',
        fieldEN: 'response',
        legacy: false,
        choices: '',
        mandatory: false,
        currency: '',
        initial: '',
        relation: '',
      },
    },
  ],
};

const required: CaseInput = {
  subject: 'Synthetische Akte',
  purpose: 'Beleg prüfen',
  source: 'Testschreiben',
  section: 'S. 1',
  version: '2',
  day: '2026-03-01',
  expires: '2099-01-01',
};

async function setup(locale = 'de-DE') {
  const t = caseMappingText(locale);
  const user = userEvent.setup();
  const prepare = vi.fn<(fields?: Column[]) => void>();
  function Form() {
    const [prepared, setPrepared] = useState(false);
    return (
      <main style={{ width: 320 }}>
        <CaseMappingForm
          profileId='profile'
          revision={1}
          table={table}
          prepare={(fields) => {
            prepare(fields);
            setPrepared(fields !== undefined);
          }}
          prepared={prepared}
          stale={false}
        />
      </main>
    );
  }
  await renderWithApp(<Form />, { locale, strictTranslations: false });
  await user.click(screen.getByRole('button', { name: t('title') }));
  for (const [key, value] of Object.entries(required)) {
    fireEvent.change(
      screen.getByLabelText(t(key as MappingKey), { exact: true }),
      { target: { value } },
    );
  }
  const button = (key: MappingKey) =>
    screen.getByRole('button', { name: t(key), exact: true });
  const select = (name: string) => screen.getByRole('combobox', { name });
  return { user, button, select, prepare };
}

it('previews optional evidence with localized values, labels the source date, and preserves input on correction', async () => {
  const { user, button, select, prepare } = await setup();
  const origin = select('Herkunft der Frist');
  const gap = select('Offene Prüfung');
  expect(origin).toHaveTextContent('Keine Angabe');
  expect(gap).toHaveTextContent('Keine Angabe');
  expect(origin).toHaveAttribute('data-value', '');
  expect(gap).toHaveAttribute('data-value', '');
  await chooseTransferValue(user, origin, 'court');
  await chooseTransferValue(user, gap, 'delivery');
  const zone = screen.getByRole('textbox', { name: 'Zeitzone (IANA)' });
  const basis = screen.getByRole('textbox', { name: 'Grundlage der Frist' });
  expect(zone).toHaveAttribute('maxlength', '100');
  expect(basis).toHaveAttribute('maxlength', '500');
  await user.type(zone, 'Europe/Berlin');
  await user.type(basis, 'Absatz vier im Testschreiben');
  expect(screen.getByRole('status')).toHaveTextContent(
    'Dringend prüfen. Eine Endfrist ist noch nicht bestätigt.',
  );
  expect(prepare).not.toHaveBeenCalled();
  await user.click(button('prepare'));
  expect(prepare).toHaveBeenCalledOnce();
  const fields = prepare.mock.calls[0][0]!;
  expect(
    Object.fromEntries(
      fields.map((column) => [
        column.options?.fieldEN,
        column.options?.recordValue,
      ]),
    ),
  ).toMatchObject({
    'case.deadlineOrigin': 'court',
    'case.deadlineGap': 'delivery',
    'case.deadlineZone': 'Europe/Berlin',
    'case.deadlineBasis': 'Absatz vier im Testschreiben',
    'case.deadlineField': 'deadline',
  });
  const preview = within(
    screen.getByText('Datumsangabe im Beleg').closest('dl')!,
  );
  expect(preview.getByText('Gericht')).toBeVisible();
  expect(preview.getByText('Zustellung fehlt')).toBeVisible();
  expect(preview.getByText('Datumsangabe im Beleg')).toBeVisible();
  expect(preview.getByText('2027-04-04')).toBeVisible();
  expect(preview.getByText('Europe/Berlin')).toBeVisible();
  expect(preview.queryByText(/^court$|^delivery$/u)).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(
    /Endfrist ist noch nicht bestätigt/u,
  );

  expect(screen.getByText(/Danach „Struktur prüfen“/)).toHaveFocus();
  await user.click(button('amend'));
  expect(select('Fristfeld')).toHaveFocus();
  expect(select('Herkunft der Frist')).toHaveAttribute('data-value', 'court');
  expect(select('Offene Prüfung')).toHaveAttribute('data-value', 'delivery');
  expect(
    screen.getByRole('textbox', { name: 'Grundlage der Frist' }),
  ).toHaveValue('Absatz vier im Testschreiben');
});

it('flags the four sensitive origins and all evidence gaps, and still accepts a mapping without optional metadata', async () => {
  const { user, button, select, prepare } = await setup();
  const origin = select('Herkunft der Frist');
  const gap = select('Offene Prüfung');
  for (const option of ['court', 'authority', 'agreement', 'lawyer']) {
    await chooseTransferValue(user, origin, option);
    expect(screen.getByRole('status')).toHaveTextContent(/Dringend prüfen/u);
  }
  await chooseTransferValue(user, origin, 'other');
  expect(screen.queryByRole('status')).toBeNull();
  for (const option of ['delivery', 'uncertain', 'attachment']) {
    await chooseTransferValue(user, gap, option);
    expect(screen.getByRole('status')).toHaveTextContent(/Dringend prüfen/u);
  }
  await chooseTransferValue(user, origin, '');
  await chooseTransferValue(user, gap, '');
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(button('prepare'));
  const fields = prepare.mock.calls[0][0]!;
  expect(
    fields.some((column) =>
      /deadline(Origin|Gap|Zone|Basis)$/u.test(column.options?.fieldEN ?? ''),
    ),
  ).toBe(false);
  expect(screen.getByText('Antwortfrist · 2027-04-04')).toBeVisible();
});

it.each([
  [
    'en-US',
    'Deadline source',
    'Evidence to check',
    'Authority',
    'Attachment missing',
    /Review urgently/u,
  ],
  ['zh-CN', '期限来源', '待核查的凭证', '主管机关', '缺少附件', /请尽快核查/u],
] as const)(
  'shows localized selection and preview values in %s',
  async (locale, origin, gap, source, evidenceGap, status) => {
    const { user, button, select } = await setup(locale);
    await chooseTransferOption(user, select(origin), source);
    expect(select(origin)).toHaveAttribute('data-value', 'authority');
    await chooseTransferOption(user, select(gap), evidenceGap);
    expect(select(gap)).toHaveAttribute('data-value', 'attachment');
    await user.click(button('prepare'));
    expect(screen.getByText(source, { exact: true })).toBeVisible();
    expect(screen.getByText(evidenceGap, { exact: true })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(status);
  },
);

it('keeps entered evidence details in the draft when the time-zone name is invalid', async () => {
  const { user, button, select, prepare } = await setup();
  await chooseTransferValue(user, select('Herkunft der Frist'), 'agreement');
  const zone = screen.getByRole('textbox', { name: 'Zeitzone (IANA)' });
  await user.type(zone, 'Synthetic/Not-A-Zone');
  await user.click(button('prepare'));
  expect(prepare).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Bitte alle Werte und das Ende des Zugriffs prüfen.',
  );
  expect(zone).toHaveValue('Synthetic/Not-A-Zone');
  expect(select('Herkunft der Frist')).toHaveAttribute(
    'data-value',
    'agreement',
  );
  await user.clear(zone);
  await user.type(zone, 'Europe/Berlin');
  expect(screen.queryByRole('alert')).toBeNull();
  await user.click(button('prepare'));
  expect(prepare).toHaveBeenCalledOnce();
});

it('requires a new selection when the version behind a selected profile copy changes', async () => {
  const { user, button, select, prepare } = await setup();
  const original = { id: 'one-copy', name: 'Schreiben.pdf', version: 'v1' };
  api
    .mockResolvedValueOnce({ data: { caseFiles: [original] } })
    .mockResolvedValueOnce({
      data: { caseFiles: [{ ...original, version: 'v2' }] },
    })
    .mockResolvedValueOnce({
      data: { caseFiles: [{ ...original, version: 'v2' }] },
    });
  await user.click(button('copy'));
  const picker = select('Profilkopie wählen');
  await chooseTransferValue(user, picker, original.id);
  expect(screen.getByLabelText('Fassung', { exact: true })).toHaveValue('v1');
  await user.click(button('prepare'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/neue Fassung/);
  expect(prepare).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Fundstelle', { exact: true })).toHaveValue('');
  expect(button('prepare')).toBeDisabled();
  await chooseTransferValue(user, picker, original.id);
  expect(screen.getByLabelText('Fassung', { exact: true })).toHaveValue('v2');
  await user.type(screen.getByLabelText('Fundstelle', { exact: true }), 'S. 2');
  await user.click(button('prepare'));
  await waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  expect(prepare.mock.calls[0][0]).toContainEqual(
    expect.objectContaining({
      options: expect.objectContaining({
        fieldEN: 'case.version',
        recordValue: 'v2',
      }),
    }),
  );
});
