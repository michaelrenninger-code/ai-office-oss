import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import type { MailDetail, Decision, Profile } from '../../client/c-contract.js';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { setup, origin } from './c-access-backend.mts';
import {
  mailContextData,
  prepareLawOfficeMail,
} from '../logic/helpers/coding06-mail-context.js';
import { mutate, editorSession } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const directory = process.env.OFFICE_K12_CORE_CAPTURE;
if (directory) await mkdir(directory, { recursive: true });
const backend = await setup();
try {
  const { actor, app } = backend;
  const { profile, first, second, mail, subject, company } =
    await prepareLawOfficeMail(backend, 'Kaltakquise · DEMOMETAL');
  const patch = (id: string, data: object) =>
    mailContextData(mutate(actor, '/contacts/' + id, data, 'PATCH'));
  await patch(first.id, { name: 'Müller', phone: '+49 511 11111' });
  await patch(second.id, { name: 'Müller', phone: '+49 511 22222' });
  const person = (id: string) =>
    app.database
      .query()
      .selectFrom('crmContacts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  const before = await person(first.id);
  if (process.env.OFFICE_K12_TOOLBAR_ONLY) {
    const detail = await backend.call<MailDetail>('detail', { id: mail });
    const preview = await backend.call<Decision>('preview', {
      selection: {
        id: mail,
        revision: detail.revision,
        profileId: profile.id,
        profileRevision: profile.revision,
      },
    });
    await backend.call('confirm', preview);
  }
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    const { unexpected } = await mountOffice(page, app, surface, actor, [
      'assignedMail',
      'findPhone',
      'reviewPhone',
      'savePhone',
    ]);
    try {
      const capture = async (name: string, view = page) => {
        await view.evaluate(() => document.fonts.ready.then(() => true));
        if (directory)
          await view.screenshot({
            path: join(directory, 'target-' + name + '.png'),
            animations: 'disabled',
          });
        expect(
          await view.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        ).toBeLessThanOrEqual(1);
      };
      if (directory && !process.env.OFFICE_K12_PROFILE_ONLY) {
        const settings = await browser.newPage({ locale: 'de-DE' });
        const admin = await mountOffice(
          settings,
          app,
          surface,
          await editorSession(app),
        );
        await settings.setViewportSize({ width: 1280, height: 840 });
        await settings.goto(origin + surface.base + 'settings');
        const cards = settings.locator('[data-office-settings-entry]');
        await expect(cards).toHaveCount(3);
        await cards.first().focus();
        const assertTiles = async () => {
          const tiles = settings.locator('[data-view-id=home] .card.home');
          const metrics = await tiles.evaluateAll((nodes) =>
            nodes.map((el) => {
              const h = el.querySelector('h3')!;
              const art = el.querySelector('.sprite');
              return {
                color: getComputedStyle(h).color,
                layout: getComputedStyle(el).display,
                overflow: el.scrollWidth - el.clientWidth,
                art: art?.getBoundingClientRect().width,
              };
            }),
          );
          expect(metrics.length).toBeGreaterThan(3);
          for (const row of metrics.slice(0, 3)) {
            expect(row.layout).toBe(metrics[3].layout);
            expect(row.color).toBe(metrics[3].color);
            expect(row.overflow).toBeLessThanOrEqual(1);
            expect(row.art).toBeCloseTo(metrics[3].art!, 0);
          }
        };
        await assertTiles();
        await capture('settings', settings);
        await settings.setViewportSize({ width: 390, height: 820 });
        await assertTiles();
        await capture('small', settings);
        expect(admin.unexpected).toEqual([]);
        await settings.close();
      }
      await page.goto(origin + surface.base);
      await page.locator('[data-office-switch]:visible').first().click();
      await page.locator('[data-profile-choice="' + profile.id + '"]').click();
      const panel = page.getByRole('region', {
        name: 'Telefon der zugeordneten Person ändern',
      });
      const click = async (name: string) =>
        page
          .getByRole('button', { name, exact: true })
          .click({ timeout: 5000 });
      const section = page.getByRole('combobox', { name: 'Bereich' });
      await expect(section).toContainText('Aufgaben');
      const entry = page.url();
      await expect(panel).toHaveCount(0);
      await expect(
        page
          .getByText('In diesem Profil sind keine Aufgaben sichtbar.')
          .first(),
      ).toBeVisible();
      await capture('mobile');
      await page.setViewportSize({ width: 1260, height: 640 });
      await expect(
        page
          .locator('[data-slot=breadcrumb] a:visible')
          .filter({ hasText: 'Alle Profile' }),
      ).toBeVisible();
      await capture('desktop');
      if (directory && process.env.OFFICE_K12_TOOLBAR_ONLY) {
        await section.hover();
        await expect
          .poll(() =>
            section.evaluate((el) => getComputedStyle(el).backgroundImage),
          )
          .toContain('gradient');
        await section.press('Enter');
        const acquisition = page.getByRole('option', {
          name: 'Akquise',
          exact: true,
        });
        await acquisition.hover();
        await capture('selection');
        await acquisition.click();
        await expect(section).toContainText('Akquise');
        const people = page.locator('[data-office-record]');
        await expect(people).toHaveCount(2);
        await expect(page.getByText(/Zeile.*ausgewählt/)).toHaveCount(0);
        await people.first().hover();
        await capture('acquisition');
        await page.setViewportSize({ width: 320, height: 740 });
        await capture('acquisition-mobile');
        const find = page.getByLabel('Einträge suchen');
        await find.fill('Müller');
        await people.first().click();
        const card = page.locator('[data-profile-detail]');
        await expect(
          card.getByRole('heading', { name: 'Müller' }),
        ).toBeVisible();
        const parent = card
          .getByRole('button')
          .filter({ hasText: company.name });
        await parent.click();
        await expect(
          card.getByRole('heading', { name: company.name }),
        ).toBeVisible();
        await expect(
          card.getByRole('button').filter({ hasText: 'Müller' }),
        ).toHaveCount(2);
        await capture('company-mobile');
        await patch(first.id, { name: 'Müller Nord' });
        await click('Neu laden');
        await expect(card.getByText('Müller Nord')).toBeVisible();
        await card
          .getByRole('button')
          .filter({ hasText: 'Müller Nord' })
          .click();
        await expect(
          card.getByRole('heading', { name: 'Müller Nord' }),
        ).toBeVisible();
        await click('Telefon ändern');
        const direct = page.getByRole('region', {
          name: 'Telefonnummer ändern',
        });
        await expect(direct).toContainText('Müller Nord');
        await expect(direct.getByLabel('Nach Namen suchen')).toHaveCount(0);
        await expect(direct).toContainText('+4951111111');
        await expect(direct.getByLabel('Neue Telefonnummer')).toBeVisible();
        expect(page.url()).not.toContain(first.id);
        expect(
          await page.evaluate(() => JSON.stringify(history.state)),
        ).not.toContain(first.id);
        await capture('direct-mobile');
        await click('Zurück zur Arbeit');
        await expect(
          card.getByRole('heading', { name: 'Müller Nord' }),
        ).toBeVisible();
        await expect(
          card.getByRole('button', { name: 'Telefon ändern' }),
        ).toBeFocused();
        for (const value of [first.id, company.id, 'Müller']) {
          expect(page.url()).not.toContain(value);
          expect(
            await page.evaluate(() => JSON.stringify(history.state)),
          ).not.toContain(value);
        }
        await page.goBack();
        await expect(
          card.getByRole('heading', { name: company.name }),
        ).toBeVisible();
        await click('Zurück zum Eintrag');
        await expect(parent).toBeVisible();
        await click('Zurück zur Liste');
        await expect(find).toHaveValue('Müller');
        await expect(people.first()).toBeFocused();
        await section.click();
        await page
          .getByRole('option', { name: 'Mailverlauf', exact: true })
          .click();
        await click(subject);
        await expect(page.locator('[data-profile-mail]')).toContainText(
          'Nur synthetischer Nachrichteninhalt',
        );
        await capture('mail-mobile');
        await page.setViewportSize({ width: 1260, height: 640 });
        await capture('mail');
        await page.keyboard.press('Escape');
        await expect(people.first()).toBeFocused();
        const tasks: string[] = [];
        for (let index = 0; index < 11; index++) {
          const task = await mailContextData<{ id: string }>(
            mutate(actor, '/tasks', {
              name: 'Rückfrage ' + (index + 1),
              companyId: company.id,
              dueAt: '2027-05-04T10:00:00.000Z',
            }),
            201,
          );
          tasks.push(task.id);
        }
        const updated = await backend.call<Profile>('save', {
          profile: { ...profile, tasks },
        });
        const work = new URL(entry);
        work.searchParams.set('revision', String(updated.revision));
        work.searchParams.set('section', 'chatSources');
        await page.goto(work.href);
        const category = page.getByRole('combobox', { name: 'Kategorie' });
        await category.click();
        await page.getByRole('option', { name: 'Firma', exact: true }).click();
        await find.fill(company.name);
        await click(company.name);
        await expect(card.getByText('1 / 2')).toBeVisible();
        await click('Weiter');
        await expect(card.getByText('2 / 2')).toBeVisible();
        await expect(
          card.getByRole('heading', { name: 'Verknüpfte Einträge' }),
        ).toBeFocused();
        await capture('related');
        const last = card.getByRole('button').filter({ hasText: 'Rückfrage' });
        await expect(last).toHaveCount(1);
        await last.click();
        await expect(parent).toBeVisible();
        await click('Zurück zum Eintrag');
        await expect(card.getByText('2 / 2')).toBeVisible();
        await expect(last).toBeFocused();
        await click('Zurück zur Liste');
        await expect(find).toHaveValue(company.name);
        await expect(category).toContainText('Firma');
        await expect(people.first()).toBeFocused();
        await page.goForward();
        await expect(card.getByText('2 / 2')).toBeVisible();
        await capture('related-forward');

        await section.click();
        await page
          .getByRole('option', { name: 'Aufgaben', exact: true })
          .click();
        await find.fill('Rückfrage');
        const nextPage = page.getByRole('button', {
          name: 'Zur nächsten Seite',
        });
        await expect(nextPage).toBeEnabled();
        await nextPage.press('Enter');
        await expect(
          page.getByText('Seite 2 von 2', { exact: true }),
        ).toBeVisible();
        const secondPageTask = people.first();
        await expect(secondPageTask).toBeFocused();
        const secondPageName = await secondPageTask.innerText();
        await secondPageTask.press('Enter');
        await expect(
          card.getByRole('heading', {
            name: secondPageName.trim(),
            exact: true,
          }),
        ).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(find).toHaveValue('Rückfrage');
        await expect(secondPageTask).toBeFocused();
        await capture('task-list-return');
        for (const secret of [
          company.name,
          'Rückfrage',
          company.id,
          ...tasks,
        ]) {
          expect(page.url()).not.toContain(secret);
          expect(
            await page.evaluate(() => JSON.stringify(history.state)),
          ).not.toContain(secret);
        }
        await section.click();
        await page
          .getByRole('option', { name: 'Fachchat-Quellen', exact: true })
          .click();
        await expect(find).toHaveValue(company.name);
        await expect(category).toContainText('Firma');
        await expect(card).toHaveCount(0);
        await click(company.name);
        await click('Weiter');
        await expect(last).toBeVisible();
        const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
        const revoked = await mutate(
          admin,
          '/users/' + actor.user.id,
          { roleScopes: { app: ['crm-sales-manager'] } },
          'PATCH',
        );
        expect(revoked.status).toBe(200);
        await click('Neu laden');
        await expect(
          page.getByRole('main').getByRole('alert').first(),
        ).toBeVisible();
        await expect(last).toHaveCount(0);
        await expect(page.getByText(company.name, { exact: true })).toHaveCount(
          0,
        );
        expect(unexpected).toEqual([]);
      } else {
        await section.click();
        await page
          .getByRole('option', { name: 'CRM-Kalender', exact: true })
          .click();
        await click('Als Startbereich festlegen');
        await page.goto(entry);
        await expect(section).toContainText('CRM-Kalender');
        await click('Startbereich lösen');
        await expect(section).toContainText('CRM-Kalender');
        await section.click();
        await page
          .getByRole('option', { name: 'Aufgaben', exact: true })
          .click();
        const search = page.getByPlaceholder('Einträge suchen');
        await search.fill('Prüffilter');
        const trigger = page.getByRole('button', {
          name: 'Telefon ändern',
          exact: true,
        });
        await trigger.focus();
        await trigger.press('Enter');
        await expect(
          page.getByRole('button', { name: 'Zurück zur Arbeit' }),
        ).toBeFocused();
        await click('Zurück zur Arbeit');
        await expect(trigger).toBeFocused();
        await expect(search).toHaveValue('Prüffilter');
        await click('Filter zurücksetzen');
        await expect(search).toHaveValue('');
        await page.setViewportSize({ width: 320, height: 740 });
        await trigger.click();
        await panel.getByLabel('Nach Namen suchen').fill('Müller');
        await panel
          .getByRole('button', { name: 'Suchen', exact: true })
          .click();
        const candidates = panel.getByRole('button', { name: /Müller/ });
        await expect(candidates).toHaveCount(2);
        const phone = panel.getByLabel('Neue Telefonnummer');
        await expect(phone).toHaveCount(0);
        await candidates.first().click();
        await expect(phone).toBeVisible();
        if (await panel.getByText('+4951111111', { exact: true }).count())
          await candidates.last().click();
        await expect(
          panel.getByText('+4951122222', { exact: true }),
        ).toBeVisible();
        await phone.focus();
        await phone.evaluate((el) =>
          el.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        await expect(phone).toBeFocused();
        expect((await phone.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await capture('phone');
        if (directory) {
          await page.setViewportSize({ width: 1280, height: 840 });
          await panel.evaluate(
            (el) => (el.parentElement!.parentElement!.scrollTop = 0),
          );
          await capture('profile');
          await page.setViewportSize({ width: 320, height: 740 });
        }
        await phone.fill('+49 511 33333');
        const confirm = async () => {
          await click('Änderung prüfen');
          await click('Telefonänderung bestätigen');
          await click('Telefonänderung speichern');
        };
        await click('Änderung prüfen');
        await patch(second.id, { name: 'Müller Süd' });
        await click('Telefonänderung bestätigen');
        await click('Telefonänderung speichern');
        await expect(panel.getByRole('alert')).toContainText(
          'Stand hat sich geändert',
        );
        expect((await person(second.id)).phone).toBe('+4951122222');
        await click('Aktuellen Stand erneut prüfen');
        await expect(panel).toContainText('Müller Süd');
        await expect(phone).toHaveValue('+49 511 33333');
        await confirm();
        await expect(panel).toContainText('Telefonänderung gespeichert');
        expect(await person(first.id)).toEqual(before);
        expect(await person(second.id)).toMatchObject({
          name: 'Müller Süd',
          phone: '+4951133333',
        });
        await page.reload();
        await panel.getByLabel('Nach Namen suchen').fill('Müller Süd');
        await panel
          .getByRole('button', { name: 'Suchen', exact: true })
          .click();
        await candidates.first().click();
        await expect(panel).toContainText('+4951133333');
        expect(unexpected).toEqual([]);
        console.log(
          'PASS D18 two names, rename, conflict, review, save, reopen',
        );
      }
    } catch (error) {
      console.error(
        (await page.locator('body').innerText()).slice(-950),
        unexpected.slice(0, 3),
      );
      throw error;
    }
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
