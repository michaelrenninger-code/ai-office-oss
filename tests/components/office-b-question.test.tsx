import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '../../client/components/ui/dialog.js';
import { OfficeChoiceQuestion } from '../../client/pages/settings/office-b-dialog.js';
import { OfficeQuestion } from '../../client/pages/settings/office-b-question.js';

const renderQuestion = (component: React.ReactElement) =>
  renderWithApp(component, {
    locale: 'en-US',
    fetch: answerApi(() => new Response(null, { status: 404 })),
  });

const draft = {
  profileId: 'billing',
  subject: 'draft',
  subjectId: 'template',
  stepId: 'scope',
} as const;
const run = {
  profileId: 'warehouse',
  subject: 'run',
  subjectId: 'inventory-check',
  stepId: 'destination',
} as const;
const country = {
  id: 'target',
  revision: 3,
  prompt: 'Which country applies to invoices?',
  reason: 'The filter limits invoice records.',
  options: [
    {
      id: 'country.billing',
      label: 'Billing country',
      consequence: 'Use the invoice address.',
    },
    {
      id: 'country.delivery',
      label: 'Delivery country',
      consequence: 'Use the delivery address.',
    },
  ],
};
const open = {
  id: 'rule',
  revision: 3,
  mode: 'open',
  prompt: 'What condition should limit new inventory tasks?',
  reason: 'A task requires a threshold.',
};
const longLabel =
  'Entnahmegenehmigungsänderungsdokumentationsdatenverantwortung'.repeat(4);
const warehouse = {
  id: 'target',
  revision: 3,
  prompt: 'Which warehouse owns these goods?',
  reason: 'The inventory step is waiting for a permitted destination.',
  options: [
    {
      id: 'warehouse.north',
      label: longLabel,
      consequence: 'Resume at the north warehouse.',
    },
    {
      id: 'warehouse.south',
      label: 'South warehouse',
      consequence: 'Resume at the south warehouse.',
    },
  ],
};
const allowedBilling = new Set(country.options.map((option) => option.id));
const allowedWarehouse = new Set(warehouse.options.map((option) => option.id));
const accepted = () => Promise.resolve('accepted' as const);

it('B-UI04 hands the H1 adapter a single touch selection by field ID and focuses the question before activation', async () => {
  const user = userEvent.setup();
  const choice = vi.fn();
  function CountryQuestion() {
    const [busy, setBusy] = useState(false);
    return (
      <OfficeChoiceQuestion
        question={country}
        busy={busy}
        choose={(option) => {
          choice(option.id);
          setBusy(true);
        }}
      />
    );
  }
  await renderQuestion(<CountryQuestion />);
  expect(screen.getByRole('heading', { name: country.prompt })).toHaveFocus();
  const billing = screen.getByRole('button', { name: 'Billing country' });
  await user.tab();
  expect(billing).toHaveFocus();
  await user.hover(billing);
  expect(choice).toHaveBeenCalledTimes(0);
  await user.pointer([
    { target: billing, keys: '[TouchA>]' },
    { target: billing, keys: '[/TouchA]' },
    { target: billing, keys: '[TouchA]' },
  ]);
  expect(choice.mock.calls).toEqual([['country.billing']]);
});

