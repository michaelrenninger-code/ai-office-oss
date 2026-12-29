import { chromium, expect } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { deserialize } from 'node:v8';
import type {
  AssignedMail,
  AssignedMailSource,
  Catalog,
  MailPage,
  Profile,
} from '../../client/c-contract.js';
import { blankProfile } from '../../client/c-transfer.js';
import { assignedMailAttachmentText } from '../../client/locales/assigned-mail-attachments.js';
import { inboxText } from '../../client/locales/c-inbox.js';
import {
  editorSession,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { chooseTransferOption } from './transfer-select.js';

const t = inboxText('de-DE');
const fileText = assignedMailAttachmentText('de-DE');
const out = 'node_modules/.tmp/k160';
const longName = 'LangdateiZurBestellfreigabe'.repeat(6) + '.txt';
const data = 'Nur synthetischer Inhalt.';
const profile: Profile = {
  ...blankProfile,
  id: 'post150-file-profile',
  scope: 'post150-file-scope',
  name: 'Synthetische Ablage',
  draft: false,
  accounts: ['post150-file-account'],
};
const mail: AssignedMail = {
  id: 'post150-mail',
  account: profile.accounts[0],
  revision: 'mail-r1',
  subject: 'Bestellfreigabe mit Unterlagen',
  sender: 'Archivteam',
  address: 'archive@example.test',
  alias: 'Ablage',
  received: '2027-01-05T10:00:00Z',
  ambiguous: false,
  profile: { id: profile.id, name: profile.name },
  body: 'Synthetische Mail mit Unterlagen.\nTelefon: +49 123 456\n\nBestellung 803\nUnterlage zum Abgleich.',
  actions: [
    {
      id: 'mail.signature',
      version: 1,
      status: 'available',
      sourceRevision: 'signature-r1',
    },
  ],
  attachments: [
    { id: 'long', name: longName, size: Buffer.byteLength(data) },
    { id: 'denied', name: 'Berechtigungsgebundene Unterlage.pdf', size: 5409 },
  ],
  omittedAttachments: 1,
};
const catalog: Catalog = {
  accounts: [{ id: mail.account, name: 'Synthetisches Postfach' }],
  scopes: [{ id: profile.scope, name: 'Synthetischer Mandant' }],
  profiles: [profile],
  companies: [],
  contacts: [],
};

await mkdir(out, { recursive: true });
const app = await startEditorTestApp();
try {
  const admin = await editorSession(app);
  const bundle = process.env.POST150_REUSE_BUNDLE;
  const surface: Awaited<ReturnType<typeof buildOffice>> = bundle
    ? deserialize(await readFile(bundle))
    : await buildOffice(app, 'de-DE');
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
      const requests: string[] = [];
      const allowDownload = Promise.withResolvers<void>();
      let attempts = 0;
      let withdrawn = false;
      await page.route(
        origin + surface.base + 'api/workspace/profileDesk',
        async (route) => {
          const input = route.request().postDataJSON();
          const response = (data: unknown) => route.fulfill({ json: { data } });
          const failure = (status: number) =>
            route.fulfill({
              status,
              json: { error: { code: 'SYNTHETIC_ATTACHMENT_ERROR' } },
            });
          const assertSource = (source: AssignedMailSource) =>
            expect(source).toEqual({
              profileId: profile.id,
              account: mail.account,
              id: mail.id,
              revision: mail.revision,
            });
          switch (input.action) {
            case 'catalog':
              return response(catalog);
            case 'list':
              return response({
                rows: [],
                count: 0,
                asOf: mail.received,
                complete: true,
              } satisfies MailPage);
            case 'history':
              return response([mail]);
            case 'assignedMail':
              assertSource(input.source);
              return withdrawn ? failure(403) : response(mail);
            case 'assignedAttachment':
              assertSource(input.source);
              requests.push(input.attachmentId);
              if (input.attachmentId === 'denied') {
                withdrawn = true;
                return failure(403);
              }
              if (attempts++ === 0) {
                await allowDownload.promise;
                return failure(503);
              }
              return response({
                name: longName,
                base64: Buffer.from(data).toString('base64'),
              });
            case 'runMailAction':
              assertSource(input.source);
              return response({
                action: 'mail.signature',
                version: 1,
                status: 'completed',
                findings: [
                  {
                    field: 'phone',
                    value: '+49 123 456',
                    line: 2,
                    quality: 'plausible',
                  },
                ],
              });
            default:
              return route.fallback();
          }
        },
      );
      const proof = async (name: string) => {
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
        await page.screenshot({
          path: `${out}/${name}-${width}.png`,
          animations: 'disabled',
        });
      };
      await page.goto(origin + surface.base + 'noch-zuordnen');
      const historyTrigger = page.getByRole('button', {
        name: t('assignedHistory'),
        exact: true,
      });
      await historyTrigger.click();
      const history = page.getByRole('dialog', {
        name: t('confirmedHistory'),
        exact: true,
      });
      await chooseTransferOption(
        history.getByRole('combobox', { name: t('currentProfile') }),
        profile.name,
      );
      const original = history.getByRole('button', {
        name: t('openOriginal'),
        exact: true,
      });
      await original.click();
      const files = history.getByRole('region', {
        name: fileText('title'),
        exact: true,
      });
      const download = (name: string) =>
        files.getByRole('button', {
          name: fileText('downloadNamed').replace('{file}', name),
          exact: true,
        });
      const more = history.getByRole('button', {
        name: 'Ganze Nachricht lesen',
      });
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await proof('original-summary');
      await more.click();
      await expect(history).toContainText('Unterlage zum Abgleich.');
      await proof('original-complete');
      await history
        .getByRole('button', { name: 'Weniger anzeigen', exact: true })
        .click();
      await expect(more).toBeFocused();
      const group = files.getByRole('button', {
        name: fileText('title'),
        exact: true,
      });
      await expect(group).toHaveAttribute('aria-expanded', 'false');
      await group.click();
      const first = download(longName);
      await expect(first).toBeVisible();
      await expect(files).toContainText(fileText('omittedOne'));
      await first.scrollIntoViewIfNeeded();
      await proof('long-filename-and-omitted');
      expect(requests).toEqual([]);
      const filename = files.getByRole('button', {
        name: /^LangdateiZurBestellfreigabe/u,
      });
      await filename.click();
      await expect(filename).toHaveAttribute('aria-expanded', 'true');
      await proof('expanded-name');
      await filename.click();
      expect(requests).toEqual([]);

      await first.click();
      await expect(files.getByRole('status')).toContainText(
        fileText('loading'),
      );
      await proof('pending');
      allowDownload.resolve();
      await expect(files.getByRole('alert')).toContainText(fileText('failed'));
      await proof('temporary-failure');

      const [saved] = await Promise.all([
        page.waitForEvent('download'),
        first.click(),
      ]);
      expect(saved.suggestedFilename()).toBe(longName);
      const file = await saved.path();
      expect(await readFile(file, 'utf8')).toBe(data);
      expect(requests).toEqual(['long', 'long']);

      const preview = files.getByRole('button', {
        name: fileText('preview') + ' · ' + longName,
      });
      await preview.click();
      await expect(files.getByText(data, { exact: true })).toBeVisible();
      await files.getByText(data, { exact: true }).scrollIntoViewIfNeeded();
      await proof('inline-preview');
      await files
        .getByRole('button', {
          name: fileText('closePreview') + ' · ' + longName,
        })
        .click();
      await expect(files.getByText(data, { exact: true })).toHaveCount(0);
      await expect(preview).toBeFocused();
      await proof('preview-closed');
      await history
        .getByRole('button', { name: t('sign'), exact: true })
        .click();
      const findings = history.getByRole('list', {
        name: t('signHint'),
        exact: true,
      });
      await expect(findings).toContainText('+49 123 456');
      await expect(findings).toContainText(t('line') + ' 2');
      await findings.scrollIntoViewIfNeeded();
      await expect(
        history.getByRole('heading', { name: t('confirmedHistory') }),
      ).toBeInViewport();
      await expect(
        history.getByRole('button', { name: t('back'), exact: true }),
      ).toBeInViewport();
      await proof('signature-findings');

      await download(mail.attachments![1].name).click();
      await expect(history.getByRole('alert')).toContainText(t('detailError'));
      await expect(
        history.getByRole('alert').getByText(t('detailError')),
      ).toBeFocused();
      await expect(history).not.toContainText(longName);
      await proof('access-withdrawn');
      expect(requests).toEqual(['long', 'long', 'long', 'denied']);

      await history
        .getByRole('button', { name: t('closeOriginal'), exact: true })
        .press('Escape');
      await expect(original).toBeFocused();
      await expect(history).toBeVisible();
      await proof('return-to-assignment');
      await history
        .getByRole('button', { name: t('dismissPanel'), exact: true })
        .click();
      await expect(historyTrigger).toBeFocused();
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
