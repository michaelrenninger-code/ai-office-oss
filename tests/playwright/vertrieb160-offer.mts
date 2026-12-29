import { mkdir } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import {
  buildEditorFixture,
  installEditorFixture,
  data,
  editorSession,
  flows,
  mutate,
  origin,
  preferences,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import {
  outputDefaults,
  sourceDefaults,
} from '../../server/providers/crm/office-flow-defaults.js';
import type { Version } from '../../client/pages/settings/office-draft.js';
import { chooseTransferOption } from './transfer-select.js';
const output = 'node_modules/.tmp/vertrieb160';
await mkdir(output, { recursive: true });
const assets = await buildEditorFixture();
const app = await startEditorTestApp();
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  const session = await editorSession(app);
  for (const width of [320, 390, 1440]) {
    const profileName = 'Synthetische Angebotserinnerung ' + width;
    const { profileId } = await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: profileName,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    await data(
      await mutate(
        session,
        preferences + '/office.r14.' + profileId + '.5.0',
        {
          value: {
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': 'Preis, Mailtext, Tabelle lesen, Aufgabe',
          },
          expectedUserId: session.user.id,
        },
        'PUT',
      ),
    );
    const name = 'Angebote ohne Antwort persönlich nachverfolgen';
    const definition = {
      name,
      profileId,
      profileName,
      instructions: 'Angebote ohne Antwort prüfen.',
      kind: 'automation',
      start: 'event',
      event: 'Antwort fehlt',
      goals: ['O5'],
      mapping: [],
      outputSettings: {
        ...outputDefaults,
        owner: 'Ich',
        task: 'Angebot prüfen',
      },
      sourceSettings: { ...sourceDefaults, parts: ['Mailtext'], wait: 21 },
    };
    await data<Version>(
      await mutate(session, flows, {
        flowId: crypto.randomUUID(),
        expectedRevision: 0,
        definition,
      }),
    );
    const page = await browser.newPage({
      viewport: { width, height: width < 500 ? 810 : 900 },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(7500);
    const unexpected = await installEditorFixture(page, app, assets, session);
    const capture = async (state: string) => {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await page.screenshot({
        path: output + '/offer-' + state + '-' + width + '.png',
        animations: 'disabled',
      });
      expect(
        await page.locator('html').evaluate((e) => e.scrollWidth),
      ).toBeLessThanOrEqual(width);
    };
    const row = page
      .locator('.record8')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
    const edit = () =>
      row.getByRole('button', { name: 'Bearbeiten', exact: true }).click();
    const amount = page.getByRole('textbox', { name: 'Mindestbetrag in EUR' });
    const apply = page.getByRole('button', {
      name: 'Mindestbetrag übernehmen',
    });
    const save = page.getByRole('button', {
      name: 'Entwurf speichern',
      exact: true,
    });
    try {
      await page.goto(origin + '/settings?area=0&profile=' + profileId);
      await page
        .locator('.launch')
        .first()
        .getByRole('button', { name: 'Bestehende', exact: true })
        .click();
      await edit();
      const filter = page.getByRole('combobox', { name: 'Angebotsfilter' });
      await filter.scrollIntoViewIfNeeded();
      await capture('off');
      await chooseTransferOption(filter, 'Ein');
      await amount.fill('-100');
      await expect(apply).toBeDisabled();
      await expect(save).toBeDisabled();
      await apply.scrollIntoViewIfNeeded();
      await capture('invalid');
      await amount.fill('950,01');
      await expect(save).toBeDisabled();
      await capture('pending');
      await apply.click();
      await expect(save).toBeEnabled();
      await capture('applied');
      await save.click();
      await expect(row).toContainText('V2');
      await capture('saved');
      await edit();
      await expect(amount).toHaveValue('950,01');
      await amount.scrollIntoViewIfNeeded();
      await capture('reopened');
      await amount.fill('980,00');
      await apply.click();
      const saved = (await data<Version[]>(await session.fetch(flows))).find(
        (v) => v.definition.profileId === profileId && v.revision === 2,
      )!;
      const second = await editorSession(app);
      const concurrent = await data<Version>(
        await mutate(second, flows, {
          flowId: saved.flowId,
          expectedRevision: saved.revision,
          definition: {
            ...saved.definition,
            sourceSettings: {
              ...saved.definition.sourceSettings,
              offerMinimumCents: 105000,
            },
          },
        }),
      );
      expect(concurrent.revision).toBe(3);
      const conflict = page.waitForResponse(
        (r) => r.url().endsWith(flows) && r.request().method() === 'POST',
      );
      await save.click();
      expect((await conflict).status()).toBe(409);
      const latest = page.getByRole('button', {
        name: 'Neuere Fassung öffnen · V3',
        exact: true,
      });
      await expect(latest).toBeVisible();
      await expect(amount).toHaveValue('980,00');
      await expect(save).toBeDisabled();
      await amount.scrollIntoViewIfNeeded();
      await capture('conflict');
      await latest.click();
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText('Deine Änderungen sind noch da.');
      await capture('conflict-choice');
      await dialog.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(amount).toHaveValue('980,00');
      await latest.click();
      await dialog.getByRole('button', { name: 'Verwerfen' }).click();
      await expect(amount).toHaveValue('1050,00');
      await amount.scrollIntoViewIfNeeded();
      await capture('conflict-reloaded');
      await amount.fill('1080,00');
      await apply.click();
      await save.click();
      await expect(row).toContainText('V4');
      const history = (await data<Version[]>(await session.fetch(flows)))
        .filter((v) => v.flowId === saved.flowId)
        .sort((a, b) => a.revision - b.revision);
      expect(
        history.map((v) => v.definition.sourceSettings?.offerMinimumCents),
      ).toEqual([undefined, 95001, 105000, 108000]);
      await capture('corrected');
      expect(unexpected).toEqual([]);
      console.log('passed', width);
    } catch (e) {
      console.error(
        (await page.locator('body').innerText()).slice(-900),
        unexpected,
      );
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await app.close();
}
