import { blockOfficePreferenceWrites } from './helpers/office-preferences.mjs';
import { expect } from '@playwright/test';
// Fixture: selected synthetic profile with mail read, no CRM or price grant.
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:14914') throw Error('Isolated R14 only');
  const route = new URL('/main/api/users/me/preferences', page.url()).href;
  const { data } = await (await page.request.get(route)).json();
  const key = Object.keys(data)
    .find((k) => k.endsWith('.sample') && data[k].profile === 'P-N')
    ?.slice(0, -6);
  if (!key) throw Error('Firma Nord fehlt');
  const restricted = {
    ...data,
    [key + '5.0']: { ...data[key + '5.0'], 'Aktionen je Profil': 'Mailtext' },
    [key + '2.0']: { ...data[key + '2.0'], 'Verbundene Dienste': 'Mail' },
    [key + 'preview']: {
      ...data[key + 'preview'],
      read: '1',
      link: '1',
      model: '1',
    },
  };
  const fixture = (r) =>
    r.request().method() === 'GET'
      ? r.fulfill({ json: { data: restricted } })
      : r.fallback();
  const preferenceWrites = [];
  const stopWrites = await blockOfficePreferenceWrites(
    page,
    origin + '/main/api',
    preferenceWrites,
  );
  await page.route(route, fixture);
  try {
    await page.reload();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('[data-r9-control="work9"]').click();
    await page.locator('[data-ak="mark"][data-v="M-82"]').click();
    await page.locator('.aWork [data-ak="chat"]').click();
    const chat = page.locator('[data-mail-chat]');
    await chat.locator('textarea').fill('Was ist der Preis?');
    await chat.locator('[data-ak="ask"]').click();
    await expect(chat.locator('.aResult')).toContainText('Nur E-Mail');
    await expect(chat.locator('.aResult')).toContainText('Preis ausgeblendet');
    await expect(chat.locator('[data-ak="proof"]')).toHaveCount(0);
    await expect(chat.locator('.aResult')).not.toContainText('PO 4711');
    await chat
      .locator(
        '[data-fold="Weitere Frage stellen"] > [data-slot=collapsible-trigger]',
      )
      .click();
    await chat.locator('textarea').fill('Antwort entwerfen');
    await chat.locator('[data-ak="ask"]').click();
    await expect(chat).toContainText('Aktion oder Quelle nicht freigegeben.');
    await chat.press('Escape');
    await expect(chat).toHaveCount(0);
    expect(preferenceWrites).toEqual([]);
  } finally {
    await page.unroute(route, fixture);
    await stopWrites();
  }
}
