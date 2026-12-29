import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { BusinessReviewDetails } from '../../client/pages/settings/office-trial-history.js';
import { reviewEvidence } from '../../server/providers/crm/office-business-review.js';
import type { CheckId } from '../../server/providers/crm/office-check-contract.js';
import { practiceCases } from '../logic/helpers/coding06-cases.js';

async function calculate(
  check: CheckId,
  source = JSON.stringify(practiceCases[check].source),
) {
  const finding = await reviewEvidence({ id: check, version: 1 }, source);
  if (!finding) throw new Error('Review did not produce an outcome');
  return { ...finding.review, source };
}

const cases = [
  ['demometal-employer', 'Arbeitgeberwechsel ungeklärt', 'Ansprache gesperrt seit'],
  ['demometal-project', 'Projektmenge klären', 'Angefragter Index'],
  ['demometal-follow-up', 'Wiedervorlage gesperrt', 'Ansprache gesperrt seit'],
  ['demometal-potenzial', 'Potenzial ungeklärt', 'Mailqualität'],
  ['akquise-ruecklauf', 'Ansprache gesperrt', 'Bestätigte Antworten'],
  ['np-calloff', 'Offene Menge', 'Storniert'],
  ['np-visit-change', 'Terminkonflikt', 'Fehlende Minuten für die Anfahrt'],
  ['np-batch', 'Beleg gefunden', 'Fundstellenreferenz'],
  ['np-antwort', 'Angebote verglichen', 'Exakter Einzelpreis'],
] as const;

it.each(cases)(
  'shows the computed decision and values for %s in the receipt and on readback',
  async (check, decision, field) => {
    const review = await calculate(check);
    const { rerender } = render(
      <BusinessReviewDetails review={review} language='de-DE' calculation />,
    );
    expect(
      screen.getByRole('heading', { name: 'Fachliches Ergebnis' }),
    ).toBeVisible();
    expect(
      screen.getByText('Entscheidung').nextElementSibling,
    ).toHaveTextContent(decision);
    expect(
      screen.getByText('Begründung').nextElementSibling?.textContent,
    ).toBeTruthy();
    expect(
      screen.getByText('Nächster Schritt').nextElementSibling?.textContent,
    ).toBeTruthy();
    const user = userEvent.setup();
    if (check === 'np-calloff') {
      await user.click(
        screen.getByRole('button', { name: /Abgeglichene Positionen/ }),
      );
    }
    if (check === 'np-batch') {
      expect(screen.queryByText(field)).toBeNull();
      await user.click(
        screen.getByRole('button', { name: 'Technische Referenzen' }),
      );
    }
    expect(screen.getByText(field)).toBeVisible();
    if (check === 'demometal-employer') {
      expect(
        screen.getByText('Nächster Schritt').nextElementSibling,
      ).toHaveTextContent(/Sperre/);
    }
    if (check === 'np-antwort') {
      expect(
        screen.getByText('Exakter Einzelpreis').nextElementSibling,
      ).toHaveTextContent('438,50 € / t');
      expect(
        screen.getByText('Nächster Schritt').nextElementSibling,
      ).toHaveTextContent(/Freigegebene Kundenkondition/);
      expect(screen.queryByRole('link')).toBeNull();
      expect(
        screen.queryByRole('button', { name: /Senden|Entwurf erstellen/ }),
      ).toBeNull();
    }
    rerender(<BusinessReviewDetails review={{ ...review }} language='de-DE' />);
    expect(
      screen.getByRole('heading', { name: 'Isolierte Prüfung · O1' }),
    ).toBeVisible();
    expect(
      screen.getByText('Entscheidung').nextElementSibling,
    ).toHaveTextContent(decision);
  },
);

it('keeps older invoice-only results honest and can still read a receipt without structured values', () => {
  const review = {
    binding: { id: 'np-calloff', version: 1 } as const,
    branch: 'complete',
    references: ['order-1'],
    result: JSON.stringify({
      positions: [
        {
          lineId: '01',
          unit: 'kg',
          received: 10,
          open: 0,
          excess: 0,
          cancelled: 0,
          unbilled: 10,
          overbilled: 0,
        },
      ],
    }),
  };
  const { rerender } = render(
    <BusinessReviewDetails review={review} language='de-DE' />,
  );
  expect(screen.getByText('Entscheidung').nextElementSibling).toHaveTextContent(
    'Offene Rechnungsmenge',
  );
  expect(
    screen.getByText('Ohne Rechnung').nextElementSibling,
  ).toHaveTextContent('10 kg');
  rerender(
    <BusinessReviewDetails
      review={{ ...review, result: undefined }}
      language='de-DE'
    />,
  );
  expect(screen.getByText('Vollständig abgeglichen')).toBeVisible();
  rerender(
    <BusinessReviewDetails
      review={{ ...review, result: '{' }}
      language='de-DE'
    />,
  );
  expect(
    screen.getByText(
      'Die gespeicherten Ergebnisdetails konnten nicht gelesen werden.',
    ),
  ).toBeVisible();
  expect(screen.getByText('order-1')).toBeVisible();
});

