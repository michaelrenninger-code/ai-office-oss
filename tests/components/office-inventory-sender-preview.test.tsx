import { exportContext } from '../setup/office-export-preview.js';
import { inspectExportPreview } from '../../server/providers/crm/mail-export-inventory.js';
import { checksum } from '../../server/providers/crm/mail-eml.js';
import { reviewResult } from '../../server/providers/crm/mail-review.js';

import { renderWithApp } from '@nocobase/app-testing/client';
import deDE from '../../client/locales/de-DE.js';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { MailReview } from '../../client/components/crm/mail-review.js';
const state = vi.hoisted(() => ({
  api: vi.fn(),
  write: vi.fn(),
  can: true,
  mail: { listAccounts: vi.fn() },
}));
vi.mock('@nocobase/app-plugin-authorization/client', () => ({
  useAuthorizationRevision: () => 1,
  useCan: () => ({ can: state.can }),
}));
vi.mock('@nocobase/app-plugin-mail/client', () => ({
  useMailClient: () => state.mail,
}));
vi.mock('../../client/components/crm/mail-session-client.js', () => ({
  useMailboxSessionKey: () => 'synthetic',
}));
vi.mock('../../client/components/crm/api.js', () => ({
  useCrmApi: () => state.api,
  useLiveSessionUserId: () => 'self',
}));
vi.mock('../../client/pages/settings/office-preference-write.js', () => ({
  usePreferenceWrite: () => state.write,
}));
afterEach(cleanup);
it('P01 → P02 keeps conflicts out and pauses prior proposals when mixed correspondence or a manual exception appears', async () => {
  const { account, context, mail: service } = exportContext();
  const mixed = 'mixed@example.test',
    safe = 'safe@example.test',
    offers = 'offers@example.test',
    conflict = 'conflict@example.test';
  function mail(from: string, subject: string) {
    const raw = Buffer.from(
      [
        'From: ' + from,
        'To: ' + account.address,
        'Subject: ' + subject,
        'Date: 11 Apr 2026 10:00:00 +0200',
        '',
        'Private body',
      ].join('\r\n'),
    );
    return {
      source: 'local' as const,
      folder: 'inbox',
      direction: 'inbound' as const,
      raw,
    };
  }
  const ads = [mixed, safe, offers].flatMap((address) =>
    [1, 2].map((n) => mail(address, 'Newsletter Rabatt ' + n)),
  );
  const disputed = mail(conflict, 'Newsletter Rabatt 3');
  const inputs = [
    ...ads,
    mail(mixed, 'Rechnung A'),
    { ...ads[0], source: 'drive' as const },
    disputed,
    { ...disputed, source: 'drive' as const, direction: 'sent' as const },
  ];
  // PostalMime checks Buffer.buffer against the Node ArrayBuffer constructor.
  // Limit the Node realm to header parsing, then restore the DOM realm.
  vi.stubGlobal('ArrayBuffer', ads[0].raw.buffer.constructor);
  const preview = await inspectExportPreview(context, inputs, [safe]).finally(
    () => vi.unstubAllGlobals(),
  );
  expect(preview).toMatchObject({
    incoming: 7,
    sent: 0,
    skipped: 1,
    months: [{ period: '2026-04', incoming: 7, sent: 0 }],
  });
  expect(preview.rows.find((r) => r.address === safe)).toMatchObject({
    category: 'protected',
    rule: 'none',
    exceptions: 2,
    candidates: 0,
  });
  expect(preview.rows.find((r) => r.address === mixed)).toMatchObject({
    count: 3,
    exceptions: 1,
    candidates: 2,
    rule: 'message',
  });
  // The dialog also receives an earlier, now unsafe proposal in this test.
  const prior = preview.rows.find((row) => row.address === mixed)!;
  const data = reviewResult.parse({
    ...preview,
    selection: { [prior.id]: 'propose' },
  });
  for (const item of inputs)
    expect(JSON.stringify(data)).not.toContain(checksum(item.raw));
  expect(JSON.stringify(data)).not.toMatch(
    /Private body|Rechnung A|Newsletter Rabatt/u,
  );
  state.mail.listAccounts.mockImplementation(service.listAccounts);
  state.api.mockResolvedValueOnce({ data });
  await renderWithApp(<MailReview allowed={[account.id]} />, {
    locale: 'de-DE',
    application: { namespace: 'crm', resources: deDE },
    strictTranslations: true,
  });
  const user = userEvent.setup();
  await user.click(screen.getByText('Absender prüfen'));
  await user.click(await screen.findByText('Verlauf prüfen'));
  const item = within(await screen.findByRole('article', { name: mixed }));
  expect(item.getByText(/Alte Vormerkung pausiert/)).toBeVisible();
  await user.click(item.getByText(/Hinweise/));
  expect(
    item.getByText(/Mögliche Treffer 2 · Geschützte Nachrichten 1/),
  ).toBeVisible();
  expect(screen.queryByText(conflict)).toBeNull();
  const exception = within(screen.getByRole('article', { name: safe }));
  const vote = { name: 'Spam', exact: true };
  expect(exception.getByRole('button', vote)).toBeDisabled();
  expect(item.getByRole('button', vote)).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(item.getByRole('button', vote)).toHaveAttribute(
    'data-suggested',
    'false',
  );
  const offer = within(screen.getByRole('article', { name: offers })).getByRole(
    'button',
    vote,
  );
  expect(offer).toBeEnabled();
  expect(offer).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Für Sperrliste vormerken')).toBeNull();
  expect(state.write).not.toHaveBeenCalled();
});
