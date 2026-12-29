import { expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin } from './c-access-backend.mts';
import {
  mailContextData,
  prepareLawOfficeMail,
} from '../logic/helpers/coding06-mail-context.js';
import { mutate } from './office-editor-lifecycle-api.js';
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
const { app, actor } = backend;
const longCompany =
  'DEMOMETAL · Vertriebskoordination und technische Kundenbetreuung';
const longContact = 'Sandra Müller · Internationale Ansprechpartnerin Einkauf';
const taskName =
  'Besuch zur Abstimmung der technischen Vertragsdetails vorbereiten';
const current = '+495111234567890';

try {
  const { profile, company, first, second } = await prepareLawOfficeMail(
    backend,
    'DEMOMETAL · Geschäftskontakte',
  );
  await mailContextData(
    mutate(actor, '/companies/' + company.id, { name: longCompany }, 'PATCH'),
  );
  await mailContextData(
    mutate(
      actor,
      '/contacts/' + first.id,
      { name: longContact, phone: current },
      'PATCH',
    ),
  );
  await mailContextData(
    mutate(
      actor,
      '/contacts/' + second.id,
      {
        name: 'Sandra Müller · Zentrale Terminverwaltung',
        phone: '+49511555555',
      },
      'PATCH',
    ),
  );
  const task = await mailContextData<{ id: string }>(
    mutate(actor, '/tasks', {
      name: taskName,
      companyId: company.id,
      dueAt: '2027-05-04T10:00:00.000Z',
    }),
    201,
  );
  const active = await backend.call<Profile>('save', {
    profile: { ...profile, tasks: [task.id] },
  });
  const surface = await profileSurface(app);
  const work = new URL(origin + surface.base + 'arbeitsprofile');
  work.search = new URLSearchParams({
    work: active.id,
    revision: String(active.revision),
    section: 'chatSources',
  }).toString();
  const browser = await launchProfileBrowser();
  try {
    for (const width of widths) {
      const page = await browser.newPage({
        viewport: { width, height: width < 500 ? 780 : 900 },
        hasTouch: width < 500,
        reducedMotion: 'reduce',
      });
      try {
        const { unexpected } = await mountOffice(page, app, surface, actor, [
          'findPhone',
          'reviewPhone',
        ]);
        const capture = (name: string) =>
          captureProfile(page, width, 'demometal-' + name);
        await page.goto(work.href);
        await page.getByRole('combobox', { name: 'Kategorie' }).click();
        await page
          .getByRole('option', { name: 'Kontakt', exact: true })
          .click();
        const search = page.getByRole('textbox', { name: 'Einträge suchen' });
        await search.fill('Einkauf');
        const contact = page.getByRole('button', {
          name: longContact,
          exact: true,
        });
        await contact.click();
        const card = page.locator('[data-profile-detail]');
        const openPhone = card.getByRole('button', { name: 'Telefon ändern' });
        await expect(openPhone).toBeVisible();
        await capture('contact-before-direct');
        await openPhone.click();
        const direct = page.getByRole('region', {
          name: 'Telefonnummer ändern',
        });
        const number = direct.getByLabel('Neue Telefonnummer');
        await expect(number).toBeVisible();
        await expect(direct).toContainText(current);
        await expect(direct.getByLabel('Nach Namen suchen')).toHaveCount(0);
        await capture('direct-phone');
        await number.fill('+49 511 987 654 320');
        await direct.getByRole('button', { name: 'Änderung prüfen' }).click();
        await expect(
          direct.getByRole('heading', { name: 'Vorschau der Telefonänderung' }),
        ).toBeVisible();
        await capture('phone-review');
        await direct
          .getByRole('button', { name: 'Telefonänderung bestätigen' })
          .click();
        const dialog = page.getByRole('alertdialog');
        await expect(
          dialog.getByRole('button', { name: 'Telefonänderung speichern' }),
        ).toBeVisible();
        if (width === 320) {
          const save = dialog.getByRole('button', {
            name: 'Telefonänderung speichern',
          });
          const cancel = dialog.getByRole('button', {
            name: 'Zurück',
            exact: true,
          });
          await dialog.evaluate(async (el) => {
            await Promise.all(
              el
                .getAnimations({ subtree: true })
                .filter((a) => a.effect?.getTiming().iterations !== Infinity)
                .map((a) => a.finished.catch(() => undefined)),
            );
          });
          const [saveBox, cancelBox] = await Promise.all([
            save.boundingBox(),
            cancel.boundingBox(),
          ]);
          expect(saveBox!.x).toBeCloseTo(cancelBox!.x, 0);
          expect(saveBox!.y).toBeGreaterThan(cancelBox!.y);
        }
        await capture('phone-confirmation');
        await dialog
          .getByRole('button', { name: 'Zurück', exact: true })
          .click();
        await expect(dialog).toHaveCount(0);
        await page.getByRole('button', { name: 'Zurück zur Arbeit' }).click();
        await expect(openPhone).toBeFocused();
        await capture('contact-return');
        await card.getByRole('button', { name: 'Zurück zur Liste' }).click();
        await expect(search).toHaveValue('Einkauf');
        await expect(contact).toBeFocused();
        const launchPhone = page.locator('[data-work-action="phone"]');
        await launchPhone.click();
        const panel = page.getByRole('region', {
          name: 'Telefon der zugeordneten Person ändern',
        });
        const phoneSearch = panel.getByLabel('Nach Namen suchen');
        const submit = panel.getByRole('button', {
          name: 'Suchen',
          exact: true,
        });
        await phoneSearch.fill('Adresse ohne passenden Kontakt');
        await submit.click();
        await expect(
          panel.getByText('Keine passende zugeordnete Person gefunden.'),
        ).toBeVisible();
        await capture('phone-no-contacts');
        await phoneSearch.fill('Sandra Müller');
        await submit.click();
        const matched = panel.getByRole('button', { name: /Sandra Müller/u });
        await expect(matched).toHaveCount(2);
        await capture('phone-contact-search');
        await matched.filter({ hasText: 'Ansprechpartnerin Einkauf' }).click();
        await expect(panel.getByLabel('Neue Telefonnummer')).toBeFocused();
        await expect(panel).toContainText(current);
        await capture('phone-selected-contact');
        await page.getByRole('button', { name: 'Zurück zur Arbeit' }).click();
        await expect(launchPhone).toBeFocused();
        await page.getByRole('combobox', { name: 'Bereich' }).click();
        await page
          .getByRole('option', { name: 'CRM-Kalender', exact: true })
          .click();
        await search.fill('Vertragsdetails');
        const appointment = page.getByRole('button', {
          name: taskName,
          exact: true,
        });
        await appointment.click();
        await expect(
          card.getByRole('heading', { name: taskName }),
        ).toBeVisible();
        await expect(card.getByText(/Fälligkeit/u)).toBeVisible();
        await capture('calendar-appointment');
        await card.getByRole('button', { name: 'Zurück zum Kalender' }).click();
        await expect(appointment).toBeFocused();
        await expect(search).toHaveValue('Vertragsdetails');
        await capture('calendar-return');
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
