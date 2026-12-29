import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-action-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const opener = button('Feld entwerfen oder Entwurf öffnen');
    const name = page.getByRole('textbox', { name: 'Name des Entwurfs' });
    const criteria = page.getByRole('textbox', {
      name: 'Woran erkennst du ein korrektes Ergebnis?',
    });
    const preview = button('Entwurf prüfen');
    const accept = button('Inaktiv im Profil speichern');
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/150-' + state + '-' + width + '.png',
      });
    };
    const prepare = async () => {
      await opener.click();
      await expect(name).toBeFocused();
      await expect(preview).toBeDisabled();
      expect((await preview.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await name.fill('Prüfstatus');
      await criteria.fill('Prüfstatus weist einen Beleg aus.');
    };
    await mount('/entwickler');
    await opener.click();
    await expect(name).toBeFocused();
    await capture('eingabe-pflichtfelder');
    await button(/Später entscheiden/u).click();
    await expect(opener).toBeFocused();
    await capture('vertagt-rueckkehr');
    await prepare();
    await capture('auswahl-pruefbereit');
    await preview.click();
    await expect(
      page.getByRole('heading', { name: /Geprüfter Vorschlag/u }),
    ).toBeFocused();
    await capture('vorschau');
    await accept.click();
    await expect(page.getByRole('status')).toContainText(
      'Im Profil gespeichert.',
    );
    await capture('inaktiver-entwurf');
    await button(/Zurück zum Auftrag/u).click();
    await expect(button('Auftrag mit Entwürfen prüfen')).toBeVisible();
    await button('Auftrag mit Entwürfen prüfen').click();
    await expect(page.getByRole('status')).toContainText(
      'Nur Konfiguration geprüft.',
    );
    await capture('vorpruefung-grenze');
    await mount('/entwickler?conflict');
    await prepare();
    await preview.click();
    await accept.click();
    await expect(page.getByRole('alert')).toContainText(
      'Zugriff oder Fassung geändert.',
    );
    await expect(accept).toHaveCount(0);
    await expect(page.getByRole('alert')).toBeFocused();
    await capture('konflikt');
    expect(await page.evaluate(() => Reflect.get(window, 'actions'))).toEqual([
      'ask',
      'preview',
      'accept',
    ]);
  },
  [320, 390, 1440],
);
