import { expect } from '@playwright/test';
// Use the signed-in, isolated development profile only. No external actions.
export default async function ({ page }) {
  const base = new URL(page.url());
  if (base.origin !== 'http://127.0.0.1:13914')
    throw Error('Requires local R14 test instance');
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(7500);
  const control = (key) => page.locator('[data-r9-control="' + key + '"]');
  const area = async (i) => {
    await page.locator('[data-area="' + i + '"]').click();
  };
  const back = async () => {
    await page.locator('.r14-exit, #path [data-control-id="root"]').click();
  };
  await expect(control('tile')).toHaveCount(9);
  await expect(page.locator('.office-surface')).toContainText('Firma Nord');
  await control('search').click();
  await page.getByRole('searchbox').fill('Ruhezeit');
  await expect(
    page.getByRole('dialog').getByText('Mitteilungen', { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await control('Audit10.open').click();
  await expect(page.locator('dialog')).toContainText('Einstellungen-Auditor');
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await control('Dev12.open').click();
  await page.getByText('Lieferwunsch prüfen', { exact: true }).click();
  await page.getByRole('button', { name: 'Ablauf entwerfen' }).click();
  await page.getByRole('button', { name: 'Im Editor öffnen' }).click();
  await expect(page.locator('#flow-name')).toHaveValue('Lieferwunsch prüfen');
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await back();
  await control('work9').click();
  await page.getByRole('button', { name: /PO 4711 · neue Termine/ }).click();
  await page.locator('.aContent').getByText('Warum dieser Kunde?').click();
  const panel = page.locator('.r-work section').last();
  await expect(panel).toContainText('Seite 2 · Position 02');
  await expect(panel.locator('tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: /Abweichung im Beleg/ }).click();
  await expect(panel).toContainText('Rückfrage');
  await expect(panel.locator('tbody')).toHaveCount(0);
  await page.getByText('Gesendet', { exact: true }).click();
  await expect(page.locator('.r-work')).toContainText('Zwei Terminvorschläge');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await area(0);
  for (let i = 0; i < 3; i++) {
    await control('preview').nth(i).click();
    await expect(control('preview').nth(i)).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(control('preview').nth(i).locator('.guideRow8')).toHaveCount(
      4,
    );
    await expect(control('preview').nth(i).locator('.guide8')).toContainText(
      ['Aktion festlegen', 'Ergebnis bestimmen', 'Antwort festlegen'][i],
    );
    await control('new').nth(i).click();
    await expect(page.locator('#flow-name')).toBeVisible();
    await page.getByRole('button', { name: 'Abbrechen' }).click();
  }
  await back();
  await area(2);
  await control('F7.field.services')
    .locator('[data-slot=collapsible-trigger]')
    .click();
  await page
    .locator('[data-office-disclosure][data-open] .picks8')
    .getByText('Drive', { exact: true })
    .click();
  await expect(page.locator('.rail7')).not.toContainText('Drive');
  await back();
  await area(3);
  await control('F7.field.signature').fill('R14 · Testvorschau');
  await expect(page.locator('.rail7')).toContainText('R14 · Testvorschau');
  await control('F7.field.language')
    .locator('[data-slot=collapsible-trigger]')
    .click();
  await page
    .locator('[data-office-disclosure][data-open] .picks8')
    .getByText('Englisch')
    .click();
  await expect(page.locator('.rail7')).toContainText('Englisch');
  await back();
  await area(4);
  await control('F7.field.days').fill('5');
  await expect(page.locator('.rail7')).toContainText('5 Tagen');
  await back();
  await area(4);
  await control('orient9.1').click();
  await expect(page.locator('.quiet8')).toContainText('20:00 – 07:00');
  await expect(page.locator('.track8 i')).toHaveCount(2);
  await control('fold').nth(3).click();
  await page.locator('#expanded input').fill('06:00');
  await expect(page.locator('.track8 i')).toHaveCount(1);
  await back();
  await area(5);
  await control('F7.field.role')
    .locator('[data-slot=collapsible-trigger]')
    .click();
  await page
    .locator('[data-office-disclosure][data-open] .picks8')
    .getByText('Leser')
    .click();
  await expect(page.locator('.rail7')).toContainText('Tabelle ändern');
  await back();
  await area(6);
  await expect(page.locator('#sheet7')).toContainText('Bestellpositionen');
  await page
    .getByRole('button', { name: /Bestellpositionen/ })
    .first()
    .click();
  await expect(
    page.getByLabel('Bestellpositionen · Bestätigung'),
  ).toBeDisabled();
  await expect(page.getByLabel('Bestellpositionen · Wunsch')).toHaveValue(
    'write',
  );
  await page.getByText('Verfügbare Tabellen in allen drei Ablaufarten').click();
  await page
    .locator(
      '#sheet7 [data-office-disclosure] [data-office-disclosure] > [data-slot=collapsible-trigger]',
    )
    .first()
    .click();
  await expect(
    page.locator(
      '[data-office-disclosure][data-open] [data-office-disclosure][data-open]',
    ),
  ).toContainText('Lesen');
  await control('orient9.1').click();
  await expect(page.locator('.dataGrid .dataCard')).toHaveCount(3);
  const fields = page.getByRole('button', { name: 'Feld hinzufügen' });
  for (let i = 0; i < 3; i++) {
    await fields.nth(i).click();
    await expect(page.getByLabel('Tabellenname')).toHaveValue(
      ['Unternehmen', 'Kontakte', 'Verkaufschancen'][i],
    );
    await page.getByLabel('Feldname').fill('Status');
    await expect(page.locator('#main[data-view-id="stock"]')).toContainText(
      'Name und Status sind geschützt',
    );
    await page.getByRole('button', { name: 'Abbrechen' }).click();
  }
  await back();
  await area(7);
  await control('F7.field.enabled')
    .locator('[data-slot=collapsible-trigger]')
    .click();
  await page
    .locator('[data-office-disclosure][data-open] .picks8')
    .getByText('Entwurf', { exact: true })
    .click();
  await expect(page.locator('.rail7')).not.toContainText('Entwurf');
  await back();
  await area(7);
  await control('orient9.1').click();
  await expect(page.locator('.r-boundary')).toContainText('9,99 % → frei');
  await expect(page.locator('.r-boundary')).toContainText(
    '10,00 % → Teamleitung',
  );
  await expect(page.locator('.r-boundary')).toContainText(
    '10,01 % → Teamleitung',
  );
  await back();
  await area(8);
  await control('F7.field.retention').fill('-1');
  await control('orient9.save').click();
  await expect(page.locator('.bottom7, #feedback')).toContainText(
    'Ungültiger Zahlenwert',
  );
  await back();
  await area(1);
  await page.getByText('PDF-Wissen verwalten').click();
  await expect(page.locator('dialog')).toContainText('Seite 2 · Grenze 80 °C');
  await page.getByText('Historische Fassung').click();
  await expect(page.locator('dialog')).toContainText('V1 · aktuell');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Fachprofil wechseln' }).click();
  await page.locator('dialog').getByText('Werkstatt').click();
  await back();
  await area(6);
  await expect(page.locator('#sheet7')).toContainText('Messungen');
  await expect(page.locator('#sheet7')).not.toContainText('Bestellpositionen');
  await page.getByRole('button', { name: 'Fachprofil wechseln' }).click();
  await page.locator('dialog').getByText('Firma Nord').click();
  await expect(page.locator('#sheet7')).toContainText('Bestellpositionen');
  await back();
  await area(1);
  await page.getByRole('button', { name: 'Agent anlegen' }).click();
  await page.locator('input[aria-label="Name"]').fill('Prüfung Musterauftrag');
  await expect(page.locator('.rail7')).toContainText('Prüfung Musterauftrag');
  await back();
  await area(4);
  await control('orient9.1').click();
  await control('freshEntry').click();
  await control('fold').first().click();
  const testName = 'R14 · Test Ruhezeit ' + Date.now();
  await page.locator('#expanded input').fill(testName);
  await control('orient9.save').click();
  await expect(page.locator('.bottom7, #feedback')).toContainText(
    'Entwurf gespeichert',
  );
  await page.reload();
  await expect(control('fold').first()).toContainText(testName);
  await control('duplicateEntry').click();
  await expect(control('fold').first()).toContainText('Kopie');
  await expect(errors).toEqual([]);
}
