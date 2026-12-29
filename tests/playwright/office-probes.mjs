import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const ref = await page.context().newPage();
  await ref.route(/^https?:/, (r) => r.abort());
  try {
    await ref.goto(
      pathToFileURL(
        process.env.R + '/E01-R14_AI_OFFICE_Einstellungen_Entwurf.html',
      ).href,
    );
    await ref.locator('[data-control-id=tile][data-id="0"]').click();
    await ref
      .locator('[data-control-id="existing"][data-id="0"]')
      .first()
      .click();
    await ref.locator('#f7 [data-f7=flow]').first().click();
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await page.locator('[data-r9-control="Dev12.open"]').first().click();
    await page.locator('[data-r9-control="Dev12.example"]').nth(1).click();
    await page.locator('[data-r9-control="Dev12.plan"]').click();
    await reviewDraft(page);
    await page.locator('[data-r9-control="Dev12.editor"]').click();
    const writes = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && r.url().includes('/api/'))
        writes.push(new URL(r.url()).pathname);
    });
    for (const p of [ref, page]) {
      p.setDefaultTimeout(4500);
      await p.locator('#f7 [data-f7=tab][data-v="3"]').click();
      await p.locator('#f7 [data-f7=probes]').click();
    }
    const collect = async (p, id) => {
      const box = p.locator('#sheet7');
      await box
        .locator('[data-field8="sample.case"] [data-slot=collapsible-trigger]')
        .click();
      await box.locator('[data-v="sample.case|' + id + '"]').click();
      const variant = box.locator('[data-k="sample.variant"]');
      const result = box.locator('.detail7 b').first();
      await variant.uncheck();
      const before = await result.innerText();
      await variant.check();
      const after = await result.innerText();
      return [await variant.getAttribute('aria-label'), before, after];
    };
    for (const id of [6, 7, 9, 10, 11, 12, 16, 17, 18, 19, 20, 22, 23]) {
      const wanted = await collect(ref, id),
        actual = await collect(page, id);
      expect(actual).toEqual(wanted);
      console.log('T' + id, ...actual);
    }
    await page.locator('#f7 [data-f7=back]').click();
    await expect(page.locator('#f7 [data-f7=probes]')).toBeFocused();
    await expect(page.locator('#f7 [data-f7=tab][data-v="3"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(writes).toEqual([]);
  } finally {
    await ref.close();
  }
}
