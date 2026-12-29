import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { BusinessReviewOutcome } from '../../client/pages/settings/office-business-outcome.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';

it('separates conflicting company evidence, group claims, grade C and an unconfirmed buyer', async () => {
  const check = 'demometal-potenzial';
  const base = { companyId: 'Nord', scope: 'company', grade: 'A' };
  const party = { ...base, contactId: 'K17' };
  const result = await reviewEvidence(
    { id: check, version: 1 },
    JSON.stringify({
      companyId: 'Nord',
      contactId: 'K17',
      companyEvidence: {
        companyId: 'Nord',
        drawingNumber: 'Z42',
        ref: 'company-Z42',
      },
      claims: [
        {
          ...base,
          field: 'industry',
          value: 'Branche eins',
          ref: 'industry-original-1',
        },
        {
          ...base,
          field: 'industry',
          value: 'Branche zwei',
          grade: 'B',
          ref: 'industry-original-2',
        },
        {
          ...base,
          field: 'industry',
          value: 'Konzernbranche',
          scope: 'group',
          ref: 'group-original',
        },
        {
          ...base,
          field: 'part-class',
          value: 'Verbindungselemente',
          grade: 'C',
          ref: 'part-original',
        },
        {
          ...party,
          field: 'purchasing',
          value: 'title',
          ref: 'buyer-original',
        },
        {
          ...party,
          field: 'contact',
          value: 'confirmed',
          ref: 'contact-original',
        },
        { ...party, field: 'mail', value: 'uncertain', ref: 'mail-original' },
        {
          ...party,
          contactId: 'K71',
          field: 'mail',
          value: 'verified',
          ref: 'wrong-contact',
        },
      ],
    }),
  );
  expect(result?.review.branch).toBe('potential-open');
  await renderWithApp(
    <BusinessReviewOutcome
      check={check}
      branch={result!.review.branch}
      result={result!.review.result}
      language='de-DE'
    />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Branchenbelege/u }));
  const industry = within(
    screen.getByRole('list', { name: /Branchenbelege/u }),
  );
  expect(industry.getAllByText('Widersprüchliche Belege')).toHaveLength(2);
  expect(industry.getByText('Nur auf Konzernebene belegt')).toBeVisible();
  expect(industry.getByText('industry-original-2')).toBeVisible();
  expect(screen.getByText('Stufe C · weiterer Beleg nötig')).toBeVisible();
  expect(
    screen.getByText('Titel allein belegt keine Zuständigkeit'),
  ).toBeVisible();
  expect(screen.getByText('contact-original')).toBeVisible();
  expect(screen.getByText('mail-original')).toBeVisible();
  expect(screen.queryByText('wrong-contact')).toBeNull();
});
