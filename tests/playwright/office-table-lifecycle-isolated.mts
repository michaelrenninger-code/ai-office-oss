// pnpm exec tsx tests/playwright/office-table-lifecycle-isolated.mts
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { z } from 'zod';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { provisionSyntheticSeller } from '../logic/acquisition-owner.js';
import { buildEditorFixture } from './office-case-editor-assets.js';
import {
  data,
  editorSession,
  installEditorFixture,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';

const assets = await buildEditorFixture();
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const app = await startEditorTestApp();
const external = globalThis.fetch;
globalThis.fetch = async () => {
  throw Error('Offline lifecycle fixture');
};
try {
  const page = await browser.newPage({
    viewport: { width: 320, height: 800 },
    reducedMotion: 'reduce',
    hasTouch: true,
  });
  page.setDefaultTimeout(15_000);
  const session = await editorSession(app);
  await provisionSyntheticSeller(session);
  const endpoint = '/systemSettings/officeProfile';
  const records = endpoint + '/businessRecords';
  const profileId = randomUUID();
  const field = (name: string, archived = false) => ({
    id: randomUUID(),
    name,
    type: 'Text',
    read: true,
    write: !archived,
    ...(archived && { archived }),
  });
  const stage = {
    ...field('Auftragsstand'),
    options: {
      mandatory: true,
      fieldEN: '',
      choices: '',
      relation: '',
      currency: '',
      initial: '',
      recordValue: 'Synthetische Vorgabe',
      visible: ['Leitung', 'Vertrieb'],
      legacy: false,
    },
  };
  const phone = field('Mobilnummer');
  const alternate = field('Handy');
  const oldId = randomUUID();
  const oldName = 'Synthetische Altstruktur';
  const retainedLink = {
    ...field('Archivierter Tabellenbezug', true),
    type: 'Beziehung',
    options: {
      ...stage.options,
      mandatory: false,
      recordValue: '',
      relation: oldName,
      relationTableId: oldId,
    },
  };
  const current = {
    id: randomUUID(),
    kind: 'Eigene Tabelle',
    name: 'Synthetische Lagerprüfung',
    fields: [
      stage,
      phone,
      alternate,
      retainedLink,
      ...Array.from({ length: 60 }, (_, i) =>
        field('DokumentationsmerkmalLangfassung Archivnummer ' + (1 + i), true),
      ),
    ],
  };
  const old = {
    id: oldId,
    kind: 'Eigene Tabelle',
    name: oldName,
    fields: [field('Spätere Bemerkung', true)],
  };
  const installed = z.object({ revision: z.int() }).parse(
    await data(
      await mutate(session, endpoint, {
        profileId,
        revision: 0,
        change: { action: 'schema', tables: [current, old] },
      }),
    ),
  );
  const model = async () =>
    z
      .object({ revision: z.int() })
      .parse(
        await data(await session.fetch(endpoint + '?profileId=' + profileId)),
      );
  async function setAlias(id: string, label: string, revision: number) {
    return z.object({ revision: z.int() }).parse(
      await data(
        await mutate(session, endpoint, {
          profileId,
          revision,
          change: { action: 'fieldAlias', table: current.id, field: id, label },
        }),
      ),
    );
  }
  const created = await setAlias(phone.id, 'Mobile', installed.revision);
  const write = (value: string, recordId?: string, revision = 0) =>
    mutate(session, records, {
      profileId,
      tableId: current.id,
      schemaRevision: created.revision,
      recordId,
      revision,
      name: 'Synthetischer Originalsatz',
      values: { [stage.id]: value },
    });
  const before = z
    .object({ id: z.uuid(), revision: z.int() })
    .parse(await data(await write('Muster 21')));
  const role = (writable: boolean) =>
    app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': writable
          ? 'Tabelle lesen, Tabelle ändern'
          : 'Tabelle lesen',
      });
  const unexpected = await installEditorFixture(page, app, assets, session);
  const api = app.publicBasePath + '/api';
  const writes: {
    key: string | null;
    status: number;
    replay: string | null;
  }[] = [];
  let loseWrite = false;
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (
      url.origin !== origin ||
      req.method() !== 'POST' ||
      ![api + endpoint, api + endpoint + '/lifecyclePreview'].includes(
        url.pathname,
      )
    )
      return route.fallback();
    const headers = new Headers(await req.allHeaders());
    headers.set('Cookie', session.cookie);
    const response = await app.fetch(
      new Request(url, { method: 'POST', headers, body: req.postData() }),
    );
    const body = await response.text();
    if (url.pathname === api + endpoint) {
      writes.push({
        key: headers.get('idempotency-key'),
        status: response.status,
        replay: response.headers.get('idempotency-replayed'),
      });
      if (loseWrite && response.ok) {
        loseWrite = false;
        return route.abort('connectionreset');
      }
    }
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body,
    });
  });
  const url = origin + '/settings?fields=' + profileId;
  await page.goto(url);

  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const dialog = (name: string) =>
    page.getByRole('dialog', { name, exact: true });
  async function width() {
    const result = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      overflow: [...document.querySelectorAll('body *')]
        .map((e) => ({
          tag: e.tagName,
          right: Math.round(e.getBoundingClientRect().right),
          width: Math.round(e.getBoundingClientRect().width),
          className: e.getAttribute('class'),
        }))
        .filter(({ right, width }) => right > 320 && width > 0)
        .slice(-12),
    }));
    expect(result.width, JSON.stringify(result.overflow)).toBe(320);
  }
  const openArchive = () => button('Archivierte Tabellen und Felder').click();
  async function pick(name: string) {
    const field = page.getByRole('combobox', { name: 'Original auswählen' });
    await field.focus();
    await field.press('ControlOrMeta+a');
    await field.press('Backspace');
    await field.pressSequentially(name);
    await expect(
      page.getByRole('option', { name: new RegExp(name, 'u') }),
    ).toBeVisible();
    await field.press('ArrowDown');
    await expect(field).toHaveAttribute('aria-activedescendant', /.+/u);
    await field.press('Enter');
    await expect(field).toHaveValue(new RegExp(name, 'u'));
    await button('Original prüfen').tap();
  }
  await expect(
    page.getByRole('heading', { name: 'Tabellen und Felder' }),
  ).toBeVisible();
  await width();
  await button('Tabelle archivieren · Synthetische Lagerprüfung').tap();
  const blockedTable = dialog('Tabelle archivieren');
  await expect(blockedTable.getByRole('alert')).toContainText(
    'Archiviere zuerst die aktiven Felder',
  );
  await expect(
    blockedTable.getByRole('button', {
      name: 'Tabelle archivieren',
      exact: true,
    }),
  ).toHaveCount(0);
  await blockedTable
    .getByRole('button', { name: 'Schließen', exact: true })
    .press('Escape');
  await expect(blockedTable).toBeHidden();
  await button('Feld archivieren · Auftragsstand').tap();
  const archive = dialog('Feld archivieren');
  await expect(archive.getByText('Erhaltene Werte')).toBeVisible();
  await expect(archive.getByText('Pflichtfeld', { exact: true })).toBeVisible();
  await width();
  expect((await write('Muster 22', before.id, before.revision)).status).toBe(
    200,
  );
  await archive
    .getByRole('button', { name: 'Feld archivieren', exact: true })
    .press('Enter');
  await expect(archive.getByRole('alert')).toContainText('Vorschau veraltet');
  await expect(archive.getByRole('alert')).toBeFocused();
  await archive.getByRole('button', { name: 'Erneut prüfen' }).click();
  await expect(archive.getByText('Erhaltene Werte')).toBeVisible();
  loseWrite = true;
  await archive
    .getByRole('button', { name: 'Feld archivieren', exact: true })
    .press('Enter');
  await archive
    .getByRole('button', { name: 'Speicherung erneut abfragen' })
    .click();
  await expect(archive).toBeHidden();
  await expect(button('Feld archivieren · Auftragsstand')).toHaveCount(0);
  expect(writes.slice(0, 3).map(({ status }) => status)).toEqual([
    409, 200, 200,
  ]);
  expect(writes[1].key).toBe(writes[2].key);
  expect(writes[2].replay).toBe('true');

  await openArchive();
  await pick('Archivnummer 60');
  const restore = dialog('Feld reaktivieren');
  await expect(restore.getByText('Schreibgeschützt')).toBeVisible();
  await restore
    .getByRole('button', { name: 'Schließen', exact: true })
    .press('Escape');
  await expect(restore).toBeHidden();
  await expect(button('Original prüfen')).toBeFocused();
  await pick('Auftragsstand');
  await expect(restore.getByText('Lesen und ändern')).toBeVisible();
  await role(false);
  await restore
    .getByRole('button', { name: 'Feld reaktivieren', exact: true })
    .click();
  await expect(restore).toBeHidden();
  await expect(button('Archivierte Tabellen und Felder')).toHaveCount(0);
  await expect(page.getByText('Auftragsstand')).toHaveCount(0);
  await role(true);
  await page.reload();
  await openArchive();
  await pick('Auftragsstand');
  await expect(restore.getByText('Lesen und ändern')).toBeVisible();
  await restore
    .getByRole('button', { name: 'Feld reaktivieren', exact: true })
    .press('Enter');
  await expect(restore).toBeHidden();
  await expect(
    page.locator(`[data-lifecycle-original-field="${stage.id}"]`),
  ).toBeFocused();

  await button('Tabelle archivieren · Synthetische Altstruktur').tap();
  const tableArchive = dialog('Tabelle archivieren');
  await expect(tableArchive.getByText('Erhaltene Datensätze')).toBeVisible();
  await tableArchive
    .getByRole('button', { name: 'Tabelle archivieren', exact: true })
    .click();
  await expect(tableArchive).toBeHidden();
  await pick('Archivierter Tabellenbezug');
  await expect(restore.getByRole('alert')).toContainText(
    'Reaktiviere zuerst die Zieltabelle dieser Beziehung.',
  );
  await expect(restore.getByRole('alert')).toBeFocused();
  await expect(
    restore.getByRole('button', { name: 'Feld reaktivieren', exact: true }),
  ).toHaveCount(0);
  await restore
    .getByRole('button', { name: 'Schließen', exact: true })
    .press('Escape');
  await expect(restore).toBeHidden();
  await pick('Synthetische Altstruktur');
  const tableRestore = dialog('Tabelle reaktivieren');
  await expect(tableRestore.getByText('Erhaltene Datensätze')).toBeVisible();
  await expect(
    tableRestore.getByText('Sichtbare archivierte Felder'),
  ).toBeVisible();
  await tableRestore
    .getByRole('button', { name: 'Tabelle reaktivieren', exact: true })
    .click();
  await expect(
    page.getByRole('heading', {
      name: 'Synthetische Altstruktur',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.locator(`[data-lifecycle-original-table="${old.id}"]`),
  ).toBeFocused();
  await width();

  await page.reload();
  await button('Feld archivieren · Auftragsstand').tap();
  await expect(archive.getByText('Pflichtfeld', { exact: true })).toBeVisible();
  await archive
    .getByRole('button', { name: 'Feld archivieren', exact: true })
    .press('Enter');
  await expect(archive).toBeHidden();
  const afterArchive = z
    .object({ revision: z.int() })
    .parse(
      await data(await session.fetch(endpoint + '?profileId=' + profileId)),
    );
  expect(
    (
      await mutate(session, records, {
        profileId,
        tableId: current.id,
        schemaRevision: afterArchive.revision,
        revision: 0,
        name: 'Neu während der Archivierung',
        values: {},
      })
    ).status,
  ).toBe(200);
  await openArchive();
  await pick('Auftragsstand');
  await expect(restore.getByRole('alert')).toContainText(
    'Mindestens einem Original fehlt ein Wert',
  );
  await expect(restore.getByRole('alert')).toBeFocused();
  await expect(
    restore.getByRole('button', { name: 'Feld reaktivieren', exact: true }),
  ).toHaveCount(0);
  await width();
  await restore
    .getByRole('button', { name: 'Schließen', exact: true })
    .press('Escape');
  await button('Feld archivieren · Mobile').tap();
  await expect(archive.getByText('Erhaltene Werte')).toBeVisible();
  await archive
    .getByRole('button', { name: 'Feld archivieren', exact: true })
    .press('Enter');
  await expect(archive).toBeHidden();
  await setAlias(alternate.id, 'Mobile', (await model()).revision);
  await page.reload();
  await openArchive();
  await pick('Mobile');
  await expect(restore.getByRole('alert')).toContainText(
    'Ein aktives Feld verwendet bereits den Namen oder Anzeigealias des Originals.',
  );
  await expect(
    restore.getByRole('button', { name: 'Feld reaktivieren', exact: true }),
  ).toHaveCount(0);
  await setAlias(alternate.id, 'Handy', (await model()).revision);
  await restore.getByRole('button', { name: 'Erneut prüfen' }).press('Enter');
  await expect(restore.getByText('Lesen und ändern')).toBeVisible();
  await restore
    .getByRole('button', { name: 'Feld reaktivieren', exact: true })
    .press('Enter');
  await expect(restore).toBeHidden();
  await expect(
    page.locator(`[data-lifecycle-original-field="${phone.id}"]`),
  ).toBeFocused();
  await width();
  expect(unexpected).toEqual([]);
  console.log(
    'Native table lifecycle: Chromium at 320px, original IDs, long archive search, keyboard focus, revoked role and lost-response reuse passed',
  );
} finally {
  globalThis.fetch = external;
  await browser.close();
  await app.close();
}
