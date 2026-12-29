import { expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin, mandate } from './c-access-backend.mts';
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
const { app, actor, accounts } = backend;
const profileName = 'Vertrieb Nord · Technische Kundenbetreuung';
const sourceName = 'Freigabe für technisches Kundenprojekt im Norden';
const noSourceMatch = 'Gesuchte Quelle ohne Treffer';

try {
  const task = await mutate(actor, '/tasks', { name: sourceName });
  expect(task.status).toBe(201);
  const taskId: string = (await task.json()).data.id;
  async function save(name: string, personalOnly: boolean, draft = false) {
    const base = await backend.call<Profile>('save', {
      profile: {
        id: '',
        revision: 0,
        scope: mandate,
        name,
        ...(personalOnly && { personalOnly: true }),
        icon: personalOnly ? 'private' : 'sales',
        color: 'sand',
        draft: true,
        accounts,
        companies: [],
        contacts: [],
        tasks: personalOnly ? [] : [taskId],
        domains: [],
        excluded: [],
        labels: [],
      },
    });
    return draft
      ? base
      : backend.call<Profile>('save', { profile: { ...base, draft: false } });
  }
  const business = await save(profileName, false);
  const personal = await save('Persönlich · Eigene Ablage', true);
  const draft = await save('Entwurf ohne Arbeitszugriff', false, true);
  const surface = await profileSurface(app);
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
        const captureState = (state: string) =>
          captureProfile(page, width, 'work-' + state);
        await page.goto(origin + surface.base);
        const switcher = page.locator('[data-office-switch]:visible').first();
        await switcher.click();
        await expect(page.locator('[data-profile-choice]')).toHaveCount(2);
        await expect(
          page.locator(`[data-profile-choice="${draft.id}"]`),
        ).toHaveCount(0);
        await captureState('select-profile');
        await page.locator(`[data-profile-choice="${business.id}"]`).click();
        await expect(
          page.getByRole('heading', { name: profileName }),
        ).toBeVisible();
        const section = page.getByRole('combobox', { name: 'Bereich' });
        const choose = async (label: string) => {
          await section.click();
          await page.getByRole('option', { name: label, exact: true }).click();
        };
        await section.click();
        const options = page.getByRole('option');
        await expect(options).toHaveCount(7);
        if (width < 500)
          await expect
            .poll(() =>
              options.evaluateAll((items) =>
                Math.min(
                  ...items.map((item) => item.getBoundingClientRect().height),
                ),
              ),
            )
            .toBeGreaterThanOrEqual(44);
        await captureState('select-module');
        await options.filter({ hasText: 'Fachchat-Quellen' }).click();
        const source = page.getByRole('button', {
          name: sourceName,
          exact: true,
        });
        await expect(source).toBeVisible();
        await captureState('chat-sources');
        const categories = page.getByRole('combobox', { name: 'Kategorie' });
        await categories.click();
        await expect(
          page.getByRole('option', { name: 'Aufgaben', exact: true }),
        ).toBeVisible();
        await captureState('source-categories');
        await page
          .getByRole('option', { name: 'Aufgaben', exact: true })
          .click();
        await expect(source).toBeVisible();
        await source.click();
        const detail = page.locator('[data-profile-detail]');
        await expect(
          detail.getByRole('heading', { name: sourceName }),
        ).toBeVisible();
        await captureState('source-detail');
        await detail.getByRole('button', { name: 'Zurück zur Liste' }).click();
        await expect(source).toBeFocused();
        const search = page.getByRole('textbox', { name: 'Einträge suchen' });
        await search.fill(noSourceMatch);
        await expect(
          page
            .getByRole('status')
            .filter({ hasText: 'Keine passenden Einträge' }),
        ).toBeVisible();
        await captureState('source-no-match');
        await page.getByRole('button', { name: 'Filter zurücksetzen' }).click();
        await expect(source).toBeVisible();
        await choose('Akten und Fristen');
        await expect(
          page
            .getByRole('alert')
            .filter({ hasText: 'Die Akten konnten nicht geladen werden.' }),
        ).toBeVisible();
        await captureState('cases-denied');
        await choose('Benachrichtigungen');
        await expect(
          page.getByText(
            'Für dieses Profil sind keine Benachrichtigungen sichtbar.',
          ),
        ).toBeVisible();
        await captureState('notifications-empty');
        await switcher.click();
        await page.locator(`[data-profile-choice="${personal.id}"]`).click();
        await expect(
          page.getByRole('heading', { name: personal.name }),
        ).toBeVisible();
        await section.click();
        await expect(options).toHaveCount(6);
        await expect(
          page.getByRole('option', { name: 'Akquise', exact: true }),
        ).toHaveCount(0);
        await captureState('select-personal-module');
        await page.keyboard.press('Escape');
        const stale = new URL(page.url());
        stale.searchParams.set('revision', String(personal.revision - 1));
        await page.goto(stale.toString());
        await expect(page.getByRole('alert')).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Mein Konto' }),
        ).toBeVisible();
        await captureState('profile-recovery');
        await page.getByRole('button', { name: 'Zurück zu Heute' }).click();
        await expect(page).toHaveURL(
          (url) =>
            url.origin === origin &&
            url.pathname.replace(/\/?$/u, '/') === surface.base &&
            !url.search,
        );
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
