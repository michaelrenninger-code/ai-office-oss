import { openTransferSelect } from './transfer-select.js';
import { chromium, expect } from '@playwright/test';
import { origin, setup } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const b = await setup();
try {
  const id = await b.addMail(
    'Synthetische private Nachricht',
    0,
    '2026-04-04T12:00:00.000Z',
  );
  const surface = await buildOffice(b.app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    const { unexpected } = await mountOffice(page, b.app, surface, b.actor);
    const path = '/officeMail/historyInventory';
    const calls: string[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith(path)) calls.push(req.postDataJSON().action);
    });
    try {
      await page.goto(origin + surface.base + 'mail/accounts');
      const open = page.getByRole('button', {
        name: 'Frühere Post prüfen',
        exact: true,
      });
      await open.focus();
      await page.keyboard.press('Enter');
      const panel = page.getByRole('dialog', { name: 'Frühere Post prüfen' });
      await expect(panel).toBeVisible();
      expect(calls).toEqual([]);
      await panel.getByRole('button', { name: 'Quellen auswählen' }).click();
      const picker = panel.getByRole('combobox');
      const options = (await openTransferSelect(picker)).getByRole('option');
      await expect(options).toHaveCount(3);
      await options
        .filter({ hasText: 'browser-0@example.test' })
        .first()
        .click();
      const year = panel.getByRole('textbox', { name: 'UTC-Jahr' });
      await year.fill('2026');
      expect(calls).toEqual(['sources']);
      await panel.getByRole('checkbox').click();
      const response = page.waitForResponse(
        (r) =>
          r.url().endsWith(path) &&
          r.request().postDataJSON().action === 'inventory',
      );
      await panel
        .getByRole('button', { name: 'Bestand prüfen', exact: true })
        .click();
      const data = await (await response).json();
      expect(data).toEqual({
        data: {
          count: 1,
          bytes: null,
          unknownDate: 0,
          overlaps: 0,
          coverage: 'unverified',
        },
      });
      expect(JSON.stringify(data)).not.toContain(id);
      const report = panel.getByRole('region', {
        name: 'Ergebnis der Bestandsprüfung',
      });
      await expect(report).toContainText(/nicht belegt/iu);
      await expect(report.locator('dd').first()).toHaveText('1');
      expect(
        await panel.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
      ).toBe(true);
      await year.fill('2025');
      await expect(report).toHaveCount(0);
      await expect(panel.getByRole('checkbox')).not.toBeChecked();
      expect(calls).toEqual(['sources', 'inventory']);
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(open).toBeFocused();
      expect(unexpected).toEqual([]);
      console.info('PASS V06 local inventory with explicit scope, 320px');
    } catch (error) {
      console.error(
        (await page.locator('body').innerText()).slice(-1100),
        unexpected.slice(0, 6),
      );
      throw error;
    }
  } finally {
    await browser.close();
  }
} finally {
  await b.close();
}
