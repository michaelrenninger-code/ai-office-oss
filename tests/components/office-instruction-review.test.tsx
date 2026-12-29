import { renderWithApp } from '@nocobase/app-testing/client';
import { within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { OfficeInstructionReview } from '../../client/pages/settings/office-instruction-review.js';
import { PriceProposal } from '../../client/pages/settings/office-beleg-price-review.js';
import { effectiveInstructionRules } from '../../server/providers/crm/office-instruction-rules.js';
import type { ProfileRule } from '../../server/providers/crm/office-profile-rules.js';

const selection = {
  companyId: 'company-a',
  flowId: 'flow',
  profileId: 'private-profile',
  revision: 6,
  sequence: 3,
  runId: 'run',
  runRevision: 4,
};
function rule(
  kind: ProfileRule['kind'],
  key: string,
  value: string,
  patch: Partial<ProfileRule> = {},
): ProfileRule {
  return {
    id: crypto.randomUUID(),
    kind,
    key,
    value,
    approved: true,
    source: 'Test',
    customerId: '',
    scope: 'general',
    priority: 1,
    until: '',
    ...patch,
  };
}

it('renders the actual price review and scoped instruction amounts without changing units, currency or precision', async () => {
  const local = { scope: 'customer', customerId: selection.companyId } as const;
  const effective = effectiveInstructionRules(
    [
      rule('number', '*', '1.234,56'),
      rule('number', 'CHF', '1’234.56', local),
      rule('number', 'mW', '1 234,56', local),
      rule('currency', '*', 'GBP', local),
      rule('unit', 'mW', 'Milliwatt', local),
      rule('unit', 'MW', 'Megawatt', local),
      rule('language', '*', 'fr-CA', local),
      rule('salutation', '*', 'Bonjour', local),
    ],
    {
      companyId: selection.companyId,
      day: '2026-01-01',
      knowledge: false,
    },
  );
  if (effective.status !== 'ready') throw new Error('Review unavailable');
  const result = {
    ...selection,
    ...effective,
    stamp: '0'.repeat(64),
    profileRevision: 7,
    instruction: 'Anzeige der Werte.',
  };
  const rendered = await renderWithApp(
    <>
      <section aria-label='Wertprüfung'>
        <OfficeInstructionReview
          selection={selection}
          result={result}
          amounts={[
            {
              key: 'credit',
              label: 'Gutschrift',
              value: {
                minorUnits: '-3',
                scale: 2,
                source: { kind: 'currency', code: 'CHF' },
              },
            },
            {
              key: 'small',
              label: 'Messwert',
              value: {
                minorUnits: '12800',
                scale: 0,
                source: { kind: 'unit', code: 'mW' },
              },
            },
            {
              key: 'large',
              label: 'Nennwert',
              value: {
                minorUnits: '12800',
                scale: 0,
                source: { kind: 'unit', code: 'MW' },
              },
            },
          ]}
        />
      </section>
      <section aria-label='Quellbeleg'>
        <PriceProposal
          language='de-DE'
          rules={effective.rules}
          item={{
            fileId: 'source',
            version: '4',
            lineId: 'line',
            revision: 2,
            location: { page: 1, line: 2, column: 3 },
            amounts: {
              currency: 'CHF',
              scale: 2,
              total: '9007199254740993',
              delivered: '0',
              open: '9007199254740993',
            },
            quantities: {
              ordered: 12800,
              delivered: 0,
              open: 12800,
              unit: 'mW',
            },
            fingerprint: 'source-fingerprint',
          }}
        />
      </section>
    </>,
    { locale: 'de-DE' },
  );
  const view = within(rendered.container);
  const items = within(view.getByRole('region', { name: 'Wertprüfung' }));
  const invoice = within(view.getByRole('region', { name: 'Quellbeleg' }));
  expect(items.getByText('Ablauffassung 6')).toBeTruthy();
  expect(items.getByText(/Version 7/)).toBeTruthy();
  expect(items.getByText('-0.03 CHF')).toBeTruthy();
  expect(items.getByText('12 800 Milliwatt (mW)')).toBeTruthy();
  expect(items.getByText('12.800 Megawatt (MW)')).toBeTruthy();
  expect(items.getByText(/Anrede · \* · Bonjour/)).toBeTruthy();
  expect(
    invoice.getAllByText(/12 800 mW · 90’071’992’547’409\.93 CHF/),
  ).toHaveLength(2);
  expect(invoice.queryByText(/GBP/)).toBeNull();
});

it('takes the approved language for unstyled numbers and hides the review when the displayed run changes', async () => {
  const rules = [rule('language', '*', 'fr-CA')];
  const result = {
    ...selection,
    status: 'ready' as const,
    stamp: '1'.repeat(64),
    profileRevision: 10,
    instruction: 'Nur für diese Fassung.',
    rules,
  };
  const displayed = await renderWithApp(
    <OfficeInstructionReview
      selection={selection}
      result={result}
      amounts={[
        {
          key: 'corners',
          label: 'Kanten',
          value: {
            minorUnits: '123450',
            scale: 2,
            source: { kind: 'unit', code: 'mm' },
          },
        },
      ]}
    />,
    { locale: 'en-US' },
  );
  const view = within(displayed.container);
  expect(view.getByText('1 234,50 mm')).toBeTruthy();
  displayed.rerender(
    <OfficeInstructionReview
      selection={{ ...selection, runRevision: 5 }}
      result={result}
    />,
  );
  expect(view.queryByText('Nur für diese Fassung.')).toBeNull();
  displayed.rerender(
    <OfficeInstructionReview
      selection={{ ...selection, companyId: 'company-b' }}
      result={result}
    />,
  );
  expect(view.queryByText('Nur für diese Fassung.')).toBeNull();
  expect(view.getByRole('status')).toHaveTextContent(
    'The request or its rules have changed',
  );
});
