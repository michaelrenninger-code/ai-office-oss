import { chooseTransferValue } from './helpers/transfer-select.js';
import { renderWithApp } from '@nocobase/app-testing/client';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CaseQuestions } from '../../client/pages/profile-preview/CaseQuestions.js';
import { CaseBriefing } from '../../client/pages/settings/office-case-briefing.js';
import type { CaseRow } from '../../server/providers/crm/office-fall-profile.js';

const today = '2026-03-10';
const warning =
  'Die Forderungsangabe belegt weder eine Anerkennung noch eine Zahlung.';
const quote = '„Synthetische Folge A.“\n<b>Erfasster Wortlaut B.</b>';
const finance: NonNullable<CaseRow['finance']> = {
  kind: 'reminder',
  minor: 10000,
  currency: 'EUR',
  priceBasis: 'net',
  scenario: 'A',
  assigned: '1',
  period: 'P',
  from: '2026-01-01',
  until: '2026-12-31',
  reference: 'R-1',
  receivableId: 'R-1',
  dueDay: '2026-03-08',
  creditor: 'Synthetischer Gläubiger G',
  reminderStage: 'Zweite Mahnung',
  collection: '1',
  consequenceQuote: quote,
};

const reminder: CaseRow = {
  id: 'notice',
  day: '2026-03-01',
  source: 'archive:synthetic',
  version: 'v3',
  section: 'S. 4',
  proof: { name: 'Mahnung-A.pdf', pages: [4] },
  type: 'Mahnung',
  subject: 'Akte A',
  purpose: 'Prüfung',
  account: 'a',
  profile: 'p',
  required: [],
  expires: Date.parse('2099-01-01'),
  binding: { views: [9], catalog: 'K', destination: 'D' },
  position: {
    order: 'R',
    document: 'R-1',
    line: '1',
    unit: 'Stück',
    quantity: 1,
    ordered: 1,
  },
  finance,
};

async function setup(scope: CaseRow[], locale = 'de-DE') {
  await renderWithApp(
    <main style={{ width: 320 }}>
      <section aria-label='Aktenansicht'>
        <CaseBriefing scope={scope} today={today} prices defaultOpen />
      </section>
      <section aria-label='Aktenfragen'>
        <CaseQuestions
          language={locale}
          scope={scope}
          today={today}
          now={Date.parse('2026-03-10T10:00:00Z')}
          question={{ topic: 'history' }}
          ask={vi.fn()}
        />
      </section>
    </main>,
    { locale, strictTranslations: false },
  );
  return {
    briefing: within(screen.getByRole('region', { name: 'Aktenansicht' })),
    questions: within(screen.getByRole('region', { name: 'Aktenfragen' })),
  };
}

it('renders sourced creditor, reminder stage, collection and verbatim text in both case surfaces', async () => {
  const user = userEvent.setup();
  const { briefing, questions } = await setup([reminder]);
  await chooseTransferValue(
    user,
    briefing.getByRole('combobox', { name: 'Ansicht' }),
    'history',
  );
  for (const surface of [briefing, questions]) {
    expect(surface.getByText('Gläubiger', { exact: true })).toBeVisible();
    expect(surface.getByText('Synthetischer Gläubiger G')).toBeVisible();
    expect(surface.getByText('Mahnstufe', { exact: true })).toBeVisible();
    expect(surface.getByText('Zweite Mahnung')).toBeVisible();
    expect(
      surface.getByText('Inkassoschreiben', { exact: true }),
    ).toBeVisible();
    expect(surface.getByText(warning)).toBeVisible();

    const marker = surface.getByText(/Erfasster Wortlaut zu Folgen/u);
    expect(marker).toHaveTextContent(
      'Quelle · Mahnung-A.pdf · archive:synthetic · Fundstelle S. 4 · Version v3',
    );
    const quotation = marker.closest('figure')?.querySelector('blockquote');
    expect(quotation?.textContent).toBe(quote);
    expect(quotation?.querySelector('b')).toBeNull();
  }
});

it('keeps reminder context but hides absent add-ons and leaves ordinary documents alone', async () => {
  const user = userEvent.setup();
  const missing = {
    ...reminder,
    finance: {
      ...finance,
      creditor: undefined,
      reminderStage: undefined,
      consequenceQuote: undefined,
      collection: '0' as const,
    },
  };
  const neutral = {
    ...reminder,
    source: 'article.pdf',
    finance: undefined,
    proof: undefined,
  };
  const { briefing, questions } = await setup([
    missing,
    { ...neutral, id: 'neutral' },
  ]);
  await chooseTransferValue(
    user,
    briefing.getByRole('combobox', { name: 'Ansicht' }),
    'history',
  );
  for (const surface of [briefing, questions]) {
    expect(surface.getByText(/article\.pdf/u)).toBeVisible();
    expect(surface.getAllByText(warning)).toHaveLength(1);
    expect(
      surface.queryByText(
        /^Gläubiger$|^Mahnstufe$|Inkassoschreiben|Erfasster Wortlaut zu Folgen/u,
      ),
    ).toBeNull();
  }
});

it('withholds claim details and consequence wording for unverified evidence', async () => {
  const user = userEvent.setup();
  const { briefing, questions } = await setup([
    { ...reminder, evidenceIssue: 'encrypted' },
  ]);
  await chooseTransferValue(
    user,
    briefing.getByRole('combobox', { name: 'Ansicht' }),
    'history',
  );
  for (const surface of [briefing, questions]) {
    expect(surface.getByText(/Datei verschlüsselt/u)).toBeVisible();
    expect(
      surface.queryByText(
        /Inkassoschreiben|Erfasster Wortlaut zu Folgen|Synthetischer Gläubiger G|Zweite Mahnung/u,
      ),
    ).toBeNull();
    expect(surface.queryByText(warning)).toBeNull();
  }
});

it.each([
  [
    'en-US',
    'View',
    'Creditor',
    'Debt collection letter',
    'Recorded wording on consequences',
  ],
  ['zh-CN', '视图', '债权人', '债务催收函', '已录入的后果原文'],
])(
  'localizes details and source attribution in %s',
  async (locale, view, creditor, collection, caption) => {
    const user = userEvent.setup();
    const { briefing, questions } = await setup([reminder], locale);
    await chooseTransferValue(
      user,
      briefing.getByRole('combobox', { name: view }),
      'history',
    );
    for (const surface of [briefing, questions]) {
      expect(surface.getByText(creditor, { exact: true })).toBeVisible();
      expect(surface.getByText(collection)).toBeVisible();
      expect(surface.getByText(new RegExp(caption, 'u'))).toHaveTextContent(
        'archive:synthetic',
      );
    }
  },
);

it('labels a recorded creditor on an invoice without classifying the invoice as a reminder', async () => {
  const user = userEvent.setup();
  const { briefing, questions } = await setup([
    {
      ...reminder,
      type: 'Rechnung',
      finance: {
        ...finance,
        kind: 'invoice',
        reminderStage: undefined,
        consequenceQuote: undefined,
        collection: '0',
      },
    },
  ]);
  await chooseTransferValue(
    user,
    briefing.getByRole('combobox', { name: 'Ansicht' }),
    'history',
  );
  for (const surface of [briefing, questions]) {
    expect(surface.getByText('Synthetischer Gläubiger G')).toBeVisible();
    expect(surface.queryByText(/Inkassoschreiben|Mahnstufe/u)).toBeNull();
    expect(surface.queryByText(warning)).toBeNull();
  }
});
