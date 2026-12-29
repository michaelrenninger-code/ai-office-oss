import { renderWithApp } from '@nocobase/app-testing/client';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import {
  OfficeEvidenceInput,
  OfficeEvidenceReadback,
} from '../../client/pages/settings/office-evidence-input.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

it('shows editable np-calloff row context and leaves raw lines unchanged through nested Escape and reopen', async () => {
  const user = userEvent.setup();
  const raw = '01  22 t 2026-04-24\r\n02\t12\tt\t2026-04-25';
  const starting = JSON.stringify({
    ...practiceCases['np-calloff'].source,
    documents: [
      {
        id: 'B-423',
        version: 'v1',
        kind: 'Lieferung',
        received: '2026-04-25T10:00:00Z',
        original: raw,
      },
    ],
  });
  const changed = vi.fn<(value: string) => void>();
  function Fixture() {
    const [source, setSource] = useState(starting);
    return (
      <OfficeEvidenceInput
        check='np-calloff'
        source={source}
        language='de-DE'
        onChange={(value) => {
          changed(value);
          setSource(value);
        }}
      />
    );
  }
  await renderWithApp(<Fixture />, { locale: 'de-DE' });
  const documents = within(screen.getByRole('group', { name: 'Dokumente' }));
  const document = documents.getByRole('button', {
    name: 'Eintrag 1 · Lieferung',
  });
  expect(document).toHaveAccessibleDescription(/B-423.*10:00:00 UTC.*v1/u);
  await user.click(document);
  const position = documents.getByRole('button', { name: 'Eintrag 2 · 02' });
  expect(position).toHaveAccessibleDescription('12 t · 2026-04-25');
  await user.click(position);
  const amount = documents.getByRole('textbox', { name: 'Menge' });
  amount.focus();
  await user.keyboard('{Escape}');
  expect(position).toHaveFocus();
  expect(position).toHaveAttribute('aria-expanded', 'false');
  expect(document).toHaveAttribute('aria-expanded', 'true');
  await user.keyboard('{Escape}');
  expect(document).toHaveFocus();
  expect(document).toHaveAttribute('aria-expanded', 'false');
  expect(changed).not.toHaveBeenCalled();

  await user.keyboard('{Enter}');
  await user.click(position);
  fireEvent.change(documents.getByRole('textbox', { name: 'Menge' }), {
    target: { value: '12,5' },
  });
  expect(
    JSON.parse(changed.mock.lastCall?.[0] ?? '{}').documents[0].original,
  ).toBe('01  22 t 2026-04-24\r\n02\t12.5\tt\t2026-04-25');
});

it('shows np-batch editions and exact row context while Escape closes only the active detail layer', async () => {
  const user = userEvent.setup();
  const source = JSON.stringify({
    position: 2,
    article: 'A9',
    batch: 'C3',
    documents: [
      {
        id: 'Z4',
        version: 'v1',
        reference: 'v1',
        rows: [
          {
            position: 2,
            article: 'A9',
            batch: 'C3',
            location: 'Seite 2, Zeile 1',
            reference: 'ref-C3',
          },
          {
            position: 2,
            article: 'A9',
            batch: 'C30',
            location: 'Seite 2, Zeile 3',
            reference: 'ref-C30',
          },
        ],
      },
      { id: 'Z4', version: 'v2', reference: 'v2', rows: [] },
    ],
  });
  await renderWithApp(
    <OfficeEvidenceReadback
      check='np-batch'
      source={source}
      language='de-DE'
    />,
  );
  const first = screen.getByRole('button', { name: 'Eintrag 1 · Z4' });
  const second = screen.getByRole('button', { name: 'Eintrag 2 · Z4' });
  expect(first).toHaveAccessibleDescription('v1');
  expect(second).toHaveAccessibleDescription('v2');
  await user.click(first);
  const row = screen.getByRole('button', { name: 'Eintrag 1 · A9' });
  expect(row).toHaveAccessibleDescription('C3 · Seite 2, Zeile 1');
  expect(
    screen.getByRole('button', { name: 'Eintrag 2 · A9' }),
  ).toHaveAccessibleDescription('C30 · Seite 2, Zeile 3');
  await user.click(row);
  expect(screen.getByText('ref-C3')).toBeVisible();
  expect(screen.queryByText('ref-C30')).toBeNull();
  await user.keyboard('{Escape}');
  expect(row).toHaveFocus();
  expect(first).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByText('ref-C3')).toBeNull();
  await user.keyboard('{Escape}');
  expect(first).toHaveFocus();
  expect(first).toHaveAttribute('aria-expanded', 'false');
  expect(second).toHaveAttribute('aria-expanded', 'false');
});
