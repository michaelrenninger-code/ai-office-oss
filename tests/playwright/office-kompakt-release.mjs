import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  const c = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const posts = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/officeFlows/'))
      posts.push(new URL(req.url()).pathname);
  });
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  await c('open').click();
  await c('example').nth(1).click();
  await c('plan').click();
  const release = page.locator('[data-release=Entwickler]');
  await expect(release).toBeVisible();
  await expect(release.locator('.kr-line')).toHaveCount(1);
  await release.getByRole('button', { name: 'Übersicht', exact: true }).click();
  await expect(c('editor')).toBeDisabled();
  for (const width of [320, 390, 1180]) {
    await page.setViewportSize({ width, height: 800 });
    await release.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'storage/kr-dev-' + width + '.png' });
    expect(
      await release.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(2);
  }
  const prompt = release.getByRole('textbox', { name: /Zusatzauftrag/ });
  await release.getByText('Diktieren').click();
  await expect(prompt).toBeFocused();
  await prompt.fill('Bitte sofort versenden');
  const buttons = release.locator('.kr-actions .kr-primary');
  for (let n = await buttons.count(); n > 0; n--) {
    await buttons.first().click();
  }
  expect(posts).toEqual([]);
  await release.locator('[data-final-release][data-reviewed=false]').click();
  await expect(release).toContainText('Versand ist gesperrt');
  await expect(release.locator('.kr-line')).toHaveCount(0);
  await prompt.fill('Bitte Lieferdatum deutlich hervorheben.');
  const request = page.waitForRequest(
    (r) => r.url().endsWith('/officeFlows/audit'),
    { timeout: 5000 },
  );
  await release.locator('[data-final-release][data-reviewed=false]').click();
  await release.locator('[data-final-release][data-reviewed=true]').click();
  expect((await request).postDataJSON().instructions).toContain(
    'Lieferdatum deutlich hervorheben',
  );
  await expect(c('editor')).toBeEnabled();
  expect(posts).toHaveLength(2);
  await expect(c('test')).toBeVisible();
}