it('B-UI04 retains optional context on navigation and keeps clarifications and additions outside the answer', async () => {
  const user = userEvent.setup();
  const send = vi.fn(accepted);
  const converse = vi.fn();
  function Questions() {
    const [next, setNext] = useState(false);
    return (
      <>
        <button type='button' onClick={() => setNext(!next)}>
          Navigate
        </button>
        <OfficeQuestion
          data={
            next
              ? open
              : {
                  ...country,
                  mode: 'selection',
                  min: 1,
                  max: 1,
                  optionalText: true,
                }
          }
          context={draft}
          allowedOptionIds={allowedBilling}
          sendAnswer={send}
          openConversation={converse}
        />
      </>
    );
  }
  await renderQuestion(<Questions />);
  const radio = screen.getByRole('radio', { name: /Billing country/u });
  radio.focus();
  await user.keyboard(' ');
  expect(radio).toBeChecked();
  const text = screen.getByRole('textbox', {
    name: 'Additional context (optional)',
  });
  await user.type(text, 'Only if invoiced?');
  await user.tab();
  await user.tab();
  expect(
    screen.getByRole('button', { name: 'Add context only' }),
  ).toHaveFocus();
  await user.keyboard('{Enter}{Tab}{Enter}');
  expect(converse.mock.calls).toEqual([['supplement'], ['clarification']]);
  expect(send).toHaveBeenCalledTimes(0);
  await user.click(screen.getByRole('button', { name: 'Navigate' }));
  expect(screen.getByRole('textbox', { name: 'Your answer' })).toHaveValue('');
  await user.click(screen.getByRole('button', { name: 'Navigate' }));
  expect(screen.getByRole('radio', { name: /Billing country/u })).toBeChecked();
  expect(screen.getByRole('textbox')).toHaveValue('Only if invoiced?');
  await user.click(screen.getByRole('button', { name: 'Send answer' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({
    ...draft,
    questionId: country.id,
    revision: country.revision,
    answerId: expect.any(String),
    optionIds: ['country.billing'],
    text: 'Only if invoiced?',
  });
});

it.each([
  { min: 1, max: 1, optionalText: true, optionIds: ['country.billing'] },
  {
    min: 2,
    max: 2,
    optionalText: false,
    optionIds: ['country.billing', 'country.delivery'],
  },
])(
  'B-UI04 submits the whole selection together with an empty or unavailable addition ($optionIds)',
  async ({ optionIds, ...format }) => {
    const user = userEvent.setup();
    const send = vi.fn(accepted);
    await renderQuestion(
      <OfficeQuestion
        data={{ ...country, mode: 'selection', ...format }}
        context={draft}
        allowedOptionIds={allowedBilling}
        sendAnswer={send}
      />,
    );
    expect(!!screen.queryByRole('textbox')).toBe(format.optionalText);
    const submit = screen.getByRole('button', { name: 'Send answer' });
    const control = format.max === 1 ? 'radio' : 'checkbox';
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole(control, { name: /Billing country/u }));
    if (format.max > 1) {
      expect(submit).toBeDisabled();
      await user.click(
        screen.getByRole(control, { name: /Delivery country/u }),
      );
    }
    expect(send).toHaveBeenCalledTimes(0);
    await user.click(submit);
    expect(await screen.findByText('Answer accepted · V3')).toBeVisible();
    expect(send).toHaveBeenCalledExactlyOnceWith({
      ...draft,
      questionId: country.id,
      revision: country.revision,
      answerId: expect.any(String),
      optionIds,
    });
  },
);

it('B-UI04 checks receipt of the original free-text answer after a lost response', async () => {
  const user = userEvent.setup();
  const send = vi
    .fn()
    .mockRejectedValue(new Error('Synthetic connection loss'));
  const check = vi.fn(accepted);
  await renderQuestion(
    <OfficeQuestion
      data={open}
      context={run}
      allowedOptionIds={allowedWarehouse}
      sendAnswer={send}
      checkAnswer={check}
    />,
  );
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  const input = screen.getByRole('textbox', { name: 'Your answer' });
  const submit = screen.getByRole('button', { name: 'Send answer' });
  await user.type(input, '  Only if a threshold has been defined?  ');
  expect(send).toHaveBeenCalledTimes(0);
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Receipt is uncertain.',
  );
  expect(input).toHaveValue('  Only if a threshold has been defined?  ');
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Check receipt' }));
  expect(await screen.findByText('Answer accepted · V3')).toBeVisible();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    ...run,
    questionId: open.id,
    revision: open.revision,
    answerId: expect.any(String),
    optionIds: [],
    text: 'Only if a threshold has been defined?',
  });
  expect(check.mock.calls).toEqual(send.mock.calls);
});

