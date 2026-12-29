import { expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin } from './c-access-backend.mts';
import { profileDraft } from '../logic/helpers/coding06-mail-context.js';
import { editorSession, mutate } from './office-editor-lifecycle-api.js';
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
const businessName = 'Unternehmen · Technische Kundenbetreuung';

try {
  const business = await backend.call<Profile>('save', {
    profile: profileDraft(accounts[0], businessName),
  });
  const surface = await profileSurface(app);
  const browser = await launchProfileBrowser();
  const stale = new Map<number, string>();
  try {
    for (const width of widths) {
      const draft = await backend.call<Profile>('save', {
        profile: {
          ...profileDraft(accounts[1], `${personalName} ${width}`, true),
          labels: [],
        },
      });
      const active = await backend.call<Profile>('save', {
        profile: { ...draft, draft: false },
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
          captureProfile(page, width, 'nav-' + name);
        const url = new URL(origin + surface.base + 'arbeitsprofile');
        url.search = new URLSearchParams({
          work: active.id,
          revision: String(active.revision),
        }).toString();
        await page.goto(url.href);
        const contacts = page.getByRole('button', { name: 'Neue Kontakte' });
        await contacts.click();
        const intent = page.getByLabel(
          'Was möchtest du für deine Kontakte tun?',
          { exact: true },
        );
        await intent.fill('Kontaktart anlegen. Für Nachbarschaft.');
        await intent.press('Enter');
        await page
          .getByRole('button', { name: 'In Entwurf übernehmen' })
          .click();
        const switcher = page.locator('[data-office-switch]:visible').first();
        async function choose(profile: Profile) {
          await switcher.click();
          await page.locator(`[data-profile-choice="${profile.id}"]`).click();
        }
        await switcher.click();
        await expect(
          page.locator(`[data-profile-choice="${business.id}"]`),
        ).toBeVisible();
        await capture('draft-profile-picker');
        await page.locator(`[data-profile-choice="${business.id}"]`).click();
        const dialog = page.getByRole('alertdialog');
        const stay = dialog.getByRole('button', { name: 'Hier bleiben' });
        await expect(stay).toBeFocused();
        const primary = dialog.getByRole('button', {
          name: /Entwurf bei .* sichern und wechseln/u,
        });
        expect((await primary.boundingBox())!.width).toBeGreaterThanOrEqual(
          (await dialog.boundingBox())!.width * 0.75,
        );
        await capture('draft-switch-dialog');
        await stay.click();
        await expect(dialog).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: 'Entwurf speichern' }),
        ).toBeVisible();
        expect(
          (await backend.catalog()).profiles.find((p) => p.id === active.id)
            ?.labels,
        ).toEqual([]);
        await capture('stay-with-draft');
        await choose(business);
        await dialog
          .getByRole('button', { name: /Entwurf bei .* sichern und wechseln/u })
          .click();
        await expect(
          page.getByRole('heading', { name: business.name }),
        ).toBeVisible();
        await capture('switched-with-saved-draft');
        await choose(active);
        await contacts.click();
        await expect(
          page.getByRole('button', {
            name: 'Kontaktart aktivieren · Nachbarschaft',
          }),
        ).toBeVisible();
        await capture('reopened-draft');
        stale.set(width, page.url());
        expect(unexpected).toEqual([]);
      } finally {
        await page.close();
      }
    }
    const admin = await editorSession(app);
    const revoked = await mutate(
      admin,
      '/users/' + actor.user.id,
      { roleScopes: { app: ['crm-sales-manager'] } },
      'PATCH',
    );
    expect(revoked.status).toBe(200);
    for (const width of widths) {
      const page = await browser.newPage({
        viewport: { width, height: width < 500 ? 780 : 900 },
        hasTouch: width < 500,
        reducedMotion: 'reduce',
      });
      try {
        const { unexpected } = await mountOffice(page, app, surface, actor);
        await page.goto(stale.get(width)!);
        await expect(page.getByRole('alert')).toBeVisible();
        await expect(
          page.getByText('Kontaktart aktivieren · Nachbarschaft'),
        ).toHaveCount(0);
        await captureProfile(page, width, 'nav-after-revocation');
        await page.locator('[data-office-switch]:visible').first().click();
        await expect(
          page.getByText('Kein aktives Arbeitsprofil verfügbar.'),
        ).toBeVisible();
        await captureProfile(page, width, 'nav-revoked-profile-picker');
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
