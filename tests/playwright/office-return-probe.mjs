import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  const l = page.locator('[data-library]'),
    c = (k) => l.locator('[data-control-id="' + k + '"]'),
    stage = (title) => c('step').filter({ hasText: title }).click(),
    field = (k) => l.locator('[data-field-key="' + k + '"]');
  const start = async () => {
    await page.goto(origin + '/main/settings');
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('.home[data-area="0"]').click();
    await page.locator('[data-r9-control=existing]').first().click();
  };
  await start();
  await page.locator('[data-f7=template]').click();
  await c('value.name').fill(' ');
  await stage('Test');
  await expect(c('value.name')).toBeVisible();
  await expect(l).toContainText('Name fehlt.');
  await c('value.name').fill('Probe');
  await stage('Test');
  await c('value.from').fill('fremd@example.org');
  await l.locator('[data-recipe-check]').click();
  await expect(l).toContainText('Absender passt nicht');
  await c('correct').click();
  await expect(field('senders')).toBeFocused();
  await expect(l.locator('[data-recipe-result]')).toHaveCount(0);
  await c('restoreProbe').click();
  await expect(c('value.from')).toHaveValue('fremd@example.org');
  await expect(l.locator('[data-recipe-result]')).toContainText(
    'Absender passt nicht',
  );
  await c('value.from').fill('einkauf@example.org');
  await l.locator('[data-recipe-check]').click();
  await expect(l.locator('[data-recipe-result]')).toContainText('Muster passt');
  await page.setViewportSize({ width: 390, height: 844 });
  await c('toggle').click();
  await expect(l.locator('.recipe-check')).toBeFocused();
  await expect(field('from')).not.toBeVisible();
  await c('toggle').click();
  await expect(field('from')).toBeFocused();
  await stage('Auslöser');
  await c('pick.startKind').filter({ hasText: 'Zeitplan' }).click();
  await c('confirmStart').click();
  await field('time').click();
  await c('value.time').fill('');
  await stage('Test');
  await expect(c('value.time')).toBeVisible();
  await expect(l).toContainText('23:59');
  await l.locator('[data-repair-clock]').click();
  await expect(c('value.time')).toHaveValue('09:00');
  await stage('Test');
  await l.locator('[data-recipe-check]').click();
  await expect(l.locator('[data-recipe-result]')).toContainText('Muster passt');
  await page.setViewportSize({ width: 1280, height: 800 });
  await c('switchType8').click();
  await c('goList').first().click();
  await l.getByText('Weiterarbeiten', { exact: true }).click();
  await expect(l.locator('h1')).toHaveText('Probe');
  await c('goList').first().click();
  await c('discard').click();
  await expect(c('category')).toHaveValue('0');
  await c('back').click();
  await l.getByText('Zuletzt gespeichert', { exact: true }).click();
  const entry = c('logEntry').first(),
    name = (await entry.textContent()).split(' · V')[0];
  await entry.click();
  await expect(c('original')).toBeVisible();
  await expect(c('copyMode')).toBeVisible();
  await c('original')
    .locator('xpath=ancestor::section[1]')
    .locator('[data-control-id=jump]')
    .click();
  await expect(page.locator('#flow-name')).toHaveValue(name);
}
