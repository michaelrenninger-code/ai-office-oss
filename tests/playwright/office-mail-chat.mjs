import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(5000);
  await page.evaluate(() =>
    localStorage.setItem('nocobase:main:theme:color-scheme', 'dark'),
  );
  await page.reload();
  await expect(page.locator('.office-surface.dark').first()).toBeVisible();
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('systemSettings/office'))
      writes.push(r.url());
  });
  await page.locator('[data-r9-control="work9"]').click();
  const ak = (k, id) =>
    page.locator('[data-ak="' + k + '"]' + (id ? '[data-v="' + id + '"]' : ''));
  const chat = page.locator('[data-mail-chat]');
  const ask = () => ak('ask').click();
  const input = chat.locator('textarea');
  const launch = page.locator('.aWork [data-ak="chat"]');
  await ak('mark', 'M-82').click();
  await launch.click();
  await expect(chat.locator('.chatPane12')).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(chat).toContainText('Mail M-82');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(220);
    const box = await chat.locator('.floatBox12').boundingBox();
    expect(box).toEqual(
      width === 1280
        ? { x: 801, y: 14, width: 465, height: 772 }
        : { x: 4, y: 4, width: width - 8, height: 792 },
    );
    await page.screenshot({ path: 'storage/chat-base-i01-' + width + '.png' });
  }
  await ask();
  await expect(chat).toContainText('Bitte eine Frage');
  await ak('tip', 'stand').click();
  await ask();
  await ak('proof').first().click();
  await expect(chat).toContainText('Originalbeleg');
  await expect(chat).toContainText('PDF · Seite 2');
  const why = chat.locator('[data-fold=why]:visible');
  await why.locator('> [data-slot=collapsible-trigger]').click();
  await expect(why).toContainText('Bestellpositionen · PO 4711 / 02 · Wunsch');
  await why
    .locator('[data-office-disclosure] > [data-slot=collapsible-trigger]')
    .click();
  for (const key of ['A-9', 'M-82', 'O-88', 'L-02', 'C-90 · U-90', 'Nr. P-N'])
    await expect(why).toContainText(key);
  await chat.locator('.chatHead12 [data-ak=return]').click();
  await expect(chat.locator('.chatPane12')).toBeFocused();
  await chat
    .locator(
      '[data-fold="Weitere Frage stellen"] > [data-slot=collapsible-trigger]',
    )
    .click();
  await ak('detach', 'file').click();
  await ask();
  await expect(ak('proof')).toHaveCount(0);
  await chat
    .locator(
      '[data-fold="Weitere Frage stellen"] > [data-slot=collapsible-trigger]',
    )
    .click();
  await ak('restore').click();
  await ak('detach', 'profile').click();
  await ask();
  await expect(chat).toContainText('Profil oder Quelle fehlt');
  await ak('restore').click();
  await input.fill('Liefertermin zu K-42?');
  await ask();
  await expect(chat).toContainText('andere Firma');
  await ak('only').click();
  await expect(chat.locator('.aResult')).toHaveCount(1);
  await expect(chat.locator('.aResult')).toContainText('M-83');
  await chat
    .locator(
      '[data-fold="Weitere Frage stellen"] > [data-slot=collapsible-trigger]',
    )
    .click();
  await ask();
  await ak('compare').click();
  await expect(chat.locator('.aResult')).toHaveCount(2);
  await chat
    .locator(
      '[data-fold="Weitere Frage stellen"] > [data-slot=collapsible-trigger]',
    )
    .click();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await input.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'storage/chat-dark-i01-' + width + '.png' });
    const widths = await page
      .locator('dialog[open],.aGrid,.aWork,.aContent,.aTalk,.aResult')
      .evaluateAll((nodes) =>
        nodes
          .map((n) => [n.className, n.scrollWidth - n.clientWidth])
          .filter((a) => a[1] > 2),
      );
    expect(widths).toEqual([]);
  }
  await ak('mic').click();
  await expect(chat).toContainText('kein Audiosignal');
  await ak('mic').click();
  await expect(input).toHaveValue(/Ricardo/);
  await ask();
  await expect(chat).toContainText('Entwurf · kein Versand');
  await ak('discard').click();
  await expect(input).toHaveValue('');
  await ak('detach', 'mail').click();
  await ak('tip', 'brief').click();
  await ask();
  await expect(chat).toContainText('Nachricht auswählen');
  await ak('collapse12').click();
  await expect(launch).toBeFocused();
  await expect(ak('mark', 'M-82')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('button[data-ak=why]').click();
  await expect(page.locator('.aContent')).toBeVisible();
  await expect(page.getByText(/Seite 2 · Position 02/)).toBeVisible();
  await ak('backToMail').click();
  await expect(launch).toBeVisible();
  await ak('mark', 'M-84').click();
  await launch.click();
  await ak('tip', 'task').click();
  await ask();
  await expect(chat).toContainText('einzelne Nachricht');
  expect(writes).toEqual([]);
  console.log(
    'CHAT M-82 / M-83, source gates, comparison, simulated dictation, focus, no writes, dark 1280/390/320',
  );
}
