import { transferOptions } from './transfer-select.js';
import { rehearseContactRecovery } from '../logic/helpers/coding06-recovery.js';
import { chromium, expect } from '@playwright/test';
import type { Profile } from '../../client/c-contract.js';
import { setup, origin, mandate } from './c-access-backend.mts';
import { buildOffice, mountOffice } from './office-shell-transport.js';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
try {
  const { app, actor, accounts } = backend;
  const surface = await buildOffice(app, 'de-DE');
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
      accounts,
      companies: [],
      contacts: [],
      domains: [],
      excluded: [],
      labels: [],
    },
  });
  const active = await backend.call<Profile>('save', {
    profile: { ...draft, draft: false },
  });
  const second = await backend.call<Profile>('save', {
    profile: {
      id: '',
      revision: 0,
      scope: mandate,
      name: 'DEMOMETAL',
      icon: 'private',
      color: 'sand',
      draft: true,
      accounts,
      companies: [],
      contacts: [],
      domains: [],
      excluded: [],
      labels: [],
    },
  });
  await backend.call<Profile>('save', { profile: { ...second, draft: false } });
  const personal = async () =>
    (await backend.catalog()).profiles.find((p) => p.id === active.id)!;
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      hasTouch: true,
      viewport: { width: 375, height: 800 },
    });
    const { unexpected } = await mountOffice(page, app, surface, actor, [
      'save',
      'previewContacts',
      'confirmContacts',
    ]);
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    const click = async (name: string) => button(name).click({ timeout: 4500 });
    const pick = async (name: string, label: string) => {
      const trigger = page.getByRole('combobox', { name, exact: true });
      await trigger.tap();
      const options = await transferOptions(trigger);
      const option = options.getByRole('option', { name: label, exact: true });
      expect(
        await trigger.evaluate((element) => element.offsetHeight),
      ).toBeGreaterThanOrEqual(44);
      expect(
        await option.evaluate((element) => element.offsetHeight),
      ).toBeGreaterThanOrEqual(44);
      if (
        name === 'Spalte für E-Mail' &&
        process.env.C_PROFILE_SELECTION_CAPTURE
      ) {
        await expect(option).toBeInViewport();
        await page.screenshot({
          path: process.env.C_PROFILE_SELECTION_CAPTURE,
          animations: 'disabled',
        });
      }
      await option.tap();
    };
    const ask = async (label: string, text: string) => {
      const field = page.getByLabel(label, { exact: true });
      await field.fill(text);
      await field.press('Enter');
    };
    try {
      await page.goto(origin + surface.base);
      await page.locator('[data-office-switch]:visible').first().click();
      await page.locator('[data-profile-choice="' + active.id + '"]').click();
      await click('Neue Kontakte');
      await ask('Was möchtest du für deine Kontakte tun?', 'Neue Kontakte.');
      await expect(
        page.getByText(
          'Willst du Personen hinzufügen oder eine Kontaktart anlegen?',
        ),
      ).toBeVisible();
      await ask(
        'Was möchtest du für deine Kontakte tun?',
        'Kontaktart anlegen. Für Nachbarn.',
      );
      await expect(page.getByText('Neue Kontaktart ›Nachbarn‹')).toBeVisible();
      await ask('Vorschlag ändern', 'Lieber Nachbarschaft.');
      await click('In Entwurf übernehmen');
      expect((await personal()).labels).toEqual([]);
      const choose = async (id: string) => {
        await page.locator('[data-office-switch]:visible').first().click();
        await page.locator('[data-profile-choice="' + id + '"]').click();
      };
      await choose(second.id);
      await click('Hier bleiben');
      await expect(button('Entwurf speichern')).toBeVisible();
      expect((await personal()).labels).toEqual([]);
      await choose(second.id);
      await click('Entwurf bei Privat sichern und wechseln');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        'DEMOMETAL',
      );
      await choose(active.id);
      await click('Neue Kontakte');
      await expect(
        button('Kontaktart aktivieren · Nachbarschaft'),
      ).toBeVisible();
      await page.reload();
      await expect(
        button('Kontaktart aktivieren · Nachbarschaft'),
      ).toBeVisible();
      const saved = await personal();
      expect(saved.labels).toMatchObject([
        { name: 'Nachbarschaft', active: false },
      ]);
      expect(saved.draft).toBe(false);
      await click('Kontaktart aktivieren · Nachbarschaft');
      await expect(button('Kontaktart aktivieren · Nachbarschaft')).toHaveCount(
        0,
      );
      await expect
        .poll(async () => (await personal()).labels[0].active)
        .toBe(true);
      await ask(
        'Was möchtest du für deine Kontakte tun?',
        'Kontaktart Nachbarschaft anlegen',
      );
      await click('Vorhandene Art nutzen');
      await page.getByLabel('Name', { exact: true }).fill('Musterperson');
      await page
        .getByLabel('E-Mail-Adresse', { exact: true })
        .fill('person@example.test');
      await click('Kontakt prüfen');
      await click('Neue Personen speichern · 1');
      await expect(
        page.getByText('Musterperson · person@example.test', { exact: true }),
      ).toBeVisible();
      await page.setViewportSize({ width: 320, height: 740 });
      await using provision = await rehearseContactRecovery(
        app.database,
        actor.user.id,
        active.id,
        (await personal()).revision,
      );
      provision();
      // A collision survives the keyboard return to the same draft, but no
      // stored row or file metadata is changed by a review.
      await click('Personen hinzufügen');
      await click('Listenprüfung');
      await page.locator('input[type=file]').setInputFiles({
        name: 'Synthetische-Kollision.tsv',
        mimeType: 'text/tab-separated-values',
        buffer: Buffer.from(
          '\uFEFFKey\tName\tEmail\r\n1\tNeu\tneu@example.test\r\n2\tＭｕｓｔｅｒｐｅｒｓｏｎ\tweitere@example.test',
          'utf16le',
        ),
      });
      await click('Datei lesen');
      await pick('Spalte für Name', '2 · Name');
      await pick('Spalte für E-Mail', '3 · Email');
      await pick('Spalte für Quellkennung', '1 · Key');
      await pick('Kontaktart auswählen', saved.labels[0].name);
      await page.getByRole('checkbox', { name: /Diese Kontaktart/ }).click();
      await click('Liste prüfen');
      await expect(page.getByText('Unklar', { exact: false })).toBeVisible();
      const correction = button('Eingaben korrigieren').or(
        button('Entwurf behalten'),
      );
      await correction.focus();
      await page.keyboard.press('Enter');
      const issue = page.getByText(
        'Diese Zeile war bei der letzten Prüfung nicht eindeutig.',
        { exact: true },
      );
      await expect(issue).toBeVisible();
      await expect(button('Zeile 3 korrigieren')).toBeFocused();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.locator('input[type=file]').setInputFiles({
        name: 'Synthetische-Kollision.tsv',
        mimeType: 'text/tab-separated-values',
        buffer: Buffer.from(
          '\uFEFFKey\tName\tEmail\r\n1\tNeu\tneu@example.test\r\n2\tＭｕｓｔｅｒｐｅｒｓｏｎ\tweitere@example.test',
          'utf16le',
        ),
      });
      await click('Datei lesen');
      await pick('Spalte für Name', '2 · Name');
      await pick('Spalte für E-Mail', '3 · Email');
      await pick('Spalte für Quellkennung', '1 · Key');
      await pick('Kontaktart auswählen', saved.labels[0].name);
      await page.getByRole('checkbox', { name: /Diese Kontaktart/ }).click();
      await expect(issue).toHaveCount(0);
      await click('Zur Zielauswahl');
      expect((await backend.catalog()).contacts).toHaveLength(1);
      provision(1);
      for (const repeat of [false, true]) {
        await click('Personen hinzufügen');
        await click('Listenprüfung');
        await page.locator('input[type=file]').setInputFiles({
          name: 'Freunde.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(
            'Key,Name,Email\nA,Beispiel A,a@example.test\nB,Beispiel B,' +
              (repeat ? 'b@example.test' : 'fehler') +
              '\n',
          ),
        });
        await click('Datei lesen');
        await pick('Spalte für Name', '2 · Name');
        await pick('Spalte für E-Mail', '3 · Email');
        await pick('Spalte für Quellkennung', '1 · Key');
        await pick('Kontaktart auswählen', saved.labels[0].name);
        await page.getByRole('checkbox', { name: /Diese Kontaktart/ }).click();
        if (!repeat) {
          await expect(button('Liste prüfen')).toBeDisabled();
          await click('Gültige Zeilen einzeln auswählen');
          const partial = page.getByRole('dialog');
          await expect(partial.getByRole('checkbox')).toHaveCount(1);
          await partial
            .getByRole('checkbox', { name: /a@example.test/u })
            .check();
          await partial
            .getByRole('button', { name: 'Ausgewählte Zeilen prüfen' })
            .press('Enter');
          await expect(
            page.getByText(
              'Der verfügbare Spielraum reicht für diese Auswahl nicht aus.',
            ),
          ).toBeVisible();
          await click('Entwurf behalten');
          await expect(button('Zeile 3 korrigieren')).toBeVisible();
          const editRow = button('Zeile 3 korrigieren');
          await editRow.focus();
          await page.keyboard.press('Enter');
          const email = page.getByLabel('E-Mail', { exact: true });
          await expect(email).toBeFocused();
          await email.fill('b@example.test');
          await page.keyboard.press('Escape');
          await expect(editRow).toBeFocused();
        }
        await click('Liste prüfen');
        if (repeat) {
          await expect(
            page.locator('li').filter({ hasText: 'Identisch' }),
          ).toHaveCount(2);
          await expect(button('Neue Personen speichern · 2')).toHaveCount(0);
        } else {
          await expect(
            page.getByText(
              'Der verfügbare Spielraum reicht für diese Auswahl nicht aus.',
            ),
          ).toBeVisible();
          await expect(button('Neue Personen speichern · 2')).toHaveCount(0);
          expect((await backend.catalog()).contacts).toHaveLength(1);
          provision();
          await click('Erneut prüfen');
          await expect(
            page.getByText('Die Speicherprüfung ist bestanden.'),
          ).toBeVisible();
          await click('Neue Personen speichern · 2');
          await expect(
            page.getByText('Gespeicherte Personen · 3'),
          ).toBeVisible();
          await page.reload();
          await expect(
            page.getByText('Gespeicherte Personen · 3'),
          ).toBeVisible();
        }
      }
      await choose(second.id);
      await expect(
        button('Entwurf bei Privat sichern und wechseln'),
      ).toHaveCount(0);
      await click('Verwerfen und wechseln');
      await expect(page.getByRole('heading', { level: 1 })).toContainText(
        'DEMOMETAL',
      );
      const result = await backend.catalog();
      expect(result.contacts).toHaveLength(3);
      expect(result.companies).toEqual([]);
      expect((await personal()).contacts).toHaveLength(3);
      expect((await personal()).labels).toHaveLength(1);
      expect(unexpected).toEqual([]);
      console.log(
        'PASS E03 M08 correction, inactive save, activation, single, CSV repeat',
      );
    } catch (e) {
      console.error(
        (await page.locator('body').innerText()).slice(-900),
        unexpected.slice(0, 4),
      );
      throw e;
    }
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
