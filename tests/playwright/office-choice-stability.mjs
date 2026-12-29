import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  for (const agent of ['Auditor', 'Entwickler']) {
    await page.setViewportSize({ width: 1102, height: 533 });
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    const c = (k) => page.locator('[data-r9-control="' + k + '"]:visible');
    if (agent === 'Auditor') await c('Audit10.open').click();
    else {
      await c('Dev12.open').click();
      await c('Dev12.example').nth(1).click();
      await c('Dev12.plan').click();
    }
    const release = page.locator('[data-release=' + agent + ']');
    await expect(release).toBeVisible({ timeout: 30000 });
    const row = release
      .locator('.kr-line')
      .filter({ has: page.locator('button[data-tone=good]') })
      .first();
    const green = row.locator('button[data-tone=good]').first();
    const alt = row.locator('button[data-tone=other]').first();
    const rect = () =>
      row.evaluate((e) =>
        [e, e.nextElementSibling, ...e.querySelectorAll('button[data-tone]')]
          .filter(Boolean)
          .map((n) => {
            const r = n.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
          }),
      );
    for (const width of [1102, 900, 390]) {
      await page.setViewportSize({ width, height: width === 1102 ? 533 : 800 });
      await alt.evaluate((e) =>
        e.scrollIntoView({ block: 'center', behavior: 'instant' }),
      );
      await expect(green).toHaveCSS('background-color', 'rgb(217, 240, 226)');
      if (agent === 'Auditor')
        await expect(row.locator('[data-tone=bad]').first()).toHaveCSS(
          'background-color',
          'rgb(251, 226, 223)',
        );
      const base = await rect();
      await alt.click();
      const yellow = row.locator('button[data-tone=wait]').first();
      await expect(yellow).toHaveCSS('background-color', 'rgb(255, 237, 179)');
      expect(await rect()).toEqual(base);
      await green.click();
      await expect(green).toHaveAttribute('aria-pressed', 'true');
      expect(await rect()).toEqual(base);
      console.log(agent, width, base[0]);
    }
    await page.reload();
  }
}
