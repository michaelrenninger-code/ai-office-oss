import { chromium, expect, webkit, type Page } from '@playwright/test';

import type { Profile } from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { moduleText } from '../../client/locales/c-modules.js';
import { mandate, origin, setup } from './c-access-backend.mts';
import { mutate } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const locale = 'de-DE';
const width = 320;
const inbox = inboxText(locale);
const modules = moduleText(locale);
const taskName = 'DEMOMETAL · Angebot prüfen';
const otherTask = 'Andere synthetische Wiedervorlage';
const filter = 'Angebot prüfen';
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const noOverflow = async (page: Page) => {
  expect(page.viewportSize()?.width).toBe(width);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);
};

let bundle: Awaited<ReturnType<typeof buildOffice>> | undefined;
const nativeFetch = globalThis.fetch;
let outbound = 0;
globalThis.fetch = async () => {
  outbound++;
  throw new Error('The combined browser rehearsal is offline');
};

try {
  for (const [engine, executablePath] of [
    [chromium, process.env.C_ACCESS_CHROMIUM],
    [webkit, process.env.C_ACCESS_WEBKIT],
  ] as const) {
    const b = await setup();
    try {
      bundle ??= await buildOffice(b.app, locale);
      expect(bundle.base).toBe(b.app.publicBasePath.replace(/\/$/u, '') + '/');
      const browser = await engine.launch({ executablePath });
      try {
        const page = await browser.newPage({
          locale,
          viewport: { width, height: 740 },
        });
        const { unexpected } = await mountOffice(page, b.app, bundle, b.actor);
        const switchFailures: string[] = [];
        page.on('requestfailed', (request) => {
          if (
            new URL(request.url()).pathname.endsWith(
              '/workspace/profileDesk',
            ) &&
            request.postDataJSON()?.action === 'workProfiles'
          )
            switchFailures.push(request.failure()?.errorText ?? 'unavailable');
        });
        try {
          const home = origin + bundle.base;
          const catalog = await b.catalog();
          expect(catalog.profiles).toEqual([]);
          expect(catalog.companies).toEqual([]);
          expect(catalog.contacts).toEqual([]);
          expect((await b.list()).count).toBe(0);
          const nativeTasks = () =>
            b.app.database
              .query()
              .selectFrom('crmTasks')
              .select(['id', 'name', 'ownerId', 'dueAt', 'status'])
              .where('ownerId', '=', b.actor.user.id)
              .orderBy('id')
              .execute();
          expect(await nativeTasks()).toEqual([]);

          await page.goto(home);
          const practice = page.getByRole('region', {
            name: inbox('practice'),
            exact: true,
          });
          await practice
            .getByRole('button', { name: inbox('practice'), exact: true })
            .click();
          await expect(
            practice.getByText(inbox('practiceSubject')),
          ).toBeVisible();
          await practice
            .getByRole('button', { name: inbox('practiceAction'), exact: true })
            .click();
          await expect(practice.getByRole('status')).toHaveText(
            inbox('practiceDone'),
          );
          await noOverflow(page);
          await practice
            .getByRole('button', { name: inbox('undo'), exact: true })
            .click();
          await expect(practice.getByRole('status')).toHaveText(
            inbox('practiceUndo'),
          );
          await practice
            .getByRole('button', { name: inbox('practiceReturn'), exact: true })
            .click();
          await expect(button(page, inbox('practice'))).toBeFocused();
          await expect(practice.getByRole('status')).toHaveCount(0);
          expect(page.url()).toBe(home);
          expect(await b.effects()).toEqual({ targets: [], log: [] });
          expect(await nativeTasks()).toEqual([]);
          expect((await b.catalog()).profiles).toEqual([]);

          // Provision personal work only after the no-data rehearsal is finished.
          const ids: string[] = [];
          for (const name of [taskName, otherTask]) {
            const response = await mutate(b.actor, '/tasks', {
              name,
              dueAt: '2027-03-28T01:30:00.000Z',
            });
            expect(response.status).toBe(201);
            ids.push((await response.json()).data.id);
          }
          const createProfile = async (
            name: string,
            personalOnly: boolean,
            tasks: string[],
          ) => {
            const draft = await b.call<Profile>('save', {
              profile: {
                id: '',
                revision: 0,
                name,
                scope: mandate,
                draft: true,
                ...(personalOnly && { personalOnly: true }),
                icon: 'private',
                color: 'sand',
                accounts: b.accounts,
                companies: [],
                contacts: [],
                tasks,
                domains: [],
                excluded: [],
                labels: [],
              },
            });
            return b.call<Profile>('save', {
              profile: { ...draft, draft: false },
            });
          };
          const personal = await createProfile(
            'Privat · Rückwegprobe',
            true,
            [],
          );
          const business = await createProfile(
            'DEMOMETAL · Rückwegprobe',
            false,
            ids,
          );
          const third = await createProfile(
            'DEMOPOLY · Rückwegprobe',
            false,
            [],
          );
          // Activating each synthetic draft records a profile edit. Compare
          // every field before and after navigation, including those receipts.
          const configured = await b.effects();
          expect(configured.targets).toEqual([]);
          expect(
            configured.log
              .map((entry) => {
                const effect = JSON.parse(String(entry.effect));
                expect(effect.action).toBe('profileEdit');
                return effect.before.id as string;
              })
              .sort(),
          ).toEqual([personal.id, business.id, third.id].sort());
          const stored = await nativeTasks();
          expect(stored.map(({ id }) => id).sort()).toEqual([...ids].sort());

          const logo = page.locator('[data-office-switch]:visible').first();
          async function choose(profile: Profile) {
            await logo.click();
            await expect(page.locator('[data-profile-choice]')).toHaveCount(3);
            const selection = page.waitForResponse((response) => {
              if (
                !new URL(response.url()).pathname.endsWith(
                  '/workspace/profileDesk',
                )
              )
                return false;
              const input = response.request().postDataJSON();
              return (
                input?.action === 'workProfiles' &&
                input.select?.id === profile.id
              );
            });
            await page.locator(`[data-profile-choice="${profile.id}"]`).click();
            const selected = await selection;
            expect(selected.status()).toBe(200);
            expect(await selected.json()).toMatchObject({
              data: [{ id: profile.id, revision: profile.revision }],
            });
            await expect(
              page
                .getByRole('heading', { level: 1 })
                .filter({ hasText: profile.name }),
            ).toBeVisible();
            await expect(logo).toHaveAccessibleName(
              'Profil wechseln · ' + profile.name,
            );
            await expect
              .poll(() => new URL(page.url()).searchParams.get('work'))
              .toBe(profile.id);
            expect(page.context().pages()).toEqual([page]);
          }
          await choose(business);
          await choose(personal);
          await expect(button(page, taskName)).toHaveCount(0);
          await choose(third);
          await expect(button(page, taskName)).toHaveCount(0);
          await choose(business);
          await expect(
            page.getByRole('combobox', { name: modules('section') }),
          ).toHaveAttribute('data-value', 'tasks');
          const search = page.getByRole('textbox', { name: modules('find') });
          await expect(button(page, otherTask)).toBeVisible();
          await search.fill(filter);
          await expect(button(page, taskName)).toBeVisible();
          await expect(button(page, otherTask)).toHaveCount(0);
          await noOverflow(page);

          const taskRead = page.waitForResponse((response) => {
            if (
              !new URL(response.url()).pathname.endsWith(
                '/workspace/profileDesk',
              )
            )
              return false;
            const body = response.request().postDataJSON();
            return (
              body?.action === 'profileModules' &&
              body.profileId === business.id &&
              body.module === 'tasks' &&
              body.id === ids[0]
            );
          });
          await button(page, taskName).click();
          expect((await taskRead).status()).toBe(200);
          const detail = page.locator('[data-profile-task]');
          await expect(
            detail.getByRole('heading', { name: taskName, exact: true }),
          ).toBeVisible();
          await expect(detail).toContainText(business.name);
          await noOverflow(page);
          await detail
            .getByRole('button', { name: modules('back'), exact: true })
            .click();
          const filteredList = async () => {
            await expect(detail).toHaveCount(0);
            await expect(search).toHaveValue(filter);
            await expect(button(page, taskName)).toBeVisible();
            await expect(button(page, otherTask)).toHaveCount(0);
          };
          await filteredList();
          await button(page, taskName).click();
          await expect(
            detail.getByRole('heading', { name: taskName, exact: true }),
          ).toBeVisible();
          await page.goBack();
          await filteredList();
          await expect(logo).toHaveAccessibleName(
            'Profil wechseln · ' + business.name,
          );
          expect(page.context().pages()).toEqual([page]);
          expect(await nativeTasks()).toEqual(stored);
          expect(await b.effects()).toEqual(configured);
          expect(unexpected).toEqual([]);
          expect(outbound).toBe(0);
          console.log(`PASS ${engine.name()}: K03.08/N02/N03 at ${width}px`);
        } catch (error) {
          console.error(
            engine.name(),
            page.url(),
            (await page.locator('body').innerText()).slice(0, 900),
            switchFailures,
            unexpected.slice(0, 5),
          );
          throw error;
        }
      } finally {
        await browser.close();
      }
    } finally {
      await b.close();
    }
  }
} finally {
  globalThis.fetch = nativeFetch;
}
