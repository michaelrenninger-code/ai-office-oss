import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { flowProposalText } from '../../client/locales/office-flow-proposal.js';
import {
  Differences,
  PreviewCheck,
} from '../../client/pages/settings/office-preview-check.js';
import { fresh } from '../../client/pages/settings/office-draft.js';
import enUS from '../../client/locales/en-US.js';

it('compares released values while showing technical source identifiers on demand', async () => {
  const user = userEvent.setup();
  const oldId = 'profile:technical-old';
  const nextId = 'profile:technical-next';
  const oldName = 'ProjekttabelleMitLangemHistorischemNamen'.repeat(4);
  const title = 'Draft changes';
  render(
    <Differences
      label={title}
      copy={flowProposalText('en-US')}
      labels={['before', 'after']}
      differences={[
        {
          path: ['sourceSettings', 'readTables'],
          before: [oldId],
          after: [nextId],
        },
      ]}
      sources={[
        { id: oldId, label: oldName },
        { id: nextId, label: 'New project table' },
      ]}
    />,
  );
  const region = screen.getByRole('group', { name: title });
  expect(within(region).getByText('Before · ' + oldName)).toBeVisible();
  expect(
    within(region).getByText('Proposed · New project table'),
  ).toBeVisible();
  expect(region).not.toHaveTextContent(oldId);
  const detail = within(region).getByRole('button', {
    name: 'Technical details',
  });
  await user.click(detail);
  expect(within(region).getByText('Before · ' + oldId)).toBeVisible();
  await user.keyboard('{Escape}');
  expect(detail).toHaveAttribute('aria-expanded', 'false');
  expect(detail).toHaveFocus();
  expect(region).not.toHaveTextContent(oldId);
});

it('moves from a synthetic review into confirmation and returns focus on Escape without a write', async () => {
  const user = userEvent.setup();
  const plan = fresh('workflow');
  const onSaved = vi.fn();
  const seen = vi.fn();
  await renderWithApp(
    <PreviewCheck
      draft={plan.definition}
      plan={plan}
      blocked={false}
      onSaved={onSaved}
      refresh={async () => undefined}
    />,
    {
      locale: 'en-US',
      application: { namespace: 'crm', resources: enUS },
      fetch: answerApi(({ path }) => {
        seen(path);
        if (!path.endsWith('/preview'))
          return new Response(null, { status: 404 });
        return {
          data: {
            ok: true,
            reason: 'Release evidence reviewed.',
            foreign: true,
            duplicate: true,
            ambiguous: true,
            channels: [],
          },
        };
      }),
    },
  );
  await user.click(
    screen.getByRole('button', { name: 'Mit Musterdaten testen' }),
  );
  const result = await screen.findByRole('status');
  expect(result).toHaveFocus();
  expect(result).toHaveTextContent('Release evidence reviewed.');
  const save = screen.getByRole('button', {
    name: 'Geprüfte Version speichern',
  });
  await user.click(save);
  const cancel = screen.getByRole('button', { name: 'Abbrechen' });
  expect(cancel).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(cancel).not.toBeInTheDocument();
  expect(save).toHaveFocus();
  expect(seen).toHaveBeenCalledExactlyOnceWith(
    'systemSettings/officeFlows/preview',
  );
  expect(onSaved).not.toHaveBeenCalled();
});
