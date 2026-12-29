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
  'Unternehmensbereich Kundenservice und internationale Vertragskoordination';
const longContact =
  'Kontaktperson für Vertragskoordination und technische Kundenbetreuung';
const longTask =
  'Rückfrage zur technischen Kundenfreigabe und zur geplanten Herstellung';

try {
  const { profile, company, first } = await prepareLawOfficeMail(backend);
  await mailContextData(
    mutate(actor, '/companies/' + company.id, { name: longCompany }, 'PATCH'),
  );
  await mailContextData(
    mutate(actor, '/contacts/' + first.id, { name: longContact }, 'PATCH'),
  );
  const tasks: string[] = [];
  for (let index = 0; index < 11; index++) {
    const task = await mailContextData<{ id: string }>(
      mutate(actor, '/tasks', {
        name: `${longTask} ${index + 1}`,
        companyId: company.id,
        dueAt: '2027-05-04T10:00:00.000Z',
      }),
      201,
    );
    tasks.push(task.id);
  }
  const active = await backend.call<Profile>('save', {
    profile: { ...profile, tasks },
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
        const { unexpected } = await mountOffice(page, app, surface, actor);
        const capture = (name: string) =>
          captureProfile(page, width, 'related-' + name);
        await page.goto(work.href);
        const category = page.getByRole('combobox', { name: 'Kategorie' });
        await category.click();
        await page
          .getByRole('option', { name: 'Kontakt', exact: true })
          .click();
        const search = page.getByRole('textbox', { name: 'Einträge suchen' });
        await search.fill('Vertragskoordination');
        const contact = page.getByRole('button', {
          name: longContact,
          exact: true,
        });
        await expect(contact).toBeVisible();
        await capture('contact-list');
        await contact.click();
        const card = page.locator('[data-profile-detail]');
        await expect(
          card.getByRole('heading', { name: longContact }),
        ).toBeVisible();
        await capture('contact');
        const companyLink = card.getByRole('button', {
          name: new RegExp(longCompany),
        });
        await companyLink.click();
        await expect(
          card.getByRole('heading', { name: longCompany }),
        ).toBeVisible();
        await expect(card.getByText('1 / 2')).toBeVisible();
        await capture('company-page-one');
        await card.getByRole('button', { name: 'Weiter', exact: true }).click();
        await expect(card.getByText('2 / 2')).toBeVisible();
        await expect(
          card.getByRole('heading', { name: 'Verknüpfte Einträge' }),
        ).toBeFocused();
        const taskLink = card
          .getByRole('button', { name: new RegExp(longTask) })
          .last();
        await expect(taskLink).toBeVisible();
        const taskLabel = (await taskLink.innerText())
          .trim()
          .split('\n')
          .at(-1)!;
        await capture('company-page-two');
        await taskLink.click();
        await expect(
          card.getByRole('heading', { name: taskLabel }),
        ).toBeVisible();
        await capture('task');
        await card.getByRole('button', { name: 'Zurück zum Eintrag' }).click();
        await expect(card.getByText('2 / 2')).toBeVisible();
        await expect(taskLink).toBeFocused();
        await capture('return-page-two');
        await card.getByRole('button', { name: 'Zurück zum Eintrag' }).click();
        await expect(
          card.getByRole('heading', { name: longContact }),
        ).toBeVisible();
        await expect(companyLink).toBeFocused();
        await card.getByRole('button', { name: 'Zurück zur Liste' }).click();
        await expect(search).toHaveValue('Vertragskoordination');
        await expect(contact).toBeFocused();
        await capture('return-original-filter');
        const opaque = await page.evaluate(() => JSON.stringify(history.state));
        for (const id of [company.id, first.id, ...tasks]) {
          expect(page.url()).not.toContain(id);
          expect(opaque).not.toContain(id);
        }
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
