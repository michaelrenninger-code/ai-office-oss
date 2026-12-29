import { chooseTransferValue } from './transfer-select.ts';
import { expect } from '@playwright/test';
// Use the authenticated synthetic winter round after connecting the fixture and saving K-1.
export default async function verify({ page, output }) {
  const root = page.getByTestId('sales-desk');
  const btn = (name) => root.getByRole('button', { name, exact: true }).first();
  const search = root.getByRole('searchbox', { name: 'Suchen', exact: true });
  const nav = async (name) => {
    if (await btn('Menü').isVisible()) await btn('Menü').click();
    await root
      .locator('nav')
      .getByRole('button', { name, exact: true })
      .click();
    await expect(
      root.getByRole('heading', { name, exact: true }).first(),
    ).toBeVisible();
  };
  const row = (id) =>
    root.locator('.sx-row[data-contact="' + id + '"]').first();
  const shot = async (label) => {
    await page.evaluate(() => globalThis.document.fonts.ready);
    const width = page.viewportSize().width;
    const gaps = await root
      .locator('.sx-work,.sx-main,.sx-row,.sx-panel')
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 3)
          .map((n) => n.className),
      );
    if (gaps.length) console.log(width, label, 'overflow', gaps.slice(0, 2));
    await page.screenshot({
      path: output + '/' + width + '-' + label + '.png',
      animations: 'disabled',
    });
  };
  await expect(root.locator('.sx-tiles')).toBeVisible({ timeout: 15000 });
  for (const [width, height] of [
    [1440, 960],
    [390, 844],
    [1280, 800],
    [768, 1024],
  ]) {
    await page.setViewportSize({ width, height });
    await nav('Überblick');
    if (width === 1280 || width === 768) {
      await nav('Abwesenheiten');
      await shot('Umbruch');
      await page.evaluate(() =>
        globalThis.document.documentElement.classList.add('dark'),
      );
      await shot('Dunkel');
      await page.evaluate(() =>
        globalThis.document.documentElement.classList.remove('dark'),
      );
      continue;
    }
    await shot('Ueberblick');
    await search.fill('Elmen Koch');
    await root
      .locator('.sx-tiles button')
      .filter({ hasText: 'Kontakte' })
      .click();
    await expect(root.locator('.sx-row')).toHaveCount(1);
    await expect(row(3)).toContainText('Mira Koch');
    await row(3).click();
    await btn('Zurück').click();
    await expect(row(3)).toBeFocused();
    await shot('Rueckkehrfokus');
    await search.fill('OhneTreffer123');
    await shot('Leer');
    await btn('Filter löschen').click();
    await expect(root.locator('.sx-row')).toHaveCount(32);
    await nav('Abwesenheiten');
    await shot('Abwesenheiten');
    const bounds = await root.locator('.sx-work').boundingBox();
    const last = await row(width === 1440 ? 6 : 1).boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual(bounds.y + bounds.height);
    if (width === 390) {
      await root.locator('.sx-filter-all').click();
      await chooseTransferValue(
        root.getByLabel('Spalte', { exact: true }),
        '2',
      );
    } else await root.locator('.sx-columns button').nth(2).click();
    const checks = root.getByRole('checkbox');
    await checks.nth(0).check();
    await checks.nth(1).check();
    await shot('Mehrfachfilter');
    await btn('Anwenden').click();
    await expect(root.locator('.sx-row')).toHaveCount(16);
    await btn('Filter löschen').click();
    await btn('Nachfassrunden').click();
    await btn('Alle vormerken').click();
    await btn('Nur Firmen mit Freigabe').click();
    await expect(btn('Anschreiben vorbereiten · 1')).toBeEnabled();
    await shot('K1-Firma');
    await btn('Freigabe erforderlich').click();
    await expect(btn('Anschreiben vorbereiten · 1')).toBeEnabled();
    await shot('K1-Kontakt');
    await btn('Wochenpaar').click();
    await expect(root.getByText(/Dienstag, 19.01.2027/)).toBeVisible();
    await shot('Wochenpaar');
    await btn('Anschreiben vorbereiten · 1').click();
    await root.locator('textarea').fill('PROBE');
    await btn('Wochen').click();
    await btn('Nachfassrunden').click();
    await expect(root.locator('textarea')).toHaveValue('PROBE');
    await btn('Je Woche').click();
    await btn('Auswahl leeren').click();
    await nav('Chancen');
    await btn('Positionen').click();
    await shot('Positionen');
    await root.locator('.sx-row[data-contact="3"]').nth(1).click();
    await expect(root.getByText(/Ausgewählt · Position 02/)).toBeVisible();
    await shot('K3-02');
    await btn('Anfrage mit Anlage öffnen').click();
    await root.locator('summary').click();
    await expect(root.locator('pre')).toContainText('16MnCr5');
    await shot('K3-Original');
    await btn('Zurück').click();
    await btn('Zurück').click();
    await nav('Post');
    await btn('Mit Anlage').click();
    await shot('Post');
    await row(11).click();
    await root.locator('summary').click();
    await expect(root.locator('pre')).toContainText('1.4404');
    await shot('K11');
    await btn('Zurück').click();
    for (const area of [
      'Aufgaben',
      'Agenda',
      'Firmen',
      'Kontakte',
      'Verlauf',
      'Bauteile',
      'Auswertung',
    ]) {
      await nav(area);
      await shot(area);
    }
  }
}
