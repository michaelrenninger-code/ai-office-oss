import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-workspace-fixture.jsx',
  async (page, width, mount) => {
    const launcher = page.locator('#main[data-workspace]');
    const library = page.locator('.saved-workspace:visible');
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/141-' + state + '-' + width + '.png',
      });
    };
    await mount('/ablaeufe');
    await expect(launcher.getByRole('heading', { level: 1 })).toHaveText(
      'Was möchtest du gestalten?',
    );
    await expect(
      launcher.locator('[data-control-id=existing]').first(),
    ).toContainText('1 eigene');
    await capture('auswahl');
    const names = ['Eingangsprüfung', 'Projektfreigabe', 'Aktenauskunft'];
    const kinds = ['automatisierung', 'workflow', 'fachchat'];
    for (const [index, kind] of kinds.entries()) {
      const tile = launcher.locator('section.launch').nth(index);
      const preview = tile.locator('[data-control-id=preview]');
      const existing = tile.locator('[data-control-id=existing]');
      const start = tile.locator('[data-control-id=new]');
      await preview.click();
      await expect(preview).toHaveAttribute('aria-expanded', 'true');
      await capture(kind + '-schritte');
      await preview.click();
      await expect(preview).toHaveAttribute('aria-expanded', 'false');
      await existing.click();
      await expect(library).toBeVisible();
      await capture(kind + '-bibliothek');
      const search = library.getByRole('textbox', {
        name: 'Abläufe durchsuchen',
      });
      await search.fill(names[index]!);
      const own = library.getByRole('button', {
        name: names[index],
        exact: true,
      });
      await own.click();
      await expect(own).toHaveAttribute('aria-expanded', 'true');
      await capture(kind + '-fassung');
      await search.fill('OhnePassendenEintrag');
      await expect(
        library.getByText('Keine passenden Einträge.'),
      ).toBeVisible();
      await capture(kind + '-leersuche');
      await library.getByRole('button', { name: 'Zurück zur Auswahl' }).click();
      await expect(existing).toBeFocused();
      await start.click();
      await expect(page.locator('#guide-name')).toBeVisible();
      if (width === 1440)
        expect(
          await page.locator('.guided-office').evaluate((surface) => {
            const conversation = surface.querySelector('.guide-main');
            const timeline = surface.querySelector('.guide-timeline');
            if (!conversation || !timeline) return false;
            const left = conversation.getBoundingClientRect();
            const right = timeline.getBoundingClientRect();
            return (
              Math.abs(left.top - right.top) <= 1 && right.left > left.right
            );
          }),
        ).toBe(true);
      await capture(kind + '-start');
      await page.locator('#guide-name').fill('Neuer synthetischer Ablauf');
      await page.locator('[data-f7=back]').click();
      await expect(
        page.getByRole('button', { name: 'Abbrechen' }),
      ).toBeFocused();
      await capture(kind + '-abbruch');
      await page
        .getByRole('button', { name: 'Verwerfen', exact: true })
        .click();
      await expect(start).toBeFocused();
    }
    await mount('/ablaeufe?empty');
    await expect(
      launcher.locator('[data-control-id=existing]').first(),
    ).toContainText('0 eigene');
    await capture('auswahl-leer');
    await mount('/ablaeufe?subject=companies');
    await expect(
      launcher.getByRole('button', { name: 'Zurück zu Firmen' }),
    ).toBeVisible();
    await capture('quellkontext');
    expect(
      await page.evaluate(() => Reflect.get(window, 'unexpected')),
    ).toEqual([]);
  },
  [320, 390, 1440],
);
