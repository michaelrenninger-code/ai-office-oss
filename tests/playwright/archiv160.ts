import { mailInventoryText } from '../../client/locales/crm/mail-inventory.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { expect, type Page } from '@playwright/test';
import { mailTransferText } from '../../client/locales/crm/mail-transfer.js';
import { openTransferSelect, chooseTransferValue } from './transfer-select.js';
const endpoint = 'officeMail/privateTransfer';
const profile = {
  id: '4718e1ae-b6d1-4482-bc34-e7a74785907f',
  name: 'Synthetisches Privatprofil',
  revision: 6,
  accounts: [{ id: 'local-account', address: 'archive@example.test' }],
};
const runId = 'c508d499-14ef-4443-87e0-494347402af4';
const b = 'b'.repeat(64);
const c = 'c'.repeat(64);
const raw =
  'From: sender@example.test\r\nTo: archive@example.test\r\nDate: 16 Jan 2026 10:00:00 +0000\r\nSubject: Synthetic local message\r\n\r\nSynthetic body\r\n';
const bytes = raw.length * 2;
const row = {
  source: 'local',
  year: '2026',
  direction: 'inbound',
  found: 2,
  balance: {
    new: 1,
    exactDuplicates: 1,
    conflicts: 0,
    unreadable: 0,
    outstanding: 0,
  },
  attachments: 0,
  missing: 0,
  spam: 0,
  relevant: 2,
  unassigned: 0,
};
const checked = {
  c,
  recovery: { restored: true, previous: null },
  assessment: {
    reconciled: true,
    report: {
      found: 2,
      distinctPayloads: 1,
      payloadBytes: raw.length,
      countsMatch: true,
      unresolvedOrigins: 0,
      totals: [row],
    },
  },
};
const selection = {
  profileId: profile.id,
  revision: profile.revision,
  accountId: profile.accounts[0].id,
  source: 'local',
  folder: 'Post 2026',
  direction: 'inbound',
  year: 2026,
  purpose: 'private-archive',
  processing: 'inventory-and-isolated-dry-run',
  confirm: true,
};
const plan = {
  runId,
  b,
  preview: {
    request: selection,
    owner: 'owner',
    profile: profile.name,
    readers: ['owner'],
    labels: [{ id: 'label-a', name: 'Synthetische Kontaktart', active: true }],
    storage: 'local-only',
    filter: 'none',
    providerChanges: false,
    model: 'original-eml-with-origins',
    views: ['year', 'direction'],
    count: 2,
    distinct: 1,
    bytes,
    coverage: 'unverified',
    runId,
  },
};

