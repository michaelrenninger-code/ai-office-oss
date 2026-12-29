import { chooseTransferValue, openTransferSelect } from './transfer-select.js';
// pnpm exec tsx tests/playwright/office-case-dialog-isolated.mts
import { caseQuestionsText } from '../../client/locales/office-case-questions.js';
import { chooseTransferOption } from './transfer-select.js';
import {
  casePlanFixture,
  caseTitles,
  seedCaseCopy,
} from '../setup/office-case-dialog.js';
import { chromium, expect as check } from '@playwright/test';
import { buildEditorFixture } from './office-case-editor-assets.js';
import {
  mutate,
  editorSession,
  startEditorTestApp,
  installEditorFixture,
  origin,
} from './office-editor-lifecycle-api.js';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { languageModelOf, type ModelCall } from '../setup/model-fake.js';
const assets = await buildEditorFixture();
const expect = check.configure({ timeout: 20000 });
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const page = await browser.newPage({
  reducedMotion: 'reduce',
  timezoneId: 'UTC',
  hasTouch: true,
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
const gateway = app.application.container.resolve(agentsToken).models.gateway;
const originalGateway = {
  catalog: gateway.catalog,
  languageModel: gateway.languageModel,
};
try {
  const session = await editorSession(app);
  const { goal, proposal } = await casePlanFixture(app, session.user.id);
  const prompts: string[] = [];
  const answer = async (call: ModelCall) => {
    prompts.push(call.prompt);
    return JSON.stringify(proposal);
  };
  Object.assign(gateway, {
    catalog: async () => ({
      services: [
        {
          name: 'local',
          title: 'Test',
          provider: 'local',
          models: [
            { value: 'test', label: 'Test', kind: 'chat', dimensions: null },
          ],
        },
      ],
    }),
    languageModel: async (ref: unknown) => languageModelOf(ref, answer),
  });
  // The fixture bridges the two real screens. Transport only forwards local
  // requests into the same SQLite-backed application and signed-in session.
  const unexpected = await installEditorFixture(page, app, assets, session);
  const api = app.publicBasePath + '/api';
  const saves: import('../../client/c-contract.js').Profile[] = [];
  const changes: unknown[] = [];
  const versions: unknown[] = [];
  const contact = 'post@example.test';
  const reads: string[][] = [];
  const actions: string[] = [];
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (
      url.origin !== origin ||
      !url.pathname.startsWith(api + '/') ||
      req.method() !== 'POST' ||
      ![
        '/workspace/profileDesk',
        '/systemSettings/officeProfile',
        '/systemSettings/officeProfile/probe',
      ].includes(url.pathname.slice(api.length))
    )
      return route.fallback();
    const headers = new Headers(await req.allHeaders());
    headers.set('Cookie', session.cookie);
    const response = await app.fetch(
      new Request(url, { method: 'POST', headers, body: req.postData() }),
    );
    const body = await response.text();
    const input = req.postDataJSON();
    if (!response.ok)
      unexpected.push((input.action ?? url.pathname) + ' ' + response.status);
    if (
      response.ok &&
      input.change &&
      url.pathname.endsWith('/officeProfile')
    ) {
      const result = JSON.parse(body).data;
      changes.push([
        input.profileId,
        input.revision,
        result.profileId,
        result.revision,
      ]);
    }
    if (response.ok && input.module === 'cases')
      versions.push([
        input.profileId,
        input.profileRevision,
        Boolean(input.caseFiles),
      ]);
    if (input.module === 'cases' && !input.caseFiles && response.ok)
      reads.push(
        JSON.parse(body).data.cases.map((row: { id: string }) => row.id),
      );
    actions.push(input.action ?? input.change?.action ?? 'probe');
    if (input.action === 'save' && response.ok)
      saves.push(JSON.parse(body).data);
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body,
    });
  });
  page.on('pageerror', (e) => console.error(e.message));
  const desk = origin + '/settings';
  await page.goto(desk);
  await button('Profil anlegen').first().click();
  await button('Mit Agent gestalten').click();
  await page.getByLabel('Was soll das neue Profil abbilden?').fill(goal);
  await button('Profil mit KI entwerfen').click();
  await expect(
    page.getByText(proposal.question, { exact: true }),
  ).toBeVisible();
  await button(/^Beide/).click();
  await button('Entwurf Schritt für Schritt bearbeiten').click();
  await button('Bereich prüfen und weiter').click();
  await button('Felder').click();
  await button(/^Termin/).click();
  await page
    .getByRole('textbox', { name: 'Bezeichnung', exact: true })
    .fill('Mahnfrist');
  for (let i = 0; i < 3; i++) await button('Bereich prüfen und weiter').click();
  await button('Geprüften Profilentwurf speichern').click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toMatchObject({ draft: true, revision: 1 });
  const profileId = saves[0].id;
  expect(saves[0].labels.map((l) => l.name)).toEqual([
    'Vorgang',
    'Rechnungsfrist',
    'Mahnfrist',
  ]);
  await expect(
    page.getByText('Entwurf gespeichert.', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(button(/Privat.*Bearbeiten/)).toBeVisible();
  await expect(button('Arbeit im Profil')).toHaveCount(0);
  await button(/Privat.*Bearbeiten/).click();
  await expect(
    page.getByRole('textbox', { name: 'Profilname', exact: true }),
  ).toHaveValue('Privat');
  await page
    .locator('.profile-station')
    .getByRole('button', { name: 'Arten und Bezeichnungen', exact: true })
    .click();
  await button('Felder').click();
  await expect(button(/^Mahnfrist/)).toBeVisible();
  await button('Vorschau').click();
  await expect(
    page.getByText('Profil speichern und aktivieren', { exact: true }),
  ).toBeVisible();
  await button('Profil speichern').click();
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1]).toMatchObject({ id: profileId, draft: false, revision: 2 });

  await expect(button('Arbeit im Profil')).toBeVisible();
  const rights = (actions: string, role = 'Eigentümer') =>
    app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': role,
        'Aktionen je Profil': actions,
      });
  await rights('Tabelle lesen, Tabelle ändern, Anhänge');

  const fields = ['Rechnungsfrist', 'Mahnfrist'];
  const now = new Date();
  const evidenceDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 11, 12),
  );
  // Same owner, different private profile. Even a byte-identical copy must stay out of the picker.
  const other = await mutate(session, '/workspace/profileDesk', {
    action: 'save',
    profile: {
      ...saves[0],
      id: '',
      revision: 0,
      labels: [],
      draft: true,
      name: 'Anderes Profil',
    },
  });
  expect(other.status).toBe(200);
  const foreign = await seedCaseCopy(
    app,
    session.user.id,
    (await other.json()).data.id,
    0,
    evidenceDate,
  );
  const ids: string[] = [];
  for (const i of caseTitles.keys()) {
    const copy = await seedCaseCopy(
      app,
      session.user.id,
      profileId,
      i,
      evidenceDate,
    );
    ids.push(copy.id);
  }
  // The test shell does not mount the global navigation.
  const form = page.locator('[data-table-draft]');
  const label = (name: string) => page.getByLabel(name, { exact: true });
  await page.goto(desk + '?fields=' + profileId);
  for (const [i, name] of fields.entries()) {
    await page
      .locator('[data-control-id=editColumn]')
      .filter({ hasText: name })
      .click();
    await label('Datensatzwert').fill(i ? '2027-02-09' : '2027-02-02');
    await label('Englischer Name').fill(i ? 'notice' : 'bill');
    await page.getByRole('checkbox', { name: 'Leitung' }).click();
    await page.getByRole('checkbox', { name: 'Vertrieb' }).click();
    await button('Speichern').click();
    await expect(button('Speichern')).toHaveCount(0);
  }
  for (const [i, name] of fields.entries()) {
    if (i === 1) await page.setViewportSize({ width: 390, height: 844 });
    const card = page.locator('section.dataCard').filter({
      has: page.getByRole('heading', { name: 'Vorgang', exact: true }),
    });
    await card.getByRole('button', { name: 'Feld hinzufügen' }).click();
    await button('Frist mit Akte verbinden').click();
    const select = form.getByRole('combobox', {
      name: 'Fristfeld',
      exact: true,
    });
    await expect(
      (await openTransferSelect(select)).getByRole('option'),
    ).toHaveCount(2 - i);
    await page.keyboard.press('Escape');
    await expect(select).toContainText(name);
    await button('Profilkopie wählen').click();
    const picker = form.getByRole('combobox', {
      name: 'Profilkopie wählen',
      exact: true,
    });
    const copies = await openTransferSelect(picker);
    await expect(copies.getByRole('option')).toHaveCount(3);
    await expect(
      copies.locator('[data-value="' + foreign.id + '"]'),
    ).toHaveCount(0);
    await copies.locator('[data-value=' + JSON.stringify(ids[i]) + ']').click();
    await label('Akte').fill('R-5');
    await label('Zweck').fill('Fristen');
    if (i === 1) {
      await chooseTransferValue(
        form.getByRole('combobox', { name: 'Herkunft der Frist', exact: true }),
        'court',
      );
      await chooseTransferValue(
        form.getByRole('combobox', { name: 'Offene Prüfung', exact: true }),
        'delivery',
      );
      await label('Zeitzone (IANA)').fill('Europe/Berlin');
      await label('Grundlage der Frist').fill('Schreiben Seite eins');
      await expect(form.getByText(/Dringend prüfen/)).toBeVisible();
      await label('Kontaktadresse').fill(contact);
      await label('Rolle in der Akte').tap();
      await expect(label('Rolle in der Akte')).toBeFocused();
      await label('Rolle in der Akte').fill('Vertretung');
      await label('Benötigte Dokumente').fill('Vorgang|Antwortbrief');
    }
    await label('Fundstelle').fill('1');
    await expect(label('Beleg-ID')).toHaveValue('archive:' + ids[i]);
    for (const [title, move] of [
      ['Belegdatum', 'previous'],
      ['Zugriff endet am', 'next'],
    ] as const) {
      await button(title).click();
      await page.locator('.rdp-button_' + move).click();
      await page
        .locator('button[data-day]')
        .filter({ hasText: /^11$/ })
        .click();
      await expect(page.locator('.rdp-button_next')).toHaveCount(0);
    }
    await button('Felder für die Akte vorbereiten').click();
    const confirm = form.getByRole('button', {
      name: 'Übernehmen',
      exact: true,
    });
    await expect(confirm).toBeDisabled();
    await expect(form.getByText(/Zuordnung prüfen\. Danach/)).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
    const checkStructure = form.getByRole('button', {
      name: 'Struktur prüfen',
      exact: true,
    });
    if (i === 1) {
      await expect(checkStructure).toBeDisabled();
      await button('Eigene Frist begründen').click();
      await expect(confirm).toBeDisabled();
    }
    await checkStructure.click();
    await expect(form.locator('[data-schema-probe]')).toBeVisible();
    if (i === 1) await confirm.tap();
    else await confirm.click();
    await expect(card.getByText(17 + 22 * i + ' eigene Felder')).toBeVisible();
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  expect(changes).toEqual(
    [2, 3, 4, 5].map((rev) => [profileId, rev, profileId, rev + 1]),
  );
  const stored = await app.database
    .query()
    .selectFrom('officeProfileData')
    .select('revision')
    .where('ownerId', '=', session.user.id)
    .where('profileId', '=', profileId)
    .executeTakeFirstOrThrow();
  const revision = Number(stored.revision);
  expect(revision).toBe(6);
  const stale = await mutate(session, '/workspace/profileDesk', {
    action: 'profileModules',
    module: 'cases',
    profileId,
    profileRevision: revision - 1,
  });
  expect(stale.status).toBe(409);
  expect(await stale.text()).not.toContain('R-5');
  await page.goto(desk);
  await button('Arbeit im Profil').click();
  await chooseTransferOption(
    page.getByRole('combobox', { name: 'Arbeitsprofil' }),
    'Privat',
  );
  await chooseTransferOption(
    page.getByRole('combobox', { name: 'Bereich', exact: true }),
    'Akten und Fristen',
  );
  const subject = page
    .locator('strong')
    .getByText('R-5 · Fristen', { exact: true });
  await expect(subject).toBeVisible();
  for (const [i, name] of fields.entries()) {
    await button(new RegExp(name + '.*Quellen')).click();
    await expect(
      page.getByText(
        caseTitles[i] +
          '.pdf · Seite oder Abschnitt 1 · Frist mit Profilkopie abgeglichen',
      ),
    ).toBeVisible();
  }
  await expect(
    page.getByText(contact + ' · Vertretung', { exact: true }),
  ).toBeVisible();
  await button('Neu laden').click();
  await expect.poll(() => reads.length, { timeout: 20000 }).toBe(2);
  expect(reads[0]).toEqual([saves[0].labels[0].id, saves[0].labels[2].id]);
  expect(reads[1]).toEqual(reads[0]);
  await expect(subject).toBeVisible();
  const caseAnswer = page.getByRole('region', {
    name: 'Antwort mit Fundstellen',
  });
  const questionText = caseQuestionsText('de-DE');
  for (const [name, value] of [
    ['Frage auswählen', questionText('documents')],
    ['Frage auswählen', questionText('contact')],
    ['Kontakt auswählen', contact],
  ]) {
    const count = reads.length;
    await chooseTransferOption(page.getByRole('combobox', { name }), value);
    await expect.poll(() => reads.length).toBe(count + 1);
    await expect(caseAnswer).toBeVisible();
    if (value === questionText('documents'))
      await expect(caseAnswer).toContainText('Antwortbrief');
  }
  await expect(caseAnswer.getByRole('listitem')).toHaveCount(1);
  await expect(caseAnswer).toContainText(
    'Gericht · Zustellung offen · Europe/Berlin · Herleitung · Schreiben Seite eins',
  );
  await expect(page.getByText(/Dringend prüfen/).first()).toBeVisible();
  await expect(caseAnswer.getByRole('list')).toContainText(
    caseTitles[1] + '.pdf',
  );
  expect(versions).toEqual([
    [profileId, 4, true],
    [profileId, 4, true],
    [profileId, 5, true],
    [profileId, 5, true],
    ...reads.map(() => [profileId, revision, false]),
  ]);
  await rights('Tabelle lesen');
  await button('Neu laden').click();
  await expect(page.getByText(/^Keine freigegebenen Akten/)).toBeVisible();
  await expect(page.getByText('R-5 · Fristen', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Frist mit Profilkopie abgeglichen/)).toHaveCount(
    0,
  );
  await expect(caseAnswer).toHaveCount(0);
  expect(reads.at(-1)).toEqual([]);
  expect(
    actions.filter((a) =>
      ['save', 'schema', 'probe', 'reviseColumn'].includes(a),
    ),
  ).toEqual([
    'save',
    'save',
    'reviseColumn',
    'reviseColumn',
    'probe',
    'schema',
    'probe',
    'schema',
  ]);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain(goal);
  expect(networkAttempts).toBe(0);
  expect(unexpected).toEqual([]);
  console.log(
    'P05 OK: corrected draft, activation, two verified copies, foreign copy excluded, repeated read and revocation',
  );
} catch (e) {
  console.error((await page.locator('body').ariaSnapshot()).slice(-3300));
  throw e;
} finally {
  Object.assign(gateway, originalGateway);
  globalThis.fetch = originalFetch;
  await browser.close();
  await app.close();
}
