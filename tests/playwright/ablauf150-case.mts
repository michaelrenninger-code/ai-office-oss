import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import {
  chooseTransferOption,
  chooseTransferValue,
} from './transfer-select.js';
const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-case-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/148-' + state + '-' + width + '.png',
      });
    };
    await mount('/akten');
    const subject = page.getByRole('combobox', { name: /Akte/u }).first();
    const copy = button(/Belegkopie\.pdf/u);
    await expect(copy).toBeVisible();
    const longTitle = button(/Absender-ZusammenhängenderDateititel/u);
    const longBounds = await longTitle.boundingBox();
    const normalBounds = await copy.boundingBox();
    expect(
      longBounds &&
        normalBounds &&
        longBounds.y + longBounds.height <= normalBounds.y + 1,
    ).toBe(true);
    await subject.click();
    await expect(
      page.getByRole('option', { name: 'Zweite synthetische Akte' }),
    ).toBeVisible();
    await capture('aktenauswahl');
    await page.keyboard.press('Escape');
    await expect(subject).toBeFocused();
    const briefing = button(/Heute in der Akte/u);
    await briefing.click();
    const desk = page.locator('[data-office-desk]');
    const search = desk.getByRole('searchbox');
    await button('Belegfilter').click();
    await capture('belegfilter');
    await chooseTransferValue(
      desk.getByRole('combobox', { name: 'Ansicht' }),
      'history',
    );
    await search.fill('OhnePassendenBeleg');
    await expect(
      desk.getByText('Keine Treffer in dieser Auswahl.'),
    ).toBeVisible();
    await desk
      .getByText('Keine Treffer in dieser Auswahl.')
      .scrollIntoViewIfNeeded();
    await capture('leersuche');
    await button('Filter zurücksetzen').click();
    await expect(search).toBeFocused();
    await briefing.click();
    await copy.click();
    await expect(page.locator('.aResult strong')).toBeFocused();
    await capture('belegvorschau');
    await button('Zurück zur Auswahl').click();
    await expect(copy).toBeFocused();
    await longTitle.click();
    await expect(page.locator('.aResult strong')).toContainText(
      'ZusammenhängenderDateititel',
    );
    await capture('langer-belegtitel');
    await page.keyboard.press('Escape');
    await expect(longTitle).toBeFocused();
    await mount('/akten?locked');
    await expect(page.getByRole('alert')).toHaveText(
      'Kein Zugriff auf die Auswahl.',
    );
    await expect(copy).toHaveCount(0);
    await capture('zugriffsgrenze');

    await mount('/akten?documents');
    await button(/PDF-Anhang prüfen/u).click();
    const firm = page.getByRole('combobox', { name: 'CRM-Firma' });
    await chooseTransferOption(firm, 'Synthetischer Betrieb Nord');
    await button('Belegformat anzeigen').click();
    await capture('dokumentauswahl');
    await page
      .getByRole('textbox', { name: 'Betreff der Probe' })
      .fill('Bestellung PROBE-01');
    await page.getByLabel('PDF-Datei').setInputFiles({
      name: 'synthetischer-beleg.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF'),
    });
    await button('Beleg prüfen').click();
    await expect(page.getByRole('status')).toContainText(
      'Synthetischer Beleg zur Sichtprüfung.',
    );
    await capture('dokumentvorschau');
  },
  [320, 390, 1440],
);
