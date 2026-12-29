import { expect, type Page } from '@playwright/test';
import { setup, origin } from './c-access-backend.mts';
import { mutate } from './office-editor-lifecycle-api.js';
import { mountOffice } from './office-shell-transport.js';
import { mailContextData as data } from '../logic/helpers/coding06-mail-context.js';
import { fixture } from '../logic/acquisition-fixture.js';
import {
  captureProfile,
  profileSurface,
  launchProfileBrowser,
  widths,
} from './profil150-browser.js';

const output = 'node_modules/.tmp/vertrieb160';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
const { app, actor } = backend;
try {
  const surface = await profileSurface(app, output);
  const browser = await launchProfileBrowser();
  const tab = (page: Page, name: string) =>
    page.getByRole('tab', { name, exact: true });
  try {
    for (const filled of [false, true]) {
      if (filled) {
        const bundle = fixture('Nord');
        bundle.mandate = 'browser';
        bundle.programIndustries = [];
        bundle.label = 'Synthetisches Mandat';
        const path = '/workspace/acquisition/import';
        const receipt = await data<{ token: string }>(
          mutate(actor, path, { action: 'preview', bundle }),
        );
        await data(
          mutate(actor, path, {
            action: 'commit',
            bundle,
            confirmation: receipt.token,
          }),
        );
      }
      for (const width of widths) {
        const page = await browser.newPage({
          viewport: { width, height: width < 500 ? 810 : 900 },
          hasTouch: width < 500,
          reducedMotion: 'reduce',
        });
        try {
          const { unexpected } = await mountOffice(page, app, surface, actor);
          const capture = (name: string) =>
            captureProfile(page, width, 'acq-' + name, output);
          await page.goto(origin + surface.base + 'kaltakquise');
          const mandate = page.getByRole('combobox', { name: 'Mandat' });
          await expect(mandate).toHaveValue('Synthetisches Mandat');
          await expect(tab(page, 'Überblick')).toHaveAttribute(
            'aria-selected',
            'true',
          );
          if (process.env.PROFIL150_REUSE_BUNDLE === '1')
            await page.addStyleTag({
              path: 'client/pages/settings/office-acquisition.css',
            });
          await capture(filled ? 'overview' : 'empty-overview');
          if (filled) {
            await mandate.click();
            await expect(
              page.getByRole('option', { name: 'Synthetisches Mandat' }),
            ).toBeVisible();
            await capture('source');
            await page.keyboard.press('Escape');
            await expect(mandate).toBeFocused();
          }
          await tab(page, 'Unternehmen').click();
          if (filled)
            await expect(
              page.getByRole('link', { name: 'Firm Nord', exact: true }),
            ).toBeVisible();
          else
            await expect(
              page.getByText('Keine Unternehmen in dieser Auswahl.'),
            ).toBeVisible();
          await capture(filled ? 'list' : 'empty-list');
          await tab(page, 'Überblick').click();
          await expect(tab(page, 'Überblick')).toHaveAttribute(
            'aria-selected',
            'true',
          );
          await expect(tab(page, 'Überblick')).toBeInViewport();
          expect(unexpected).toEqual([]);
          console.log(width, filled, 'ok');
        } catch (e) {
          console.error(
            (await page.locator('body').innerText()).slice(0, 1100),
          );
          throw e;
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
