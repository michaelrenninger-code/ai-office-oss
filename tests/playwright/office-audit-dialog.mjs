import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const dark = process.env.R14_DARK === '1';
  if (dark) {
    await page.evaluate(() =>
      localStorage.setItem('nocobase:main:theme:color-scheme', 'dark'),
    );
    await page.reload();
    await expect(page.locator('.office-surface.dark').first()).toBeVisible();
  }
  const panel = page.locator('[data-repair]');
  const issue = panel.locator('[data-fix="Name je Version"]');
  const control = (name) => issue.locator('[data-audit10="' + name + '"]');
  const naming = page.locator('[data-r9-control="F7.field.naming"]');
  const folder = page.locator('[data-r9-control="F7.field.folder"]');
  await page.locator('[data-area="2"]').click();
  await folder.fill('');
  await naming.fill('Original');
  const audit = async () => {
    await page.locator('[data-r9-control="Audit10.open"]').click();
    await expect(page.locator('[data-audit10="run"]')).toBeEnabled({
      timeout: 25000,
    });
    await panel.locator(':scope > [data-slot=collapsible-trigger]').click();
    await panel
      .locator('textarea')
      .fill('Versionen werden in der Ablage überschrieben.');
    await panel.getByText('Korrektur vorschlagen').click();
    await expect(panel.locator('[data-fix]')).toHaveCount(2);
  };
  await audit();
  await control('alt').click();
  await expect(issue).toContainText('{version}_{id}');
  await control('reject').click();
  await expect(control('apply')).toHaveCount(0);
  await expect(issue).toContainText('Der Punkt bleibt offen');
  await control('original').click();
  await expect(issue).toContainText('{id}_{version}');
  await control('ask').click();
  await expect(control('apply')).toHaveCount(0);
  await expect(control('send')).toBeDisabled();
  await control('question').fill('Welche Firma?');
  await control('send').click();
  await expect(control('apply')).toHaveCount(0);
  await expect(issue).toContainText('nicht sicher');
  await control('original').click();
  await control('ask').click();
  await control('question').fill('Kann die Version vorn stehen?');
  await control('send').click();
  await expect(issue).toContainText('{version}_{id}');
  await expect(panel.locator('[data-fix="Ablage"]')).toContainText(
    'Originale/{id}',
  );
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await control('apply').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({
      path: 'storage/audit-review-' + (dark ? 'dark-' : '') + width + '.png',
    });
    expect(
      await issue.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await control('go').click();
  await expect(naming).toHaveValue('Original');
  await audit();
  await control('alt').click();
  await page.locator('[data-audit10="run"]').click();
  await expect(page.locator('[data-audit10="run"]')).toBeEnabled({
    timeout: 25000,
  });
  await expect(issue).toHaveCount(0);
  await expect(panel.locator('textarea')).toHaveValue('');
  await panel.locator(':scope > [data-slot=collapsible-trigger]').click();
  await panel.locator('textarea').fill('Dateiname');
  await panel.getByText('Korrektur vorschlagen').click();
  await control('alt').click();
  await control('apply').click();
  await expect(naming).toHaveValue('{version}_{id}');
  await expect(folder).toHaveValue('');
  await page.locator('[data-r9-control="Audit10.open"]').click();
  await expect(page.locator('[data-audit10="run"]')).toBeEnabled({
    timeout: 25000,
  });
  await panel.locator(':scope > [data-slot=collapsible-trigger]').click();
  await panel.locator('textarea').fill('Dateiname und Ablage');
  await panel.getByText('Korrektur vorschlagen').click();
  await expect(issue).toHaveCount(0);
  await expect(panel.locator('[data-fix="Ablage"]')).toHaveCount(1);
  await page.reload();
  await expect(naming).not.toHaveValue('{version}_{id}');
}
