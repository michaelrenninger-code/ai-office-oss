import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import {
  OfficeAgentProposal,
  type OfficeAgentProposalCopy,
} from '../../client/pages/settings/office-agent-proposal.js';
import type {
  OfficeAgentProposalInput,
  OfficeAgentProposalResult,
} from '../../server/providers/crm/office-editor-store-agent-proposal.js';

const copy: OfficeAgentProposalCopy = {
  title: 'Entwicklervorschlag',
  request: 'Änderungswunsch',
  preview: 'Vorschau prüfen',
  apply: 'In Entwurf übernehmen',
  before: 'Vorher',
  after: 'Vorschlag',
  unavailable: 'Manuell weiterarbeiten',
  failed: 'Prüfung fehlgeschlagen',
  changed: 'Der Stand hat sich geändert',
  manual: 'Zum Formular',
  field: (name) => name,
};
const subject = {
  expectedUserId: 'owner-fixture',
  profileId: 'personal',
  slot: 'd20000000001',
  expected: 'a'.repeat(64),
};
const baseline = {
  Name: 'Synthetische Prüfung',
  Aufgabe: 'Auswahl prüfen',
  Anweisung: 'Nur synthetisch',
  Modell: 'Lokal',
  Kennung: 'interne-fixture-kennung',
};
const describe: Extract<OfficeAgentProposalResult, { status: 'description' }> =
  {
    status: 'description',
    object: 'agent',
    operation: 'update',
    expected: subject.expected,
    fields: [],
    manualOnly: [],
  };
const diff = [
  { field: 'Aufgabe', before: baseline.Aufgabe, after: 'Nur Referenz prüfen' },
];
const reviewId = 'c'.repeat(64);
const preview: OfficeAgentProposalResult = { status: 'review', reviewId, diff };
const accepted: OfficeAgentProposalResult = {
  status: 'accepted',
  reviewId,
  diff,
  patch: { Aufgabe: 'Nur Referenz prüfen' },
};

it('D2 shows the reviewed difference and only changes the existing form after explicit acceptance', async () => {
  const user = userEvent.setup();
  const send = vi.fn(async (input: OfficeAgentProposalInput) =>
    input.action === 'describe'
      ? describe
      : input.action === 'preview'
        ? preview
        : accepted,
  );
  const producer = vi.fn(async () => ({ task: 'Nur Referenz prüfen' }));
  const save = vi.fn();
  function Editor() {
    const [value, setValue] = useState(baseline);
    return (
      <>
        <output aria-label='Formularaufgabe'>{value.Aufgabe}</output>
        <button type='button' onClick={() => save(value)}>
          Agent speichern
        </button>
        <OfficeAgentProposal
          subject={subject}
          value={value}
          copy={copy}
          send={send}
          propose={producer}
          manual={() => {}}
          apply={(target, base, patch) => {
            expect(target).toEqual(subject);
            expect(base).toEqual(baseline);
            setValue({ ...value, ...patch });
            return true;
          }}
        />
      </>
    );
  }
  render(<Editor />);
  await user.type(
    screen.getByLabelText('Änderungswunsch'),
    'Prüfe nur die Referenz',
  );
  await user.click(screen.getByRole('button', { name: 'Vorschau prüfen' }));
  expect((await screen.findByText('Vorher')).closest('dd')).toHaveTextContent(
    'Auswahl prüfen',
  );
  expect(screen.getByText('Vorschlag').closest('dd')).toHaveTextContent(
    'Nur Referenz prüfen',
  );
  expect(screen.getByLabelText('Formularaufgabe')).toHaveTextContent(
    'Auswahl prüfen',
  );
  expect(producer.mock.calls).toHaveLength(1);
  expect(send.mock.calls[0][0].draft).not.toHaveProperty('Kennung');
  expect(send.mock.calls[1][0]).toMatchObject({
    action: 'preview',
    subject,
    changes: { task: 'Nur Referenz prüfen' },
  });
  expect(save).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'In Entwurf übernehmen' }),
  );
  expect(await screen.findByText('Nur Referenz prüfen')).toBeVisible();
  expect(send.mock.calls[2][0]).toMatchObject({
    action: 'accept',
    subject,
    reviewId,
    confirm: true,
  });
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Agent speichern' }));
  expect(save).toHaveBeenCalledExactlyOnceWith({
    ...baseline,
    Aufgabe: 'Nur Referenz prüfen',
  });
});

