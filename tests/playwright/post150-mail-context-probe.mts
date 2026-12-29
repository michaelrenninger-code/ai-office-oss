import { deserialize } from 'node:v8';
import { randomUUID } from 'node:crypto';
import { digest } from '../../server/providers/crm/c-profile.js';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  seedAssignedAttachments,
  syntheticAttachment,
  syntheticAttachmentContent,
} from '../logic/helpers/coding06-assigned-attachments.js';
import { chromium, expect, type Page } from '@playwright/test';
import { inboxText } from '../../client/locales/c-inbox.js';
import {
  mailContextData,
  prepareLawOfficeMail,
} from '../logic/helpers/coding06-mail-context.js';
import { origin, setup } from './c-access-backend.mts';
import { mutate } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { chooseTransferOption, openTransferSelect } from './transfer-select.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const locale = 'de-DE';
const text = inboxText(locale);
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const fetchOriginal = globalThis.fetch;
const external: string[] = [];
globalThis.fetch = async (input) => {
  external.push(typeof input === 'string' ? input : String(input));
  throw Error('Offline browser test does not use external fetch');
};

try {
  const bundlePath = process.env.POST150_REUSE_BUNDLE;
  let bundle: Awaited<ReturnType<typeof buildOffice>> | undefined = bundlePath
    ? deserialize(await readFile(bundlePath))
    : undefined;
  async function proof(
    page: Page,
    round: 146 | 147,
    state: string,
    width: number,
  ) {
    await page.screenshot({
      path:
        (process.env.OFFICE_SUBVIEWS === '1'
          ? 'node_modules/.tmp/k160/'
          : 'node_modules/.tmp/post150/') +
        round +
        '/' +
        state +
        '-' +
        width +
        '.png',
      animations: 'disabled',
    });
  }
  const widths = (process.env.OFFICE_K12_WIDTHS ?? '320,1440')
    .split(',')
    .map(Number);
  for (const width of widths) {
    const backend = await setup();
    try {
      const fixture = await prepareLawOfficeMail(backend);
      const { company, first, second, profile, mail, subject } = fixture;
      const bytes = Buffer.from('Lokaler Prüfbeleg · 2026');
      const file = syntheticAttachment('local-file', bytes, {
        fileName: 'Terminübersicht Dezember.txt',
      });
      await seedAssignedAttachments(backend, mail, [
        file,
        syntheticAttachment('large', bytes, { size: 1048577 }),
      ]);
      const service =
        backend.app.application.container.resolve(mailServiceToken);
      let reads = 0;
      service.getAttachment = async (ctx, account, id, key) => {
        expect([ctx.actorId, account, id, key]).toEqual([
          backend.actor.user.id,
          backend.accounts[0],
          mail,
          mail + ':local-file',
        ]);
        reads++;
        return syntheticAttachmentContent(file, bytes);
      };
      const peopleBefore = await fixture.records();
      const original = await fixture.message();
      const surface = (bundle ??= await buildOffice(backend.app, locale));
      expect(surface.base).toBe(
        backend.app.publicBasePath.replace(/\/$/u, '') + '/',
      );
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        locale,
      });
      try {
        const { unexpected } = await mountOffice(
          page,
          backend.app,
          surface,
          backend.actor,
          [
            'detail',
            'preview',
            'confirm',
            'undo',
            'assignedMail',
            'assignedAttachment',
            'history',
          ],
        );
        const button = (name: string) =>
          page.getByRole('button', { name, exact: true });
        const withinViewport = async () => {
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
        };
        await page.goto(origin + surface.base + 'noch-zuordnen');
        await page.locator('.desk-item').filter({ hasText: subject }).click();
        await page.locator(`[data-inbox-drop="${profile.id}"]`).click();

        const result = page
          .getByRole('status')
          .filter({ hasText: profile.name });
        await expect(result).toContainText(text('filed'));
        const filed = await backend.effects();
        expect(filed.targets).toHaveLength(1);
        expect(filed.targets[0]).toMatchObject({
          messageId: mail,
          profileId: profile.id,
        });
        expect(JSON.parse(String(filed.targets[0].selection))).toEqual({});
        expect(filed.log).toHaveLength(1);

        const checkFiles = async (view: string, prior: number) => {
          const region = page.getByRole('region', { name: 'Anhänge' });
          const action = region.getByRole('button', {
            name: 'Anhang herunterladen · ' + file.fileName,
          });
          await expect(action).toBeVisible();
          await expect(region).toContainText('Eine Datei');
          expect(reads).toBe(prior);
          await action.scrollIntoViewIfNeeded();
          await withinViewport();
          const directory = process.env.OFFICE_K12_CORE_CAPTURE;
          if (directory) {
            await mkdir(directory, { recursive: true });
            await page.evaluate(() => document.fonts.ready.then(() => true));
            await page.screenshot({
              path: join(
                directory,
                'target-' +
                  view +
                  (width === 320
                    ? '-mobile'
                    : width === 1440
                      ? ''
                      : '-' + width) +
                  '.png',
              ),
              animations: 'disabled',
            });
          }
          const [download] = await Promise.all([
            page.waitForEvent('download', { timeout: 6500 }),
            action.click(),
          ]);
          expect(download.suggestedFilename()).toBe(file.fileName);
          expect(await readFile(await download.path())).toEqual(bytes);
          expect(reads).toBe(prior + 1);
          expect(page.url()).not.toContain(file.fileName);
          expect(
            await page.evaluate(() => JSON.stringify(history.state)),
          ).not.toContain(file.fileName);
        };
        await page.goto(
          origin +
            surface.base +
            'arbeitsprofile?' +
            new URLSearchParams({
              work: profile.id,
              revision: String(profile.revision),
              section: 'mail',
            }),
        );
        const mailFilter = page.getByRole('textbox', {
          name: 'Einträge suchen',
        });
        await expect(button(subject)).toBeVisible({ timeout: 7000 });
        await mailFilter.fill('Kanzleipost');
        await expect(button(subject)).toBeVisible();
        await proof(page, 146, 'filtered-history', width);
        await button(subject).click({ timeout: 7000 });
        await checkFiles('mail', 0);
        await proof(page, 146, 'profile-original', width);
        await page.keyboard.press('Escape');
        await expect(button(subject)).toBeFocused();
        await expect(mailFilter).toHaveValue('Kanzleipost');
        await proof(page, 146, 'filter-and-focus-restored', width);
        await mailFilter.fill('Kein synthetischer Treffer');
        await expect(button(subject)).toHaveCount(0);
        await expect(
          page
            .getByRole('status')
            .filter({ hasText: 'Keine passenden Einträge' }),
        ).toBeVisible();
        await proof(page, 146, 'empty-history', width);
        await withinViewport();
        if (process.env.POST150_PROFILE_MAIL_ONLY) {
          await page.route(
            origin + surface.base + 'api/workspace/profileDesk',
            (route) =>
              route.request().postDataJSON().action === 'assignedMail'
                ? route.fulfill({
                    status: 403,
                    json: { error: { code: 'SYNTHETIC_PROFILE_MAIL_REVOKED' } },
                  })
                : route.fallback(),
          );
          await mailFilter.fill('Kanzleipost');
          await button(subject).click();
          const detail = page.locator('[data-profile-detail]');
          await expect(detail.getByRole('alert')).toContainText(
            'nicht verfügbar',
          );
          await expect(
            detail.getByText(file.fileName, { exact: true }),
          ).toHaveCount(0);
          await proof(page, 146, 'rights-withdrawn', width);
          await button('Zurück zur Liste').click();
          await expect(mailFilter).toHaveValue('Kanzleipost');
          await expect(button(subject)).toBeFocused();
          expect(unexpected).toEqual([]);
          console.log(width, 'profile mail passed');
          continue;
        }
        await page.goto(origin + surface.base + 'noch-zuordnen');
        // Reopen the persisted assignment in a fresh document.

        await button(text('assignedHistory')).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('combobox').click();
        await page
          .getByRole('option', { name: profile.name, exact: true })
          .click();
        const archived = dialog
          .getByRole('listitem')
          .filter({ hasText: subject });
        await expect(archived).toHaveCount(1);
        await button(text('openOriginal')).click();
        await checkFiles('assignment', 1);
        await button(text('closeOriginal')).click();
        await expect(page.getByRole('region', { name: 'Anhänge' })).toHaveCount(
          0,
        );
        await archived
          .getByRole('button', { name: text('addPerson'), exact: true })
          .click();

        await expect(
          page.getByRole('heading', {
            name: text('chooseFiledPerson'),
            exact: true,
          }),
        ).toBeVisible();
        const contact = page.getByRole('combobox', {
          name: text('person'),
          exact: true,
        });
        await expect(contact).toContainText(text('filedPersonNone'));
        await expect(button(text('checkPerson'))).toBeDisabled();
        const label = (person: typeof first) =>
          [person.name, company.name, person.id.slice(0, 8)].join(' · ');
        const baselineLinks = Boolean(process.env.POST150_BASELINE_LINKS);
        const firstChoice = baselineLinks ? second : first;
        const people = await openTransferSelect(contact);
        await expect(people.getByRole('option')).toHaveText([
          text('filedPersonNone'),
          label(first),
          label(second),
        ]);
        await proof(page, 147, 'contact-options', width);
        await people
          .getByRole('option', { name: label(firstChoice), exact: true })
          .click();
        const pickerPopup = page.locator(
          '[data-slot=select-content][data-open]',
        );
        await expect(pickerPopup).toHaveCount(0);
        const kind = page.getByRole('combobox', {
          name: text('personType'),
          exact: true,
        });
        const { id: kindId, name: kindName } = profile.labels[0];
        const typeOption = `${kindName} · ${kindId.slice(0, 8)}`;
        await chooseTransferOption(kind, typeOption);
        await expect(kind).toHaveAttribute('aria-expanded', 'false');
        await expect(pickerPopup).toHaveCount(0);
        await expect(
          page.getByRole('status').filter({ hasText: firstChoice.name }),
        ).toContainText(company.name);

        if (!baselineLinks) {
          await expect(contact).toBeVisible();
          const contactBox = await contact.boundingBox();
          expect(contactBox?.height).toBeGreaterThanOrEqual(44);
          await chooseTransferOption(contact, label(second));
          await expect(kind).toContainText(text('keepField'));
          await expect(button(text('checkPerson'))).toBeDisabled();
          await chooseTransferOption(kind, typeOption);
        }
        await button(text('checkPerson')).click();
        const review = page
          .getByRole('status')
          .filter({ hasText: second.name });
        await expect(review).toHaveText(
          [
            second.name,
            profile.labels[0].name,
            company.name,
            text('onlyThis'),
          ].join(' · '),
        );
        await expect(button(text('filedPersonBind'))).toBeEnabled();
        await withinViewport();
        expect(await backend.effects()).toEqual(filed);
        await button(text('filedPersonBind')).click();
        await expect(archived).toBeVisible();
        await expect(
          archived.getByRole('button', {
            name: text('addPerson'),
            exact: true,
          }),
        ).toHaveCount(0);
        await dialog
          .getByRole('button', { name: 'Schließen', exact: true })
          .click();
        await expect(result).toContainText(text('filed'));

        const linked = await backend.effects();
        expect(linked.targets).toHaveLength(1);
        expect(linked.targets[0]).toMatchObject({
          id: filed.targets[0].id,
          operationId: filed.targets[0].operationId,
        });
        expect(JSON.parse(String(linked.targets[0].selection))).toMatchObject({
          contactId: second.id,
          companyId: company.id,
          contactType: profile.labels[0].id,
        });
        expect(linked.log).toHaveLength(2);
        expect(await fixture.records()).toEqual(peopleBefore);

        // A separate CRM edit must survive undo of the mail assignment.
        const renamed = second.name + ' geändert';
        await mailContextData(
          mutate(
            backend.actor,
            '/contacts/' + second.id,
            { name: renamed },
            'PATCH',
          ),
        );
        const syntheticMail: string[] = [];
        const q = backend.app.database.query();
        if (width === 320) {
          const account = backend.accounts[0];
          const ownerId = backend.actor.user.id;
          for (let index = 1; index <= 12; index++) {
            const at = new Date(Date.UTC(2026, 11, index)).toISOString();
            const mailId = await backend.addMail(
              'Kanzleipost Testzeile ' + index,
              0,
              at,
            );
            syntheticMail.push(mailId);
            await q
              .insertInto('officeMessageTargets')
              .values({
                id: digest(ownerId, account, mailId),
                accountId: account,
                ownerId,
                messageId: mailId,
                profileId: profile.id,
                operationId: randomUUID(),
                due: '',
                zone: '',
                at,
                revision: 1,
                selection: '{}',
              })
              .execute();
          }
        }
        const work = await browser.newPage({
          locale,
          viewport: { width, height: 900 },
        });
        try {
          const transport = await mountOffice(
            work,
            backend.app,
            surface,
            backend.actor,
            ['assignedMail', 'assignedAttachment'],
          );
          await work.goto(
            origin +
              surface.base +
              'arbeitsprofile?' +
              new URLSearchParams({
                work: profile.id,
                revision: String(profile.revision),
                section: 'mail',
              }),
          );
          const detail = work.locator('[data-profile-detail]');
          const originalMail = work.locator('[data-profile-mail]');
          const workButton = (name: string) =>
            work.getByRole('button', { name, exact: true });
          const capture = async (name: string) => {
            const directory = process.env.OFFICE_K12_CORE_CAPTURE;
            expect(
              await work.evaluate(() => document.documentElement.scrollWidth),
            ).toBeLessThanOrEqual(width);
            if (directory)
              await work.screenshot({
                path: join(
                  directory,
                  'target-' +
                    name +
                    (width === 320
                      ? '-mobile'
                      : width === 1440
                        ? ''
                        : '-' + width) +
                    '.png',
                ),
                animations: 'disabled',
              });
          };
          if (width === 320) {
            const query = work.getByRole('textbox', {
              name: 'Einträge suchen',
            });
            await query.fill('Kanzleipost');
            await expect(workButton('Kanzleipost Testzeile 12')).toBeVisible();
            await expect(workButton(subject)).toHaveCount(0);
            const nextPage = work.getByRole('button', {
              name: /Go to next page|nächste Seite|nächsten Seite/iu,
            });
            await nextPage.press('Enter');
            await workButton(subject).press('Enter');
            await expect(
              originalMail.getByRole('heading', { name: subject }),
            ).toBeVisible();
            await work.keyboard.press('Escape');
            await expect(workButton(subject)).toBeFocused();
            await expect(query).toHaveValue('Kanzleipost');
            await expect(workButton('Kanzleipost Testzeile 12')).toHaveCount(0);
            await capture('gefilterte-post-zweite-seite');
          }
          await workButton(subject).click({ timeout: 7000 });
          const personLink = originalMail
            .getByRole('button')
            .filter({ hasText: renamed });
          await expect(personLink).toBeVisible();
          await expect(
            originalMail.getByRole('button', {
              name: 'Firma ' + company.name,
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            originalMail.getByRole('button').filter({ hasText: first.name }),
          ).toHaveCount(0);
          const geometry = await originalMail.evaluate((article) => {
            const back = article
              .closest('[data-profile-detail]')
              ?.querySelector('button')
              ?.getBoundingClientRect();
            const reading = article.getBoundingClientRect();
            return (
              back && {
                inset: Math.abs(reading.left - back.left),
                gap: reading.top - back.bottom,
                target: back.height,
              }
            );
          });
          expect(geometry?.inset).toBeLessThanOrEqual(1);
          expect(geometry?.gap).toBeGreaterThanOrEqual(12);
          expect(geometry?.target).toBeGreaterThanOrEqual(44);
          await proof(work, 147, 'original-record-links', width);
          const companyLink = originalMail.getByRole('button', {
            name: 'Firma ' + company.name,
            exact: true,
          });
          await companyLink.click();
          await expect(
            detail.getByRole('heading', { name: company.name, exact: true }),
          ).toBeVisible();
          await proof(work, 147, 'company', width);
          await workButton('Zurück zum Eintrag').click();
          await expect(companyLink).toBeFocused();
          await personLink.click();
          await expect(
            detail.getByRole('heading', { name: renamed, exact: true }),
          ).toBeVisible();
          const linkedMail = workButton('Zugeordnete Post');
          await linkedMail.click();
          await expect(linkedMail).toBeFocused();
          const reverse = detail
            .getByRole('button')
            .filter({ hasText: subject });
          await expect(reverse).toBeVisible();
          await proof(work, 147, 'contact-and-reverse-mail', width);
          await reverse.click();
          await expect(originalMail.getByText(file.fileName)).toBeVisible();
          expect(reads).toBe(2);
          for (const value of [mail, second.id, renamed, file.fileName]) {
            expect(work.url()).not.toContain(value);
            expect(
              await work.evaluate(() => JSON.stringify(history.state)),
            ).not.toContain(value);
          }
          await work.goBack();
          await expect(reverse).toBeFocused();
          await workButton('Zurück zum Eintrag').click();
          await expect(personLink).toBeFocused();
          await proof(work, 147, 'record-return', width);
          await workButton('Zurück zur Liste').click();
          await expect(workButton(subject)).toBeFocused();

          await workButton(subject).click();
          await personLink.click();
          await expect(
            detail.getByRole('heading', { name: renamed }),
          ).toBeVisible();
          const newSubject = subject + ' überarbeitet';
          const changeSubject = (title: string) =>
            backend.app.database
              .query()
              .updateTable('mailMessages')
              .set({ subject: title })
              .where('id', '=', mail)
              .execute();
          await changeSubject(newSubject);
          try {
            await workButton('Zurück zum Eintrag').click();
            await expect(detail.getByRole('alert')).toContainText(
              'nicht verfügbar',
            );
            await expect(originalMail).toHaveCount(0);
            await proof(work, 146, 'original-changed', width);
            await workButton('Zurück zur Liste').click();
            await expect(workButton(newSubject)).toBeFocused();
            await workButton(newSubject).click();
            await expect(
              originalMail.getByRole('heading', { name: newSubject }),
            ).toBeVisible();
            await expect(originalMail.getByText(file.fileName)).toBeVisible();
          } finally {
            await changeSubject(subject);
          }
          expect(reads).toBe(2);
          expect(transport.unexpected).toEqual([]);
        } finally {
          await work.close();
          if (syntheticMail.length) {
            await q
              .deleteFrom('officeMessageTargets')
              .where('messageId', 'in', syntheticMail)
              .execute();
            await q
              .deleteFrom('mailMessageFolders')
              .where('messageId', 'in', syntheticMail)
              .execute();
            await q
              .deleteFrom('mailMessages')
              .where('id', 'in', syntheticMail)
              .execute();
          }
        }
        const dock = page.locator(
          '[data-ai-office-workspace-toolbar-host] .desk-tools',
        );
        if (await dock.isVisible()) {
          const violations = await dock.evaluate((el) => {
            const host = el.closest('header')!.getBoundingClientRect();
            return [el, ...el.querySelectorAll('button')].filter((n) => {
              const b = n.getBoundingClientRect();
              return b.top < host.top - 1 || b.bottom > host.bottom + 1;
            }).length;
          });
          expect(violations).toBe(0);
        }
        await button(text('openResult')).click();
        await expect(archived).toHaveCount(1);
        await expect(
          archived.getByRole('button', {
            name: text('addPerson'),
            exact: true,
          }),
        ).toHaveCount(0);
        await archived
          .getByRole('button', { name: text('openOriginal'), exact: true })
          .click();
        await expect(
          dialog.getByText('Nur synthetischer Nachrichteninhalt'),
        ).toBeVisible();
        await withinViewport();
        await archived
          .getByRole('button', { name: text('undo'), exact: true })
          .click();
        const undo = page.getByRole('dialog', { name: text('undoTitle') });
        await undo
          .getByRole('button', { name: text('undo'), exact: true })
          .click();
        await expect(
          page.getByText(text('undoDone'), { exact: true }),
        ).toBeVisible();
        await expect(
          page.locator('.desk-item').filter({ hasText: subject }),
        ).toBeVisible();

        expect(await backend.history(profile)).toEqual([]);
        expect(await fixture.message()).toEqual(original);
        expect(await fixture.records()).toEqual(
          peopleBefore.map((person) =>
            person.id === second.id ? { ...person, name: renamed } : person,
          ),
        );
        expect(unexpected).toEqual([]);
        expect(external).toEqual([]);
        console.log(
          `K03.04 Kanzleiauswahl und Rücknahme bei ${width}px geprüft.`,
        );
      } finally {
        await page.close();
      }
    } finally {
      await backend.close();
    }
  }
} finally {
  globalThis.fetch = fetchOriginal;
  await browser.close();
}
