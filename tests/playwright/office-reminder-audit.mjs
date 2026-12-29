import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(5000);
  const route = origin + '/main/api/users/me/preferences';
  const before = (await (await page.request.get(route)).json()).data;
  const key = Object.keys(before)
    .find((k) => k.endsWith('.sample') && before[k].profile === 'P-N')
    .slice(0, -6);
  const values = {
    ...before,
    [key + '2.0']: {
      ...before[key + '2.0'],
      'Verbundene Dienste': 'Mail, Drive',
    },
    [key + '4.0']: { ...before[key + '4.0'], 'Art der Erinnerung': 'Kalender' },
    [key + '5.0']: { ...before[key + '5.0'], 'Rolle der Testperson': 'Team' },
  };
  const writes = [];
  page.on('request', (req) => {
    if (req.url().includes('/preferences') && req.method() !== 'GET')
      writes.push(req.method());
  });
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    writes,
  );
  const fixture = (r) =>
    r.request().method() === 'GET'
      ? r.fulfill({ json: { data: values } })
      : r.fallback();
  await page.route(route, fixture);
  try {
    await page.reload();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    const audit = async () => {
      await page.locator('[data-r9-control="Audit10.open"]:visible').click();
      await expect(page.locator('[data-audit10=run]')).toBeEnabled({
        timeout: 20000,
      });
    };
    await audit();
    const release = page.locator('[data-release=Auditor]');
    await expect(release.locator('.kr-line')).toHaveCount(1);
    await release
      .getByRole('button', { name: 'Übersicht', exact: true })
      .click();
    const card = release.locator('[data-row="4.0/Art der Erinnerung"]');
    await expect(card).toContainText('keinen Kalender');
    await expect(card.locator('[data-tone=good]')).toHaveText('Aufgabe');
    const choose = (v) =>
      card.getByRole('button', { name: v, exact: true }).click();
    const size = () =>
      card.evaluate((e) => [
        e.offsetWidth,
        e.offsetHeight,
        e.nextElementSibling?.offsetTop,
      ]);
    const initial = await size();
    await choose('Kalender');
    await expect(card.locator('button[data-tone=bad]')).toHaveCSS(
      'background-color',
      'rgb(251, 226, 223)',
    );
    expect(await size()).toEqual(initial);
    await expect(card.getByText('Bestätigen')).toBeDisabled();
    await choose('Hinweis');
    expect(await size()).toEqual(initial);
    await expect(card.locator('[data-tone=wait]')).toHaveText('Hinweis');
    await choose('Ablehnen');
    await expect(card).toContainText('Konflikt offen');
    await choose('Aufgabe');
    await choose('Bestätigen');
    await expect(card).toHaveAttribute('data-confirmed', 'true');
    const buttons = release.locator('.kr-actions .kr-primary');
    for (let n = await buttons.count(); n > 0; n--)
      await buttons.first().click();
    const prompt = release.locator('textarea');
    await prompt.fill('Bitte als Hinweis');
    await release.locator('[data-final-release][data-reviewed=false]').click();
    await expect(card).toContainText('widerspricht');
    await expect(release.locator('.kr-line')).toHaveCount(1);
    await page.screenshot({ path: 'storage/kr-audit.png' });
    await choose('Hinweis');
    await choose('Bestätigen');
    await release.locator('[data-final-release][data-reviewed=false]').click();
    await release.locator('[data-final-release][data-reviewed=true]').click();
    await expect(page.locator('#audit10')).toContainText(
      'Änderungen im Entwurf',
    );
    await expect(card).toHaveCount(0);
    await page.keyboard.press('Escape');
    await audit();
    await expect(card).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally {
    await page.unroute(route, fixture);
    await stopWrites();
  }
}