it('D2 discards a late acceptance after the manual form changes and preserves the manual path without a producer', async () => {
  const user = userEvent.setup();
  const inflight = Promise.withResolvers<OfficeAgentProposalResult>();
  const send = vi.fn(async (input: OfficeAgentProposalInput) =>
    input.action === 'describe'
      ? describe
      : input.action === 'preview'
        ? preview
        : inflight.promise,
  );
  const apply = vi.fn(() => true);
  const manual = vi.fn();
  const props = { subject, value: baseline, copy, send, apply, manual };
  const producer = async () => ({ task: 'Nur Referenz prüfen' });
  const view = render(<OfficeAgentProposal {...props} propose={producer} />);
  await user.type(
    screen.getByLabelText('Änderungswunsch'),
    'Ändere die Aufgabe',
  );
  await user.click(screen.getByRole('button', { name: 'Vorschau prüfen' }));
  await user.click(
    await screen.findByRole('button', { name: 'In Entwurf übernehmen' }),
  );
  const pendingRequest = send.mock.calls[2];
  expect(pendingRequest[0].action).toBe('accept');
  view.rerender(
    <OfficeAgentProposal
      {...props}
      value={{ ...baseline, Aufgabe: 'Manuell geändert' }}
    />,
  );
  inflight.resolve(accepted);
  await inflight.promise;
  expect(apply).not.toHaveBeenCalled();
  expect(
    screen.queryByRole('button', { name: 'In Entwurf übernehmen' }),
  ).toBeNull();
  expect(screen.getByText('Manuell weiterarbeiten')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Zum Formular' }));
  expect(manual).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(3);
});

it('reviews one agent question, defers it and changes the answer without repeating the model call', async () => {
  const user = userEvent.setup();
  const apply = vi.fn(() => true);
  const context = 'e'.repeat(64);
  const send = vi.fn(
    async (
      input: OfficeAgentProposalInput,
    ): Promise<OfficeAgentProposalResult> => {
      if (input.action === 'describe') return describe;
      if (input.action === 'develop')
        return {
          status: 'developed',
          context,
          question: 'Welche Prüfung?',
          reason: 'Der Umfang unterscheidet sich.',
          recommended: 1,
          choices: [
            {
              label: 'Alle Angaben',
              consequence: 'Alle Positionen prüfen.',
              changes: { task: 'Alles prüfen' },
              review: {
                status: 'review',
                reviewId: 'd'.repeat(64),
                diff: [{ ...diff[0], after: 'Alles prüfen' }],
              },
            },
            {
              label: 'Nur Referenz',
              consequence: 'Auf die Referenz begrenzen.',
              changes: { task: 'Nur Referenz prüfen' },
              review: preview,
            },
          ],
        };
      if (input.action === 'accept') return accepted;
      throw Error();
    },
  );
  render(
    <OfficeAgentProposal
      subject={subject}
      value={baseline}
      copy={copy}
      profileName='Werkstatt'
      send={send}
      manual={vi.fn()}
      apply={apply}
    />,
  );
  const button = (name: RegExp | string) =>
    screen.getByRole('button', { name });
  await user.type(screen.getByRole('textbox'), 'Hilf bei der Prüfung.');
  await user.click(button(/Plan with AI|Mit KI planen/u));
  expect(
    screen.getByRole('heading', { name: 'Welche Prüfung?' }),
  ).toHaveFocus();
  await user.click(button(/Decide later|Später entscheiden/u));
  expect(screen.getByRole('textbox')).toHaveFocus();
  expect(apply).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox')).toHaveValue('Hilf bei der Prüfung.');
  await user.click(button(/Plan with AI|Mit KI planen/u));
  await user.click(button('Alle Angaben'));
  expect(screen.getByText('Vorschlag').closest('dd')).toHaveTextContent(
    'Alles prüfen',
  );
  await user.click(button(/Back to changes|Zu den Änderungen/u));
  expect(
    screen.getByRole('heading', { name: 'Welche Prüfung?' }),
  ).toHaveFocus();
  await user.click(button(/Nur Referenz · (Recommended|Empfohlen)/u));
  expect(screen.getByText('Vorschlag').closest('dd')).toHaveTextContent(
    'Nur Referenz prüfen',
  );
  expect(apply).not.toHaveBeenCalled();
  await user.click(button(copy.apply));
  expect(send.mock.calls.filter(([x]) => x.action === 'develop')).toHaveLength(
    2,
  );
  expect(send.mock.calls.at(-1)?.[0]).toMatchObject({
    action: 'accept',
    context,
    reviewId,
    changes: { task: 'Nur Referenz prüfen' },
  });
  expect(apply).toHaveBeenCalledExactlyOnceWith(
    subject,
    baseline,
    accepted.patch,
  );
});

it('rejects a patch that conceals an extra field behind a repeated difference', async () => {
  const user = userEvent.setup();
  const apply = vi.fn();
  const malformedDiff = [...diff, ...diff];
  render(
    <OfficeAgentProposal
      subject={subject}
      value={baseline}
      copy={copy}
      manual={vi.fn()}
      apply={apply}
      propose={async () => ({ task: 'Nur Referenz prüfen' })}
      send={async (input) => {
        if (input.action === 'describe') return describe;
        if (input.action === 'preview')
          return { ...preview, diff: malformedDiff };
        return {
          ...accepted,
          diff: malformedDiff,
          patch: { Aufgabe: 'Nur Referenz prüfen', Name: 'Unreviewed change' },
        };
      }}
    />,
  );
  await user.type(screen.getByLabelText(copy.request), 'Review the task');
  await user.click(screen.getByRole('button', { name: copy.preview }));
  await user.click(await screen.findByRole('button', { name: copy.apply }));
  expect(await screen.findByRole('alert')).toHaveTextContent(copy.failed);
  expect(apply).not.toHaveBeenCalled();
});

it('abandons pending acceptance when the person returns to the manual form', async () => {
  const user = userEvent.setup();
  const apply = vi.fn();
  const manual = vi.fn();
  const receipt = Promise.withResolvers<OfficeAgentProposalResult>();
  const started = Promise.withResolvers<AbortSignal>();
  render(
    <OfficeAgentProposal
      subject={subject}
      value={baseline}
      copy={copy}
      manual={manual}
      apply={apply}
      propose={async () => ({ task: 'Nur Referenz prüfen' })}
      send={async (input, signal) => {
        if (input.action === 'describe') return describe;
        if (input.action === 'preview') return preview;
        started.resolve(signal);
        return receipt.promise;
      }}
    />,
  );
  await user.type(screen.getByLabelText(copy.request), 'Review the task');
  await user.click(screen.getByRole('button', { name: copy.preview }));
  await user.click(await screen.findByRole('button', { name: copy.apply }));
  const signal = await started.promise;
  await user.click(screen.getByRole('button', { name: copy.manual }));
  expect(manual).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(true);
  await act(async () => receipt.resolve(accepted));
  expect(apply).not.toHaveBeenCalled();
});
