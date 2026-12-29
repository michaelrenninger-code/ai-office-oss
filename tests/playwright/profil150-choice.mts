import { expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin } from './c-access-backend.mts';
import {
  prepareLawOfficeMail,
  profileDraft,
} from '../logic/helpers/coding06-mail-context.js';
import { mountOffice } from './office-shell-transport.js';
import {
  captureProfile,
  launchProfileBrowser,
  profileSurface,
  widths,
} from './profil150-browser.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
const { app, actor, accounts } = backend;

try {
  const { company } = await prepareLawOfficeMail(backend);
  const surface = await profileSurface(app);
  const browser = await launchProfileBrowser();
  try {
    for (const width of widths) {
      const existing = await backend.call<Profile>('save', {
        profile: {
          ...profileDraft(accounts[0], `Vertrieb Nord · Probe ${width}`),
          companies: [company.id],
        },
      });
      const page = await browser.newPage({
        viewport: { width, height: width < 500 ? 780 : 900 },
        hasTouch: width < 500,
        reducedMotion: 'reduce',
      });
      try {
        const { unexpected } = await mountOffice(page, app, surface, actor, [
          'save',
        ]);
        const capture = (name: string) =>
          captureProfile(page, width, 'choice-' + name);
        const button = (name: string | RegExp) =>
          page.getByRole('button', { name, exact: true });
        const create = button('Profil anlegen');
        const profileName = page.getByRole('textbox', { name: 'Profilname' });
        const edit = (name: string) =>
          page.getByRole('button', {
            name: new RegExp(name + '.*Bearbeiten', 'u'),
          });
        await page.goto(origin + surface.base + 'arbeitsprofile');
        await expect(edit(existing.name)).toBeVisible();
        await capture('catalog');
        await create.click();
        await expect(button('Leer beginnen')).toBeVisible();
        await capture('new-paths');
        await button('Leer beginnen').click();
        await profileName.fill(
          'Synthetischer Entwurf für Vertrieb und Kundenservice',
        );
        await capture('new-empty-editor');
        await button('Abbrechen').click();
        const discard = page.getByRole('alertdialog');
        await expect(
          discard.getByRole('button', { name: 'Weiter bearbeiten' }),
        ).toBeFocused();
        await capture('discard-confirmation');
        await page.keyboard.press('Escape');
        await expect(profileName).toHaveValue(
          'Synthetischer Entwurf für Vertrieb und Kundenservice',
        );
        await button('Abbrechen').click();
        await discard
          .getByRole('button', { name: 'Entwurf verwerfen' })
          .click();
        await expect(create).toBeFocused();
        await create.click();
        await button('Beispiel ausprobieren').click();
        const template = page.getByRole('combobox', {
          name: 'Beispiel ausprobieren',
        });
        await expect(template).toContainText('Handelsvertretung');
        await template.click();
        await capture('template-list');
        const customerService = page.getByRole('option', {
          name: 'Kundenbetreuung',
          exact: true,
        });
        await customerService.click();
        await expect(template).toContainText('Kundenbetreuung');
        await capture('template-selected');
        await page.goto(origin + surface.base + 'arbeitsprofile');
        await edit(existing.name).click();
        await expect(profileName).toHaveValue(existing.name);
        await capture('existing-editor');
        await button('Relevanz').click();
        const file = page.getByLabel('CSV-, TSV- oder XLSX-Datei');
        await file.setInputFiles({
          name: 'Synthetische-Firmenliste.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(`Firmen-ID\n${company.id}\n`),
        });
        await button('Datei prüfen').click();
        await expect(
          page.getByText('Spalten auf Felder abbilden', { exact: true }),
        ).toBeVisible();
        await capture('import-map');
        await button('Vorschau').click();
        const proposed = `lokale Eingabe ${width}`;
        await button('Gestaltung').click();
        await profileName.fill(proposed);
        await button('Vorschau').click();
        const changed = await backend.call<Profile>('save', {
          profile: { ...existing, name: `Synchronisierte Probe ${width}` },
        });
        await button('Profil speichern').click();
        await expect(
          page
            .getByRole('alert')
            .filter({ hasText: 'Speichern fehlgeschlagen.' }),
        ).toBeVisible();
        await capture('conflict');
        await button('Abbrechen').click();
        await discard
          .getByRole('button', { name: 'Entwurf verwerfen' })
          .click();
        await page.reload();
        await edit(changed.name).click();
        await expect(profileName).toHaveValue(changed.name);
        await capture('reopened-current');
        expect(unexpected).toEqual([]);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
