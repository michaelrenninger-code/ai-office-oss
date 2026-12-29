import userEvent from '@testing-library/user-event';
import { chooseTransferOption } from './helpers/transfer-select.js';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Review } from '../../client/pages/settings/acquisition-review';
import type { ReviewRow } from '../../server/providers/crm/acquisition';
import { fixture } from '../logic/acquisition-fixture';

vi.mock('#components/crm/api', () => ({
  fieldLabelKey: (_entity: string, field: string) => field,
  useCrmText: () => ({
    text: (key: string, values?: Record<string, unknown>) =>
      key === 'importDifference'
        ? String(values?.current) + ' / ' + String(values?.incoming)
        : key,
  }),
}));

it('reviews the exact contact target and removes incomplete event dependencies with a deselected company', async () => {
  const bundle = fixture('shared');
  const [former, current] = bundle.companies;
  former.name = current.name = 'Same company name';
  former.country = 'DE';
  current.country = 'CH';
  current.contacts.push(...former.contacts.splice(0));
  const person = current.contacts[0];
  person.country = 'AT';
  // This event stays filed with the former employer even after the contact moves.
  const rows: ReviewRow[] = [
    {
      code: 'linked',
      externalId: former.externalId,
      source: bundle.label,
      companyId: 'old-employer',
      candidates: [],
      issues: [],
      differences: [],
      contacts: [],
    },
    {
      code: 'blocked',
      externalId: current.externalId,
      source: bundle.label,
      companyId: 'new-employer',
      candidates: [],
      issues: ['Contact collision'],
      differences: [],
      contacts: [
        {
          code: 'ambiguous',
          externalId: person.externalId,
          candidates: [{ id: 'existing-person', name: person.name }],
          differences: [
            { field: 'jobTitle', current: 'Buyer', incoming: 'Engineer' },
          ],
        },
      ],
    },
  ];
  const change = vi.fn();
  const invalidate = vi.fn();
  render(
    <Review
      bundle={bundle}
      rows={rows}
      dirty
      disabled={false}
      change={change}
      invalidate={invalidate}
    />,
  );
  expect(screen.getByText(/Buyer \/ Engineer/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /importIssuesOnly/ }));
  await chooseTransferOption(
    userEvent.setup(),
    screen.getByRole('combobox', {
      name: person.name + ' · ' + person.externalId,
    }),
    new RegExp(person.name),
  );
  fireEvent.click(screen.getByRole('button', { name: /importIssuesOnly/ }));
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  expect(screen.getByRole('status').textContent).toBe('importExcludedEvents');
  fireEvent.click(screen.getByRole('button', { name: 'importRecheck' }));
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(change).toHaveBeenCalledOnce();
  expect(change.mock.calls[0][0]).toMatchObject({
    companies: [
      {
        externalId: current.externalId,
        country: 'CH',
        contacts: [
          {
            externalId: person.externalId,
            country: 'AT',
            contactId: 'existing-person',
          },
        ],
      },
    ],
    events: [],
  });
  expect(change.mock.calls[0][1]).toEqual(new Set([0]));
  expect(person.contactId).toBeUndefined();
  expect(bundle.events).toHaveLength(1);
});
