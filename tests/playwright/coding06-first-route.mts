import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { MAIL_ACCESS } from '@nocobase/app-plugin-mail/server/route-kit';
import { chromium, expect, type Locator, type Page } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { todayActionsText } from '../../client/locales/today-actions.js';
import { profileDraft } from '../logic/helpers/coding06-mail-context.js';
import { mandate, origin, setup } from './c-access-backend.mts';
import { editorSession, mutate } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

const locale = 'de-DE';
const width = Number(process.env.OFFICE_FIRST_ROUTE_WIDTH ?? 390);
const evidencePath = process.env.OFFICE_FIRST_ROUTE_EVIDENCE;
const evidenceScenes = process.env.OFFICE_FIRST_ROUTE_SCENES?.split(',');
const t = inboxText(locale);
const actions = todayActionsText(locale);
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const original = {
  subject: 'Erster Weg · Anfrage Alpha',
  body: 'Synthetisches Original Alpha',
};
const other = {
  subject: 'Erster Weg · Anfrage Beta',
  body: 'Synthetisches Original Beta',
};

async function capture(
  page: Page,
  id: string,
  controls: Record<string, Locator>,
) {
  if (!evidencePath || (evidenceScenes && !evidenceScenes.includes(id))) return;
  await mkdir(evidencePath, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((ready) =>
      requestAnimationFrame(() => requestAnimationFrame(() => ready())),
    );
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.effect?.getComputedTiming().endTime !== Infinity,
        )
        .map((animation) => animation.finished),
    );
  });
  const measured = Object.fromEntries(
    await Promise.all(
      Object.entries(controls).map(async ([name, control]) => [
        name,
        await control.evaluate((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          const style = getComputedStyle(element);
          return {
            x,
            y,
            width,
            height,
            visibleHit: hit !== null && element.contains(hit),
            focused: document.activeElement === element,
            focusVisible: element.matches(':focus-visible'),
            slot: element.getAttribute('data-slot'),
            foreground: style.color,
            background: style.backgroundColor,
          };
        }),
      ]),
    ),
  );
  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    documentWidth: document.documentElement.scrollWidth,
    touchPoints: navigator.maxTouchPoints,
  }));
  await page.screenshot({
    path: join(evidencePath, id + '.png'),
    animations: 'disabled',
  });
  await writeFile(
    join(evidencePath, id + '.json'),
    JSON.stringify({ viewport, controls: measured }, null, 2),
  );
}

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const nativeFetch = globalThis.fetch;
let outbound = 0;
globalThis.fetch = async () => {
  outbound++;
  throw new Error('The first-route browser rehearsal is offline');
};

