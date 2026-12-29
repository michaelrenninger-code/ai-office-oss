import { renderWithApp } from '@nocobase/app-testing/client';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type {
  AssignedMail,
  MailRow,
  MailSignatureResult,
  OfficeClient,
} from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { AssignedMailRow } from '../../client/pages/assignment-preview/AssignedMailRow.js';

type Finding = MailSignatureResult['findings'][number];
const row: MailRow = {
  id: 'mail',
  account: 'mailbox',
  revision: 'mail-v1',
  alias: '',
  ambiguous: false,
  subject: 'Synthetische Ablage',
  sender: 'Musterperson',
  address: 'test@synthetic.example',
  received: '2026-12-26T14:00:00Z',
};
const original: AssignedMail = {
  ...row,
  body: 'Synthetischer Originaltext',
  profile: { id: 'profile', name: 'Synthetisches Profil' },
  actions: [
    {
      id: 'mail.signature',
      version: 1,
      status: 'available',
      sourceRevision: 'stamp-1',
    },
  ],
};
const evaluated = (findings: Finding[]): MailSignatureResult => ({
  status: 'completed',
  action: 'mail.signature',
  version: 1,
  findings,
});
const phone: Finding = {
  field: 'phone',
  value: '+49 123 456',
  line: 3,
  quality: 'plausible',
  change: {
    target: 'contacts',
    name: 'Musterperson',
    field: 'phone',
    current: '+49 000 111',
    proof: 'proof-one',
  },
};
const site: Finding = {
  field: 'website',
  value: 'https://synthetic.example',
  line: 8,
  quality: 'uncertain',
};
const email: Finding = {
  field: 'email',
  value: 'test@synthetic.example',
  line: 12,
  quality: 'conflict',
};

async function setup({
  findings = [phone, site, email],
  locale = 'de-DE',
  writable = true,
}: {
  findings?: Finding[];
  locale?: string;
  writable?: boolean;
} = {}) {
  const user = userEvent.setup();
  const t = inboxText(locale);
  const assignedMail = vi.fn<NonNullable<OfficeClient['assignedMail']>>(
    async () => original,
  );
  const runMailAction = vi.fn<NonNullable<OfficeClient['runMailAction']>>(
    async () => evaluated(findings),
  );
  const applySignatureChange = vi.fn<
    NonNullable<OfficeClient['applySignatureChange']>
  >(async () => ({ id: 'test-receipt' }));
  const api = {
    assignedMail,
    runMailAction,
    applySignatureChange: writable ? applySignatureChange : undefined,
  } as OfficeClient;
  const tree = (item = row, service = api) => (
    <ul className='w-80 max-w-full'>
      <AssignedMailRow
        row={item}
        api={service}
        profileId={original.profile.id}
        t={t}
        date={(value) => value}
      />
    </ul>
  );
  const app = await renderWithApp(tree(), { locale });
  const button = (label: string) =>
    screen.getByRole('button', { name: label, exact: true });
  const open = async () => user.click(button(t('openOriginal')));
  const run = async () =>
    user.click(
      await screen.findByRole('button', { name: t('sign'), exact: true }),
    );
  async function review() {
    await user.click(
      await screen.findByRole('button', {
        name: new RegExp(t('signReviewChange')),
      }),
    );
    return within(await screen.findByRole('alertdialog'));
  }
  return {
    user,
    button,
    t,
    open,
    run,
    review,
    assignedMail,
    runMailAction,
    applySignatureChange,
    rerender: (item: MailRow, service = api) =>
      app.rerender(tree(item, service)),
  };
}

it('groups aliases by field, sorts source lines and labels quality while preserving legacy results and long values', async () => {
  const long = 'a'.repeat(156) + '@synthetic.example';
  const many = Array.from({ length: 170 }, (_, i) => ({
    field: 'email',
    value: i === 169 ? long : `person-${i}@synthetic.example`,
    line: 30 + i,
  }));
  const { open, run, applySignatureChange } = await setup({
    writable: false,
    findings: [
      {
        ...phone,
        field: 'tel',
        value: '+49 987 654',
        line: 10,
        quality: undefined,
      },
      email,
      site,
      phone,
      ...many,
    ],
  });
  await open();
  await run();
  const group = await screen.findByRole('list', { name: 'Telefon' });
  const entries = within(group).getAllByRole('listitem');
  expect(entries).toHaveLength(2);
  expect(entries[0]).toHaveTextContent('Telefon · +49 123 456 · Zeile 3');
  expect(entries[0]).toHaveTextContent('Plausibel');
  expect(entries[1]).toHaveTextContent('Telefon · +49 987 654 · Zeile 10');
  expect(entries[1]).toHaveTextContent('Nicht bewertet');
  expect(
    within(screen.getByRole('list', { name: 'Website' })).getByText('Unsicher'),
  ).toBeVisible();
  const addresses = within(
    screen.getByRole('list', { name: 'E-Mail-Adresse' }),
  );
  expect(addresses.getByText('Widersprüchlich')).toBeVisible();
  expect(addresses.getAllByRole('listitem')).toHaveLength(171);
  expect(addresses.getByText(new RegExp(long))).toHaveClass('wrap-anywhere');
  expect(screen.queryByRole('button', { name: /Änderung prüfen/ })).toBeNull();
  expect(applySignatureChange).not.toHaveBeenCalled();
});

