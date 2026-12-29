import { chooseTransferValue } from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import { origin, setup } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
const {
  app,
  actor,
  accounts: [accountId],
} = backend;
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  const db = app.database.query();
  for (let i = 0; i < 2000; i += 50) {
    const rows = Array.from({ length: 50 }, (_, j) => {
      const n = i + j;
      const id = randomUUID(),
        at = new Date(Date.UTC(2026, 1, 1, 0, n)).toISOString();
      return {
        id,
        accountId,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        subject: 'Newsletter Rabatt ' + (n % 2 ? 'März' : 'April'),
        sender: JSON.stringify({
          address:
            'sender' +
            String(Math.floor(n / 2) + 1).padStart(4, '0') +
            '@example.test',
        }),
        recipients: JSON.stringify({
          to: [{ address: 'browser-0@example.test' }],
          cc: [],
          bcc: [],
        }),
        replyTo: '[]',
        attachments: '[]',
        references: '[]',
        sortAt: at,
        receivedAt: at,
        createdAt: at,
        updatedAt: at,
      };
    });
    await db.insertInto('mailMessages').values(rows).execute();
    await db
      .insertInto('mailMessageFolders')
      .values(
        rows.map(({ id }) => ({
          accountId,
          messageId: id,
          providerFolderId: 'INBOX',
        })),
      )
      .execute();
  }
  const surface = await buildOffice(app, 'de-DE');
  const page = await browser.newPage({
    locale: 'de-DE',
    viewport: { width: 1440, height: 940 },
  });
  const { unexpected } = await mountOffice(page, app, surface, actor, [
    'localMailDecision',
    'detail',
  ]);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  try {
    await page.goto(origin + surface.base + 'noch-zuordnen');
    await button('Spam prüfen').click();
    await chooseTransferValue(
      page.getByLabel('Postfach auswählen', { exact: true }),
      accountId,
    );
    await button('Verlauf prüfen').click();
    const list = page.locator('[data-review-list]');
    const rows = list.locator('article');
    await expect(rows).toHaveCount(1000, { timeout: 30000 });
    const last = rows.last();
    await expect(last).toHaveAttribute('aria-label', 'sender1000@example.test');
    const search = page.getByRole('searchbox', { name: 'Adresse suchen' });
    await search.fill('sender1000');
    await expect(rows).toHaveCount(1);
    await search.press('Tab');
    const spam = last.getByRole('button', { name: 'Spam', exact: true });
    for (
      let i = 0;
      i < 10 && !(await spam.evaluate((el) => el === document.activeElement));
      i++
    )
      await page.keyboard.press('Tab');
    await expect(spam).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(spam).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Tab');
    const keep = last.getByRole('button', { name: 'Kein Spam', exact: true });
    await expect(keep).toBeFocused();
    await page.keyboard.press('Space');
    await search.clear();
    const filter = page.getByLabel('Alle Adressen', { exact: true });
    await chooseTransferValue(filter, 'keptCount');
    await expect(rows).toHaveCount(1);
    await expect(keep).toHaveAttribute('aria-pressed', 'true');
    await chooseTransferValue(filter, 'all');
    await expect(rows).toHaveCount(1000);
    await search.fill('sender1000');
    await page.setViewportSize({ width: 320, height: 780 });
    await spam.click();
    await button('Jetzt übermitteln').click();
    const approve = button('Gespeicherte Spam-Auswahl freigeben');
    await expect(approve).toBeEnabled({ timeout: 20000 });
    await approve.click();
    await button('Bestätigen').click();
    const apply = button('Freigegebene Treffer lokal ausblenden');
    await expect(apply).toBeEnabled({ timeout: 20000 });
    await apply.click();
    await button('Bestätigen').click();
    await page
      .getByRole('button', { name: /Spam.*Werbung.*2/ })
      .click({ timeout: 20000 });
    await page
      .getByRole('button', { name: /^Wiederherstellen/ })
      .first()
      .click();
    await button('Bestätigen').click();
    await expect(
      page.getByRole('button', { name: /Spam.*Werbung.*1/ }),
    ).toBeVisible({ timeout: 20000 });
    expect(unexpected).toEqual([]);
    console.log(
      '1000 addresses, keyboard correction, approval, local filter and restore passed',
    );
  } catch (error) {
    console.log(
      unexpected,
      await page
        .locator('body')
        .innerText()
        .then((s) => s.slice(-870)),
    );
    throw error;
  }
} finally {
  await browser.close();
  await backend.close();
}
