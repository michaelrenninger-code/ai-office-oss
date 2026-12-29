import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { expect, it, vi } from 'vitest';
import { OfficeCountryDialog } from '../../client/pages/settings/office-b-dialog.js';
import {
  fresh,
  type Kind,
  type Version,
  type FlowProposalInput,
} from '../../client/pages/settings/office-draft.js';

function setup(kind: Kind, mode?: 'saved' | 'template', permitted = true) {
  const version = fresh(kind);
  if (mode) {
    version.definition.name = 'Review orders';
    version.definition.instructions = 'Use the customer reference.';
    if (mode === 'saved') version.revision = 2;
  }
  const requests = vi.fn();
  const apply = vi.fn();
  const fetch = answerApi((request) => {
    if (request.path !== 'systemSettings/officeFlows/proposal')
      return new Response(null, { status: 404 });
    const input = request.json as FlowProposalInput;
    requests(input.changes);
    return {
      data: {
        definition: { ...input.definition, ...input.changes },
        schema: {
          'x-office-flow': {
            version: 1,
            subject: {
              flowId: version.flowId,
              expectedRevision: version.revision,
              profileId: version.definition.profileId,
              kind,
            },
            unavailable: [],
            operations: {
              propose: 'review',
              release: 'unavailable',
              execute: 'unavailable',
            },
            choices: { context: 'current', nextOffset: null },
          },
          properties: permitted
            ? {
                instructions: {
                  type: 'string',
                  'x-id': 'office.flow.instructions',
                },
              }
            : {},
        },
        preview: { ok: true },
        proof: 'reviewed',
      },
    };
  });
  function Desk() {
    const [draft, setDraft] = useState<Version>(version);
    return (
      <OfficeCountryDialog
        version={draft}
        owner='fixture'
        direct
        dirty
        latestRevision={version.revision}
        blueprint={
          mode === 'template'
            ? { intent: 'Check the order', target: 'Show discrepancies' }
            : undefined
        }
        apply={(definition) => {
          apply(definition);
          setDraft({ ...draft, definition });
        }}
        manual={vi.fn()}
        focusStage={vi.fn()}
        details={vi.fn()}
        locked={false}
        refresh={vi.fn()}
        goals={['Show']}
      />
    );
  }
  return {
    ready: renderWithApp(<Desk />, { locale: 'en-US', fetch }),
    requests,
    apply,
  };
}

it.each([
  ['automation', 'Match receipts', 'Match the receipt'],
  ['workflow', 'Check orders', 'Compare line items'],
  ['chat', 'Explain quotes', 'Cite sources'],
] as const)(
  'submits the %s quick reply directly for editable review before acceptance',
  async (kind, name, label) => {
    const user = userEvent.setup();
    const { ready, apply, requests } = setup(kind);
    await ready;
    await user.click(screen.getByRole('button', { name: new RegExp(name) }));
    expect(apply).toHaveBeenLastCalledWith(expect.objectContaining({ name }));
    const recommendations = screen.getAllByRole('button', {
      name: /Recommended/,
    });
    expect(recommendations[0]).toHaveTextContent('Design a review chain');
    await user.click(
      screen.getByRole('button', { name: /Design step by step/ }),
    );
    await user.click(
      await screen.findByRole('button', { name: new RegExp(label) }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Request another change' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'What would you like to change?' }),
      'A different request',
    );
    expect(
      screen.getByRole('button', { name: 'Apply to draft' }),
    ).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.getByRole('button', { name: 'Apply to draft' }),
    ).toBeEnabled();
    await user.click(
      await screen.findByRole('button', { name: 'Edit proposal' }),
    );
    expect(
      (screen.getByRole('textbox', { name: 'Task' }) as HTMLTextAreaElement)
        .value,
    ).not.toBe('');
    await user.type(
      screen.getByRole('textbox', { name: 'Task' }),
      ' Include May.',
    );
    await user.click(screen.getByRole('button', { name: 'Check proposal' }));
    await user.click(
      await screen.findByRole('button', { name: 'Apply to draft' }),
    );
    expect(apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        instructions: expect.stringContaining(' Include May.'),
      }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Request another change' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'What would you like to change?' }),
      'instructions: Look at July as well',
    );
    await user.click(
      screen.getByRole('button', { name: 'Find matching settings' }),
    );
    expect(
      await screen.findByRole('textbox', { name: 'Search settings' }),
    ).toHaveValue('instructions: Look at July as well');
    expect(requests.mock.calls.filter(([changes]) => changes).length).toBe(3);
    expect(apply).toHaveBeenCalledTimes(2);
  },
);

it.each(['template', 'saved'] as const)(
  'checks a direct answer from a %s against the current catalog',
  async (mode) => {
    const { ready, apply, requests } = setup('workflow', mode);
    const user = userEvent.setup();
    await ready;
    await user.click(
      screen.getByRole('button', { name: /Compare line items/ }),
    );
    await screen.findByRole('heading', {
      name: 'Does this change look right?',
    });
    expect(apply).not.toHaveBeenCalled();
    expect(requests.mock.calls).toEqual([
      [null],
      [
        {
          instructions:
            'Use the customer reference.\nCompare the order lines with the evidence and list discrepancies.',
        },
      ],
    ]);
    await user.type(
      screen.getByRole('textbox', {
        name: 'Additional detail for this conversation',
      }),
      'Check with Alex.',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(
      await screen.findByRole('button', { name: 'Apply to draft' }),
    ).toBeEnabled();
    expect(requests).toHaveBeenCalledTimes(3);
    expect(requests).toHaveBeenLastCalledWith({
      instructions: expect.stringContaining('\nCheck with Alex.'),
    });
    expect(apply).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Apply to draft' }));
    expect(apply).toHaveBeenCalledTimes(1);
  },
);

it('withholds a quick proposal when its field is absent from the returned catalog', async () => {
  const { ready, apply, requests } = setup('workflow', 'saved', false);
  await ready;
  await userEvent.click(
    screen.getByRole('button', { name: /Compare line items/ }),
  );
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(requests.mock.calls).toEqual([[null]]);
  expect(apply).not.toHaveBeenCalled();
});
