import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:13914');
  const writes = [];
  await page.route('**/main/api/**', (route) => {
    const req = route.request();
    if (
      req.method() === 'PUT' &&
      req.url() === origin + '/main/api/i18n/locale'
    )
      return route.abort();
    if (req.method() === 'GET') return route.continue();
    writes.push(req.method());
    return route.abort();
  });
  const c = (k) => page.locator('[data-r9-control="' + k + '"]:visible');
  const profile = c('orient9.profile');
  const change = async (name) => {
    await profile.click();
    await c('F7.switch').filter({ hasText: name }).first().click();
    await expect(profile).toContainText(name);
  };
  page.setDefaultTimeout(5000);
  for (let area = 1; area <= 8; area++) {
    await page.goto(origin + '/main/settings?area=' + area + '&topic=0');
    await expect(profile).toContainText('Firma Nord');
    const field = c('F7.field.signature');
    if (area === 3) await field.fill('Nur im Entwurf Nord');
    await change('Firma Süd');
    if (area === 3) await expect(field).not.toHaveValue('Nur im Entwurf Nord');
    await c('orient9.work').click();
    await expect(page.locator('#ak9')).toContainText('Firma Süd');
    await page.keyboard.press('Escape');
    await expect(c('orient9.work')).toBeFocused();
    await change('Firma Nord');
    expect(new URL(page.url()).searchParams.get('area')).toBe(String(area));
    if (area === 3) {
      await expect(field).toHaveValue('Nur im Entwurf Nord');
      await expect(c('orient9.save')).toBeEnabled();
    }
    console.log('Profile and preview E0' + (area + 1));
  }
  expect(writes).toEqual([]);
}
