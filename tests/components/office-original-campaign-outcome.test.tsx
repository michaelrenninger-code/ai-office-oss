import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import { BusinessReviewOutcome } from '../../client/pages/settings/office-business-outcome.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';

it('distinguishes a current contact restriction from the still unconfirmed selected mail', async () => {
  const identity = {
    accountId: 'approved-account',
    contactId: 'known-contact',
    campaignId: 'confirmed-campaign',
  };
  const reviewed = await reviewEvidence(
    { id: 'akquise-ruecklauf', version: 1 },
    JSON.stringify({
      ...identity,
      suppressed: 'optOut',
      replies: [
        {
          ...identity,
          messageId: 'selected-mail',
          kind: 'ambiguous',
          confirmed: false,
        },
      ],
    }),
    true,
  );
  expect(reviewed?.review.branch).toBe('blocked');
  await renderWithApp(
    <BusinessReviewOutcome
      check='akquise-ruecklauf'
      branch={reviewed!.review.branch}
      language='de-DE'
      result={reviewed!.review.result}
    />,
  );
  expect(screen.getByText('Bestehende Kontaktsperre')).toBeVisible();
  expect(screen.getByText('Bestätigter Widerspruch')).toBeVisible();
  const rows = within(
    screen.getByRole('list', { name: /Verlauf der Einstufung/u }),
  );
  expect(rows.getByText('selected-mail')).toBeVisible();
  expect(rows.getByText('Noch unbestätigt')).toBeVisible();
  expect(rows.getByText('Gesperrt')).toBeVisible();
});
