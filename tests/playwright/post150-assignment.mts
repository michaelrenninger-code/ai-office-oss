import { chromium, expect, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { deserialize, serialize } from 'node:v8';
import type {
  Catalog,
  MailPage,
  MailRow,
  Profile,
} from '../../client/c-contract.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import {
  editorSession,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { chooseTransferOption, openTransferSelect } from './transfer-select.js';

const t = inboxText('de-DE');
const out = 'node_modules/.tmp/post150/141';
const asOf = '2026-12-26T14:15:00Z';
const profile: Profile = {
  id: 'post150-sourcing',
  name: 'Einkauf und Lieferanten',
  scope: 'post150',
  revision: 1,
  icon: 'sales',
  color: 'copper',
  accounts: ['team'],
  companies: [],
  contacts: [],
  domains: [],
  excluded: [],
  draft: false,
  labels: [],
};
const catalog: Catalog = {
  profiles: [profile, { ...profile, id: 'post150-sales', name: 'Vertrieb' }],
  accounts: [
    { id: 'team', name: 'Team Einkauf' },
    { id: 'sales', name: 'Team Vertrieb' },
  ],
  scopes: [{ id: 'post150', name: 'Synthetischer Mandant' }],
  companies: [],
  contacts: [],
};
const message: MailRow = {
  id: 'post150-1',
  revision: 'mail-r1',
  sender: 'Lea Muster',
  address: 'lea@synthetic.example',
  subject: 'Stoffmuster im Dezember',
  received: '2026-12-26T14:00:00Z',
  account: 'team',
  alias: 'team@synthetic.example',
  ambiguous: false,
};
const other: MailRow = {
  ...message,
  id: 'post150-2',
  sender: 'Musterkontakt mit einem besonders langen Doppelnamen',
  subject: 'Bedingungen für zwei mögliche Lieferanten',
  account: 'sales',
  ambiguous: true,
};
const deferred: MailRow = {
  ...message,
  id: 'post150-3',
  subject: 'Preisliste zur Wiedervorlage',
  later: '2027-01-05T07:00:00Z',
};
const assigned: MailRow = {
  ...message,
  id: 'post150-4',
  subject: 'Bereits abgelegte Bestellung',
};
const rows = [message, other, deferred, assigned];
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
  const reuseBundle = process.env.POST150_REUSE_BUNDLE;
  const surface: Awaited<ReturnType<typeof buildOffice>> = reuseBundle
    ? deserialize(await readFile(reuseBundle))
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
      let rejectLater = false;
      let denyDetail = false;
      await page.route(
        origin + surface.base + 'api/workspace/profileDesk',
        async (route) => {
          const input = route.request().postDataJSON();
          switch (input.action) {
            case 'catalog':
              return route.fulfill({ json: { data: catalog } });
            case 'list': {
              if (input.filter === 'later' && rejectLater)
                return route.fulfill({
                  status: 500,
                  json: { error: { code: 'SYNTHETIC_LIST_FAILURE' } },
                });
              const candidates =
                input.filter === 'later'
                  ? [deferred]
                  : input.filter === 'ambiguous'
                    ? [other]
                    : [message, other];
              const found = candidates.filter(
                (row) =>
                  (!input.account || row.account === input.account) &&
                  (!input.search ||
                    row.subject
                      .toLowerCase()
                      .includes(input.search.toLowerCase())),
              );
              const data: MailPage = {
                rows: found,
                count: 2,
                complete: true,
                asOf,
                balance: { visible: 4, assigned: 1, open: 2, later: 1 },
              };
              return route.fulfill({ json: { data } });
            }
            case 'detail': {
              const row = rows.find(({ id }) => id === input.id);
              if (!row || denyDetail)
                return route.fulfill({
                  status: 403,
                  json: { error: { code: 'SYNTHETIC_ACCESS_WITHDRAWN' } },
                });
              return route.fulfill({
                json: {
                  data: {
                    ...row,
                    body: 'Guten Tag,\n\nbitte prüfen Sie die beiliegende Übersicht der Stoffmuster.\n\nViele Grüße\nLea Muster',
                    replyTo: row.address,
                    profiles: catalog.profiles,
                    matches: [{ profileId: profile.id, reason: 'domain' }],
                  },
                },
              });
            }
            case 'history':
              return route.fulfill({ json: { data: [assigned] } });
            default:
              return route.fallback();
          }
        },
      );
      await page.goto(origin + surface.base + 'noch-zuordnen');
      const queue = page.getByRole('list', { name: t('title') });
      const filters = page.getByRole('group', { name: t('queueState') });
      const search = page.getByRole('textbox', { name: t('search') });
      const history = button(page, t('assignedHistory'));
      const account = page.getByRole('combobox', { name: t('account') });
      const dialog = page.getByRole('dialog');
      const closeDialog = dialog.getByRole('button', {
        name: t('dismissPanel'),
        exact: true,
      });
      const firstRow = queue.getByRole('button', {
        name: /Stoffmuster im Dezember/u,
      });
      await expect(queue.getByRole('listitem')).toHaveCount(2);
      await screenshot(page, width, 'open');
      const touchWidth = await queue
        .locator('.desk-grip')
        .first()
        .evaluate((element) => element.getBoundingClientRect().width);
      expect(touchWidth).toBeGreaterThanOrEqual(44);

      const accounts = await openTransferSelect(account);
      await expect(
        accounts.getByRole('option', { name: 'Team Vertrieb' }),
      ).toBeVisible();
      await screenshot(page, width, 'account-options');
      await accounts.getByRole('option', { name: 'Team Einkauf' }).click();
      await expect(queue.getByRole('listitem')).toHaveCount(1);
      await screenshot(page, width, 'account-selected');
      await button(page, t('reset')).click();

      await filters
        .getByRole('button', { name: t('ambiguous'), exact: true })
        .click();
      await expect(queue.getByRole('listitem')).toHaveCount(1);
      await expect(queue).toContainText(other.subject);
      await screenshot(page, width, 'ambiguous');

      rejectLater = true;
      await filters.getByRole('button', { name: /^Später/u }).click();
      await expect(page.getByRole('alert')).toContainText(t('listError'));
      await screenshot(page, width, 'queue-error');
      rejectLater = false;
      await button(page, t('retry')).click();
      await expect(queue).toContainText(deferred.subject);
      const schedule = queue.getByText(/^Wieder öffnen am/u);
      await expect(schedule).toBeVisible();
      expect(
        await schedule.evaluate((element) => element.scrollWidth),
      ).toBeLessThanOrEqual(
        await schedule.evaluate((element) => element.clientWidth),
      );
      await screenshot(page, width, 'deferred');
      await button(page, t('reset')).click();

      await search.fill('Stoffmuster');
      await expect(queue.getByRole('listitem')).toHaveCount(1);
      await expect(queue).toContainText(message.subject);
      await screenshot(page, width, 'search-result');
      await search.fill('ohne Treffer');
      await expect(page.getByRole('status')).toContainText(t('emptyQuery'));
      await screenshot(page, width, 'search-empty');
      await button(page, t('reset')).click();
      await expect(search).toBeFocused();
      await expect(queue.getByRole('listitem')).toHaveCount(2);

      await firstRow.click();
      await expect(page.locator('.desk-side')).toContainText(message.address);
      await screenshot(page, width, 'context');
      await page
        .locator('.desk-side')
        .getByRole('button', { name: t('toMessage'), exact: true })
        .click();
      await expect(dialog).toContainText('Guten Tag');
      await screenshot(page, width, 'original');
      await expect(
        dialog.getByRole('heading', { name: message.subject }),
      ).toBeVisible();
      await closeDialog.click();
      await expect(dialog).toHaveCount(0);
      if (width < 1000)
        await page
          .locator('.desk-side')
          .getByRole('button', { name: t('back'), exact: true })
          .click();

      denyDetail = true;
      await queue
        .getByRole('listitem')
        .last()
        .getByRole('button', { name: t('read'), exact: true })
        .click();
      await expect(dialog.getByRole('alert')).toContainText(t('denied'));
      await expect(dialog).not.toContainText('Guten Tag');
      await screenshot(page, width, 'original-unavailable');
      await closeDialog.click();

      await history.click();
      await expect(
        dialog.getByRole('heading', { name: t('confirmedHistory') }),
      ).toBeVisible();
      await screenshot(page, width, 'history-choose');
      await chooseTransferOption(
        dialog.getByRole('combobox', { name: t('currentProfile') }),
        profile.name,
      );
      await expect(dialog).toContainText(assigned.subject);
      await screenshot(page, width, 'history');
      await closeDialog.click();
      await expect(history).toBeFocused();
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
