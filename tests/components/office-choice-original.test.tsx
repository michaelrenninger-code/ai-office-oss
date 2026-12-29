import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  OfficeOriginalPicker,
  type OfficeOriginal,
} from '../../client/pages/settings/office-original-picker.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

function mail(index: number, label = 'Zeichnung ' + index): OfficeOriginal {
  return {
    id: 'mail-' + index,
    kind: 'mail',
    label,
    version: 'a'.repeat(64),
    refs: ['synthetic-reference-' + index],
    source: JSON.stringify(practiceCases['demometal-project'].source),
    token: 'mail-token-' + index,
  };
}

function document(index: number, version: string): OfficeOriginal {
  return {
    id: 'certificate-' + index,
    kind: 'document',
    label: 'Zeugnis Z4',
    version,
    refs: ['Seite 2, Zeile ' + index],
    source: JSON.stringify(practiceCases['np-batch'].source),
    token: 'document-token-' + index,
  };
}

function picker(
  options: OfficeOriginal[],
  select = vi.fn(),
  original?: OfficeOriginal,
  disabled = false,
) {
  return (
    <OfficeOriginalPicker
      language='de-DE'
      options={options}
      select={select}
      original={original}
      disabled={disabled}
    />
  );
}

it('filters many demometal-project originals, keeps the full authorized list reachable and restores the selected page', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  const chosen = mail(12, 'Änderungszeichnung Nord');
  const originals = [
    ...Array.from({ length: 11 }, (_, i) => mail(i + 1)),
    chosen,
  ];
  const view = render(picker(originals, select));
  const search = screen.getByRole('textbox', { name: 'Treffer durchsuchen' });
  expect(search).toHaveFocus();
  expect(
    within(screen.getByRole('list')).getAllByRole('listitem'),
  ).toHaveLength(8);
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  expect(search).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('9–12 von 12');
  await user.type(search, 'nord anderungszeichnung');
  expect(search).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent('Treffer: 1');
  const selectedControl = screen.getByRole('button', {
    name: 'Übernehmen · Änderungszeichnung Nord',
  });
  await user.click(selectedControl);
  expect(select).toHaveBeenCalledExactlyOnceWith(chosen);
  view.unmount();
  render(picker(originals, select, chosen));
  const returned = screen.getByRole('button', {
    name: 'Übernehmen · Änderungszeichnung Nord',
  });
  expect(returned).toHaveFocus();
  expect(returned).toHaveAttribute('aria-pressed', 'true');
  await user.type(
    screen.getByRole('textbox', { name: 'Treffer durchsuchen' }),
    'unbekannt',
  );
  expect(screen.getByRole('status')).toHaveTextContent('Keine Treffer');
  await user.click(screen.getByRole('button', { name: 'Suche leeren' }));
  expect(
    screen.getByRole('textbox', { name: 'Treffer durchsuchen' }),
  ).toHaveFocus();
  expect(select).toHaveBeenCalledTimes(1);
});

it('distinguishes np-batch certificate editions and opens technical evidence on demand', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  const first = document(1, 'v1');
  const second = document(2, 'v2');
  render(picker([second, first], select));
  const choice = screen.getByRole('button', {
    name: 'Übernehmen · Zeugnis Z4 · Dokument · Fassung v2',
  });
  const detail = screen.getByRole('button', {
    name: 'Fassung und Fundstellen · Zeugnis Z4 · Dokument · Fassung v2',
  });
  expect(screen.queryByText(second.refs[0])).toBeNull();
  expect(screen.queryByText(second.id)).toBeNull();
  await user.click(detail);
  expect(screen.getByText(second.refs[0])).toBeVisible();
  expect(screen.getByText(second.id)).toBeVisible();
  expect(screen.queryByText(first.refs[0])).toBeNull();
  await user.keyboard('{Escape}');
  expect(detail).toHaveFocus();
  expect(screen.queryByText(second.refs[0])).toBeNull();
  await user.click(choice);
  expect(select).toHaveBeenCalledExactlyOnceWith(second);
});

it('clears a withdrawn matching original and refocuses the search without selecting its neighbour', async () => {
  const user = userEvent.setup();
  const select = vi.fn();
  const first = mail(1, 'Nord');
  const withdrawn = mail(2, 'Nord');
  const attachment = {
    ...mail(3, 'Nord'),
    mail: {
      accountId: 'account',
      messageId: first.id,
      attachmentId: 'attachment',
    },
  };
  const view = render(
    picker([first, withdrawn, attachment], select, withdrawn),
  );
  expect(
    screen.getByRole('button', {
      name: /Übernehmen · Nord · E-Mail · Gleichnamiger Treffer 2 von 2/u,
    }),
  ).toHaveFocus();
  expect(
    screen.getByRole('button', { name: 'Übernehmen · Nord · Mailanhang' }),
  ).toBeVisible();
  await user.click(
    screen.getByRole('button', {
      name: /Fassung und Fundstellen · Nord · E-Mail · Gleichnamiger Treffer 2 von 2/u,
    }),
  );
  expect(screen.getByText(withdrawn.refs[0])).toBeVisible();

  view.rerender(picker([first, attachment], select, withdrawn, true));
  expect(screen.queryByText(withdrawn.refs[0])).toBeNull();
  expect(screen.queryByRole('button', { pressed: true })).toBeNull();
  const search = screen.getByRole('textbox', { name: 'Treffer durchsuchen' });
  expect(search).toHaveFocus();
  const remaining = screen.getByRole('button', {
    name: 'Übernehmen · Nord · E-Mail',
  });
  expect(remaining).toBeDisabled();
  await user.click(remaining);
  view.rerender(picker([], select, undefined, true));
  expect(
    screen.getByRole('heading', { name: 'Original auswählen' }),
  ).toHaveFocus();
  expect(screen.getByRole('status')).toHaveTextContent(
    'keine passenden Originale',
  );
  expect(select).not.toHaveBeenCalled();
});
