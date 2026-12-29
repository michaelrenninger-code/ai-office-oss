import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    await mount('/ablaeufe?workspace');
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const search = page.getByRole('textbox', { name: 'Search flows' });
    const back = page.locator('[data-f7=back]');
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { ok: boolean; path: string }[],
      );
    try {
      for (let i = 0; i < 3; i++) {
        const entry = page
          .locator('section.launch [data-control-id=existing]')
          .nth(i);
        await entry.click();
        const brief = page.getByRole('button', { name: /^View brief/ }).first();
        const title = (await brief.innerText()).trim();
        await search.fill(title);
        await brief.click();
        await expect(brief).toHaveAttribute('aria-expanded', 'true');
        const edit = page
          .locator('article')
          .filter({ has: brief })
          .getByRole('button', { name: 'Design with agent' })
          .first();
        await edit.click();
        await page.locator('#guide-search').fill('Unsent template note');
        await expect(search).toHaveCount(0);
        await back.click();
        await expect(button('Save draft')).toHaveCount(0);
        for (const w of width === 1280 ? [320, 390, 1280] : [width]) {
          await page.setViewportSize({ width: w, height: 820 });
          await expect(button('Cancel')).toBeFocused();
          await expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth),
            )
            .toBeLessThanOrEqual(w + 1);
        }
        await button('Cancel').click();
        await expect(page.locator('#guide-search')).toHaveValue(
          'Unsent template note',
        );
        await back.click();
        await button('Discard').click();
        await expect(search).toHaveValue(title);
        await expect(brief).toHaveAttribute('aria-expanded', 'true');
        await expect(edit).toBeFocused();
        await button('Back to selection').click();
        await expect(entry).toBeFocused();
        expect((await calls()).filter((c) => !c.ok)).toEqual([]);
        console.log(width, i, 'template ok');
      }
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(0, 830),
        await calls(),
      );
      throw e;
    }
  },
);
