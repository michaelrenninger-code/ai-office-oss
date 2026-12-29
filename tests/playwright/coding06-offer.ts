import { chromium, expect } from '@playwright/test';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { origin } from './office-editor-lifecycle-api.js';
export async function inspectOfferTask(
  app: Parameters<typeof mountOffice>[1],
  session: Parameters<typeof mountOffice>[3],
  taskId: string,
) {
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    const { unexpected } = await mountOffice(page, app, surface, session);
    await page.goto(origin + surface.base + 'tasks/' + taskId);
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 820 });
      await page.reload();
      const open = page.getByRole('button', {
        name: 'Regel öffnen',
        exact: true,
      });
      await open.click();
      const view = page.getByRole('dialog', { name: 'Angebot ohne Antwort' });
      await expect(view).toContainText('21 Kalendertage ab Angebotsdatum');
      await expect(view).toContainText('A-1 · 2026-03-20 · 950,00');
      await expect(view).toContainText('V1');
      expect(
        await view.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await page.keyboard.press('Escape');
      await expect(open).toBeFocused();
    }
    expect(unexpected).toEqual([]);
  } finally {
    await browser.close();
  }
}
