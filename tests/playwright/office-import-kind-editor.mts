// pnpm exec tsx tests/playwright/office-import-kind-editor.mts
// Append --mobile to run just the two narrow viewports serially.
import { chooseTransferOption, transferOptions } from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { chromium, expect as check } from '@playwright/test';
import { blankProfile } from '../../client/c-transfer.js';
import type { Profile } from '../../client/c-contract.js';
import { buildEditorFixture } from './office-case-editor-assets.js';
import {
  mutate,
  data,
  editorSession,
  startEditorTestApp,
  installEditorFixture,
  origin,
} from './office-editor-lifecycle-api.js';
const assets = await buildEditorFixture();
const expect = check.configure({ timeout: 20000 });
const mobile = process.argv.includes('--mobile');
const browser = await chromium.launch();
const page = await browser.newPage({
  hasTouch: mobile,
  reducedMotion: 'reduce',
  timezoneId: 'UTC',
});
const app = await startEditorTestApp();
const button = (name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' });
page.setDefaultTimeout(20000);
const originalFetch = globalThis.fetch;
let networkAttempts = 0;
globalThis.fetch = async () => {
  networkAttempts++;
  throw Error('offline');
};
try {
  const session = await editorSession(app);
  const q = app.database.query();
  const scope = 'a'.repeat(64),
    ownerId = session.user.id;
  await q
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'import-test',
      label: 'Verein',
      ownerId,
      programIndustries: '[]',
    })
    .execute();
  const now = new Date();
  const audit = {
    ownerId,
    createdById: ownerId,
    createdAt: now,
    updatedAt: now,
  };
  const companyId = randomUUID();
  await q
    .insertInto('crmCompanies')
    .values({
      ...audit,
      id: companyId,
      name: 'Testatelier',
      status: 'active',
      source: 'other',
    })
    .execute();
  await q
    .insertInto('officeAcqMembers')
    .values({
      id: scope,
      mandateId: scope,
      companyId,
      externalId: 'atelier',
      industry: 'printing',
    })
    .execute();
  const email = 'team@example.test';
  async function contact(name: string, address = email) {
    const contactId = randomUUID();
    await q
      .insertInto('crmContacts')
      .values({
        ...audit,
        id: contactId,
        name,
        companyId,
        email: address,
        employed: true,
      })
      .execute();
    await q
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId: scope,
        companyId,
        contactId,
        externalId: name,
      })
      .execute();
    return contactId;
  }
  const first = await contact('Anna Testperson Eins'),
    second = await contact('Berta Testperson Zwei');
  await contact('Testperson Ausgenommen', 'gesperrt@example.test');
  const endpoint = '/workspace/profileDesk';
  const seed = async (name: string) =>
    data<Profile>(
      await mutate(session, endpoint, {
        action: 'save',
        profile: {
          ...blankProfile,
          name,
          scope,
          excluded: ['gesperrt@example.test'],
        },
      }),
    );

  async function stored(id: string) {
    const row = await q
      .selectFrom('officeProfileBindings')
      .select(['revision', 'config'])
      .where('id', '=', id)
      .where('ownerId', '=', ownerId)
      .executeTakeFirstOrThrow();
    return { revision: row.revision, profile: JSON.parse(String(row.config)) };
  }
  for (const width of mobile ? [320, 390] : [1280]) {
    await page.setViewportSize({
      width,
      height: width === 320 ? 640 : width === 390 ? 844 : 720,
    });
    const a = await seed('Atelier ' + width),
      b = await seed('Büro ' + width);
    const atelier = new RegExp(a.name + '.*Bearbeiten'),
      office = new RegExp(b.name + '.*Bearbeiten');
    const before = await stored(a.id),
      other = await stored(b.id);
    const unexpected = await installEditorFixture(page, app, assets, session);
    const saves: Profile[] = [];
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (req.method() === 'GET') return route.fallback();
      const input = req.postDataJSON();
      if (
        url.origin !== origin ||
        url.pathname !== app.publicBasePath + '/api' + endpoint ||
        req.method() !== 'POST' ||
        !(
          input.action === 'catalog' ||
          (input.action === 'transferPlanLoad' &&
            [a.id, b.id].includes(input.profileId)) ||
          (input.action === 'save' &&
            input.profile.draft === true &&
            input.profile.id === a.id)
        )
      ) {
        unexpected.push(url.pathname + ' ' + input.action);
        return route.abort();
      }
      if (input.action === 'catalog') return route.fallback();
      const headers = new Headers(await req.allHeaders());
      headers.set('Cookie', session.cookie);
      const response = await app.fetch(
        new Request(url, { method: 'POST', headers, body: req.postData() }),
      );
      const body = await response.text();
      if (!response.ok) unexpected.push(body);
      else if (input.action === 'save') saves.push(JSON.parse(body).data);
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body,
      });
    });
    const open = async (name: RegExp) => {
      if (mobile) await button(name).tap();
      else await button(name).click();
      const relevance = page
        .locator('.profile-station')
        .getByRole('button', { name: 'Relevanz', exact: true });
      if (mobile) await relevance.tap();
      else await relevance.click();
    };
    const file = page.getByLabel('CSV-, TSV- oder XLSX-Datei');
    const chosen = page.getByRole('checkbox', { name: /Testperson Zwei/ });
    const original = page.getByRole('checkbox', { name: /Testperson Eins/ });
    const kind = page.getByLabel('Was soll diese Liste im Profil ergänzen?');
    const person = page.getByLabel(
      'Zu welchem Kontakt und welcher Firma gehört diese Adresse? · Zeile 2',
    );
    const row = page.getByRole('checkbox', { name: 'Zeile auswählen 2' });
    await page.goto(origin + '/settings');
    await open(atelier);
    async function review() {
      await file.setInputFiles({
        name: 'Liste.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'companyId,email\n' +
            companyId +
            ',' +
            email +
            '\n' +
            companyId +
            ',gesperrt@example.test',
        ),
      });
      await button('Datei prüfen').click();
      await expect(kind).toContainText('Verknüpfungen für die Vorschau wählen');
    }
    await review();
    await chooseTransferOption(kind, 'Nur Kontakte');
    await expect(
      page.getByText('Das Profil schließt diese Adresse oder Domain aus.'),
    ).toBeVisible();
    const apply = button('Ausgewählte Zeilen in Entwurf übernehmen (1)');
    const focus = async (control: typeof row) => {
      await expect(control).toBeFocused();
      await expect(control).toBeInViewport();
      const bounds = await control.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(-1);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    };
    if (mobile) {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await person.focus();
      await person.press('Enter');
      const firstOptions = await transferOptions(person);
      await page.keyboard.press('Home');
      await expect(
        firstOptions.getByRole('option', { name: 'Offen lassen', exact: true }),
      ).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(
        firstOptions.getByRole('option', { name: /Testperson Eins/u }),
      ).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(person).toContainText(first);
      await expect(
        page.locator('[data-slot="select-content"]:visible'),
      ).toHaveCount(0);
      await focus(person);
      const toggle = async () => {
        await page.keyboard.press('Shift+Tab');
        await focus(row);
        await page.keyboard.press('Space');
        await expect(row).toBeChecked();
        await page.keyboard.press('Tab');
        await focus(person);
      };
      await toggle();
      await person.press('Enter');
      const secondOptions = await transferOptions(person);
      await expect(
        secondOptions.getByRole('option', { selected: true }),
      ).toBeFocused();
      await page.keyboard.press('End');
      await expect(
        secondOptions.getByRole('option', { name: /Testperson Zwei/u }),
      )
        .toBeFocused()
        .catch(async (error: unknown) => {
          console.error(
            'Import selection focus after End',
            await secondOptions.evaluate((list) => ({
              focused: document.activeElement?.textContent,
              available: Array.from(
                list.querySelectorAll(
                  '[role=option]:not([aria-disabled=true])',
                ),
                (option) => option.textContent,
              ),
            })),
          );
          throw error;
        });
      await page.keyboard.press('Enter');
      await expect(person).toContainText(second);
      await focus(person);
      await expect(row).not.toBeChecked();
      await toggle();
      await page.keyboard.press('Tab');
      await focus(button('Zeile ausschließen 2'));
      await page.keyboard.press('Tab');
      await focus(apply);
      await page.keyboard.press('Enter');
      await expect(chosen).toBeChecked();
      await page.keyboard.press('Tab');
      await focus(
        page.getByRole('textbox', {
          name: 'Adressen und Domains',
          exact: true,
        }),
      );
    } else {
      await chooseTransferOption(person, /Testperson Eins/u);
      await row.click();
      await chooseTransferOption(person, /Testperson Zwei/u);
      await expect(row).not.toBeChecked();
      await row.click();
      await apply.click();
    }
    await expect(chosen).toBeChecked();
    await expect(original).not.toBeChecked();
    expect(await stored(a.id)).toEqual(before);
    expect(saves).toHaveLength(0);
    await button('Entwurf speichern').click();
    await expect(
      page.getByText('Entwurf gespeichert.', { exact: true }),
    ).toBeVisible();
    expect(saves).toHaveLength(1);
    const saved = await stored(a.id);
    expect(saved).toMatchObject({
      revision: 2,
      profile: {
        id: a.id,
        draft: true,
        revision: 2,
        companies: [],
        contacts: [second],
        excluded: ['gesperrt@example.test'],
      },
    });
    expect(JSON.stringify(saved)).not.toContain(email);
    expect(JSON.stringify(saved)).not.toContain('Liste.csv');
    await page.reload();
    await open(atelier);
    await expect(chosen).toBeChecked();
    await expect(original).not.toBeChecked();
    await expect(file).toHaveValue('');
    await button('Abbrechen').click();
    await open(office);
    await expect(chosen).not.toBeChecked();
    await expect(original).not.toBeChecked();
    await expect(file).toHaveValue('');
    await expect(kind).toHaveCount(0);
    await review();
    await chooseTransferOption(kind, 'Nur Firmen');
    await chooseTransferOption(person, /Testperson Eins/u);
    await row.click();
    await button('Ausgewählte Zeilen in Entwurf übernehmen (1)').click();
    const company = page.getByRole('checkbox', { name: /Testatelier/ });
    await expect(company).toBeChecked();
    if (mobile) {
      await button('Abbrechen').press('Enter');
      await page.keyboard.press('Tab');
      await focus(button('Weiter bearbeiten'));
      await page.keyboard.press('Tab');
      await focus(button('Entwurf verwerfen'));
      await page.keyboard.press('Enter');
    } else {
      await button('Abbrechen').click();
      await button('Entwurf verwerfen').click();
    }
    await open(office);
    await expect(company).not.toBeChecked();
    await expect(file).toHaveValue('');
    if (mobile) {
      await review();
      await button('Vorschau schließen und Datei entfernen').press('Enter');
      await expect(file).toHaveValue('');
      await focus(file);
    }
    expect(await stored(b.id)).toEqual(other);
    expect(await stored(a.id)).toEqual(saved);
    expect(saves).toHaveLength(1);
    expect(unexpected).toEqual([]);
    expect(networkAttempts).toBe(0);
    console.log(
      width,
      'P03–05 OK: corrected selection, inactive SQLite draft, reload, profile switch',
    );
    await page.unrouteAll({ behavior: 'wait' });
  }
} catch (e) {
  console.error((await page.locator('body').ariaSnapshot()).slice(-2800));
  throw e;
} finally {
  globalThis.fetch = originalFetch;
  await browser.close();
  await app.close();
}
