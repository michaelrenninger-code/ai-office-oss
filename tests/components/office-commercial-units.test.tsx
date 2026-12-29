import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { CommercialResults } from '../../client/pages/settings/office-commercial-results.js';
import { commercialReview } from '../../server/providers/crm/office-commercial-review.js';

it('K03.05 retains the exact amount, unit and originating position when opening evidence by keyboard', async () => {
  const day = '2026-03-30';
  const result = commercialReview(
    {
      orderId: 'order',
      policy: {
        invoiceDays: 2,
        deliveryToleranceDays: 1,
        reportStartDay: 1,
        reportEndDay: 5,
        reportFreshMinutes: 60,
        timeZone: 'UTC',
      },
    },
    {
      now: Date.parse('2026-04-03T11:00:00Z'),
      lines: [{ lineId: 'line', quantity: 1, unit: 't', confirmedDate: day }],
      deliveries: {
        blocked: new Set(),
        facts: [
          {
            lineId: 'line',
            kind: 'Lieferung',
            documentId: 'document-kg',
            version: '1',
            messageId: 'synthetic-mail',
            location: 'page 1',
            quantity: 999.999999,
            unit: 'kg',
            source: {
              orderId: 'order',
              digest: 'synthetic-digest',
              positionId: 'line',
              fields: {
                quantity: { page: 1, line: 1, column: 2, raw: '999.9999990' },
                unit: { page: 1, line: 1, column: 3, raw: 'kg' },
                day: { page: 1, line: 1, column: 4, raw: day },
              },
            },
          },
        ],
      },
      invoices: { facts: [], blocked: new Set() },
      reports: [],
    },
  );
  const user = userEvent.setup();
  const openOriginal = vi.fn();
  const { rerender } = render(
    <CommercialResults
      result={result}
      language='de-DE'
      openOriginal={openOriginal}
    />,
  );
  expect(screen.getByText('Geliefert').nextElementSibling?.textContent).toBe(
    '0,999999999 t',
  );
  expect(screen.getByText('0,000001 kg')).toBeTruthy();
  expect(screen.getByText(/document-kg.*999\.9999990 kg/)).toBeTruthy();
  const trigger = screen.getByRole('button', {
    name: 'Originalnachricht öffnen · document-kg · 1 · page 1',
  });
  trigger.focus();
  await user.keyboard('{Enter}');
  expect(openOriginal).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      documentId: 'document-kg',
      version: '1',
      messageId: 'synthetic-mail',
    }),
    trigger,
  );
  rerender(
    <CommercialResults
      result={result}
      language='de-DE'
      openOriginal={openOriginal}
      disabled
    />,
  );
  expect(trigger).toBeDisabled();
  rerender(
    <CommercialResults
      result={result}
      language='de-DE'
      openOriginal={openOriginal}
    />,
  );
  expect(trigger).toBeEnabled();
});
