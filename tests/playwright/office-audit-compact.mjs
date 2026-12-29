import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  let requests = 0;
  const writes = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/officeFlows/audit')) requests++;
    else if (r.method() !== 'GET' && /officeFlows|preferences/.test(r.url()))
      writes.push(r.method());
  });
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    new URL(page.url()).origin + '/main/api',
    writes,
  );
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await page.locator('[data-r9-control="Audit10.open"]:visible').click();
  await expect(page.locator('[data-audit10=run]')).toBeEnabled({
    timeout: 30000,
  });
  const release = page.locator('[data-release=Auditor]');
  await expect(release).toBeVisible({ timeout: 30000 });
  await expect(release.locator('.kr-line')).toHaveCount(1);
  await release.getByRole('button', { name: 'Übersicht', exact: true }).click();
  const rows = release.locator('.kr-line');
  const total = Number(
    await page.locator('#audit10').getAttribute('data-total14'),
  );
  console.log(
    'Rows',
    await rows.count(),
    total,
    requests,
    await rows.first().innerText(),
  );
  await page.screenshot({ path: 'storage/a65.png' });
  expect(total).toBeGreaterThan(0);
  await expect(rows).toHaveCount(total);
  await expect(page.locator('#audit10 .auLayout')).toBeHidden();
  await expect(release.locator('textarea')).toHaveCount(1);
  await expect(release.locator('.kr-bottom')).toBeInViewport();
  const a = rows.filter({ hasText: 'Fachagent prüfen' }).first();
  await expect(a).toContainText(/Modell fehlt|Ein Fachagent/);
  const count = requests;
  await a.locator('button[data-tone]').first().click();
  await a.getByText('Bestätigen').click();
  await expect(a).toHaveAttribute('data-confirmed', 'true');
  await release.getByText('Nur offene').click();
  await expect(rows).toHaveCount(total - 1);
  await release.getByText('Alle anzeigen').click();
  await a.getByText('Ändern').click();
  await a.getByText('Ablehnen').click();
  await expect(a).toContainText('Konflikt offen');
  expect(requests).toBe(count);
  await a.locator('button[data-tone]').first().click();
  await a.getByText('Bestätigen').click();
  const recipient = rows.filter({ hasText: 'Empfänger' }).first();
  await recipient.locator('button[data-tone]').first().click();
  await recipient.getByText('Bestätigen').click();
  const response = page.waitForResponse((r) =>
    r.url().endsWith('/officeFlows/audit'),
  );
  await release.locator('[data-final-release][data-reviewed=false]').click();
  expect((await response).ok()).toBe(true);
  await expect(release).toContainText('Offene Punkte erneut prüfen.');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.kr-drafts')).toHaveCount(0);
  await release.getByText('Alle anzeigen').click();
  await a.getByText('Details', { exact: true }).click();
  await expect(page.locator('#audit10 .auLayout')).toBeVisible();
  await stopWrites();
  expect(writes).toEqual([]);
}
