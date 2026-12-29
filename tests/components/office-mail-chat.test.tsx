import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { MailChat } from '../../client/pages/settings/office-mail-chat.js';
import { Clarify } from '../../client/pages/settings/office-mail-link.js';
import { previewConfig } from '../../client/pages/settings/office-preview-config.js';

vi.mock('@nocobase/i18n/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ i18n: { language: 'de-DE' } }),
}));

const sample = previewConfig({
  account: 'account-a',
  scope: 'scope-a',
  primary: 'North Works',
  second: 'South Works',
  num: 'K-17',
  code: 'PO 4719',
  brand: 'Workshop',
  site: 'Ulm',
  sender: 'team@workshop.example.test',
  forward: 'receiver@workshop.example.test',
  signature: 'Workshop team',
  allowPrice: '1',
});
const letters = [
  { id: 'M-82', subject: 'North order', address: 'north@buyer.example.test' },
  { id: 'M-83', subject: 'South order', address: 'south@buyer.example.test' },
];
const profile = {
  data: {
    profileId: 'profile-a',
    revision: 1,
    proof: {
      kind: 'proposal',
      target: {
        tableId: 'orders',
        fieldId: 'date',
        rowId: 'line-2',
        value: '2027-01-12',
      },
      original: {
        sender: letters[0].address,
        messageId: 'M-82',
        tenantId: 'tenant-a',
        receivedAt: Date.UTC(2026, 11, 18),
        numberRangeId: sample.scope,
        accountId: sample.account,
        documentId: 'doc-a',
        location: 'page-2',
        customerNumber: 'K-17',
      },
      relationshipId: 'relationship-a',
      companyId: 'company-a',
      contactId: 'contact-a',
      orderId: 'order-a',
      confirmedDate: '2027-01-10',
    },
  },
} as ComponentProps<typeof MailChat>['profile'];
const chatProps = {
  launch: null,
  profileName: 'Workshop',
  question: false,
  sourceBlocked: false,
  navigate: vi.fn(),
  letters,
  sample,
  selection: ['M-82'],
  profile,
  close: vi.fn(),
};

async function ask(user: ReturnType<typeof userEvent.setup>, question: string) {
  const box = screen.getByRole('textbox', { name: 'Im Fachchat fragen' });
  await user.clear(box);
  await user.type(box, question);
  await user.click(screen.getByRole('button', { name: 'Frage stellen' }));
}

it('keeps the preparation, attachment and return path on the exact message', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<MailChat {...chatProps} />);
  await ask(user, 'Antwort nur für die zweite Position vorbereiten');
  const prepared = screen.getByText('Entwurf · kein Versand').parentElement!;
  expect(prepared).toHaveFocus();
  expect(prepared).toHaveTextContent(letters[0].address);
  expect(prepared).toHaveTextContent('Nur Position 02');

  await user.click(
    within(prepared).getByRole('button', { name: 'Anhang prüfen' }),
  );
  expect(screen.getByRole('heading', { name: 'Originalbeleg' })).toBeVisible();
  expect(screen.getByText('PDF · Seite 2')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Zur Mail' }));
  expect(
    screen.getByRole('heading', { name: 'Originalnachricht · M-82' }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('heading', { name: 'Originalbeleg' })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(prepared).toHaveFocus();

  rerender(<MailChat {...chatProps} selection={['M-83']} />);
  expect(screen.queryByText('Entwurf · kein Versand')).not.toBeInTheDocument();
  await ask(user, 'Antwort vorbereiten');
  const next = screen.getByText('Entwurf · kein Versand').parentElement!;
  expect(next).toHaveTextContent(letters[1].address);
  expect(next).toHaveTextContent('Ohne Anhang');
  expect(within(next).queryByText(letters[0].address)).not.toBeInTheDocument();
  await user.click(
    within(next).getByRole('button', { name: 'Originalnachricht' }),
  );
  expect(
    screen.getByRole('heading', { name: 'Originalnachricht · M-83' }),
  ).toBeVisible();
  expect(screen.queryByText('PDF · Seite 2')).not.toBeInTheDocument();

  rerender(
    <MailChat
      {...chatProps}
      selection={['M-83']}
      sample={{ ...sample, read: '0' }}
    />,
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Quelle nicht freigegeben',
  );
  expect(screen.queryByText(letters[1].address)).not.toBeInTheDocument();
});

it('withdraws a preparation on attachment removal and rejects missing approval', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<MailChat {...chatProps} />);
  await ask(user, 'Antwort vorbereiten');
  await user.click(screen.getByRole('button', { name: 'Anhang', exact: true }));
  expect(screen.queryByText('Entwurf · kein Versand')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Frage stellen' }));
  expect(screen.getByText('Ohne Anhang')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Verwerfen' }));
  expect(screen.queryByText('Entwurf · kein Versand')).not.toBeInTheDocument();
  rerender(<MailChat {...chatProps} sample={{ ...sample, approve: '0' }} />);
  await ask(user, 'Antwort vorbereiten');
  expect(
    screen.getByText('Aktion oder Quelle nicht freigegeben.'),
  ).toBeVisible();
  expect(screen.queryByText('Entwurf · kein Versand')).not.toBeInTheDocument();
});

it('returns from a rule confirmation to the question and withdraws a stale confirmation', async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const props = {
    sample,
    address: letters[0].address,
    suggest: vi.fn(),
    sent: false,
    save,
    close: vi.fn(),
    problem: 'Bitte prüfen.',
  };
  const { rerender } = render(<Clarify {...props} />);
  const prepare = async () => {
    await user.click(screen.getByRole('button', { name: /North Works/u }));
    await user.click(
      screen.getByRole('switch', { name: 'Zuordnung künftig speichern' }),
    );
    await user.click(screen.getByRole('button', { name: 'Übermitteln' }));
  };
  await prepare();
  expect(
    screen.getByRole('heading', { name: 'Regel künftig anwenden?' }),
  ).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Zurück' }));
  expect(
    screen.getByRole('heading', { name: 'Welche Firma gehört zum Beleg?' }),
  ).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Übermitteln' }));
  const withdrawn = screen.getByRole('button', { name: 'Regel bestätigen' });
  rerender(<Clarify {...props} sample={{ ...sample, allowRules: '0' }} />);
  fireEvent.click(withdrawn);
  expect(save).not.toHaveBeenCalled();

  rerender(<Clarify {...props} />);
  await prepare();
  await user.dblClick(screen.getByRole('button', { name: 'Nur dieses Mal' }));
  expect(save).toHaveBeenCalledExactlyOnceWith('B-17', false);
});
