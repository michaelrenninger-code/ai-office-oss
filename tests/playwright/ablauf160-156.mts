import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { mkdir } from 'node:fs/promises';
const out = 'node_modules/.tmp/ablauf160';
await mkdir(out, { recursive: true });
await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    await mount('/ablaeufe?workspace&de');
    const capture = async (state: string) =>
      page.screenshot({
        path: out + '/156-' + state + '-' + width + '.png',
        animations: 'disabled',
      });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const search = page.getByRole('textbox', { name: 'Abläufe durchsuchen' });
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
        const brief = page
          .getByRole('button', { name: /^Auftrag ansehen/ })
          .first();
        const title = (await brief.innerText()).trim();
        await search.fill(title);
        await brief.click();
        await expect(brief).toHaveAttribute('aria-expanded', 'true');
        const edit = page
          .locator('article')
          .filter({ has: brief })
          .getByRole('button', { name: 'Mit Agent gestalten' })
          .first();
        await expect(brief).toHaveAttribute('aria-controls', /./u);
        await edit.scrollIntoViewIfNeeded();
        await capture('vorlage-' + i);
        await edit.click();
        await page
          .locator('#guide-search')
          .fill('Ungesendete Bearbeitungsnotiz');
        await expect(search).toHaveCount(0);
        await back.click();
        await expect(button('Entwurf speichern')).toHaveCount(0);
        for (const w of [width]) {
          await page.setViewportSize({ width: w, height: 820 });
          await expect(button('Abbrechen')).toBeFocused();
          await expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth),
            )
            .toBeLessThanOrEqual(w + 1);
        }
        if (i === 1) await capture('wechsel-abbrechen');
        await button('Abbrechen').click();
        await expect(page.locator('#guide-search')).toHaveValue(
          'Ungesendete Bearbeitungsnotiz',
        );
        await back.click();
        await button('Verwerfen').click();
        await expect(search).toHaveValue(title);
        await expect(brief).toHaveAttribute('aria-expanded', 'true');
        await expect(edit).toBeFocused();
        if (i === 1) await capture('vorlage-wiederaufnahme');
        await button('Zurück zur Auswahl').click();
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
  [320, 390, 1440],
);
