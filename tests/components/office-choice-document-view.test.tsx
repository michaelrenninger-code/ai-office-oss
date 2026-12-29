import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { evidenceDocumentReader } from '../../client/pages/settings/office-original-document.js';
import { OfficeOriginalExcerpt } from '../../client/pages/settings/office-original-excerpt.js';
import type { OfficeOriginal } from '../../client/pages/settings/office-original-picker.js';

function evidence(documents: unknown[]): OfficeOriginal {
  return {
    id: 'selection-1',
    kind: 'document',
    label: 'Synthetische Unterlagen',
    version: 'v1',
    refs: ['test-original'],
    source: JSON.stringify({ documents }),
    token: 'selection-v1',
  };
}

it.each([
  ['Lieferung', 'Lieferbeleg'],
  ['Rechnung', 'Rechnung'],
] as const)(
  'shows exact np-calloff %s rows without rounding or rewriting the original',
  async (kind, label) => {
    const fullText = '02  12000.00 kg 2026-05-03\r\n03   6 t 2026-05-04\n';
    const original = evidence([
      {
        id: 'd1',
        version: 'v2',
        kind,
        received: '2026-05-06T14:00:00Z',
        original: fullText,
      },
      { id: 'd1', version: 'v1', kind, original: '02 18000 kg 2026-05-03' },
    ]);
    const detail = evidenceDocumentReader(
      original.source,
      'de-DE',
    )?.({ id: 'd1', version: 'v2' });
    if (!detail) throw new Error('Expected evidence');
    const user = userEvent.setup();
    const verify = vi.fn(async () => true);
    render(
      <OfficeOriginalExcerpt
        {...detail}
        original={original}
        language='de-DE'
        disabled={false}
        verify={verify}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Belegauszug öffnen' });
    await user.click(trigger);
    const dialog = within(
      await screen.findByRole('dialog', {
        name: 'Auszug aus dem Originalbeleg',
      }),
    );
    expect(dialog.getByText(label)).toBeVisible();
    expect(dialog.getByText(/14:00 UTC/u)).toBeVisible();
    const rows = within(dialog.getByRole('table', { name: 'Belegzeilen' }));
    expect(
      rows.getByRole('row', { name: '02 12000.00 kg 03.05.2026' }),
    ).toBeVisible();
    expect(rows.getByRole('row', { name: '03 6 t 04.05.2026' })).toBeVisible();
    expect(dialog.queryByText(/18000/u)).toBeNull();
    const raw = dialog.getByRole('button', { name: 'Originaltext' });
    expect(raw).toHaveAttribute('aria-expanded', 'false');
    await user.click(raw);
    expect(
      dialog.getByText('02 12000.00 kg 2026-05-03 03 6 t 2026-05-04')
        .textContent,
    ).toBe(fullText);
    await user.keyboard('{Escape}');
    expect(raw).toHaveFocus();
    expect(raw).toHaveAttribute('aria-expanded', 'false');
    await user.click(dialog.getByRole('button', { name: 'Zur Auswertung' }));
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(verify.mock.calls).toEqual([[original], [original]]);
  },
);

it('shows only the exact np-batch certificate row and keeps the separate provenance accessible', async () => {
  const proof = {
    position: 2,
    article: 'A9',
    batch: 'C3',
    location: 'Seite 2, Zeile 6',
    reference: 'row-Z4-C3-v2',
  };
  const doc = {
    id: 'Z4',
    version: 'v2',
    reference: 'doc-Z4-v2',
    rows: [
      proof,
      {
        ...proof,
        batch: 'C30',
        reference: 'row-Z4-C30-v2',
        location: 'Seite 3, Zeile 1',
      },
    ],
  };
  const original = evidence([doc]);
  const locator = {
    id: doc.id,
    version: doc.version,
    row: {
      position: proof.position,
      article: proof.article,
      batch: proof.batch,
      location: proof.location,
      documentReference: doc.reference,
      rowReference: proof.reference,
    },
  };
  const lookup = evidenceDocumentReader(original.source, 'de-DE');
  expect(
    lookup?.({ ...locator, row: { ...locator.row, batch: 'C30' } }),
  ).toBeUndefined();
  const detail = lookup?.(locator);
  if (!detail) throw new Error('Expected exact certificate');
  const user = userEvent.setup();
  render(
    <OfficeOriginalExcerpt
      {...detail}
      original={original}
      language='de-DE'
      disabled={false}
      verify={async () => true}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Fundstelle ansehen' }));
  const dialog = within(
    await screen.findByRole('dialog', {
      name: 'Auszug aus der Zeugnisfassung',
    }),
  );
  const facts = within(dialog.getByRole('region', { name: 'Zeugnisdaten' }));
  expect(facts.getByText('Charge').nextElementSibling).toHaveTextContent('C3');
  expect(facts.getByText('Artikel').nextElementSibling).toHaveTextContent('A9');
  expect(dialog.queryByText(/C30/u)).toBeNull();
  expect(dialog.queryByText(proof.reference)).toBeNull();
  await user.click(
    dialog.getByRole('button', { name: 'Fassung und Fundstellen' }),
  );
  expect(dialog.getByText(doc.reference)).toBeVisible();
  expect(dialog.getByText(proof.reference)).toBeVisible();
  expect(dialog.queryByText(/C30/u)).toBeNull();
  expect(dialog.queryByRole('button', { name: /Freigeben/u })).toBeNull();
});

it('keeps an unknown document layout readable as original text without supplying invented rows', async () => {
  const plain = 'Position 2 hat noch keine eindeutig zugeordnete Menge.';
  const original = evidence([
    { id: 'd1', version: 'v1', kind: 'Rechnung', original: plain },
  ]);
  const detail = evidenceDocumentReader(
    original.source,
    'de-DE',
  )?.({ id: 'd1', version: 'v1' });
  if (!detail) throw new Error('Expected exact original');
  render(
    <OfficeOriginalExcerpt
      {...detail}
      original={original}
      language='de-DE'
      disabled={false}
      verify={async () => true}
    />,
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Belegauszug öffnen' }),
  );
  const dialog = within(
    await screen.findByRole('dialog', { name: 'Auszug aus dem Originalbeleg' }),
  );
  expect(dialog.getByText(plain)).toBeVisible();
  expect(dialog.queryByRole('table')).toBeNull();
});

it('retains the exact version behind the disclosure without a digest in the heading', async () => {
  const version = 'b7'.repeat(32);
  const original = evidence([
    { id: 'B4', version, kind: 'Avis', original: '01 22 t 2026-04-24' },
  ]);
  const detail = evidenceDocumentReader(
    original.source,
    'de-DE',
  )?.({ id: 'B4', version });
  if (!detail) throw Error('Expected evidence');
  const user = userEvent.setup();
  render(
    <OfficeOriginalExcerpt
      {...detail}
      original={original}
      language='de-DE'
      disabled={false}
      verify={async () => true}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Belegauszug öffnen' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('heading', { level: 4 })).toHaveTextContent(
    'Auszug aus dem Originalbeleg',
  );
  await user.click(
    dialog.getByRole('button', { name: 'Fassung und Fundstellen' }),
  );
  expect(dialog.getByText(version)).toBeVisible();
});
