import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { OfficeStructure } from '../../client/pages/settings/office-b-structure.js';
import { OfficeProgress } from '../../client/pages/settings/office-b-progress.js';
import { OfficeCountryDialog } from '../../client/pages/settings/office-b-dialog.js';
import { fresh, step } from '../../client/pages/settings/office-draft.js';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';

it('builds the selected blueprint with revised output through the ordinary developer proposal', async () => {
  const user = userEvent.setup();
  const propose = vi.fn();
  const read = vi.fn();
  render(
    <OfficeStructure
      chain
      blueprint={{
        intent: 'Review the purchase order',
        target: 'Show the checked purchase order',
      }}
      action={{ kind: 'addSteps', types: ['Regel', 'Zielaktion'], anchors: [] }}
      definition={fresh('automation').definition}
      busy={false}
      language='en-US'
      read={read}
      propose={propose}
    />,
  );
  const target = screen.getByLabelText('Output instruction');
  expect(screen.getByLabelText('Describe your process')).toHaveValue(
    'Review the purchase order',
  );
  expect(target).toHaveValue('Show the checked purchase order');
  await user.clear(target);
  expect(screen.getByRole('button', { name: 'Build process' })).toBeDisabled();
  await user.type(target, 'Show open positions');
  await user.click(screen.getByRole('button', { name: 'Build process' }));
  expect(propose).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Check proposal' }));
  expect(propose.mock.calls[0][0]).toMatchObject([
    { changes: { type: 'Regel', instruction: 'Review the purchase order' } },
    { changes: { type: 'Zielaktion', instruction: 'Show open positions' } },
  ]);
  expect(read).not.toHaveBeenCalled();
});

it('navigates previously reached proposal stages with the keyboard', async () => {
  const navigate = vi.fn();
  const user = userEvent.setup();
  render(<OfficeProgress step={2} navigate={navigate} />);
  await user.tab();
  expect(screen.getByRole('button', { name: 'Request' })).toHaveFocus();
  await user.tab();
  await user.keyboard('{Enter}');
  expect(navigate).toHaveBeenCalledExactlyOnceWith(1);
});

it('keeps audit findings visible in the conversation and withholds saving', async () => {
  const v = fresh('automation');
  v.definition.name = 'Restock review';
  const save = vi.fn();
  const manual = vi.fn();
  await renderWithApp(
    <OfficeCountryDialog
      version={v}
      owner='fixture'
      direct
      dirty
      latestRevision={0}
      apply={vi.fn()}
      manual={manual}
      focusStage={vi.fn()}
      details={vi.fn()}
      locked={false}
      refresh={vi.fn()}
      goals={['Display']}
      navigation={{ request: 1, stage: 3 }}
      checkDraft={{
        audit: vi.fn(),
        save,
        checked: true,
        failed: false,
        findings: 1,
        findingsDetails: ['Choose an output field'],
      }}
    />,
    {
      locale: 'en-US',
      fetch: answerApi(() => new Response(null, { status: 404 })),
    },
  );
  expect(
    await screen.findByRole('heading', { name: 'Review the full draft' }),
  ).toBeVisible();
  const status = screen.getByRole('region', { name: 'Draft status' });
  expect(within(status).getByText('Choose an output field')).toBeVisible();
  expect(
    within(status).queryByRole('button', { name: 'Save checked draft' }),
  ).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    screen.getByRole('button', { name: /Design step by step/ }),
  ).toBeVisible();
  expect(manual).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('opens only fields of the requested step from the timeline using an authorized catalog', async () => {
  const v = fresh('automation');
  const first = step('Regel', 'First qualification');
  const second = step('Regel', 'Second qualification');
  v.definition = {
    ...v.definition,
    name: 'Qualification',
    steps: [first, second],
  };
  const manual = vi.fn();
  const focusStage = vi.fn();
  const details = vi.fn();
  const fetch = answerApi(() => ({
    data: {
      definition: v.definition,
      schema: {
        'x-office-flow': {
          version: 1,
          subject: {
            flowId: v.flowId,
            expectedRevision: v.revision,
            profileId: v.definition.profileId,
            kind: v.definition.kind,
          },
          unavailable: [],
          operations: {
            propose: 'review',
            release: 'unavailable',
            execute: 'unavailable',
          },
          choices: { context: 'fixture', nextOffset: null },
        },
        properties: {
          steps: {
            'x-id': 'office.flow.steps',
            items: {
              properties: {
                changes: {
                  properties: {
                    instruction: {
                      type: 'string',
                      'x-id': 'office.flow.steps[].changes.instruction',
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  }));
  await renderWithApp(
    <OfficeCountryDialog
      version={v}
      owner='fixture'
      direct
      dirty
      latestRevision={0}
      apply={vi.fn()}
      manual={manual}
      focusStage={focusStage}
      details={details}
      locked={false}
      refresh={vi.fn()}
      goals={['Display']}
      navigation={{ request: 2, stage: 1, stepId: second.id }}
    />,
    { locale: 'en-US', fetch },
  );
  const field = await screen.findByRole('button', {
    name: /2 · Regel.*Second qualification/,
  });
  expect(
    screen.queryByRole('button', { name: /First qualification/ }),
  ).toBeNull();
  await userEvent.click(field);
  expect(focusStage).toHaveBeenLastCalledWith(1);
  expect(screen.getByRole('heading', { name: /2 · Regel/ })).toBeVisible();
  expect(manual).not.toHaveBeenCalled();
  expect(details).not.toHaveBeenCalled();
});
