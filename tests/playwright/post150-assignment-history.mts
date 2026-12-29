import { chromium, expect, type Page } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { deserialize } from 'node:v8';
import type { Profile } from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import { profileDraft } from '../logic/helpers/coding06-mail-context.js';
import { origin, setup } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { chooseTransferOption } from './transfer-select.js';

const t = inboxText('de-DE');
const out = 'node_modules/.tmp/post150';
const archive = process.env.ARCHIV160
  ? 'Synthetische Sammelablage'
  : 'Synthetisches Privatarchiv';
const subject = 'Freigabe einer einzelnen Musteranfrage';
const otherSubject = 'Zweite, unabhängig zugeordnete Nachricht';
const text = 'Nur dieser eindeutige synthetische Originaltext.';
const longText = 'SynthetischeOriginalpassageMitLangerZeile '.repeat(27).trim();
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });

async function screenshot(
  page: Page,
  width: number,
  round: 143 | 144,
  state: string,
) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
  await page.screenshot({
    path: `${out}/${round}/${state}-${width}.png`,
    animations: 'disabled',
  });
}

for (const round of [143, 144])
  await mkdir(`${out}/${round}`, { recursive: true });
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
const app = backend.app;
try {
  const bundle = process.env.POST150_REUSE_BUNDLE;
  const surface: Awaited<ReturnType<typeof buildOffice>> = bundle
    ? deserialize(await readFile(bundle))
    : await buildOffice(app, 'de-DE');
  expect(surface.base).toBe(app.publicBasePath.replace(/\/$/u, '') + '/');
  const draft = await backend.call<Profile>('save', {
    profile: {
      ...profileDraft(backend.accounts[1], archive, !process.env.ARCHIV160),
      draft: true,
    },
  });
  const profile = await backend.call<Profile>('save', {
    profile: { ...draft, draft: false },
  });
  const originalId = await backend.addMail(subject, 1);
  const otherId = await backend.addMail(otherSubject, 1);
  const query = app.database.query();
  await query
    .updateTable('mailMessages')
    .set({ text: text + '\n\n' + longText })
    .where('id', '=', originalId)
    .execute();
  await query
    .updateTable('mailMessages')
    .set({ text: 'Synthetischer Text der zweiten Nachricht.' })
    .where('id', '=', otherId)
    .execute();
  const originalRows = () =>
    query
      .selectFrom('mailMessages')
      .selectAll()
      .where('id', 'in', [originalId, otherId])
      .orderBy('id')
      .execute();
  const baseline = await originalRows();

  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    for (const width of [320, 390, 1440]) {
      const page = await browser.newPage({
        locale: 'de-DE',
        viewport: { width, height: 900 },
        hasTouch: width < 1000,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      });
      const { unexpected } = await mountOffice(
        page,
        app,
        surface,
        backend.actor,
        ['detail', 'preview', 'confirm', 'undo', 'history', 'assignedMail'],
      );
      let denyOriginal = false;
      await page.route(
        origin + surface.base + 'api/workspace/profileDesk',
        (route) => {
          if (
            denyOriginal &&
            route.request().postDataJSON().action === 'assignedMail'
          )
            return route.fulfill({
              status: 403,
              json: { error: { code: 'SYNTHETIC_ORIGINAL_DENIED' } },
            });
          return route.fallback();
        },
      );
      await page.goto(origin + surface.base + 'noch-zuordnen');
      const row = (name: string) =>
        page.locator('.desk-item').filter({ hasText: name });
      const archiveReview = button(
        page,
        t('checkTarget').replace('{name}', archive),
      );
      const confirmation = page.getByRole('dialog', {
        name: t('checkTarget').replace('{name}', archive),
        exact: true,
      });
      const history = page.getByRole('dialog', {
        name: t('confirmedHistory'),
        exact: true,
      });
      const undo = page.getByRole('dialog', {
        name: t('undoTitle'),
        exact: true,
      });
      const status = page
        .getByRole('status')
        .filter({ hasText: archive + ' ' + t('filed') });
      if (process.env.ARCHIV160) {
        const { inspectBulk } = await import('./archiv160.js');
        await inspectBulk(
          page,
          width,
          profile.id,
          subject,
          otherSubject,
          async () => {
            expect(
              (await backend.history(profile)).map((item) => item.id).sort(),
            ).toEqual([originalId, otherId].sort());
            expect(await originalRows()).toEqual(baseline);
          },
        );
        expect(await backend.history(profile)).toHaveLength(0);
        expect(await originalRows()).toEqual(baseline);
        expect(unexpected).toEqual([]);
        await page.close();
        continue;
      }
      const assign = async (target: string, contextOpen = false) => {
        if (!contextOpen) await row(target).click();
        await archiveReview.click();
        await expect(confirmation).toContainText(target);
        await confirmation
          .getByRole('button', { name: t('confirmSingle'), exact: true })
          .click();
        await expect(status).toContainText(target);
      };

      await row(subject).click();
      await archiveReview.click();
      await expect(confirmation).toContainText(subject);
      await screenshot(page, width, 143, 'archive-confirmation');
      await confirmation
        .getByRole('button', { name: t('cancelSingle'), exact: true })
        .click();
      await expect(archiveReview).toBeFocused();
      expect(await backend.history(profile)).toHaveLength(0);

      await assign(subject, true);
      await expect(status).not.toContainText(otherSubject);
      expect((await backend.history(profile)).map(({ id }) => id)).toEqual([
        originalId,
      ]);
      await screenshot(page, width, 143, 'assignment-success');

      await button(page, t('undo')).click();
      await expect(undo).toContainText(subject);
      await screenshot(page, width, 143, 'undo-confirmation');
      await undo.getByRole('button', { name: t('back'), exact: true }).click();
      await expect(status).toContainText(subject);
      expect((await backend.history(profile)).map(({ id }) => id)).toEqual([
        originalId,
      ]);
      await button(page, t('undo')).click();
      await undo.getByRole('button', { name: t('undo'), exact: true }).click();
      await expect(
        page.getByText(t('undoDone'), { exact: true }),
      ).toBeVisible();
      await expect(row(subject)).toBeVisible();
      await screenshot(page, width, 143, 'undo-success');
      expect(await backend.history(profile)).toHaveLength(0);
      expect(await originalRows()).toEqual(baseline);

      await assign(subject);
      await assign(otherSubject);
      await button(page, t('assignedHistory')).click();
      await chooseTransferOption(
        history.getByRole('combobox', { name: t('currentProfile') }),
        archive,
      );
      const first = history.getByRole('listitem').filter({ hasText: subject });
      const second = history
        .getByRole('listitem')
        .filter({ hasText: otherSubject });
      const originalTrigger = first.getByRole('button', {
        name: t('openOriginal'),
        exact: true,
      });
      await expect(second).toBeVisible();
      await originalTrigger.click();
      await expect(first).toContainText(text);
      await expect(second).not.toContainText(text);
      await expect(first).not.toContainText(
        'Synthetischer Text der zweiten Nachricht.',
      );
      await expect(first).toContainText(longText);
      await screenshot(page, width, 144, 'original-expanded');
      await first
        .getByRole('button', { name: t('closeOriginal'), exact: true })
        .press('Escape');
      await expect(originalTrigger).toBeFocused();
      await expect(first).not.toContainText(text);
      await expect(history).toBeVisible();
      await screenshot(page, width, 144, 'return-to-original-row');

      denyOriginal = true;
      await originalTrigger.click();
      await expect(first.getByRole('alert')).toContainText(t('detailError'));
      await expect(first).not.toContainText(text);
      await screenshot(page, width, 144, 'original-access-denied');
      await first
        .getByRole('button', { name: t('closeOriginal'), exact: true })
        .click();
      denyOriginal = false;
      await first.getByRole('button', { name: t('undo'), exact: true }).click();
      await expect(undo).toContainText(subject);
      await screenshot(page, width, 144, 'archive-undo');
      await undo.getByRole('button', { name: t('undo'), exact: true }).click();
      await expect(history).toBeVisible();
      await expect(first).toHaveCount(0);
      await expect(second).toBeVisible();
      await screenshot(page, width, 144, 'archive-undo-result');
      expect((await backend.history(profile)).map(({ id }) => id)).toEqual([
        otherId,
      ]);
      await second
        .getByRole('button', { name: t('undo'), exact: true })
        .click();
      await undo.getByRole('button', { name: t('undo'), exact: true }).click();
      await expect(history.getByText(t('emptyHistory'))).toBeVisible();
      expect(await backend.history(profile)).toHaveLength(0);
      expect(await originalRows()).toEqual(baseline);
      expect(unexpected).toEqual([]);
      await page.close();
      console.log(width, 'passed');
    }
  } finally {
    await browser.close();
  }
} finally {
  await app.close();
}
