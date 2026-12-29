import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { OfficeAgentProposal } from '../../client/pages/settings/office-agent-proposal.js';
import { proposeAgentFields } from '../../client/pages/settings/office-agent-request.js';
import { withdrawTrialAccess } from '../../client/pages/settings/office-trial-access.js';
import { agentProposalCopy } from '../../client/locales/office-agent-proposal.js';
import type {
  OfficeAgentProposalInput,
  OfficeAgentProposalResult,
} from '../../server/providers/crm/office-editor-store-agent-proposal.js';

const subject = {
  expectedUserId: 'owner-fixture',
  profileId: 'b6f78d14-cfa7-424b-b85e-0684c899f3db',
  slot: 'd20000000001',
  expected: 'a'.repeat(64),
  modelStamp: 'b'.repeat(64),
};
const original = {
  Name: 'Auftragsprüfung',
  Aufgabe: 'Artikel prüfen',
  Anweisung: 'Nur synthetische Eingaben.',
  Modell: 'Kompakt',
  Skills: 'Abgleich',
  Tabellen: 'Lesen',
  systemPrompt: 'protected-fixture',
};
const base = {
  access: 'edit' as const,
  defaultValue: null,
  dependsOn: [],
  purpose: 'A fixture description',
  required: true,
};
const description: Extract<
  OfficeAgentProposalResult,
  { status: 'description' }
> = {
  status: 'description',
  object: 'agent',
  operation: 'update',
  expected: subject.expected,
  modelStamp: subject.modelStamp,
  manualOnly: ['Save the draft'],
  fields: [
    { ...base, id: 'task', field: 'Aufgabe', kind: 'text', limit: 2000 },
    {
      ...base,
      id: 'model',
      field: 'Modell',
      kind: 'select',
      currentValue: 'bound-compact',
      options: [
        { id: 'bound-compact', label: 'Schnelle Prüfung' },
        { id: 'bound-analysis', label: 'Prüfung mit Analyse' },
      ],
    },
    {
      ...base,
      id: 'skills',
      field: 'Skills',
      kind: 'multiple',
      required: false,
      currentValue: ['bound-reconcile'],
      options: [{ id: 'bound-reconcile', label: 'Einträge abgleichen' }],
    },
    {
      ...base,
      id: 'tools',
      field: 'Werkzeuge',
      kind: 'multiple',
      required: false,
      access: 'reduce',
      currentValue: [],
      options: [],
    },
  ],
};
const patch = { Aufgabe: 'Positionen zuordnen', Modell: 'Analyse', Skills: '' };
const diff = [
  { field: 'Aufgabe', before: original.Aufgabe, after: patch.Aufgabe },
  { field: 'Modell', before: original.Modell, after: patch.Modell },
  { field: 'Skills', before: original.Skills, after: patch.Skills },
];
const reviewId = 'c'.repeat(64);
const review = { status: 'review', reviewId, diff } as const;

function proposalSend(
  input: OfficeAgentProposalInput,
): Promise<OfficeAgentProposalResult> {
  if (input.action === 'describe') return Promise.resolve(description);
  if (input.action === 'preview') return Promise.resolve({ ...review });
  return Promise.resolve({ ...review, status: 'accepted', patch });
}

it('opens only the described fields, uses option IDs, keeps choices when going back, and applies before the separate save', async () => {
  const user = userEvent.setup();
  const send = vi.fn(proposalSend);
  const save = vi.fn();
  const manual = vi.fn();
  function Editor() {
    const [value, setValue] = useState(original);
    return (
      <>
        <output aria-label='Formularaufgabe'>{value.Aufgabe}</output>
        <button type='button' onClick={() => save(value)}>
          Agent speichern
        </button>
        <OfficeAgentProposal
          subject={subject}
          profileName='Prüfprofil'
          value={value}
          copy={agentProposalCopy('en-US')}
          send={send}
          propose={proposeAgentFields}
          manual={manual}
          apply={(_target, previous, changes) => {
            setValue({ ...previous, ...changes } as typeof original);
            return true;
          }}
        />
      </>
    );
  }
  render(<Editor />);
  await user.click(
    screen.getByRole('button', { name: 'Open building blocks' }),
  );
  expect(screen.queryByText('protected-fixture')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Lokal' })).toBeNull();
  expect(send.mock.calls[0][0].draft).not.toHaveProperty('systemPrompt');

  await user.click(await screen.findByRole('button', { name: 'Modell' }));
  let dialog = screen.getByRole('dialog', { name: 'Modell' });
  expect(
    within(dialog).getByRole('radio', { name: 'Schnelle Prüfung' }),
  ).toBeChecked();
  await user.click(
    within(dialog).getByRole('radio', { name: 'Prüfung mit Analyse' }),
  );
  await user.click(
    within(dialog).getByRole('button', { name: 'Add to proposal' }),
  );

  await user.click(screen.getByRole('button', { name: 'Skills' }));
  dialog = screen.getByRole('dialog', { name: 'Skills' });
  const selected = within(dialog).getByRole('checkbox', {
    name: 'Einträge abgleichen',
  });
  expect(selected).toBeChecked();
  await user.click(selected);
  await user.click(
    within(dialog).getByRole('button', { name: 'Add to proposal' }),
  );

  await user.click(screen.getByRole('button', { name: 'Aufgabe' }));
  dialog = screen.getByRole('dialog', { name: 'Aufgabe' });
  const task = within(dialog).getByRole('textbox');
  expect(task).toHaveValue(original.Aufgabe);
  await user.clear(task);
  await user.type(task, 'Positionen zuordnen');
  await user.click(
    within(dialog).getByRole('button', { name: 'Add to proposal' }),
  );

  await user.click(screen.getByRole('button', { name: 'Werkzeuge' }));
  dialog = screen.getByRole('dialog', { name: 'Werkzeuge' });
  expect(within(dialog).queryByRole('checkbox')).toBeNull();
  await user.keyboard('{Escape}');

  await user.click(screen.getByRole('button', { name: 'Review changes' }));
  expect(
    await screen.findByRole('heading', { name: 'Review the proposal' }),
  ).toHaveFocus();
  expect(send.mock.calls[1][0]).toMatchObject({
    action: 'preview',
    subject,
    changes: { model: 'bound-analysis', skills: [], task: patch.Aufgabe },
  });
  expect(screen.getByLabelText('Formularaufgabe')).toHaveTextContent(
    original.Aufgabe,
  );
  await user.click(screen.getByRole('button', { name: 'Back to changes' }));
  expect(screen.getByText('Prüfung mit Analyse')).toBeVisible();
  expect(screen.getByText(patch.Aufgabe)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Review changes' }));
  await user.click(
    await screen.findByRole('button', { name: 'Apply to form' }),
  );
  expect(send.mock.calls.at(-1)?.[0]).toMatchObject({
    action: 'accept',
    subject,
    reviewId,
    confirm: true,
  });
  expect(screen.getByLabelText('Formularaufgabe')).toHaveTextContent(
    patch.Aufgabe,
  );
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Agent speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...original, ...patch });
});