it('retains the page and returns focus to the same disclosure with many findings', async () => {
  const source = practiceCases['np-batch'].source;
  const { documents } = source as {
    documents: {
      id: string;
      version: string;
      reference: string;
      rows: [{ location: string; reference: string }];
    }[];
  };
  const rows = Array.from({ length: 14 }, (_, index) => ({
    ...documents[0].rows[0],
    reference: 'row-' + (index + 1),
    location: 'Seite ' + (index + 1),
  }));
  const review = await calculate(
    'np-batch',
    JSON.stringify({
      ...source,
      documents: [{ ...documents[0], rows }],
    }),
  );
  // The result and evidence lists are independent. This exercises the result with
  // a simplified reference readback so no router is needed for evidence search.
  render(
    <BusinessReviewDetails
      review={{ ...review, references: ['file:Z4'] }}
      language='de-DE'
    />,
  );
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', {
    name: /Gefundene Belegstellen/,
  });
  trigger.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByText('Seite 1', { exact: true })).toBeVisible();
  expect(screen.queryByText('Seite 7', { exact: true })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Weiter' }));
  const list = screen.getByRole('list', { name: /Gefundene Belegstellen/ });
  expect(list).toHaveFocus();
  expect(within(list).getByText('Seite 7', { exact: true })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await user.keyboard('{Enter}');
  expect(
    within(
      screen.getByRole('list', { name: /Gefundene Belegstellen/ }),
    ).getByText('Seite 7', { exact: true }),
  ).toBeVisible();
});

it('returns from details to the exact source trigger and reuses the authorized excerpt', async () => {
  const review = await calculate('demometal-project');
  const useSource = vi.fn();
  render(
    <BusinessReviewDetails
      review={review}
      language='en'
      onUseSource={useSource}
    />,
  );
  const user = userEvent.setup();
  const sourceTrigger = screen.getByRole('button', {
    name: /View reviewed evidence excerpt/,
  });
  await user.click(sourceTrigger);
  expect(sourceTrigger).toHaveAttribute('aria-expanded', 'true');
  await user.keyboard('{Escape}');
  expect(sourceTrigger).toHaveFocus();
  expect(sourceTrigger).toHaveAttribute('aria-expanded', 'false');
  await user.click(screen.getByRole('button', { name: /Use evidence/ }));
  expect(useSource).toHaveBeenCalledExactlyOnceWith(review.source);
});

it.each(['np-calloff', 'np-antwort', 'demometal-project'] as const)(
  'uses the same summary and keyboard return for a saved %s review',
  async (check) => {
    const user = userEvent.setup();
    const review = await calculate(check);
    render(<BusinessReviewDetails overview review={review} language='de-DE' />);
    expect(screen.queryByText('Regelversion')).toBeNull();
    const button = screen.getByRole('button', { name: 'Details und Belege' });
    button.focus();
    await user.keyboard('{Enter}');
    const technical = screen.getByRole('button', { name: 'Prüfdaten' });
    await user.click(technical);
    expect(screen.getByText('Regelversion')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(technical).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Regelversion')).toBeNull();
  },
);

it('keeps exact units and outstanding deadlines separate, including tiny fractions and mixed units', async () => {
  const base = await calculate('np-calloff');
  const position = (
    lineId: string,
    unit: string,
    open: number | null,
    unbilled: number | null,
    invoiceDueDay: string,
  ) => ({
    lineId,
    unit,
    open,
    unbilled,
    invoiceDueDay,
    invoiceStatus: 'due',
    received: 1,
    excess: 0,
    cancelled: 0,
    overbilled: 0,
  });
  const review = (positions: ReturnType<typeof position>[]) => ({
    ...base,
    result: JSON.stringify({ positions }),
  });
  const a = position('01', 't', 0.1, 0.2, '2026-03-08');
  const b = position('02', 't', 0.2, 0.000000001, '2026-03-06');
  const renderReview = (positions: ReturnType<typeof position>[]) => (
    <BusinessReviewDetails
      overview
      review={review(positions)}
      language='de-DE'
    />
  );
  const { rerender } = render(renderReview([a, b]));
  expect(screen.getByText('0,3 t')).toBeVisible();
  expect(screen.getByText('0,200000001 t')).toBeVisible();
  const pending = within(
    screen.getByRole('table', { name: 'Offene Positionen' }),
  );
  expect(pending.getAllByRole('rowheader').map((el) => el.textContent)).toEqual(
    ['02', '01'],
  );
  rerender(renderReview([a, { ...b, unit: 'kg' }]));
  expect(screen.queryByText('0,3 t')).toBeNull();
  expect(screen.getByText('0,2 kg')).toBeVisible();
  rerender(renderReview([a, { ...b, open: null }]));
  expect(screen.queryByText('0,3 t')).toBeNull();
  expect(screen.getByText('Nicht verifiziert')).toBeVisible();
});

it.each([
  ['demometal-project', 'Nord', 'Z42'],
  ['demometal-follow-up', 'K17', 'Nord'],
] as const)(
  'keeps opaque IDs available without crowding the result for %s',
  async (check, id, visible) => {
    const opaque = '687401ce-40ad-4064-8567-c3f2a7471d44';
    const review = await calculate(
      check,
      JSON.stringify(practiceCases[check].source).replaceAll(id, opaque),
    );
    render(
      <BusinessReviewDetails review={review} language='de-DE' calculation />,
    );
    expect(screen.getAllByText(visible)[0]).toBeVisible();
    expect(screen.queryByText(opaque)).not.toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Technische Referenzen' }));
    expect(screen.getByText(opaque)).toBeVisible();
  },
);
