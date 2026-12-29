import { chooseTransferValue } from './helpers/transfer-select.js';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { ControlList } from '../../client/pages/settings/office-control.js';
import { fresh, step } from '../../client/pages/settings/office-draft.js';
import metadata from '../../package.json' with { type: 'json' };

it('T09 distinguishes the saved draft, active revision and stored synthetic review in the control', async () => {
  const user = userEvent.setup();
  const head = { ...fresh('workflow'), revision: 2 };
  const selectedStep = step('Agent', 'Review the draft');
  head.definition.steps = [selectedStep];
  const profileId = head.definition.profileId;
  const request = vi.fn();
  await renderWithApp(
    <ControlList
      scope='synthetic'
      directory={[
        { profileId, revision: 6, name: 'Synthetic', kind: 1, private: false },
      ]}
      catalog={{
        profiles: [],
        scopes: [],
        accounts: [],
        companies: [],
        contacts: [],
      }}
      history={[head, { ...head, revision: 1, active: true }]}
    />,
    {
      locale: 'en-US',
      application: { namespace: metadata.name, resources: enUS },
      fetch: answerApi((r) => {
        request(r.path, r.json);
        return {
          data: {
            version: 1,
            status: 'catalog',
            configured: [],
            effective: [],
            options: [
              {
                type: 'field',
                id: 'sample',
                label: 'steps.' + selectedStep.id + '.instruction',
                purpose: 'Review',
                source: 'Catalog',
                requires: 'Approval',
                operations: [],
              },
            ],
            control: {
              profileRevision: 6,
              saved: {
                revision: 2,
                launch: 'inactive',
                modelBinding: 'notConfigured',
                limitations: ['confirmation'],
                sources: [],
                agents: [],
              },
              active: {
                revision: 1,
                launch: 'blocked',
                modelBinding: 'bindingUnavailable',
                limitations: ['sourceAccess'],
                agents: [],
                sources: [
                  {
                    flowId: head.flowId,
                    kind: 'source',
                    index: 0,
                    status: 'unavailable',
                  },
                ],
                review: {
                  current: false,
                  passed: true,
                  cases: [{ id: 'foreignProfile', passed: true }],
                  liveModel: 'notChecked',
                },
              },
            },
          },
        };
      }),
    },
  );
  await chooseTransferValue(
    user,
    screen.getByRole('combobox', { name: 'Work profile' }),
    profileId,
  );
  await user.click(screen.getByRole('button', { name: /V2.*Saved/ }));
  expect(await screen.findByText('Saved revision · V2')).toBeVisible();
  expect(screen.getByText('Approved revision · V1')).toBeVisible();
  expect(screen.getByText(/Step 1 · Instruction · Review/)).toBeVisible();
  expect(document.body).not.toHaveTextContent(selectedStep.id);
  expect(
    screen.getByText('Source field 1 · Unavailable. Select again.'),
  ).toBeVisible();
  expect(
    screen.getByText('Recorded result. Check current approval separately.'),
  ).toBeVisible();
  expect(screen.getByText('Profile isolation · Passed')).toBeVisible();
  expect(screen.getByText('Live model untested')).toBeVisible();
  const showReview = screen.getByRole('button', { name: 'Show review · V1' });
  showReview.focus();
  await user.keyboard('{Enter}');
  expect(
    screen.getByRole('region', { name: 'Saved review · V1' }),
  ).toHaveFocus();
  await user.keyboard('{Escape}');
  const flow = screen.getByRole('button', { name: /V2.*Saved/ });
  expect(flow).toHaveFocus();
  expect(flow).toHaveAttribute('aria-expanded', 'false');
  expect(
    screen.getByRole('combobox', { name: 'Work profile' }),
  ).toHaveAttribute('data-value', profileId);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    'systemSettings/officeFlows/proposal/develop',
    {
      flowId: head.flowId,
      expectedRevision: 2,
      definition: head.definition,
      controlProfileRevision: 6,
    },
  );
});
