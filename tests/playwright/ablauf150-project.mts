import { mkdir } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';

const output = 'node_modules/.tmp/ablauf150';
await mkdir(output, { recursive: true });
await inspectApp(
  'tests/playwright/ablauf150-project-fixture.jsx',
  async (page, width, mount) => {
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const checkbox = page.getByRole('checkbox', {
      name: 'Freigabedatum mit Beleg verlangen',
    });
    const tabs = page.locator('[data-f7=tab]');
    const capture = async (state: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        animations: 'disabled',
        path: output + '/' + state + '-' + width + '.png',
      });
    };
    await mount('/ablaeufe');
    await expect(button('Prüfregel bearbeiten')).toBeVisible();
    await button('Prüfregel bearbeiten').click();
    await expect(checkbox).toBeFocused();
    await expect(checkbox).not.toBeChecked();
    await capture('143-regel-optionaler-beleg');
    await checkbox.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(
      page
        .getByText('Zugriffsrechte gelten weiterhin.', { exact: false })
        .filter({ visible: true }),
    ).toBeVisible();
    await capture('143-regel-belegpflicht');
    await button('Manuell').click();
    await tabs.nth(1).click();
    await expect(checkbox).toBeChecked();
    const instructions = page.getByRole('textbox', {
      name: 'Schritte und Anweisungen',
    });
    await instructions.scrollIntoViewIfNeeded();
    await capture('143-manuelle-bearbeitung');
    await tabs.nth(3).click();
    await button('Entwurf prüfen').click();
    await expect(
      page
        .getByText('Profil- und Quellenrechte prüfen.')
        .filter({ visible: true }),
    ).toBeVisible();
    await capture('143-manueller-pruefbefund');
    await page.locator('[data-f7=back]').click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await button('Abbrechen').click();
    await expect(
      page
        .getByText('Profil- und Quellenrechte prüfen.')
        .filter({ visible: true }),
    ).toBeVisible();
    await page.locator('[data-f7=back]').click();
    await button('Verwerfen').click();
    await expect(page.locator('#main[data-workspace]')).toBeVisible();

    for (const mode of ['passed', 'denied', 'difference', 'stale']) {
      await mount('/projekt?mode=' + mode);
      const run = button('Mit Musterdaten testen');
      const save = page.locator('[data-dev=save]');
      await expect(run).toBeVisible();
      if (mode === 'stale') {
        await expect(run).toBeDisabled();
        await expect(page.getByRole('alert')).toBeVisible();
        await capture('144-neuere-fassung');
        await button('Gespeicherte Fassung bearbeiten').click();
        expect(
          await page.evaluate(() => Reflect.get(window, 'requests')),
        ).toEqual(['reopen']);
        continue;
      }
      await capture('144-vergleich-' + mode);
      await run.click();
      await expect(
        page.getByRole(mode === 'difference' ? 'alert' : 'status'),
      ).toBeFocused();
      if (mode === 'passed') {
        await expect(save).toBeVisible();
        await capture('144-pruefung-bestanden');
        await save.click();
        await expect(button('Abbrechen')).toBeFocused();
        await capture('144-inaktive-version');
        await page.keyboard.press('Escape');
        await expect(save).toBeFocused();
      } else {
        await expect(save).toHaveCount(0);
        await capture('144-pruefung-' + mode);
      }
      expect(
        await page.evaluate(() => Reflect.get(window, 'requests')),
      ).toEqual(['systemSettings/officeFlows/proposal']);
    }

    await mount('/projekt?mode=agent');
    const next = button('Weiter zum nächsten Bereich');
    const back = button('Vorheriger Bereich');
    await expect(
      page.getByRole('heading', { name: /1 \/ .*Auftrag und Zweck/u }),
    ).toBeFocused();
    await capture('145-auftrag');
    await next.click();
    await expect(
      page.getByText(/Freigegebenes synthetisches Projektarchiv/u),
    ).toBeVisible();
    await capture('145-quellen');
    const technical = button('Technische Details');
    await technical.click();
    await expect(page.getByText(/test-source-archive/u)).toBeVisible();
    await capture('145-quellen-details');
    await next.click();
    await expect(
      page.getByText('Freigabedatum mit Beleg verlangen'),
    ).toBeVisible();
    await capture('145-agent-regel');
    await back.click();
    await expect(
      page.getByRole('heading', { name: /2 \/ .*Start und Quellen/u }),
    ).toBeFocused();
    await mount('/projekt?mode=agent-denied');
    await expect(page.getByRole('alert')).toContainText(
      'Quellzugriff entzogen',
    );
    await expect(button('Entwurf übernehmen')).toBeDisabled();
    await capture('145-zugriffsgrenze');
  },
  [320, 390, 1440],
);
