import { expect } from '@playwright/test';
import { inspectApp } from './office-browser-app.js';
import { chooseTransferValue } from './transfer-select.js';

await inspectApp(
  'tests/playwright/office-trial-history-fixture.jsx',
  async (page, width, mount) => {
    const mobile = width < 500;
    if (mobile) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setTouchEmulationEnabled', {
        enabled: true,
        maxTouchPoints: 1,
      });
    }
    await mount('/settings');
    const opener = page.getByRole('button', { name: 'Testprotokoll öffnen' });
    if (mobile) await opener.click();
    else {
      await opener.focus();
      await page.keyboard.press('Enter');
    }

    const panel = page.getByRole('region', { name: 'Letzte Testläufe' });
    const first = panel.getByRole('button', { name: /Frühere Probe/u });
    const older = panel.getByRole('button', { name: 'Ältere Testläufe' });
    await older.focus();
    await page.keyboard.press('Enter');
    await expect(panel.getByText('Ältere Probe')).toBeVisible();
    await expect(
      panel.getByRole('heading', { name: 'Letzte Testläufe' }),
    ).toBeFocused();
    await expect(first).toHaveCount(0);
    await panel.getByRole('button', { name: 'Neuere Testläufe' }).click();
    await expect(first).toBeVisible();
    const outcome = panel.getByRole('combobox', {
      name: 'Testergebnis filtern',
    });
    await chooseTransferValue(outcome, 'completed');
    await expect(panel.getByText('Quelle fehlt')).toHaveCount(0);
    if (mobile) {
      expect((await first.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await first.click();
    } else {
      await first.focus();
      await page.keyboard.press('Enter');
    }
    await expect(panel.getByText('Ereignis-ID · original')).toBeVisible();

    await page.getByLabel('Musterereignis').fill('Synthetischer Auftrag');
    await page.getByLabel('Simulierte Modellantwort').fill('{"text":"Probe"}');
    await page.getByRole('button', { name: 'Test auslösen' }).click();
    await expect(
      panel.getByRole('button', { name: /Neue Probe/u }),
    ).toBeVisible();
    await expect(panel.getByText('Ereignis-ID · original')).toBeVisible();
    await expect(outcome).toHaveAttribute('data-value', 'completed');
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width + 1);

    if (mobile)
      await panel.getByRole('button', { name: 'Zurück zum Testlauf' }).click();
    else {
      await first.focus();
      await page.keyboard.press('Escape');
    }
    await expect(first).toHaveAttribute('aria-expanded', 'false');
    await expect(first).toBeFocused();
    await page.evaluate(() => Reflect.get(window, 'revokeTrial')());
    await expect(panel).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Testergebnis' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Testprotokoll öffnen' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'konnte nicht geladen werden',
    );
    console.log(width, 'trial history passed');
  },
);
