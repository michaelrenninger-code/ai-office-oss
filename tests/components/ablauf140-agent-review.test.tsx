import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import enUS from '../../client/locales/en-US.js';
import { DeveloperStages } from '../../client/pages/settings/office-developer-stages.js';
import { fresh } from '../../client/pages/settings/office-draft.js';

it('keeps focus and revalidates the proposal when moving forward after a return', async () => {
  const user = userEvent.setup();
  const version = fresh('workflow');
  const recheck = vi.fn((advance: () => void) => advance());
  const longName = 'FreigabedatumEinesProjektsMitLangerBezeichnung'.repeat(4);
  await renderWithApp(
    <DeveloperStages
      recheck={recheck}
      goals={[]}
      goal={longName}
      review={{
        definition: version.definition,
        preview: {
          ok: true,
          reason: 'checked',
          foreign: true,
          ambiguous: true,
          duplicate: true,
          empty: false,
          revoked: false,
          channels: [],
        },
        proof: 'a'.repeat(64),
        schema: {},
        sources: [],
      }}
      diff={[
        { path: ['name'], before: 'Old name', after: longName },
        {
          path: ['businessCheck', 'requireReleaseDate'],
          before: false,
          after: true,
        },
      ]}
      busy={false}
    >
      <button type='button'>Apply</button>
    </DeveloperStages>,
    {
      locale: 'en-US',
      application: { namespace: 'crm', resources: enUS },
      fetch: answerApi(() => new Response(null, { status: 404 })),
    },
  );
  const first = await screen.findByRole('heading', {
    name: '1 / 2 · Goal and purpose',
  });
  expect(first).toHaveFocus();
  expect(screen.getByText('Proposed · ' + longName)).toBeVisible();

  const progress = screen.getByRole('navigation', { name: 'Your request' });
  expect(
    within(progress).getByRole('button', { name: /Steps and agents/ }),
  ).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Next section' }));
  expect(recheck).toHaveBeenCalledOnce();
  expect(
    screen.getByRole('heading', { name: '2 / 2 · Steps and agents' }),
  ).toHaveFocus();
  expect(screen.getByText('Proposed · Required')).toBeVisible();

  await user.click(screen.getByRole('button', { name: 'Previous section' }));
  expect(
    screen.getByRole('heading', { name: '1 / 2 · Goal and purpose' }),
  ).toHaveFocus();
  expect(recheck).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Next section' }));
  expect(recheck).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Apply' })).toBeVisible();
});
