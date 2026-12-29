import { expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin } from './c-access-backend.mts';
import {
  profileDraft,
  prepareLawOfficeMail,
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
const personalName = 'Privat · Freundeskreis und Nachbarschaft';
const person = 'Synthetische Privatperson mit ausführlichem Namenszusatz';
const label = 'Privater Freundes- und Nachbarschaftskreis';

try {
  const { profile: business, company } = await prepareLawOfficeMail(
    backend,
    'Unternehmen · Vertragsbüro',
  );
  const surface = await profileSurface(app);
  const browser = await launchProfileBrowser();
  try {
    for (const width of widths) {
      const draftValue = profileDraft(
        accounts[1],
        `${personalName} ${width}`,
        true,
      );
      draftValue.labels[0].name = label;
      const draft = await backend.call<Profile>('save', {
        profile: draftValue,
      });
      const personal = await backend.call<Profile>('save', {
        profile: { ...draft, draft: false },
      });
      const page = await browser.newPage({
        viewport: { width, height: width < 500 ? 780 : 900 },
        hasTouch: width < 500,
        reducedMotion: 'reduce',
      });
      try {
        const { unexpected } = await mountOffice(page, app, surface, actor, [
          'previewContacts',
          'confirmContacts',
        ]);
        const capture = (name: string) =>
          captureProfile(page, width, 'private-' + name);
        const work = new URL(origin + surface.base + 'arbeitsprofile');
        work.search = new URLSearchParams({
          work: business.id,
          revision: String(business.revision),
          section: 'chatSources',
        }).toString();
        await page.goto(work.href);
        await expect(
          page.getByRole('heading', { name: business.name }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Neue Kontakte' }),
        ).toHaveCount(0);
        const switcher = page.locator('[data-office-switch]:visible').first();
        await switcher.click();
        await expect(
          page.locator(`[data-profile-choice="${personal.id}"]`),
        ).toBeVisible();
        await capture('choose-personal-from-business');
        await page.locator(`[data-profile-choice="${personal.id}"]`).click();
        await expect(
          page.getByRole('heading', { name: personal.name }),
        ).toBeVisible();
        const contacts = page.getByRole('button', { name: 'Neue Kontakte' });
        await contacts.click();
        await expect(
          page.getByRole('button', { name: 'Zurück zur Arbeit' }),
        ).toBeFocused();
        await capture('contact-intent');
        await page.getByRole('button', { name: 'Personen hinzufügen' }).click();
        await capture('entry-mode');
        await page.getByRole('button', { name: 'Einzelanlage' }).click();
        const name = page.getByRole('textbox', { name: 'Name', exact: true });
        const email = page.getByRole('textbox', {
          name: 'E-Mail-Adresse',
          exact: true,
        });
        const submit = page.getByRole('button', { name: 'Kontakt prüfen' });
        await expect(name).toBeFocused();
        await expect(submit).toBeDisabled();
        await expect(page.getByText('Firma', { exact: true })).toHaveCount(0);
        await capture('single-empty');
        await name.fill(person);
        await email.fill('ungültig');
        await page.getByRole('combobox', { name: 'Kontaktart' }).click();
        await capture('contact-type');
        await page.getByRole('option', { name: label }).click();
        await submit.click();
        await expect(
          page.locator('.office-private-contact-review-rows'),
        ).toContainText('Fehler');
        await expect(
          page.getByRole('button', { name: /Neue Personen speichern/u }),
        ).toHaveCount(0);
        await capture('invalid-address');
        await page
          .getByRole('button', { name: 'Eingaben korrigieren' })
          .click();
        const address = `private-probe-${width}@example.test`;
        await email.fill(address);
        await submit.click();
        await expect(
          page.getByText(/Nur neue Personen in diesem Profil/u),
        ).toBeVisible();
        await capture('contact-review');
        await page
          .getByRole('button', { name: 'Eingaben korrigieren' })
          .click();
        await expect(name).toHaveValue(person);
        await expect(email).toHaveValue(address);
        await submit.click();
        await page
          .getByRole('button', { name: 'Neue Personen speichern · 1' })
          .click();
        await expect(
          page.getByText(`${person} · ${address}`, { exact: true }),
        ).toBeVisible();
        await capture('contact-saved');
        const trigger = page.getByRole('button', {
          name: person + ' · ' + address,
          exact: true,
        });
        await trigger.click();
        const card = page.getByRole('dialog', { name: person, exact: true });
        await expect(card).toContainText(address);
        await expect(card).toContainText(label);
        const close = card.locator('[data-slot=dialog-close]');
        await expect
          .poll(async () => {
            const bounds = await close.boundingBox();
            return Math.min(bounds?.width ?? 0, bounds?.height ?? 0);
          })
          .toBeGreaterThanOrEqual(44);
        await capture('contact-card');
        if (width < 500) await close.tap();
        else await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
        await capture('contact-return');
        await page.getByRole('button', { name: 'Zurück zur Arbeit' }).click();
        await expect(contacts).toBeFocused();
        const section = page.getByRole('combobox', { name: 'Bereich' });
        await section.click();
        await page.getByRole('option', { name: 'Fachchat-Quellen' }).click();
        await page.getByRole('button', { name: person, exact: true }).click();
        const detail = page.locator('[data-profile-detail]');
        await expect(
          detail.getByRole('heading', { name: person }),
        ).toBeVisible();
        await expect(detail).not.toContainText(company.name);
        await capture('private-source-original');
        await detail.getByRole('button', { name: 'Zurück zur Liste' }).click();
        await section.click();
        await page.getByRole('option', { name: 'Akten und Fristen' }).click();
        await expect(
          page
            .getByRole('alert')
            .filter({ hasText: 'Die Akten konnten nicht geladen werden.' }),
        ).toBeVisible();
        await capture('private-case-denied');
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