it('checks the exact individual change, requires confirmation, and clears all prior proposals after a receipt', async () => {
  const {
    user,
    button,
    open,
    run,
    review,
    assignedMail,
    runMailAction,
    applySignatureChange,
  } = await setup({ findings: [phone, { ...site, change: phone.change }] });
  const pending = Promise.withResolvers<{ id: string }>();
  applySignatureChange.mockReturnValueOnce(pending.promise);
  await open();
  await run();
  expect(applySignatureChange).not.toHaveBeenCalled();
  let dialog = await review();
  expect(dialog.getByText('Kontakt · Musterperson')).toBeVisible();
  expect(dialog.getByText('Telefon')).toBeVisible();
  expect(dialog.getByText('+49 000 111')).toBeVisible();
  expect(dialog.getByText('+49 123 456')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(applySignatureChange).not.toHaveBeenCalled();
  dialog = await review();
  await user.click(dialog.getByRole('button', { name: 'Änderung bestätigen' }));
  expect(
    dialog.getByRole('button', { name: 'Änderung bestätigen' }),
  ).toBeDisabled();
  expect(applySignatureChange).toHaveBeenCalledExactlyOnceWith(
    {
      id: row.id,
      account: row.account,
      revision: row.revision,
      profileId: original.profile.id,
    },
    'proof-one',
  );
  await act(async () => pending.resolve({ id: 'test-receipt' }));
  expect(
    await screen.findByText('Änderung bestätigt · Beleg test-receipt'),
  ).toBeVisible();
  expect(screen.queryByText(/Telefon ·/)).toBeNull();
  expect(screen.queryByText(/Website ·/)).toBeNull();
  assignedMail.mockResolvedValueOnce({
    ...original,
    actions: [{ ...original.actions[0], sourceRevision: 'stamp-after' }],
  });
  runMailAction.mockResolvedValueOnce(
    evaluated([{ ...phone, change: undefined }]),
  );
  await user.click(button('Original erneut prüfen'));
  await run();
  expect(await screen.findByText(/Telefon ·/)).toBeVisible();
  expect(runMailAction.mock.lastCall?.[1].sourceRevision).toBe('stamp-after');
  expect(screen.queryByRole('button', { name: /Änderung prüfen/ })).toBeNull();
});

it.each([409, 403])(
  'clears proofs on change rejection %s and shows no receipt',
  async (status) => {
    const {
      user,
      button,
      open,
      run,
      review,
      assignedMail,
      applySignatureChange,
    } = await setup();
    applySignatureChange.mockRejectedValueOnce({ status });
    assignedMail
      .mockResolvedValueOnce(original)
      .mockRejectedValueOnce({ status: 403 });
    await open();
    await run();
    const dialog = await review();
    await user.click(
      dialog.getByRole('button', { name: 'Änderung bestätigen' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      status === 409
        ? 'Der Stand hat sich geändert'
        : 'Diese Aktion ist für die aktuelle Auswahl nicht verfügbar',
    );
    expect(screen.queryByText(/Beleg/)).toBeNull();
    expect(screen.queryByText(/Telefon ·/)).toBeNull();
    await user.click(button('Original erneut prüfen'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nachricht ist nicht verfügbar',
    );
    expect(screen.queryByText(original.body)).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Signatur auswerten' }),
    ).toBeNull();
  },
);

it('ignores a delayed result after a re-open and requests the changed original before a new analysis', async () => {
  const pending = Promise.withResolvers<MailSignatureResult>();
  const { user, button, open, run, assignedMail, runMailAction } =
    await setup();
  assignedMail
    .mockResolvedValueOnce(original)
    .mockResolvedValueOnce({
      ...original,
      body: 'Geändertes Original',
      actions: [{ ...original.actions[0], sourceRevision: 'stamp-2' }],
    });
  runMailAction
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(evaluated([]));
  await open();
  await run();
  await user.click(button('Originalnachricht schließen'));
  await open();
  expect(await screen.findByText('Geändertes Original')).toBeVisible();
  await act(async () => pending.resolve(evaluated([phone])));
  expect(screen.queryByText(/Telefon ·/)).toBeNull();
  await run();
  expect(
    await screen.findByText('Keine belegten Angaben verfügbar.'),
  ).toBeVisible();
  expect(runMailAction.mock.lastCall?.[1].sourceRevision).toBe('stamp-2');
});

it.each([
  ['en-US', 'Email address', 'Conflicting', 'Confirm record change'],
  ['zh-CN', '电子邮件地址', '有冲突', '确认资料更改'],
])(
  'localizes field and quality groups and the confirmation for %s',
  async (locale, field, quality, confirmation) => {
    const { open, run, review } = await setup({ locale });
    await open();
    await run();
    expect(
      within(await screen.findByRole('list', { name: field })).getByText(
        quality,
      ),
    ).toBeVisible();
    expect(
      (await review()).getByRole('heading', { name: confirmation }),
    ).toBeVisible();
  },
);
