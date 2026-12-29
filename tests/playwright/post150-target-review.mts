import { chromium, expect, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { deserialize, serialize } from 'node:v8';
import type {
  Catalog,
  MailPage,
  MailRow,
  Profile,
  Selection,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import {
  editorSession,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

const t = inboxText('de-DE');
const out =
  process.env.OFFICE_SUBVIEWS === '1'
    ? 'node_modules/.tmp/k160/142'
    : 'node_modules/.tmp/post150/142';
const mandate = 'MandatMitSehrLangerBezeichnung'.repeat(7);
const title = 'SynthetischerBetreff'.repeat(9);
const mail: MailRow = {
  id: 'target-review',
  revision: 'r1',
  subject: title,
  sender: 'Archivteam',
  address: 'archive@example.test',
  received: '2027-01-05T10:00:00Z',
  account: 'mailbox',
  alias: 'Ablage@example.test',
  ambiguous: true,
};
const other: MailRow = {
  ...mail,
  id: 'without-target',
  subject: 'Anfrage ohne erlaubtes Ziel',
  sender: 'Synthetischer Empfang',
  ambiguous: false,
};
const first: Profile = {
  ...blankProfile,
  id: 'shared01-a',
  scope: 'mandate',
  name: 'Fachpost',
  draft: false,
  accounts: [mail.account],
};
const second = { ...first, id: 'shared01-b' };
const locked = {
  ...first,
  id: 'locked',
  name: 'Gesperrtes Ziel',
  accounts: ['unavailable'],
};
const catalog: Catalog = {
  profiles: [first, second, locked],
  scopes: [{ id: 'mandate', name: mandate }],
  accounts: [{ id: mail.account, name: mail.alias }],
  contacts: [],
  companies: [],
};
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

async function screenshot(page: Page, width: number, state: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
  await page.screenshot({
    path: `${out}/${state}-${width}.png`,
    animations: 'disabled',
  });
}

await mkdir(out, { recursive: true });
const app = await startEditorTestApp();
try {
  const admin = await editorSession(app);
  const bundle = process.env.POST150_REUSE_BUNDLE;
  const surface: Awaited<ReturnType<typeof buildOffice>> = bundle
    ? deserialize(await readFile(bundle))
    : await buildOffice(app, 'de-DE');
  const saveBundle = process.env.POST150_SAVE_BUNDLE;
  if (saveBundle) await writeFile(saveBundle, serialize(surface));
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
      const { unexpected } = await mountOffice(page, app, surface, admin);
      const previews: Selection[] = [];
      const confirmations: Selection[] = [];
      const pendingConfirmation = Promise.withResolvers<void>();
      let previewStatus = 200;
      await page.route(
        origin + surface.base + 'api/workspace/profileDesk',
        async (route) => {
          const input = route.request().postDataJSON();
          const response = (data: unknown) => route.fulfill({ json: { data } });
          const fail = (status: number) =>
            route.fulfill({
              status,
              json: { error: { code: 'SYNTHETIC_TARGET_FAILURE' } },
            });
          switch (input.action) {
            case 'catalog':
              return response(catalog);
            case 'list':
              return response({
                rows: [mail, other],
                count: 2,
                complete: true,
                asOf: mail.received,
              } satisfies MailPage);
            case 'detail': {
              const row = input.id === mail.id ? mail : other;
              return response({
                ...row,
                body: 'Synthetisches Original.',
                replyTo: row.address,
                profiles: row.id === mail.id ? catalog.profiles : [locked],
                matches:
                  row.id === mail.id
                    ? [
                        { profileId: first.id, reason: 'address' },
                        { profileId: second.id, reason: 'domain' },
                      ]
                    : [],
              });
            }
            case 'preview':
              previews.push(input.selection);
              if (previewStatus !== 200) return fail(previewStatus);
              return response({
                token: 'target-review-token',
                selection: input.selection,
              });
            case 'confirm':
              confirmations.push(input.selection);
              await pendingConfirmation.promise;
              return fail(409);
            default:
              return route.fallback();
          }
        },
      );
      await page.goto(origin + surface.base + 'noch-zuordnen');
      const queue = page.getByRole('list', { name: t('title') });
      const openMail = queue.getByRole('button', { name: new RegExp(title) });
      const openOther = queue.getByRole('button', {
        name: /Anfrage ohne erlaubtes Ziel/u,
      });
      const side = page.locator('.desk-side');
      const back = side.getByRole('button', { name: t('back'), exact: true });
      const closeContext = async () => {
        if (width < 1000) await back.click();
      };
      const reviewFirst = button(page, /shared01-a prüfen$/u);
      const reviewSecond = button(page, /shared01-b prüfen$/u);
      const dialog = page.getByRole('dialog');
      const cancel = dialog.getByRole('button', {
        name: t('cancelSingle'),
        exact: true,
      });
      const submit = dialog.getByRole('button', {
        name: t('confirmSingle'),
        exact: true,
      });

      await openOther.click();
      await expect(side.getByText(t('noProfiles'))).toBeVisible();
      await expect(side.getByText(locked.name)).toHaveCount(0);
      await screenshot(page, width, 'missing-target');
      await closeContext();
      await openMail.click();
      await expect(side.getByText(t('matchMultiple'))).toBeVisible();
      await expect(side.getByText(locked.name)).toHaveCount(0);
      await expect(reviewFirst).toBeVisible();
      await expect(reviewSecond).toBeVisible();
      await screenshot(page, width, 'ambiguous-target');
      await button(page, t('why')).click();
      await expect(
        side.getByRole('list').filter({ hasText: mail.address }),
      ).toContainText(t('matchAddress'));
      await screenshot(page, width, 'explanation');

      await reviewSecond.click();
      const summary = dialog.getByRole('region', { name: t('reviewMessage') });
      await expect(summary).toContainText(title);
      await expect(summary).toContainText(mail.alias);
      await expect(dialog).toHaveAccessibleName(new RegExp(second.id));
      await expect(summary).toContainText(second.id);
      await expect(dialog.getByText(t('singleEffect'))).toBeInViewport();
      await expect(cancel).toBeFocused();
      expect(previews.at(-1)?.profileId).toBe(second.id);
      await screenshot(page, width, 'confirmation');
      const subjectToggle = summary.getByRole('button', { name: title });
      await subjectToggle.click();
      await expect(subjectToggle).toHaveAttribute('aria-expanded', 'true');
      await screenshot(page, width, 'confirmation-details');
      await subjectToggle.click();
      await expect(subjectToggle).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Escape');
      await expect(reviewSecond).toBeFocused();
      expect(confirmations).toHaveLength(0);
      await screenshot(page, width, 'cancel-return');

      previewStatus = 403;
      await reviewFirst.click();
      await expect(page.getByRole('alert')).toContainText(t('denied'));
      await expect(dialog).toHaveCount(0);
      await screenshot(page, width, 'permission-denied');

      previewStatus = 200;
      await expect(openMail).toBeVisible();
      await openMail.click();
      await reviewFirst.click();
      await expect(submit).toBeEnabled();
      await submit.click();
      await expect(submit).toBeDisabled();
      await expect(cancel).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      await screenshot(page, width, 'confirmation-pending');
      pendingConfirmation.resolve();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('alert')).toContainText(t('conflict'));
      expect(confirmations.map(({ profileId }) => profileId)).toEqual([
        first.id,
      ]);
      await screenshot(page, width, 'revision-conflict');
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
