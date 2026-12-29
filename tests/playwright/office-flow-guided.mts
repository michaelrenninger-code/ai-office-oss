import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
await inspectApp(
  'tests/playwright/office-flow-exit-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const back = page.locator('[data-f7=back]');
    const note = page.locator('#guide-name');
    const prompt = page.locator('#guide-search');
    const calls = () =>
      page.evaluate(
        () => Reflect.get(window, 'calls') as { ok: boolean; path: string }[],
      );
    const clean = async () =>
      expect((await calls()).filter((c) => !c.ok)).toEqual([]);
    try {
      await mount('/ablaeufe?workspace');
      for (let i = 0; i < 3; i++) {
        const entry = page
          .locator('section.launch [data-control-id=new]')
          .nth(i);
        await entry.click();
        await note.fill('Local task');
        await back.click();
        await expect(button('Cancel')).toBeFocused();
        await expect(button('Save draft')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(note).toHaveValue('Local task');
        await button('Send · Use name').click();
        await prompt.fill('Unsubmitted detail');
        for (const w of width === 1280 ? [390, 320, 1280] : [width]) {
          await page.setViewportSize({ width: w, height: 820 });
          await expect(prompt).toHaveValue('Unsubmitted detail');
          await expect
            .poll(() =>
              page.evaluate(() => document.documentElement.scrollWidth),
            )
            .toBeLessThanOrEqual(w + 1);
        }
        await button('Manual').click();
        await expect(
          page.getByRole('textbox', { name: 'Bezeichnung' }),
        ).toHaveValue('Local task');
        await button('Design with agent').click();
        await expect(prompt).toHaveValue('Unsubmitted detail');
        await back.click();
        await expect(button('Save draft')).toHaveCount(0);
        await button('Discard').click();
        await expect(entry).toBeFocused();
        await clean();
        console.log(width, i, 'guided ok');
      }
      for (const subject of ['companies', 'contacts']) {
        await mount('/ablaeufe?workspace&subject=' + subject);
        const entry = button('Draft as specialist chat');
        const toSource = button('Back to ' + subject);
        const returns = () =>
          page.evaluate(() => Reflect.get(window, 'returns'));
        await expect(toSource).toBeVisible();
        await expect(entry).toHaveAttribute('data-flow-entry', 'record');
        await entry.click();
        await button('Manual').click();
        await expect(page.locator('#flow-profile')).toHaveValue(
          'Northern office',
        );
        await expect(
          page.getByRole('textbox', { name: 'Bezeichnung' }),
        ).toHaveValue(
          subject === 'companies'
            ? 'Design a company review'
            : 'Design a contact review',
        );
        await back.click();
        await button('Discard').click();
        await expect(entry).toBeFocused();
        await entry.click();
        await toSource.click();
        await expect(button('Cancel')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(toSource).toBeFocused();
        expect(await returns()).toEqual([]);
        await toSource.click();
        await button('Discard').click();
        expect(await returns()).toEqual(['/' + subject]);
        await clean();
        console.log(width, subject, 'record ok');
      }
      await mount('/ablaeufe?workspace&subject=unknown');
      await expect(page.locator('section.launch')).toHaveCount(3);
      await expect(button('Draft as specialist chat')).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /Back to (companies|contacts)/ }),
      ).toHaveCount(0);
      await clean();
    } catch (e) {
      console.error(
        (await page.locator('body').ariaSnapshot()).slice(-1800),
        await calls(),
      );
      throw e;
    }
  },
);
