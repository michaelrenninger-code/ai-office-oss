import { expect, type Page } from '@playwright/test';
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
const appointment = 'Synthetischer Termin · Vertragsprüfung vor Angebotsabgabe';
const deal = 'Synthetisches Angebot für einen langen technischen Produktnamen';
const selectedScopes = process.env.PROFIL150_CRM_SCOPES?.split(',');

try {
  const { company, first, profile } = await prepareLawOfficeMail(backend);
  await mailContextData(
    mutate(actor, '/companies/' + company.id, { status: 'customer' }, 'PATCH'),
  );
  const task = await mailContextData<{ id: string }>(
    mutate(actor, '/tasks', {
      name: appointment,
      companyId: company.id,
      dueAt: '2027-05-04T10:00:00.000Z',
    }),
    201,
  );
  const updated = await backend.call<Profile>('save', {
    profile: { ...profile, tasks: [task.id] },
  });
  const opportunity = await mailContextData<{ id: string }>(
    mutate(actor, '/opportunities', { name: deal, companyId: company.id }),
    201,
  );
  const surface = await profileSurface(app);
  const address = origin + surface.base;
  const browser = await launchProfileBrowser();
  const failures: Error[] = [];
  async function check(
    width: number,
    kind: string,
    run: (
      page: Page,
      capture: (name: string) => Promise<void>,
    ) => Promise<void>,
  ) {
    if (selectedScopes && !selectedScopes.includes(kind)) return;
    const page = await browser.newPage({
      viewport: { width, height: width < 500 ? 780 : 900 },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    });
    try {
      const { unexpected } = await mountOffice(page, app, surface, actor);
      await run(page, (name) => captureProfile(page, width, kind + '-' + name));
      expect(unexpected).toEqual([]);
    } catch (error) {
      failures.push(new Error(`${kind} at ${width}`, { cause: error }));
      console.error(kind, width, String(error));
    } finally {
      await page.close();
    }
  }
  try {
    for (const width of widths) {
      if (process.env.OFFICE_SUBVIEWS === '1') {
        await check(width, 'start', async (page, capture) => {
          await page.goto(address);
          await page.waitForLoadState('networkidle');
          await expect(page.locator('body')).not.toHaveText('');
          await capture('home');
          await page.goto(address + 'settings');
          await page.waitForLoadState('networkidle');
          await expect(page.locator('body')).not.toHaveText('');
          await capture('settings');
          const help = page.locator('[data-office-context-help]:visible');
          if (await help.count()) {
            await help.click();
            await expect(
              page.locator('[data-slot=popover-content]:visible'),
            ).toBeVisible();
            await capture('settings-help');
            await page.keyboard.press('Escape');
            await expect(help).toBeFocused();
          }
          await page.goBack();
          await expect(page).toHaveURL(address);
          await page.waitForLoadState('networkidle');
          await capture('home-return');
        });
      }
      await check(width, 'desk', async (page, capture) => {
        await page.goto(address + 'tasks');
        const calendar = page.getByRole('tab', {
          name: 'Kalender',
          exact: true,
        });
        await calendar.click();
        await expect(calendar).toHaveAttribute('aria-selected', 'true');
        const relative =
          'tasks?view=calendar&month=2027-05&day=2027-05-04&scope=all';
        await page.goto(address + relative);
        const event = page
          .getByRole('link', { name: appointment, exact: true })
          .filter({ visible: true });
        await expect(event).toBeVisible();
        await capture('calendar-day');
        await event.click();
        await expect(
          page
            .getByText(appointment, { exact: true })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await capture('calendar-detail');
        await page.goBack();
        await expect(event).toBeVisible();
        await capture('calendar-return');
        const add = page.getByRole('button', {
          name: 'Aufgabe erstellen',
          exact: true,
        });
        await add.click();
        const dialog = page.getByRole('dialog');
        await expect(
          dialog.getByRole('heading', { name: 'Aufgabe erstellen' }),
        ).toBeVisible();
        await capture('task-new');
        await page.keyboard.press('Escape');
        await expect(add).toBeFocused();
        await capture('task-cancel-return');
        await page.getByRole('tab', { name: 'Liste', exact: true }).click();
        await capture('task-list');
        await page.goto(address + 'opportunities/' + opportunity.id);
        await expect(
          page
            .getByText(deal, { exact: true })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await capture('offer-original');
      });
      await check(width, 'original', async (page, capture) => {
        await page.goto(address + 'reports');
        await page
          .getByRole('button', { name: 'Vertriebsleistung', exact: true })
          .click();
        await page
          .getByText('Kunden', { exact: true })
          .filter({ visible: true })
          .first()
          .click();
        await expect(page).toHaveURL(/metric=customers/u);
        const report = page
          .getByRole('link', { name: 'Zurück zum Bericht', exact: true })
          .filter({ visible: true })
          .first();
        await expect(report).toBeVisible();
        const reportListUrl = page.url();
        await page
          .getByRole('link', { name: company.name, exact: true })
          .filter({ visible: true })
          .first()
          .click();
        await expect(
          page
            .getByText(company.name, { exact: true })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await capture('company-from-report');
        const tabs = page.getByRole('tab').filter({ visible: true });
        const contacts = tabs.filter({ hasText: 'Kontakte' }).first();
        await contacts.click();
        await expect(contacts).toHaveAttribute('aria-selected', 'true');
        await expect(
          page
            .locator(`a[href$="/contacts/${first.id}"]`)
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        const names = page.locator('[data-office-contact-name]:visible');
        await expect(names).toHaveCount(2);
        expect(
          await names.evaluateAll((nodes) =>
            nodes.every(
              (node) =>
                node.scrollWidth <= node.clientWidth + 1 &&
                node.scrollHeight <= node.clientHeight + 1,
            ),
          ),
        ).toBe(true);
        await capture('company-contacts-tab');
        const tasks = tabs.filter({ hasText: 'Aufgaben' }).first();
        await tasks.click();
        const taskLink = page
          .locator(`a[href$="/tasks/${task.id}"]`)
          .filter({ visible: true })
          .first();
        await expect(taskLink).toBeVisible();
        await capture('company-tasks-tab');
        await taskLink.click();
        await expect(
          page
            .getByText(appointment, { exact: true })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await capture('task-from-company');
        await page.goBack();
        await expect(taskLink).toBeVisible();
        await capture('return-to-company-task-tab');
        for (let step = 0; step < 3 && page.url() !== reportListUrl; step++)
          await page.goBack();
        await expect(page).toHaveURL(reportListUrl);
        await expect(report).toBeVisible();
        await report.click();
        await expect(
          page.getByRole('button', { name: 'Vertriebsleistung', exact: true }),
        ).toHaveAttribute('aria-pressed', 'true');
        await capture('return-to-report-tab');
      });
      await check(width, 'profile-detail', async (page, capture) => {
        const work = new URL(address + 'arbeitsprofile');
        work.search = new URLSearchParams({
          work: updated.id,
          revision: String(updated.revision),
          section: 'acquisition',
        }).toString();
        await page.goto(work.href);
        const area = page.getByRole('combobox', { name: 'Bereich' });
        await expect(area).toContainText('Akquise');
        const contact = page.getByRole('button', {
          name: first.name,
          exact: true,
        });
        await expect(contact).toBeVisible();
        await capture('acquisition-list');
        await contact.click();
        const detail = page.locator('[data-profile-detail]');
        await expect(
          detail.getByRole('heading', { name: first.name }),
        ).toBeVisible();
        await capture('acquisition-detail');
        await detail
          .getByRole('button', { name: 'Zurück zur Liste', exact: true })
          .click();
        await expect(contact).toBeFocused();
        await capture('acquisition-return');
        await area.click();
        await page
          .getByRole('option', { name: 'Aufgaben', exact: true })
          .click();
        const taskRow = page.getByRole('button', {
          name: appointment,
          exact: true,
        });
        await taskRow.click();
        await expect(
          detail.getByRole('heading', { name: appointment }),
        ).toBeVisible();
        await capture('task-detail');
        await detail
          .getByRole('button', { name: 'Zurück zu Aufgaben', exact: true })
          .click();
        await expect(taskRow).toBeFocused();
        await capture('task-return');
      });
      await check(width, 'crm-choice', async (page, capture) => {
        await page.goto(address + 'companies?panel=list&scope=all');
        const companyLink = page
          .getByRole('link', { name: company.name, exact: true })
          .filter({ visible: true })
          .first();
        await expect(companyLink).toBeVisible();
        await page
          .getByRole('button', { name: /^Filter/u })
          .filter({ visible: true })
          .first()
          .click();
        await capture('company-filter');
        await page.keyboard.press('Escape');
        await page.goto(address + 'inbox');
        await expect(page.getByRole('main')).toBeVisible();
        await capture('inbox');
        await page.goto(address + 'crm/decisions');
        await expect(page.getByRole('main')).toBeVisible();
        await capture('decisions');
      });
    }
  } finally {
    await browser.close();
  }
  expect(task.id).toBeTruthy();
  if (failures.length)
    throw new AggregateError(
      failures,
      'Some CRM evidence routes did not complete',
    );
} finally {
  await backend.close();
}
