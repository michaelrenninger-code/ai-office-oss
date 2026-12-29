import { chooseTransferValue } from './transfer-select.js';
import { chromium, expect } from '@playwright/test';
import { mkdtemp, realpath, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Profile } from '../../client/c-contract.js';
import { bindPrivateArchive } from '../../server/providers/crm/mail-transfer-session.js';
import { profileDraft } from '../logic/helpers/coding06-mail-context.js';
import { origin, setup } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const b = await setup();
const root = await mkdtemp(
  join(await realpath(tmpdir()), 'local-mail-browser-'),
);
const dispose = bindPrivateArchive(b.app.database, root);
try {
  const draft = await b.call<Profile>('save', {
    profile: profileDraft(b.accounts[1], 'Privat', true),
  });
  const p = await b.call<Profile>('save', {
    profile: { ...draft, draft: false },
  });
  const surface = await buildOffice(b.app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 320, height: 740 },
    });
    const { unexpected } = await mountOffice(page, b.app, surface, b.actor);
    const calls: string[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/officeMail/privateTransfer'))
        calls.push(req.postDataJSON().action);
    });
    page.setDefaultTimeout(7500);
    try {
      await page.goto(origin + surface.base + 'mail/accounts');
      const open = page.getByRole('button', {
        name: 'Lokales Privatarchiv',
        exact: true,
      });
      await open.focus();
      await page.keyboard.press('Enter');
      const panel = page.getByRole('dialog', { name: 'Lokales Privatarchiv' });
      await expect(panel).toBeVisible();
      expect(calls).toEqual([]);
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      await button('Quellen auswählen').click();
      const pickers = panel.getByRole('combobox');
      await chooseTransferValue(pickers.nth(0), p.id);
      await chooseTransferValue(pickers.nth(1), b.accounts[1]);
      await panel.getByLabel('Ordnerbezeichnung').fill('Post');
      await panel.getByLabel('UTC-Jahr').fill('2025');
      await chooseTransferValue(pickers.nth(2), 'inbound');
      const raw = Buffer.from(
        [
          'From: sender@example.test',
          'To: browser-1@example.test',
          'Date: 21 Feb 2025 09:00:00 +0100',
          'Subject: Rechnung',
          'Message-ID: <receipt@example.test>',
          '',
          'Hallo',
        ].join('\r\n'),
      );
      await panel.locator('input[type=file]').setInputFiles(
        ['1.eml', '2.eml'].map((name) => ({
          name,
          mimeType: 'message/rfc822',
          buffer: raw,
        })),
      );
      const prepare = button('Vorschau B vorbereiten');
      await expect(prepare).toBeDisabled();
      await panel.getByRole('checkbox').click();
      await prepare.click();
      const approve = button('B bestätigen und Trockenlauf prüfen');
      await expect(approve).toBeEnabled();
      expect(await readdir(root)).toEqual([]);
      await approve.click();
      const activate = button('C bestätigen und lokal aktivieren');
      await expect(activate).toBeVisible();
      await expect(activate).toBeDisabled();
      await expect(panel).toContainText(
        'Wiederherstellung im isolierten Trockenlauf geprüft',
      );
      expect(
        await panel.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
      ).toBe(true);
      await panel.getByRole('checkbox').click();
      await activate.click();
      await expect(panel).toContainText('Lokales Privatarchiv aktiviert');
      expect(calls).toEqual(['sources', 'preview', 'approveB', 'approveC']);
      await page.keyboard.press('Escape');
      await expect(open).toBeFocused();
      expect(unexpected).toEqual([]);
      console.info(
        'PASS V07 private B and C with two identical payloads, recovery and 320px',
      );
    } catch (error) {
      console.error(
        (await page.locator('body').innerText()).slice(-1100),
        calls,
        unexpected.slice(0, 4),
      );
      throw error;
    }
  } finally {
    await browser.close();
  }
} finally {
  dispose();
  await b.close();
  await rm(root, { recursive: true, force: true });
}