try {
  const backend = await setup();
  try {
    const bundle = await buildOffice(backend.app, locale);
    const browser = await chromium.launch({
      executablePath: process.env.C_ACCESS_CHROMIUM,
    });
    try {
      const page = await browser.newPage({
        locale,
        hasTouch: Boolean(evidencePath) && width < 1024,
        viewport: { width, height: 820 },
      });
      const { unexpected } = await mountOffice(
        page,
        backend.app,
        bundle,
        backend.actor,
        ['detail', 'preview', 'confirm', 'undo', 'assignedMail', 'history'],
      );
      const draft = await backend.call<Profile>('save', {
        profile: profileDraft(backend.accounts[1], 'Privat', true),
      });
      const profile = await backend.call<Profile>('save', {
        profile: { ...draft, draft: false },
      });
      const originalId = await backend.addMail(original.subject, 1);
      const otherId = await backend.addMail(other.subject, 1);
      const query = backend.app.database.query();
      await query
        .updateTable('mailMessages')
        .set({ text: original.body })
        .where('id', '=', originalId)
        .execute();
      await query
        .updateTable('mailMessages')
        .set({
          text: other.body,
          sender: JSON.stringify({
            address: 'second-person@example.test',
            name: 'Zweite synthetische Person',
          }),
        })
        .where('id', '=', otherId)
        .execute();
      const messages = () =>
        query
          .selectFrom('mailMessages')
          .selectAll()
          .where('id', 'in', [originalId, otherId])
          .orderBy('id')
          .execute();
      const before = await messages();
      const baseline = await backend.effects();
      expect(baseline.targets).toEqual([]);
      expect(
        baseline.log.map(({ effect }) => JSON.parse(String(effect)).action),
      ).toEqual(['profileEdit']);

      try {
        await page.goto(origin + bundle.base);
        await page
          .getByRole('navigation', { name: actions('title') })
          .getByRole('link', {
            name: actions('assignment') + ' 2',
            exact: true,
          })
          .click();
        const queue = page.url();
        const search = page.getByPlaceholder(t('search'), { exact: true });
        const row = (subject: string) =>
          page.locator('.desk-item').filter({ hasText: subject });
        const privateCard = page.locator(`[data-inbox-drop="${profile.id}"]`);
        const states = page.getByRole('group', { name: t('queueState') });
        await expect(
          states.getByRole('button', { name: new RegExp(t('open')) }),
        ).toHaveAttribute('aria-pressed', 'true');
        await states
          .getByRole('button', { name: new RegExp(t('later')) })
          .click();
        await expect(
          page.getByRole('status').filter({ hasText: t('emptyLater') }),
        ).toBeVisible();
        const reset = button(page, t('reset'));
        await reset.click();
        await expect(search).toBeFocused();
        await search.fill(original.subject);
        await row(original.subject).click();
        const read = button(page, t('toMessage'));
        await read.click();
        const reader = page.getByRole('dialog', {
          name: t('read'),
          exact: true,
        });
        await expect(
          reader.getByText(original.body, { exact: true }),
        ).toBeVisible();
        await expect(reader.getByText(other.body, { exact: true })).toHaveCount(
          0,
        );
        await reader
          .getByRole('button', { name: t('dismissPanel'), exact: true })
          .click();
        await expect(reader).toBeHidden();
        await expect(read).toBeFocused();
        if (width < 1024) {
          await button(page, t('back')).click();
          await expect(row(original.subject)).toBeFocused();
        } else {
          // The desktop queue stays visible beside the selected message.
          await expect(row(original.subject)).toHaveAttribute(
            'aria-pressed',
            'true',
          );
        }
        await expect(search).toHaveValue(original.subject);
        await expect(row(other.subject)).toHaveCount(0);
        expect(await backend.effects()).toEqual(baseline);

        await row(original.subject).click();
        await expect(privateCard).toHaveAttribute('data-match', 'false');
        const reviewTarget = button(
          page,
          t('checkTarget').replace('{name}', profile.name),
        );
        await reviewTarget.click();
        const review = page.getByRole('dialog');
        await expect(
          review.getByText(original.subject, { exact: true }),
        ).toBeVisible();
        const cancelReview = review.getByRole('button', {
          name: t('cancelSingle'),
          exact: true,
        });
        const confirmReview = review.getByRole('button', {
          name: t('confirmSingle'),
          exact: true,
        });
        await capture(page, 'K12-ER-01-zielpruefung', {
          Dialog: review,
          Abbrechen: cancelReview,
          Zuordnen: confirmReview,
        });
        if (evidencePath && width < 1024) await cancelReview.tap();
        else await cancelReview.click();
        await expect(review).toBeHidden();
        await expect(reviewTarget).toBeFocused();
        await expect(search).toHaveValue(original.subject);
        expect(await backend.effects()).toEqual(baseline);
        if (evidencePath) await reviewTarget.press('Enter');
        else await reviewTarget.click();
        await confirmReview.click();
        const openResult = button(page, t('openResult'));
        const assignmentStatus = page
          .getByRole('status')
          .filter({ hasText: 'Privat ' + t('filed') });
        await expect(
          assignmentStatus.getByText(original.subject, { exact: true }),
        ).toBeVisible();
        await expect(
          assignmentStatus.getByText(other.subject, { exact: true }),
        ).toHaveCount(0);
        await expect(openResult).toBeVisible();
        if (evidencePath) await openResult.scrollIntoViewIfNeeded();
        await capture(page, 'K12-ER-02-zuordnung', {
          Status: assignmentStatus,
          Öffnen: openResult,
          Rückgängig: button(page, t('undo')),
        });
        await openResult.click();
        await button(page, t('addPerson')).click();
        await expect(button(page, t('checkPerson'))).toBeDisabled();
        await button(page, 'Privatperson').click();
        await button(page, t('checkPerson')).click();
        await expect(page.getByText(t('withoutCompany'))).toBeVisible();
        await button(page, t('savePerson')).click();
        await expect
          .poll(async () => (await backend.catalog()).contacts.length)
          .toBe(1);
        const saved = await backend.catalog();
        expect(saved.contacts).toMatchObject([
          { name: 'Testperson', companyId: '' },
        ]);
        expect(saved.companies).toEqual([]);
        expect(saved.profiles[0].contacts).toEqual([saved.contacts[0].id]);
        expect(
          await query.selectFrom('officeContactProfiles').selectAll().execute(),
        ).toMatchObject([
          {
            profileId: profile.id,
            contactId: saved.contacts[0].id,
            contactType: profile.labels[0].id,
            accountId: backend.accounts[1],
            messageId: originalId,
          },
        ]);
        expect((await backend.effects()).targets).toHaveLength(1);
        const journal = (await backend.effects()).log;
        const knownEvents = new Set(baseline.log.map(({ id }) => id));
        expect(
          journal
            .filter(({ id }) => !knownEvents.has(id))
            .map(({ effect }) => JSON.parse(String(effect)).action)
            .sort(),
        ).toEqual(['confirm', 'contact', 'profileEdit']);

        await page.goto(queue);
        await row(other.subject).click();
        await privateCard.click();
        await expect
          .poll(async () =>
            (await backend.history(profile)).map(({ id }) => id).sort(),
          )
          .toEqual([originalId, otherId].sort());

        await page.locator('[data-office-switch]:visible').first().click();
        await page.locator(`[data-profile-choice="${profile.id}"]`).click();
        await button(page, 'Neue Kontakte').click();
        const person = button(page, 'Testperson · buyer@example.test');
        await expect(person).toBeVisible();
        await page.reload();
        await person.click();
        const personDetail = page.getByRole('dialog', {
          name: 'Testperson',
          exact: true,
        });
        await expect(
          personDetail.getByText('buyer@example.test', { exact: true }),
        ).toBeVisible();
        await expect(
          personDetail.getByText('Privatperson', { exact: true }),
        ).toBeVisible();
        await capture(page, 'K12-ER-03-person', {
          Dialog: personDetail,
          Schließen: personDetail.locator('[data-slot="dialog-close"]'),
        });
        await page.keyboard.press('Escape');
        await expect(personDetail).toBeHidden();
        await expect(person).toBeFocused();

        await page.goto(queue);
        const history = button(page, t('assignedHistory'));
        await history.click();
        const dialog = page.getByRole('dialog', {
          name: t('confirmedHistory'),
          exact: true,
        });
        await dialog.getByRole('combobox').click();
        await page
          .getByRole('option', { name: profile.name, exact: true })
          .click();
        const first = dialog
          .locator('li')
          .filter({ hasText: original.subject });
        const second = dialog.locator('li').filter({ hasText: other.subject });
        const firstOriginal = first.getByRole('button', {
          name: t('openOriginal'),
          exact: true,
        });
        await firstOriginal.click();
        await expect(
          first.getByText(original.body, { exact: true }),
        ).toBeVisible();
        await expect(
          second.getByText(original.body, { exact: true }),
        ).toHaveCount(0);
        await expect(dialog.getByText(other.body, { exact: true })).toHaveCount(
          0,
        );
        const closeOriginal = first.getByRole('button', {
          name: t('closeOriginal'),
          exact: true,
        });
        if (evidencePath) await closeOriginal.press('Enter');
        else await closeOriginal.click();
        await expect(firstOriginal).toBeFocused();
        await expect(
          dialog.getByText(original.body, { exact: true }),
        ).toHaveCount(0);
        await expect(
          second.getByRole('button', { name: t('openOriginal'), exact: true }),
        ).toBeVisible();
        await capture(page, 'K12-ER-04-rueckweg', {
          Dialog: dialog,
          Alpha: firstOriginal,
          Beta: second.getByRole('button', {
            name: t('openOriginal'),
            exact: true,
          }),
        });
        await first
          .getByRole('button', { name: t('undo'), exact: true })
          .click();
        const undo = page.getByRole('dialog', {
          name: t('undoTitle'),
          exact: true,
        });
        await expect(
          undo.getByText(original.subject, { exact: false }),
        ).toBeVisible();
        await undo
          .getByRole('button', { name: t('undo'), exact: true })
          .click();
        await expect(page.getByText(t('undoDone'))).toBeVisible();
        expect((await backend.history(profile)).map(({ id }) => id)).toEqual([
          otherId,
        ]);
        expect((await backend.catalog()).contacts).toEqual(saved.contacts);
        expect(await messages()).toEqual(before);

        const admin = await editorSession(backend.app);
        const credentials = {
          email: 'team-first-route@example.test',
          password: randomUUID(),
        };
        expect(
          (
            await mutate(admin, '/users', {
              ...credentials,
              name: 'Synthetische Team-Person',
              roleScopes: {
                app: ['crm-sales-manager', 'office-acq-read-' + mandate],
              },
            })
          ).status,
        ).toBe(201);
        const team = await editorSession(backend.app, credentials);
        const permissionSet = 'synthetic-first-route-team';
        const { permissionSets } =
          backend.app.application.container.resolve(authorizationToken);
        await permissionSets.create({
          key: permissionSet,
          title: 'Synthetische Team-Mailbearbeitung',
          grants: [
            {
              resource: MAIL_ACCESS.teamView.resource,
              actions: [MAIL_ACCESS.teamView, MAIL_ACCESS.teamProcess].map(
                ({ action }) => ({ action }),
              ),
            },
          ],
        });
        await permissionSets.assign({
          permissionSet,
          subject: { type: 'user', id: team.user.id },
        });
        await backend.call('responsibility', {
          account: backend.accounts[0],
          delegate: team.user.id,
        });
        const sharedSubject = 'Erster Weg · gemeinsame Team-Mail';
        const shared = await backend.addMail(sharedSubject, 0);
        await query
          .updateTable('mailMessages')
          .set({ sender: JSON.stringify({ address: 'buyer@example.test' }) })
          .where('id', '=', shared)
          .execute();
        const teamPage = await browser.newPage({ locale });
        const teamTransport = await mountOffice(
          teamPage,
          backend.app,
          bundle,
          team,
          ['detail', 'history'],
        );
        await teamPage.goto(queue);
        const sharedRow = teamPage
          .locator('.desk-item')
          .filter({ hasText: sharedSubject });
        await expect(sharedRow).toBeVisible();
        await sharedRow.click();
        await expect(
          teamPage.getByRole('heading', {
            name: 'buyer@example.test',
            exact: true,
          }),
        ).toBeVisible();
        await expect(button(teamPage, t('assignedHistory'))).toBeDisabled();
        await expect(
          teamPage.locator(`[data-inbox-drop="${profile.id}"]`),
        ).toHaveCount(0);
        for (const hidden of [
          original.subject,
          other.subject,
          original.body,
          'Testperson',
        ]) {
          await expect(teamPage.getByText(hidden, { exact: true })).toHaveCount(
            0,
          );
        }
        expect(teamTransport.unexpected).toEqual([]);

        const revokedSubject = 'Erster Weg · Einzelfreigabe entzogen';
        const revoked = await backend.addMail(revokedSubject, 1);
        await query
          .updateTable('mailMessages')
          .set({ sender: JSON.stringify({ address: 'revoked@example.test' }) })
          .where('id', '=', revoked)
          .execute();
        const priorSubject = 'Erster Weg · bereits zugeordnet';
        const prior = await backend.addMail(priorSubject, 1);
        await query
          .updateTable('mailMessages')
          .set({ sender: JSON.stringify({ address: 'prior@example.test' }) })
          .where('id', '=', prior)
          .execute();
        await page.goto(queue);
        await row(priorSubject).click();
        await privateCard.click();
        await expect(
          assignmentStatus.getByText(priorSubject, { exact: true }),
        ).toBeVisible();
        await row(revokedSubject).click();
        await reviewTarget.click();
        await expect(
          review.getByText(revokedSubject, { exact: true }),
        ).toBeVisible();
        const effects = await backend.effects();
        const removed = await query
          .deleteFrom('authorizationPermissionSetAssignments')
          .where('permissionSetKey', '=', 'office-acq-import-' + mandate)
          .where('subjectId', '=', backend.actor.user.id)
          .execute();
        expect(removed.deletedCount).toBe(1);
        const rejected = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname.endsWith(
              '/workspace/profileDesk',
            ) &&
            response.request().postDataJSON().action === 'confirm',
        );
        await review
          .getByRole('button', { name: t('confirmSingle'), exact: true })
          .click();
        expect((await rejected).status()).toBe(403);
        await expect(review).toBeHidden();
        await expect(reviewTarget).toBeHidden();
        await expect(assignmentStatus).toHaveCount(0);
        await expect(page.getByText(priorSubject, { exact: true })).toHaveCount(
          0,
        );
        expect(await backend.effects()).toEqual(effects);
        expect(await messages()).toEqual(before);
        expect(unexpected).toEqual([]);
        expect(outbound).toBe(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        console.log(
          'PASS B01.09/B01.10 first route, cancellation, private person, exact original and undo',
        );
      } catch (error) {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        console.error(
          (await page.locator('body').innerText()).slice(-1800),
          unexpected,
        );
        throw error;
      }
    } finally {
      await browser.close();
    }
  } finally {
    await backend.close();
  }
} finally {
  globalThis.fetch = nativeFetch;
}