export async function inspectArchive(page: Page, width: number) {
  const t = mailTransferText('de-DE');
  const proof = async (state: string) => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    await page.screenshot({
      path: 'node_modules/.tmp/archiv160/' + state + '-' + width + '.png',
      animations: 'disabled',
    });
  };
  const actions: string[] = [];
  const second = { id: 'second-account', address: 'second@example.test' };
  const authorized = { ...profile, accounts: [...profile.accounts, second] };
  await page.route('http://localhost/' + endpoint, async (route) => {
    const body = route.request().postDataJSON();
    expect(body.expectedUserId).toBe('owner');
    actions.push(body.action);
    if (body.action === 'sources' && actions.length < 3) {
      return route.fulfill({
        json: {
          data: {
            profiles:
              actions.length === 1
                ? [{ ...profile, accounts: [] }]
                : [profile, profile],
          },
        },
      });
    }
    if (body.action === 'preview') {
      expect(body.selection).toEqual(selection);
      expect(body.files.map((x: { base64: string }) => x.base64)).toEqual([
        btoa(raw),
        btoa(raw),
      ]);
    }
    if (
      body.action === 'approveB' &&
      actions.filter((x) => x === 'approveB').length === 1
    )
      return route.fulfill({ status: 403, json: {} });
    const data = (
      {
        sources: { profiles: [authorized] },
        preview: plan,
        approveB: checked,
        approveC: { runId, previous: null },
      } as Record<string, unknown>
    )[body.action];
    expect(data).toBeDefined();
    await route.fulfill({ json: { data } });
  });
  const button = (key: Parameters<typeof t>[0]) =>
    page.getByRole('button', { name: t(key), exact: true });
  const choice = (key: Parameters<typeof t>[0]) =>
    page.getByRole('combobox', { name: t(key), exact: true });
  const check = (key: Parameters<typeof t>[0]) =>
    page.getByRole('checkbox', { name: t(key), exact: true });
  const review = (key: Parameters<typeof t>[0]) =>
    page.getByRole('heading', { name: t(key), exact: true });
  await button('title').click();
  await expect(button('choose')).toBeVisible();
  await proof('archive-start');
  await button('choose').click();
  await expect(page.getByText(t('empty'))).toBeVisible();
  await proof('empty-unavailable');
  await button('choose').click();
  await expect(page.getByRole('alert')).toHaveText(t('failed'));
  await expect(page.getByText(t('empty'))).toHaveCount(0);
  await proof('empty-duplicate-source');
  await button('choose').click();
  await chooseTransferValue(choice('profile'), profile.id);
  await chooseTransferValue(choice('account'), profile.accounts[0].id);
  const folder = page.getByLabel(t('folder'), { exact: true }),
    year = page.getByLabel(t('year'), { exact: true });
  await folder.fill('../Post');
  await year.fill('2200');
  await expect(folder).toHaveAttribute('aria-invalid', 'true');
  await expect(year).toHaveAttribute('aria-invalid', 'true');
  await proof('empty-invalid-year');
  await folder.fill(selection.folder);
  await page.getByLabel(t('year'), { exact: true }).fill('2026');
  await chooseTransferValue(choice('direction'), 'inbound');
  const files = page.locator('input[type=file]');
  await files.setInputFiles(
    ['eins.eml', 'zwei.pdf'].map((name) => ({
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(raw),
    })),
  );
  await expect(files).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toHaveText(t('filesInvalid'));
  await expect(button('prepare')).toBeDisabled();
  await button('forget').scrollIntoViewIfNeeded();
  await proof('empty-mixed');
  await button('forget').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await proof('empty-cleared');
  const upload = async () => {
    await files.setInputFiles(
      ['eins.eml', 'zwei.eml'].map((name) => ({
        name,
        mimeType: 'message/rfc822',
        buffer: Buffer.from(raw),
      })),
    );
  };
  const refill = async () => {
    await chooseTransferValue(choice('account'), profile.accounts[0].id);
    await folder.fill(selection.folder);
    await year.fill('2026');
    await chooseTransferValue(choice('direction'), 'inbound');
    await upload();
    await check('consent').click();
  };
  await upload();
  await check('consent').click();
  await chooseTransferValue(choice('account'), second.id);
  await expect(button('forget')).toHaveCount(0);
  await expect(files).toHaveValue('');
  await expect(folder).toHaveValue('');
  await expect(check('consent')).not.toBeChecked();
  await proof('access-switched');
  await refill();
  await button('prepare').click();
  await button('approveB').click();
  await expect(page.getByRole('alert')).toHaveText(t('blocked'));
  await expect(choice('profile')).toHaveCount(0);
  await expect(button('approveC')).toHaveCount(0);
  await proof('access-revoked');
  await button('choose').click();
  await chooseTransferValue(choice('profile'), profile.id);
  await expect(files).toHaveValue('');
  await expect(folder).toHaveValue('');
  await proof('access-rechecked');
  await refill();

  await expect(button('prepare')).toBeEnabled();
  await button('prepare').scrollIntoViewIfNeeded();
  await proof('archive-sources');
  await button('prepare').click();
  await expect(review('preview')).toBeVisible();
  await proof('archive-preview');
  await button('approveB').click();
  await expect(review('assessment')).toBeVisible();
  await proof('archive-balance');
  await button('details').click();
  await expect(page.getByText(t('attachments'), { exact: true })).toBeVisible();
  await page
    .getByText(t('attachments'), { exact: true })
    .scrollIntoViewIfNeeded();
  await proof('archive-metadata');
  await button('details').click();
  await expect(button('approveC')).toBeDisabled();
  await check('consentC').click();
  await button('approveC').scrollIntoViewIfNeeded();
  await proof('archive-confirm');
  await button('approveC').click();
  await expect(review('success')).toBeVisible();
  await proof('archive-receipt');
  await button('close').click();
  await expect(button('title')).toBeFocused();
  expect(actions).toEqual([
    'sources',
    'sources',
    'sources',
    'preview',
    'approveB',
    'sources',
    'preview',
    'approveB',
    'approveC',
  ]);
  console.log(width, 'passed');
}
export async function inspectBulk(
  page: Page,
  width: number,
  id: string,
  subject: string,
  other: string,
  assertAssigned: () => Promise<void>,
) {
  const t = inboxText('de-DE');
  const button = (key: Parameters<typeof t>[0]) =>
    page.getByRole('button', { name: t(key), exact: true });
  const proof = async (state: string) => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    await page.screenshot({
      path: 'node_modules/.tmp/archiv160/bulk-' + state + '-' + width + '.png',
      animations: 'disabled',
    });
  };
  const row = (s: string) => page.locator('.desk-item').filter({ hasText: s });
  await row(subject).click();
  await button('advancedAssignment').click();
  await page.locator('[data-inbox-drop="' + id + '"]').click();
  await button('mailOnly').click();
  await page.locator('.desk-scope').click();
  await button('extras').click();
  const extra = page.getByRole('checkbox', { name: new RegExp(other) });
  await extra.click();
  await expect(extra).toBeChecked();
  await proof('selection');
  await button('review').click();
  await expect(button('assign')).toBeEnabled();
  await proof('preview');
  await button('assign').click();
  await expect(button('undo')).toBeVisible();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: t('moveGroupHeading').replace('{count}', '2') }),
  ).toBeVisible();
  await assertAssigned();
  await proof('receipt');
  await button('undo').click();
  const undo = page.getByRole('dialog', { name: t('undoTitle') });
  await expect(undo).toBeVisible();
  await expect(undo).toContainText(
    t('moveGroupHeading').replace('{count}', '2'),
  );
  await proof('undo');
  await undo.getByRole('button', { name: t('undo'), exact: true }).click();
  await expect(row(subject)).toBeVisible();
  await expect(row(other)).toBeVisible();
  await expect(page.getByText(t('undoDone'), { exact: true })).toBeVisible();
  await proof('returned');
  console.log('bulk', width, 'passed');
}
export async function inspectInventory(page: Page, width: number) {
  const t = mailInventoryText('de-DE');
  const button = (key: Parameters<typeof t>[0]) =>
    page.getByRole('button', { name: t(key), exact: true });
  const choice = page.getByRole('combobox', { name: t('source'), exact: true });
  const year = page.getByRole('textbox', { name: t('year') });
  const consent = page.getByRole('checkbox', { name: t('acknowledge') });
  const proof = async (state: string) => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    await page.screenshot({
      path:
        'node_modules/.tmp/archiv160/inventory-' + state + '-' + width + '.png',
      animations: 'disabled',
    });
  };
  const sources = Array.from({ length: 24 }, (_, i) => ({
    accountId: 'konto-' + i,
    address: 'konto-' + i + '@example.test',
    folderId: 'box-' + i,
    folder: 'Lokaler Bestand ' + i,
    direction: i % 2 ? 'sent' : 'inbound',
    binding: 'local-' + i,
  }));
  let loads = 0,
    checks = 0;
  await page.route(
    'http://localhost/officeMail/historyInventory',
    async (route) => {
      const body = route.request().postDataJSON();
      expect(body.expectedUserId).toBe('owner');
      if (body.action === 'sources') {
        loads++;
        return route.fulfill({
          json: {
            data: {
              sources:
                loads === 1
                  ? []
                  : loads === 2
                    ? [sources[0], sources[0]]
                    : sources,
            },
          },
        });
      }
      expect(body.action).toBe('inventory');
      checks++;
      const { binding, accountId, folderId, direction } =
        sources[checks === 1 ? 23 : 0];
      expect(body).toMatchObject({
        binding,
        accountId,
        folderId,
        direction,
        year: 2026,
        confirm: true,
      });
      if (checks === 2) return route.fulfill({ status: 403, json: {} });
      return route.fulfill({
        json: {
          data: {
            count: 1827,
            overlaps: 23,
            bytes: null,
            unknownDate: 6,
            coverage: 'unverified',
          },
        },
      });
    },
  );
  await button('title').click();
  await button('choose').click();
  await expect(button('refreshSources')).toBeFocused();
  await proof('empty');
  await button('refreshSources').click();
  await expect(page.getByRole('alert')).toHaveText(t('failed'));
  await proof('ambiguous');
  await button('choose').click();
  await expect(choice).toBeFocused();
  const list = await openTransferSelect(choice);
  await expect(list.getByRole('option')).toHaveCount(25);
  await proof('accounts');
  await list.getByRole('option', { name: /konto-23@/ }).click();
  await year.fill('2026');
  await button('method').click();
  await expect(page.getByText(t('details'))).toBeVisible();
  await proof('method');
  await button('method').click();
  await consent.click();
  await button('start').click();
  await expect(page.getByRole('heading', { name: t('results') })).toBeFocused();
  await page.getByText(t('unknown'), { exact: true }).scrollIntoViewIfNeeded();
  await proof('results');
  await (
    await openTransferSelect(choice)
  )
    .getByRole('option', { name: /konto-0@/ })
    .click();
  await expect(consent).not.toBeChecked();
  await expect(page.getByRole('heading', { name: t('results') })).toHaveCount(
    0,
  );
  await proof('switch');
  await consent.click();
  await button('start').click();
  await expect(page.getByRole('alert')).toHaveText(t('stale'));
  await expect(choice).toHaveCount(0);
  await proof('revoked');
  await button('cancel').click();
  await expect(button('title')).toBeFocused();
  expect(checks).toBe(2);
  console.log('inventory', width, 'passed');
}
export async function inspectSenders(page: Page, width: number) {
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const choice = page.getByRole('combobox', { name: 'Postfach auswählen' });
  const proof = async (state: string) => {
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
    await page.screenshot({
      path:
        'node_modules/.tmp/archiv160/senders-' + state + '-' + width + '.png',
      animations: 'disabled',
    });
  };
  await button('Absender prüfen').click();
  await chooseTransferValue(choice, 'personal');
  await proof('mailbox');
  await button('Was wird geprüft?').click();
  await proof('scope');
  await button('Was wird geprüft?').click();
  await button('Verlauf prüfen').click();
  const protectedRow = page.getByRole('article', {
    name: 'other@example.test',
  });
  await expect(
    protectedRow.getByRole('button', { name: 'Spam', exact: true }),
  ).toBeDisabled();
  await expect(page.getByText('Lücken sind möglich.')).toBeVisible();
  await button('Monatsübersicht (UTC)').click();
  await proof('months');
  await button('Monatsübersicht (UTC)').click();
  await protectedRow.getByRole('button', { name: /Hinweise/ }).click();
  await protectedRow.scrollIntoViewIfNeeded();
  await proof('protected');
  const keep = page
    .getByRole('article', { name: 'offers@example.test' })
    .getByRole('button', { name: 'Kein Spam', exact: true });
  await keep.click();
  const submit = button('Jetzt übermitteln');
  await submit.click();
  await expect(
    page.getByText('Entwurf gespeichert. Keine Regel ist aktiv.'),
  ).toBeVisible();
  await proof('saved');
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'false');
  await submit.click();
  await expect(
    page.getByText('Entwurf gespeichert. Keine Regel ist aktiv.'),
  ).toBeVisible();
  await proof('reversed');
  await button('Postfach wechseln').click();
  await button('Verlauf prüfen').click();
  await expect(
    protectedRow.getByRole('button', { name: /Alte Vormerkung/ }),
  ).toBeVisible();
  await protectedRow.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      protectedRow.evaluate((row) => row.scrollWidth - row.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await proof('paused');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  console.log('senders', width, 'passed');
}
