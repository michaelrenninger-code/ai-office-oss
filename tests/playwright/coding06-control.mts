import { chooseTransferValue } from './transfer-select.js';
import { chromium, expect } from '@playwright/test';
import { startCoding06Activated } from '../logic/helpers/coding06-activated.js';
import { origin, mutate, flows } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
const fixture = await startCoding06Activated();
try {
  const { app, session, profileId, business } = fixture;
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 1440, height: 900 },
    });
    const { unexpected } = await mountOffice(page, app, surface, session, [
      'localProfile',
    ]);
    const read = async () => {
      const r = await session.fetch(flows);
      expect(r.status).toBe(200);
      return r.json();
    };
    const before = await read();
    const writes: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' && req.url().includes('/systemSettings/')) {
        const body = req.postDataJSON();
        if (
          !req.url().endsWith('/proposal/develop') ||
          !body.controlProfileRevision ||
          body.goal ||
          body.prepare
        )
          writes.push(req.url());
      }
    });
    try {
      await page.goto(origin + surface.base + 'settings');
      await expect(page.locator('[data-office-settings-entry]')).toHaveCount(3);
      await expect(
        page.locator('[data-area="6"]:visible').first(),
      ).toContainText('Datenbereiche');
      await page.locator('[data-office-settings-entry="control"]').click();
      const main = page.locator('[data-office-control]');
      await chooseTransferValue(main.getByRole('combobox').first(), profileId);
      const cards = main.locator('[data-flow-control]');
      await expect(cards).toHaveCount(9);
      const [first, other] = business;
      const card = (name: string) => cards.filter({ hasText: name }).first();
      const active = card(first.version.definition.name);
      await active.locator('[data-office-cluster="control"]').first().click();
      await expect(active.locator('[data-revision-comparison]')).toBeVisible();
      await expect(active).toContainText('Gespeicherte Fassung');
      await expect(
        active.locator('textarea,input,[contenteditable=true]'),
      ).toHaveCount(0);
      await expect.poll(read).toEqual(before);
      const kind = main.getByRole('combobox', { name: 'Art' });
      const search = main.getByRole('searchbox');
      const term = first.version.definition.name;
      await chooseTransferValue(kind, first.version.definition.kind);
      await search.fill(term);
      const flowsLink = active.getByRole('link', {
        name: 'Abläufe für dieses Profil',
      });
      const profileLink = main.getByRole('link', {
        name: /Profil bearbeiten|Arbeit im Profil/,
      });
      await page.setViewportSize({ width: 390, height: 740 });
      const restore = async (target: typeof profileLink) => {
        await page.goBack();
        await expect(main).toBeVisible();
        await expect(search).toHaveValue(term);
        await expect(kind).toHaveAttribute(
          'data-value',
          first.version.definition.kind,
        );
        await expect(main.getByRole('combobox').first()).toHaveAttribute(
          'data-value',
          profileId,
        );
        await expect(target).toBeFocused();
        await expect(
          active.locator('[data-revision-comparison]'),
        ).toBeVisible();
        expect(
          await main.evaluate(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        ).toBeLessThanOrEqual(1);
      };
      const savedLink = active.getByRole('link', {
        name: /Gespeicherte Fassung öffnen/,
      });
      const source = new URL(
        (await savedLink.getAttribute('href'))!,
        page.url(),
      );
      const pin = source.searchParams.get('profileRevision');
      expect(pin).toMatch(/^\d+$/u);
      await savedLink.press('Enter');
      const saved = page
        .locator('.saved-workspace')
        .getByRole('button', { name: term, exact: true });
      await expect(saved).toHaveAttribute('aria-expanded', 'true');
      await expect(saved).toBeFocused();
      await restore(savedLink);
      await flowsLink.press('Enter');
      await expect(page).toHaveURL(
        origin +
          surface.base +
          'ablaeufe?profile=' +
          profileId +
          '&profileRevision=' +
          pin,
      );
      await expect(page.locator('[data-view-id=launch]')).toBeVisible();
      await restore(flowsLink);
      await profileLink.press('Enter');
      await expect(page).toHaveURL(
        new RegExp('/arbeitsprofile\\?(?:local|work)=' + profileId),
      );
      await expect(page.locator('.profile-desk')).toContainText(
        fixture.profileName,
      );
      await restore(profileLink);
      await main.getByRole('button', { name: 'Filter zurücksetzen' }).click();
      await expect(cards).toHaveCount(9);
      const { flowId, version } = other;
      const update = await mutate(session, flows, {
        flowId,
        expectedRevision: version.revision,
        definition: {
          ...version.definition,
          name: 'Neue gespeicherte Fassung',
        },
      });
      expect(update.status).toBe(200);
      const after = await read();
      await page.setViewportSize({ width: 320, height: 740 });
      const stale = card(version.definition.name);
      await stale.locator('[data-office-cluster="control"]').first().click();
      await expect(stale.getByRole('alert')).toContainText(
        'Wirksamkeit ungeklärt',
      );
      await expect(stale.locator('[data-revision-comparison]')).toHaveCount(0);
      expect(await read()).toEqual(after);
      expect(writes).toEqual([]);
      expect(unexpected).toEqual([]);
      source.searchParams.set('profileRevision', String(Number(pin) + 1));
      await page.goto(source.href);
      await expect(
        page.getByRole('alert').filter({ hasText: 'Diese Profilfassung' }),
      ).toBeVisible();
      await expect(
        page
          .getByRole('button', { name: new RegExp(fixture.profileName) })
          .first(),
      ).toBeVisible();
      await expect(page.locator('.saved-workspace')).toHaveCount(0);
      await expect(page.locator('[data-view-id=launch]')).toHaveCount(0);
      console.log('PASS N01.08 N06 E-3.07 stale control, no settings writes');
    } catch (e) {
      console.error(
        (await page.locator('body').innerText()).slice(0, 600),
        writes,
        unexpected.slice(0, 3),
      );
      throw e;
    }
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