it.each([
  {
    ...country,
    mode: 'direct',
    options: [{ ...country.options[0], id: 'invented-target' }],
  },
  {
    ...country,
    mode: 'direct',
    options: [country.options[0], country.options[0]],
  },
  { ...country, mode: 'selection', min: 2, max: 1, optionalText: true },
])(
  'B-UI04 withholds controls for unchecked reference or malformed option set ($mode)',
  async (data) => {
    const send = vi.fn(accepted);
    await renderQuestion(
      <OfficeQuestion
        data={data}
        context={draft}
        allowedOptionIds={allowedBilling}
        sendAnswer={send}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'could not be verified',
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(send).toHaveBeenCalledTimes(0);
  },
);

it('B-UI05 keeps identical question IDs scoped to different profiles and contains keyboard focus in the nested decision', async () => {
  const user = userEvent.setup();
  const send = vi.fn(accepted);
  await renderQuestion(
    <Dialog>
      <DialogTrigger>Open editor</DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogTitle>Draft editor</DialogTitle>
        <OfficeQuestion
          data={{ ...country, mode: 'direct' }}
          context={draft}
          allowedOptionIds={allowedBilling}
          sendAnswer={send}
        />
        <Dialog>
          <DialogTrigger>Open waiting step</DialogTrigger>
          <DialogContent showCloseButton={false}>
            <DialogTitle>Waiting inventory step</DialogTitle>
            <OfficeQuestion
              data={{ ...warehouse, mode: 'direct' }}
              context={run}
              allowedOptionIds={allowedWarehouse}
              sendAnswer={send}
            />
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>,
  );
  await user.click(screen.getByRole('button', { name: 'Open editor' }));
  const editor = await screen.findByRole('dialog', { name: 'Draft editor' });
  await user.click(
    within(editor).getByRole('button', { name: /Billing country/u }),
  );
  const trigger = within(editor).getByRole('button', {
    name: 'Open waiting step',
  });
  await user.click(trigger);
  const modal = await screen.findByRole('dialog', {
    name: 'Waiting inventory step',
  });
  const longOption = within(modal).getByRole('button', {
    name: new RegExp(longLabel, 'u'),
  });
  expect(longOption).toHaveTextContent(longLabel);
  expect(within(modal).queryByRole('textbox')).toBeNull();
  expect(
    within(modal).queryByRole('button', { name: 'Send answer' }),
  ).toBeNull();
  expect(
    within(modal).getByRole('heading', { name: warehouse.prompt }),
  ).toHaveFocus();
  await user.tab();
  expect(longOption).toHaveFocus();
  await user.keyboard(' ');
  expect(send.mock.calls).toEqual([
    [
      {
        ...draft,
        questionId: 'target',
        revision: 3,
        answerId: expect.any(String),
        optionIds: ['country.billing'],
      },
    ],
    [
      {
        ...run,
        questionId: 'target',
        revision: 3,
        answerId: expect.any(String),
        optionIds: ['warehouse.north'],
      },
    ],
  ]);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
});

it('B-UI04 explains a recommendation without sending or selecting it', async () => {
  const send = vi.fn(accepted);
  const preferred = {
    ...country.options[0],
    recommendation: 'Invoices are billed to this address.',
  };
  await renderQuestion(
    <OfficeQuestion
      data={{
        ...country,
        mode: 'direct',
        options: [preferred, country.options[1]],
      }}
      context={draft}
      allowedOptionIds={allowedBilling}
      sendAnswer={send}
    />,
  );
  expect(
    screen.getByRole('button', {
      name: /Billing country.*Recommendation · Invoices are billed to this address/u,
    }),
  ).toBeVisible();
  expect(send).toHaveBeenCalledTimes(0);
});
