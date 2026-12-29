import { chromium, expect } from '@playwright/test';
import type {
  Decision,
  MailDetail,
  Receipt,
  Selection,
} from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import {
  mailContextData,
  prepareLawOfficeMail,
} from '../logic/helpers/coding06-mail-context.js';
import { origin, setup } from './c-access-backend.mts';
import { mutate } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const locale = 'de-DE';
const t = inboxText(locale);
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
  let bundle: Awaited<ReturnType<typeof buildOffice>> | undefined;
  for (const width of [320, 1440]) {
    const backend = await setup();
    try {
      const { actor } = backend;
      const fixture = await prepareLawOfficeMail(backend);
      const { company, first, second, profile, mail, address, subject } =
        fixture;
      const q = backend.app.database.query();
      const name = 'Synthetische Kanzleiperson ' + 'M'.repeat(84);
      await mailContextData(
        mutate(
          actor,
          '/contacts/' + first.id,
          { name, phone: '+49 111 222' },
          'PATCH',
        ),
      );
      const website = 'https://synthetic-law.example.test/' + 'a'.repeat(98);
      const evidence = [
        'Synthetischer Originaltext',
        '-- ',
        'Telefon: +49 123 456',
        'E-Mail: ' + address,
        'Website: ' + website,
      ].join('\n');
      const setOriginal = (text: string) =>
        q
          .updateTable('mailMessages')
          .set({ text })
          .where('id', '=', mail)
          .execute();
      await setOriginal(evidence);
      const firstRead = await backend.call<MailDetail>('detail', { id: mail });
      const selection = (detail: MailDetail): Selection => ({
        id: detail.id,
        revision: detail.revision,
        profileId: profile.id,
        profileRevision: profile.revision,
      });
      const file = await backend.call<Decision>('preview', {
        selection: selection(firstRead),
      });
      const filed = await backend.call<Receipt>('confirm', file);
      const persisted = await backend.call<MailDetail>('detail', {
        id: mail,
        afterAssignment: filed.id,
      });
      const bind = await backend.call<Decision>('preview', {
        selection: {
          ...selection(persisted),
          afterAssignment: filed.id,
          contactId: first.id,
          companyId: company.id,
          contactType: profile.labels[0].id,
        },
      });
      await backend.call<Receipt>('confirm', bind);
      const baseline = await backend.effects();
      const original = await fixture.message();
      const person = (id: string) =>
        q
          .selectFrom('crmContacts')
          .selectAll()
          .where('id', '=', id)
          .executeTakeFirstOrThrow();
      const companyRecord = () =>
        q
          .selectFrom('crmCompanies')
          .selectAll()
          .where('id', '=', company.id)
          .executeTakeFirstOrThrow();
      const before = await person(first.id);
      const otherBefore = await person(second.id);
      expect(before.email).toBe(address);
      expect(otherBefore.email).toBe(address);
      const companyBefore = await companyRecord();
      const app = (bundle ??= await buildOffice(backend.app, locale));
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        locale,
      });
      try {
        const { unexpected } = await mountOffice(
          page,
          backend.app,
          app,
          actor,
          ['history', 'assignedMail', 'runMailAction', 'applySignatureChange'],
        );
        const writes: unknown[] = [];
        page.on('request', (request) => {
          if (
            request.method() !== 'POST' ||
            !request.url().endsWith('/workspace/profileDesk')
          )
            return;
          const input = request.postDataJSON();
          if (input?.action === 'applySignatureChange') writes.push(input);
        });
        const fits = async () => {
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
          for (const dialog of await page
            .getByRole('alertdialog')
            .or(page.getByRole('dialog'))
            .all()) {
            expect(
              await dialog.evaluate((node) => node.scrollWidth),
            ).toBeLessThanOrEqual(
              (await dialog.evaluate((node) => node.clientWidth)) + 1,
            );
          }
        };
        await page.goto(origin + app.base + 'noch-zuordnen');
        await page
          .getByRole('button', { name: t('assignedHistory'), exact: true })
          .click();
        const history = page.getByRole('dialog');
        await history.getByRole('combobox').click();
        await page
          .getByRole('option', { name: profile.name, exact: true })
          .click();
        const item = history.getByRole('listitem').filter({ hasText: subject });
        await item
          .getByRole('button', { name: t('openOriginal'), exact: true })
          .click();
        await expect(
          history
            .getByText('Synthetischer Originaltext', { exact: false })
            .first(),
        ).toBeVisible();
        await item
          .getByRole('button', { name: t('sign'), exact: true })
          .click();
        const phone = item.getByRole('list', {
          name: t('telephone'),
          exact: true,
        });
        await expect(
          phone.getByText('Telefon · +49 123 456 · Zeile 3'),
        ).toBeVisible();
        await expect(phone.getByText(t('signPlausible'))).toBeVisible();
        await expect(
          item.getByRole('list', { name: t('signEmail'), exact: true }),
        ).toContainText(address);
        await expect(
          item.getByRole('list', { name: t('website'), exact: true }),
        ).toContainText(website);
        await fits();
        const choosePhone = phone.getByRole('button', {
          name: /Änderung prüfen/u,
        });
        await choosePhone.click();
        const dialog = page.getByRole('alertdialog');
        await expect(
          dialog.getByText(t('signOldValue'), { exact: true }),
        ).toBeVisible();
        await expect(
          dialog.getByText('+49111222', { exact: true }),
        ).toBeVisible();
        await expect(
          dialog.getByText('+49 123 456', { exact: true }),
        ).toBeVisible();
        await expect(
          dialog.getByText(t('person') + ' · ' + name, { exact: true }),
        ).toBeVisible();
        await fits();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        expect(writes).toEqual([]);
        expect(await person(first.id)).toEqual(before);
        expect(await backend.effects()).toEqual(baseline);
        await choosePhone.click();
        await dialog
          .getByRole('button', { name: t('signConfirmChange'), exact: true })
          .click();
        await expect(item.getByRole('status')).toContainText(
          t('signSaved') + ' · ' + t('signReceipt'),
        );
        expect(writes).toHaveLength(1);
        expect(writes[0]).toMatchObject({
          confirm: true,
          source: { id: mail, profileId: profile.id },
        });
        const changed = await person(first.id);
        expect(changed).toEqual({
          ...before,
          updatedAt: changed.updatedAt,
          phone: '+49123456',
        });
        expect(await person(second.id)).toEqual(otherBefore);
        expect(await companyRecord()).toEqual(companyBefore);
        expect(await fixture.message()).toEqual(original);
        expect(await backend.effects()).toEqual(baseline);
        await expect(phone).toHaveCount(0);
        await item
          .getByRole('button', { name: t('signRetryOriginal'), exact: true })
          .click();
        await item
          .getByRole('button', { name: t('sign'), exact: true })
          .click();
        await expect(phone).toBeVisible();
        await expect(choosePhone).toHaveCount(0);
        await fits();
        expect(unexpected).toEqual([]);
        console.log(width, 'passed');
      } finally {
        await page.close();
      }
    } finally {
      await backend.close();
    }
  }
  expect(external).toEqual([]);
} finally {
  globalThis.fetch = fetchOriginal;
  await browser.close();
}
