import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { chromium, expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin, mandate } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { mutate } from './office-editor-lifecycle-api.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
try {
  const { app, actor, accounts } = backend;
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const taskName = 'DEMOMETAL-Probe Angebot prüfen';
    const taskResponse = await mutate(actor, '/tasks', {
      name: taskName,
      dueAt: '2027-03-28T01:30:00.000Z',
    });
    expect(taskResponse.status).toBe(201);
    const taskId = (await taskResponse.json()).data.id;
    const create = async (
      name: string,
      personalOnly = false,
      draft = false,
    ) => {
      const base = await backend.call<Profile>('save', {
        profile: {
          id: '',
          revision: 0,
          scope: mandate,
          name,
          ...(personalOnly && { personalOnly: true }),
          icon: 'private',
          color: 'sand',
          draft: true,
          accounts,
          companies: [],
          contacts: [],
          tasks: name === 'DEMOMETAL' ? [taskId] : [],
          domains: [],
          excluded: [],
          labels: [],
        },
      });
      return draft
        ? base
        : backend.call<Profile>('save', { profile: { ...base, draft: false } });
    };
    const a = await create('DEMOMETAL'),
      b = await create('Privat', true),
      c = await create('DEMOPOLY'),
      d = await create('Entwurf', false, true);
    const select = (id: string, revision: number) =>
      mutate(actor, '/workspace/profileDesk', {
        action: 'workProfiles',
        select: { id, revision },
      });
    expect((await select(d.id, d.revision)).status).toBe(403);
    expect((await select(a.id, a.revision - 1)).status).toBe(409);
    const page = await browser.newPage({
      locale: 'de-DE',
      hasTouch: true,
      reducedMotion: 'reduce',
      viewport: { width: 1440, height: 900 },
    });
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let waiting = false;
    const { unexpected } = await mountOffice(
      page,
      app,
      surface,
      actor,
      [],
      false,
      false,
      async (query) => {
        if (
          !waiting &&
          query.profileId === a.id &&
          query.search === 'DEMOMETAL-Probe'
        ) {
          waiting = true;
          await delayed;
        }
      },
    );
    try {
      await page.goto(origin + surface.base);
      const logo = page.locator('[data-office-switch]:visible').first();
      const choose = async (p: Profile) => {
        await logo.click();
        const choices = page.locator('[data-profile-choice]');
        await expect(choices).toHaveCount(3);
        await expect(
          page.locator('[data-profile-choice="' + d.id + '"]'),
        ).toHaveCount(0);
        await page.locator('[data-profile-choice="' + p.id + '"]').click();
        await expect(
          page.getByRole('heading', { level: 1 }).filter({ hasText: p.name }),
        ).toBeVisible();
        await expect(logo).toHaveAccessibleName('Profil wechseln · ' + p.name);
        expect(page.context().pages()).toHaveLength(1);
      };
      await choose(a);
      const section = page.getByRole('combobox', { name: 'Bereich' });
      await section.click();
      await page
        .getByRole('option', { name: 'CRM-Kalender', exact: true })
        .click();
      await expect(section).toContainText('CRM-Kalender');
      const search = page.getByLabel('Einträge suchen');
      await search.fill('DEMOMETAL-Probe');
      await expect.poll(() => waiting).toBe(true);
      await choose(b);
      const received = page.waitForResponse(
        (r) => r.request().postData()?.includes('DEMOMETAL-Probe') === true,
      );
      release();
      await received;
      await expect(section).toContainText('CRM-Kalender');
      await expect(search).toHaveValue('');
      await section.click();
      await expect(
        page.getByRole('option', { name: 'CRM-Kalender' }),
      ).toBeVisible();
      await expect(page.getByRole('option', { name: 'Akquise' })).toHaveCount(
        0,
      );
      await page.keyboard.press('Escape');
      await choose(c);
      await choose(a);
      await expect(search).toHaveValue('DEMOMETAL-Probe');
      await page.setViewportSize({ width: 320, height: 740 });
      await section.tap();
      const options = page.getByRole('option');
      await expect(options).toHaveCount(7);
      await expect
        .poll(() =>
          options.evaluateAll((items) =>
            Math.min(...items.map((el) => el.getBoundingClientRect().height)),
          ),
        )
        .toBeGreaterThanOrEqual(44);
      await expect
        .poll(() =>
          section.evaluate(
            (el) => getComputedStyle(el.querySelector('svg')!).transform,
          ),
        )
        .toBe('none');
      if (process.env.OFFICE_K12_LINKS_CAPTURE)
        await page.screenshot({
          path: process.env.OFFICE_K12_LINKS_CAPTURE + '/target-touch.png',
          animations: 'disabled',
        });
      await page.keyboard.press('Escape');
      await expect(section).toBeFocused();
      const detail = page.locator('[data-profile-task]');
      await page.getByRole('button', { name: taskName, exact: true }).click();
      await expect(detail.getByRole('heading')).toHaveText(taskName);
      const historyText = await page.evaluate(() =>
        JSON.stringify(history.state),
      );
      for (const value of [taskId, taskName, 'DEMOMETAL-Probe']) {
        expect(historyText).not.toContain(value);
        expect(page.url()).not.toContain(value);
      }
      await page.goBack();
      await expect(detail).toHaveCount(0);
      await expect(search).toHaveValue('DEMOMETAL-Probe');
      await expect(section).toContainText('CRM-Kalender');
      await expect(
        page.getByRole('button', { name: taskName, exact: true }),
      ).toBeFocused();
      await page.goForward();
      await expect(detail.getByRole('heading')).toHaveText(taskName);
      await choose(b);
      await expect(page.getByText(taskName, { exact: true })).toHaveCount(0);
      expect(
        (
          await mutate(actor, '/workspace/profileDesk', {
            action: 'profileModules',
            profileId: b.id,
            profileRevision: b.revision,
            module: 'calendar',
            id: taskId,
          })
        ).status,
      ).toBe(403);
      await choose(c);
      await choose(a);
      await expect(detail.getByRole('heading')).toHaveText(taskName);
      await detail.getByRole('button', { name: 'Zurück zum Kalender' }).click();
      await expect(search).toHaveValue('DEMOMETAL-Probe');
      await expect(
        page.getByRole('button', { name: taskName, exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(logo).toHaveAccessibleName('Profil wechseln · ' + a.name);
      await page.goBack();
      await expect(logo).toHaveAccessibleName('Profil wechseln · ' + c.name);
      await page.setViewportSize({ width: 320, height: 740 });
      await choose(b);
      await page.goto(origin + surface.base);
      await expect(logo).toHaveAccessibleName('Profil wechseln · ' + b.name);
      await expect(section).toContainText('Aufgaben');
      const revokedUrl = page.url();
      await backend.call<Profile>('save', { profile: { ...b, draft: true } });
      expect((await select(b.id, b.revision)).status).toBe(403);
      await page.goto(revokedUrl);
      const recovery = page
        .locator('section')
        .filter({ has: page.getByRole('button', { name: 'Zurück zu Heute' }) })
        .last();
      await expect(recovery.getByRole('alert')).toBeVisible();
      await expect(
        recovery.getByRole('button', { name: 'Mein Konto' }),
      ).toBeVisible();
      await recovery.getByRole('button', { name: 'Neu laden' }).click();
      await expect(recovery.getByRole('alert')).toBeVisible();
      await recovery.getByRole('button', { name: 'Zurück zu Heute' }).click();
      await expect(page).toHaveURL(
        (url) =>
          url.origin === origin &&
          url.pathname.replace(/\/?$/u, '/') === surface.base &&
          !url.search &&
          !url.hash,
      );
      await page.goto(origin + surface.base);
      await expect(logo).toHaveAccessibleName('Profil wechseln');
      await logo.click();
      await expect(page.locator('[data-profile-choice]')).toHaveCount(2);
      await expect(
        page.locator('[data-profile-choice="' + b.id + '"]'),
      ).toHaveCount(0);
      await page.locator('[data-profile-choice="' + a.id + '"]').click();
      await expect(logo).toHaveAccessibleName('Profil wechseln · ' + a.name);
      const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
      const revoked = await admin.fetch('/users/' + actor.user.id, {
        method: 'PATCH',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'Idempotency-Key': Date.now() + '.' + randomUUID(),
        },
        body: JSON.stringify({ roleScopes: { app: ['crm-sales-manager'] } }),
      });
      expect(revoked.status).toBe(200);
      expect((await select(a.id, a.revision)).status).toBe(403);
      await page.goto(origin + surface.base);
      await expect(logo).toHaveAccessibleName('Profil wechseln');
      await logo.click();
      await expect(
        page.getByText('Kein aktives Arbeitsprofil verfügbar.'),
      ).toBeVisible();
      await expect(page.locator('[data-profile-choice]')).toHaveCount(0);
      expect(unexpected).toEqual([]);
      console.info('PASS N03 same-tab work profile, reload, back and 320 px');
    } catch (e) {
      release();
      console.error(
        (await page.locator('body').innerText()).slice(0, 600),
        unexpected.slice(0, 4),
      );
      throw e;
    }
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