it('withdraws authorized options and aborts a pending review when profile access changes', async () => {
  const user = userEvent.setup();
  const eventual = Promise.withResolvers<OfficeAgentProposalResult>();
  const send = vi.fn((input: OfficeAgentProposalInput, _signal: AbortSignal) =>
    input.action === 'describe'
      ? Promise.resolve(description)
      : eventual.promise,
  );
  const apply = vi.fn(() => true);
  render(
    <OfficeAgentProposal
      subject={subject}
      profileName='Prüfprofil'
      value={original}
      copy={agentProposalCopy('en-US')}
      send={send}
      propose={proposeAgentFields}
      manual={() => {}}
      apply={apply}
    />,
  );
  await user.click(
    screen.getByRole('button', { name: 'Open building blocks' }),
  );
  expect(await screen.findByRole('button', { name: 'Modell' })).toBeVisible();
  expect(screen.getByLabelText('Requested change')).toBeVisible();
  await user.type(
    screen.getByLabelText('Requested change'),
    'Aufgabe = Positionen zuordnen',
  );
  await user.click(screen.getByRole('button', { name: 'Review changes' }));
  const [, signal] = send.mock.calls[1];
  expect(signal.aborted).toBe(false);

  act(() => withdrawTrialAccess(subject.profileId));
  expect(signal.aborted).toBe(true);
  expect(screen.getByLabelText('Requested change')).toHaveValue('');
  await act(async () => eventual.resolve({ ...review }));
  expect(screen.queryByRole('button', { name: 'Modell' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Apply to form' })).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: 'Continue in the form' }),
  ).toBeVisible();
});

it('reopens the catalog on model binding change and renders the new descriptor type and IDs', async () => {
  const user = userEvent.setup();
  const renewed = {
    ...subject,
    modelStamp: 'd'.repeat(64),
  };
  const send = vi.fn(
    async (
      input: OfficeAgentProposalInput,
    ): Promise<OfficeAgentProposalResult> => {
      if (input.action !== 'describe') throw Error('Unexpected request');
      if (input.subject.modelStamp === subject.modelStamp) return description;
      return {
        ...description,
        modelStamp: renewed.modelStamp,
        fields: [
          {
            ...base,
            id: 'knowledge',
            field: 'Profilunterlagen',
            kind: 'select',
            currentValue: 'disabled',
            options: [
              { id: 'disabled', label: 'Aus' },
              { id: 'stored-access', label: 'Bestehende Quellen' },
            ],
            access: 'reduce',
          },
        ],
      };
    },
  );
  const props = {
    profileName: 'Prüfprofil',
    value: original,
    copy: agentProposalCopy('en-US'),
    send,
    apply: vi.fn(() => true),
    manual: vi.fn(),
  };
  const view = render(<OfficeAgentProposal subject={subject} {...props} />);
  await user.click(
    screen.getByRole('button', { name: 'Open building blocks' }),
  );
  await user.click(await screen.findByRole('button', { name: 'Skills' }));
  expect(screen.getByRole('dialog', { name: 'Skills' })).toBeVisible();

  view.rerender(<OfficeAgentProposal subject={renewed} {...props} />);
  expect(screen.queryByRole('dialog', { name: 'Skills' })).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Open building blocks' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Profilunterlagen' }),
  );
  const picker = screen.getByRole('dialog', { name: 'Profilunterlagen' });
  expect(within(picker).getByRole('radio', { name: 'Aus' })).toBeChecked();
  expect(
    within(picker).getByRole('radio', { name: 'Bestehende Quellen' }),
  ).toBeVisible();
  expect(within(picker).queryByRole('checkbox')).toBeNull();
  expect(send.mock.calls[1][0]).toMatchObject({
    action: 'describe',
    subject: renewed,
  });
});
