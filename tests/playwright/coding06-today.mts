import { todayRecentText } from '../../client/locales/today-recent.js';
import { todayActionsText } from '../../client/locales/today-actions.js';
import { mutate } from './office-editor-lifecycle-api.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { webkit, chromium, expect, type Page } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin, mandate } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
let bundle: Awaited<ReturnType<typeof buildOffice>> | undefined;
const representative =
  process.env.OFFICE_TODAY_SALES_ROLE === 'crm-sales-representative';
for (const locale of (
  process.env.OFFICE_TEST_LOCALE ?? 'de-DE,en-US,zh-CN'
).split(',')) {
  const engine = process.env.OFFICE_WEBKIT === '1' ? webkit : chromium;
  const t = inboxText(locale);
  const backend = await setup(
    representative ? 'crm-sales-representative' : 'crm-sales-manager',
  );
  const button = (page: Page, name: string) =>
    page.getByRole('button', { name, exact: true });
  const count = (page: Page, n: number) =>
    expect(button(page, t('open') + ' ' + n)).toBeVisible();
  try {
    bundle ??= await buildOffice(backend.app, 'de-DE');
    expect(bundle.base).toBe(
      backend.app.publicBasePath.replace(/\/$/u, '') + '/',
    );
    const surface = {
      ...bundle,
      html: bundle.html.replace(
        '"defaultLocale":"de-DE"',
        '"defaultLocale":' + JSON.stringify(locale),
      ),
    };
    const browser = await engine.launch({
      executablePath:
        engine === chromium
          ? process.env.C_ACCESS_CHROMIUM
          : process.env.C_ACCESS_WEBKIT,
    });
    try {
      const primary = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        locale,
      });
      const { unexpected } = await mountOffice(
        primary,
        backend.app,
        surface,
        backend.actor,
        ['detail', 'preview', 'confirm', 'undo', 'assignedMail', 'history'],
      );
      try {
        await primary.setViewportSize({ width: 320, height: 740 });
        await primary.goto(origin + surface.base);
        const practice = primary.getByRole('region', {
          name: t('practice'),
          exact: true,
        });
        await button(primary, t('practice')).click();
        await expect(practice.getByText(t('practiceSubject'))).toBeVisible();
        await button(primary, t('practiceAction')).click();
        await expect(practice.getByRole('status')).toHaveText(
          t('practiceDone'),
        );
        expect(
          await primary.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(320);
        await practice
          .getByRole('button', { name: t('undo'), exact: true })
          .click();
        await expect(practice.getByRole('status')).toHaveText(
          t('practiceUndo'),
        );
        await button(primary, t('practiceReturn')).click();
        await expect(button(primary, t('practice'))).toBeFocused();
        expect(await backend.effects()).toEqual({ targets: [], log: [] });
        expect((await backend.catalog()).profiles).toEqual([]);
        await primary.setViewportSize({ width: 1440, height: 900 });
        const draft = await backend.call<Profile>('save', {
          profile: {
            id: '',
            revision: 0,
            scope: mandate,
            name: 'Privat',
            personalOnly: true,
            icon: 'private',
            color: 'sand',
            draft: true,
            accounts: backend.accounts,
            companies: [],
            contacts: [],
            domains: [],
            excluded: [],
            labels: [
              {
                id: crypto.randomUUID(),
                name: 'Privatperson',
                kind: 'contact',
                active: true,
                icon: 'user',
                color: 'sand',
                related: [],
              },
            ],
          },
        });
        const mail = await backend.addMail('Synthetische Anfrage', 0);
        expect(
          (await backend.call<{ profiles: Profile[] }>('detail', { id: mail }))
            .profiles,
        ).toEqual([]);
        const profile = await backend.call<Profile>('save', {
          profile: { ...draft, draft: false },
        });
        expect(profile.personalOnly).toBe(true);
        await primary.goto(origin + surface.base);
        await expect(
          primary.getByText(/^(Heute|Today|今天|今日)$/u).first(),
        ).toBeVisible();
        const actions = todayActionsText(locale);
        const queue = primary
          .getByRole('navigation', { name: actions('title') })
          .getByRole('link', {
            name: actions('assignment') + ' 1',
            exact: true,
          });
        await expect(queue).toBeVisible();
        await queue.press('Enter');
        await expect(primary.locator('.desk-item').first()).toBeVisible();
        let loseQueueRead = true;
        await primary.route(
          (url) => url.pathname === surface.base + 'api/workspace/profileDesk',
          (route) => {
            const request = route.request();
            if (
              loseQueueRead &&
              request.method() === 'POST' &&
              request.postDataJSON()?.countOnly === true
            ) {
              loseQueueRead = false;
              return route.abort('connectionreset');
            }
            return route.fallback();
          },
        );
        await primary.goBack();
        const retryQueue = button(primary, actions('retryReturn'));
        await expect(retryQueue).toBeFocused();
        await expect(queue).toHaveCount(0);
        await retryQueue.press('Enter');
        await expect(queue).toBeFocused();
        await queue.click();
        await primary.locator('.desk-item').first().click();
        const card = primary
          .locator('[data-inbox-drop]')
          .filter({ hasText: 'Privat' })
          .first();
        await card.waitFor();
        const grip = primary.locator('.desk-grip').first();
        await grip.hover();
        await primary.mouse.down();
        const rect = await card.boundingBox();
        if (!rect) throw Error('Target not rendered');
        await primary.mouse.move(rect.x + 35, rect.y + 35, { steps: 14 });
        await expect(card).toHaveAttribute('data-drag-active', 'true');
        expect((await backend.effects()).targets).toHaveLength(0);
        await primary.mouse.up();
        await button(primary, t('openResult')).click();
        await button(primary, t('addPerson')).click();
        await expect(button(primary, t('checkPerson'))).toBeDisabled();
        expect((await backend.catalog()).contacts).toHaveLength(0);
        await button(primary, t('later')).click();
        expect((await backend.history(profile)).map((r) => r.id)).toEqual([
          mail,
        ]);
        await primary
          .getByRole('dialog', { name: t('confirmedHistory') })
          .getByRole('button', { name: t('addPerson'), exact: true })
          .click();
        await button(primary, 'Privatperson').click();
        for (const width of [1440, 390, 375, 320]) {
          await primary.setViewportSize({ width, height: 820 });
          await expect(button(primary, t('checkPerson'))).toBeEnabled();
          expect(
            await primary.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
        }
        await button(primary, t('checkPerson')).click();
        await expect(primary.getByText(t('withoutCompany'))).toBeVisible();
        expect((await backend.effects()).targets).toHaveLength(1);
        await button(primary, t('savePerson')).click();
        await expect
          .poll(async () => (await backend.catalog()).contacts.length)
          .toBe(1);
        await expect
          .poll(async () => (await backend.history(profile)).map((r) => r.id))
          .toEqual([mail]);
        await primary.goBack();
        await expect(
          primary.getByText(actions('returnUnavailable'), {
            exact: true,
          }),
        ).toBeFocused();
        await expect(queue).toHaveCount(0);
        await primary.goForward();
        await primary.reload();
        await count(primary, 0);
        const catalog = await backend.catalog();
        expect(catalog.companies).toHaveLength(0);
        expect(catalog.contacts).toMatchObject([
          { name: 'Testperson', companyId: '' },
        ]);
        expect(catalog.profiles[0].contacts).toEqual([catalog.contacts[0].id]);
        const { log } = await backend.effects();
        const actionsLogged = log.map(
          ({ effect }) =>
            (JSON.parse(String(effect)) as { action: string }).action,
        );
        expect(
          actionsLogged.filter((action) => action !== 'profileEdit').sort(),
        ).toEqual(['confirm', 'contact']);
        await button(primary, t('assignedHistory')).click();
        const dialog = primary.getByRole('dialog');
        await dialog.getByRole('combobox').click();
        await primary
          .getByRole('option', { name: profile.name, exact: true })
          .click();
        await button(primary, t('openOriginal')).click();
        await expect(
          dialog.getByText('Nur synthetischer Nachrichteninhalt'),
        ).toBeVisible();
        await dialog
          .getByRole('button', { name: t('undo'), exact: true })
          .click();
        await dialog
          .getByRole('button', { name: t('undo'), exact: true })
          .click();
        await expect(primary.getByText(t('undoDone'))).toBeVisible();
        expect(await backend.history(profile)).toHaveLength(0);
        expect((await backend.catalog()).contacts).toEqual(catalog.contacts);
        expect((await backend.list()).count).toBe(0);

        const task = 'Eigene Testaufgabe';
        const created = await mutate(backend.actor, '/tasks', {
          name: task,
          dueAt: '2027-03-28T01:30:00.000Z',
        });
        expect(created.status).toBe(201);
        const taskId = (await created.json()).data.id;
        await primary.goto(origin + surface.base);
        const recently = primary.getByRole('navigation', {
          name: todayRecentText(locale)('title'),
        });
        const recentLink = recently.getByRole('link').filter({ hasText: task });
        await expect(recentLink).toHaveAttribute(
          'href',
          new RegExp('/tasks/' + taskId + '$'),
        );
        const link = primary.getByRole('link', { name: task, exact: true });
        await expect(link).toHaveAttribute(
          'href',
          new RegExp('/tasks/' + taskId + '$'),
        );
        await expect(practice).toHaveCount(0);
        await (representative ? recentLink : link).press('Enter');
        const detail = primary
          .getByRole('heading', { level: 1 })
          .filter({ hasText: task });
        await expect(detail).toBeVisible();
        await primary
          .getByRole('button', { name: /^(Zurück|Back|返回)$/u })
          .click();
        await expect(
          primary.getByRole('heading', { name: t('nextTask') }),
        ).toBeVisible();
        await expect(detail).toBeHidden();
        if (representative) await expect(recentLink).toBeFocused();
        await expect(link).toBeVisible();
        if (representative) {
          await recentLink.press('Enter');
          await expect(detail).toBeVisible();
          await primary.route(
            (url) =>
              url.pathname === surface.base + 'api/workspace/recentEdits',
            (route) => route.abort('connectionreset'),
            { times: 1 },
          );
          await primary.goBack();
          const retry = primary.getByRole('button', {
            name: todayRecentText(locale)('retryReturn'),
          });
          await expect(retry).toBeFocused();
          await expect(recentLink).toHaveCount(0);
          await retry.press('Enter');
          await expect(recentLink).toBeFocused();
          await recentLink.press('Enter');
          await expect(detail).toBeVisible();
          await primary.route(
            (url) =>
              url.pathname === surface.base + 'api/workspace/recentEdits',
            (route) => route.fulfill({ json: { data: { unexpected: true } } }),
            { times: 1 },
          );
          await primary.goBack();
          await expect(
            primary.getByText(todayRecentText(locale)('returnUnavailable'), {
              exact: true,
            }),
          ).toBeFocused();
          await expect(recentLink).toHaveCount(0);
          await primary.goto(origin + surface.base);
          await recentLink.press('Enter');
          await expect(detail).toBeVisible();
          for (let index = 0; index < 6; index++) {
            const later = await mutate(backend.actor, '/tasks', {
              name: 'Spätere eigene Aufgabe ' + index,
            });
            expect(later.status).toBe(201);
          }
          let resumeRead = () => {};
          const hold = new Promise<void>((resolve) => {
            resumeRead = resolve;
          });
          await primary.route(
            (url) =>
              url.pathname === surface.base + 'api/workspace/recentEdits',
            async (route) => {
              await hold;
              return route.fallback();
            },
            { times: 1 },
          );
          try {
            await primary.goBack();
            await expect(
              primary.getByText(todayRecentText(locale)('checkingReturn')),
            ).toBeVisible();
            await expect(recentLink).toHaveCount(0);
          } finally {
            resumeRead();
          }
          await expect(recentLink).toBeFocused();
          await expect(recently.getByRole('link')).toHaveCount(5);
          await expect(recently.getByRole('link').last()).toHaveAccessibleName(
            new RegExp(todayRecentText(locale)('returnOriginal'), 'u'),
          );
          await recentLink.press('Enter');
          await expect(detail).toBeVisible();
          await backend.withdrawTasksGrant();
          const deniedTask = await backend.actor.fetch('/tasks/' + taskId);
          expect([403, 404]).toContain(deniedTask.status);
          await primary.goBack();
          await expect(
            primary.getByText(todayRecentText(locale)('returnUnavailable'), {
              exact: true,
            }),
          ).toBeFocused();
          await expect(
            primary.getByRole('link', { name: new RegExp(task, 'u') }),
          ).toHaveCount(0);
        }
        expect(unexpected).toEqual([]);
        console.log(
          locale,
          engine.name(),
          'M05 M06 M07 V01 full application passed',
        );
      } catch (error) {
        console.error(
          (await primary.locator('body').innerText()).slice(0, 800),
          unexpected.slice(0, 5),
        );
        throw error;
      }
    } finally {
      await browser.close();
    }
  } finally {
    await backend.close();
  }
}
