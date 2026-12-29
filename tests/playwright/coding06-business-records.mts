import {
  chooseTransferValue,
  chooseTransferOption,
} from './transfer-select.js';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import type { z } from 'zod';
import type {
  officeProfileField,
  profileView,
} from '../../server/providers/crm/office-profile.js';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { jsonValue } from '../../server/providers/crm/values.js';

const endpoint = '/systemSettings/officeProfile';
const chromiumPath = process.env.C_ACCESS_CHROMIUM;
const relationCapture = process.env.OFFICE_K12_RELATION_CAPTURE;
const repairCapture = process.env.OFFICE_K12_RELATION_REPAIR_CAPTURE;
const defaultCapture = process.env.OFFICE_K12_RELATION_DEFAULT_CAPTURE;
const currencyCapture = process.env.OFFICE_K12_CURRENCY_CAPTURE;
const selectionCapture = process.env.OFFICE_K12_SELECTION_CAPTURE;
const booleanCapture = process.env.OFFICE_K12_BOOLEAN_CAPTURE;
const scalarCapture = process.env.OFFICE_K12_SCALAR_CAPTURE;
const typedCapture = scalarCapture ?? booleanCapture;
type Field = z.infer<typeof officeProfileField>;
type Profile = z.infer<typeof profileView>;
const defaults: NonNullable<Field['options']> = {
  fieldEN: '',
  choices: '',
  currency: '',
  relation: '',
  mandatory: false,
  initial: '',
  recordValue: '',
  visible: ['Leitung', 'Vertrieb'],
  legacy: false,
};

const fetchOriginal = globalThis.fetch;
let outboundRequests = 0;
globalThis.fetch = async () => {
  outboundRequests++;
  throw new Error('Business record acceptance fixture is offline');
};

let app: Awaited<ReturnType<typeof startEditorTestApp>> | undefined;
try {
  process.env.OFFICE_LOCAL_PROBES = '1';
  process.env.APP_SERVER_HOST = '127.0.0.1';
  process.env.APP_SERVER_PORT = '13914';
  delete process.env.OFFICE_LOCAL_ARCHIVE_DIRECTORY;
  delete process.env.OFFICE_LOCAL_ARCHIVE_ROOT_ID;
  app = await startEditorTestApp();
  const session = await editorSession(app);
  const profileName = 'Isoliertes Geschäftsprofil';
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: profileName,
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  const crmName = 'Norden Handelskontor';
  const sellerCredentials = {
    email: 'coding06-browser-seller@example.test',
    password: randomUUID(),
  };
  const sellerResponse = await mutate(session, '/users', {
    ...sellerCredentials,
    name: 'Synthetische Sachbearbeiterin',
    roleScopes: { app: ['crm-sales-representative'] },
  });
  expect(sellerResponse.status, await sellerResponse.text()).toBe(201);
  const seller = await editorSession(app, sellerCredentials);
  const companyResponse = await mutate(seller, '/companies', {
    name: crmName,
  });
  const companyBody = await companyResponse.json();
  expect(companyResponse.status, JSON.stringify(companyBody)).toBe(201);
  const companyId: string = companyBody.data.id;
  const scope = randomUUID().replaceAll('-', '').repeat(2);
  const db = app.database.query();
  await db
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'business-record-browser-test',
      ownerId: session.user.id,
      label: 'Synthetische Lagerprüfung',
      programIndustries: '[]',
    })
    .execute();
  await db
    .insertInto('officeAcqMembers')
    .values({
      id: randomUUID(),
      mandateId: scope,
      companyId,
      externalId: companyId,
      industry: 'Synthetischer Handel',
    })
    .execute();
  await db
    .insertInto('officeProfileBindings')
    .values({
      id: profileId,
      ownerId: session.user.id,
      scope,
      revision: 1,
      config: JSON.stringify({ id: profileId, scope, draft: false }),
    })
    .execute();
  if (currencyCapture)
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern, Preis, Anhänge',
      });
  const profile = await data<Profile>(
    await session.fetch(`${endpoint}?profileId=${profileId}`),
  );
  const field = (name: string): Field => ({
    id: randomUUID(),
    name,
    type: 'Ganzzahl',
    read: true,
    write: true,
    options: defaults,
  });
  const units = field('Packungen');
  const extra = field('Zugaben');
  const due: Field = { ...field('Liefertermin'), type: 'Text' };
  const approval: Field = { ...field('Freigabevermerk'), type: 'Text' };
  const approvalOriginal = scalarCapture
    ? '  29.02.2028 morgens  '
    : '  abgel.  ';
  const checkedDate = '2028-02-29T02:30:01.005+01:00';
  const total: Field = {
    ...field('Gesamtanzahl'),
    type: 'Formel',
    write: false,
    options: {
      ...defaults,
      formula: {
        version: 1,
        operator: 'add',
        left: units.id,
        right: extra.id,
        result: 'decimal',
        unit: 'scalar',
        precision: 0,
        rounding: 'halfAwayFromZero',
      },
    },
  };
  const depot = (name: string) => ({
    id: randomUUID(),
    name,
    kind: 'Eigene Tabelle',
    fields: [field('Plätze')],
  });
  const oldDepot = depot('Lager alt');
  const newDepot = depot('Lager neu');
  const shipping: Field = {
    ...field('Versandlager'),
    type: 'Beziehung',
    options: {
      ...defaults,
      relation: oldDepot.name,
      relationTableId: oldDepot.id,
    },
  };
  const money: Field = {
    ...field('Originalbetrag'),
    type: 'Währung',
    options: { ...defaults, currency: 'USD' },
  };
  const legacy: Field = {
    ...field('Beladezone'),
    type: 'Auswahlliste',
    options: {
      ...defaults,
      choices: [
        'Nord',
        'Süd',
        ...Array.from({ length: 42 }, (_, index) => 'Prüfplatz ' + (index + 1)),
      ].join(', '),
      initial: 'Nord',
    },
  };
  const table = {
    id: randomUUID(),
    name: 'Testlieferungen',
    kind: 'Eigene Tabelle',
    fields: [
      units,
      extra,
      total,
      due,
      shipping,
      ...(currencyCapture ? [money] : []),
      ...(selectionCapture ? [legacy] : []),
      ...(typedCapture ? [approval] : []),
    ],
  };
  let { revision: schemaRevision } = await data<Profile>(
    await mutate(session, endpoint, {
      profileId,
      revision: profile.revision,
      change: {
        action: 'schema',
        tables: [...profile.model.tables, table, oldDepot, newDepot],
      },
    }),
  );
  const browser = await chromium.launch({ executablePath: chromiumPath });
  browserCheck: try {
    const surface = await buildOffice(app, 'de-DE');
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 390, height: 740 },
      hasTouch: Boolean(
        relationCapture ||
        defaultCapture ||
        currencyCapture ||
        selectionCapture ||
        typedCapture,
      ),
    });
    const { unexpected } = await mountOffice(page, app, surface, session);
    const privateReads: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path === surface.base + 'api/workspace/next') privateReads.push(path);
    });
    const application = app;
    for (const resource of ['businessRecords', 'businessRecordSchema']) {
      await page.route(
        (url) =>
          url.origin === origin &&
          url.pathname === surface.base + 'api' + endpoint + '/' + resource,
        async (route) => {
          const request = route.request();
          if (request.method() !== 'POST') return route.fallback();
          const headers = new Headers(await request.allHeaders());
          headers.set('Cookie', session.cookie);
          const response = await application.fetch(
            new Request(request.url(), {
              method: 'POST',
              headers,
              body: request.postData(),
            }),
          );
          await route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          });
        },
      );
    }

    const query = new URLSearchParams({
      scope: 'mine',
      section: 'reports.formulas',
      formulaProfile: profileId,
      formulaView: 'records',
      formulaBusinessTable: table.id,
    });
    const location = async (tableId: string, name: string) =>
      data<{ id: string }>(
        await mutate(session, endpoint + '/businessRecords', {
          profileId,
          tableId,
          schemaRevision,
          revision: 0,
          name,
          values: {},
        }),
      );
    const previous = await location(oldDepot.id, 'Nordrampe');
    const replacement = await location(newDepot.id, 'Südtor');
    if (defaultCapture) {
      const current = await data<Profile>(
        await mutate(session, endpoint, {
          profileId,
          revision: schemaRevision,
          change: {
            action: 'reviseColumn',
            table: table.id,
            field: shipping.id,
            name: shipping.name,
            options: { ...shipping.options!, initial: previous.id },
          },
        }),
      );
      schemaRevision = current.revision;
      await page.setViewportSize({ width: 320, height: 780 });
      await page.goto(`${origin}${surface.base}reports?${query}#delivery`);
      const createButton = page.getByRole('button', {
        name: 'Datensatz anlegen',
      });
      const form = page.getByRole('form', { name: 'Datensatz anlegen' });
      const depotField = form.getByRole('combobox', { name: 'Versandlager' });
      await createButton.press('Enter');
      await expect(depotField).toHaveValue('Nordrampe');
      await expect(form.getByText('Profilvorgabe')).toBeVisible();
      await form.getByRole('button', { name: 'Ohne Vorgabe' }).press('Enter');
      await expect(depotField).toHaveValue('');
      await expect(depotField).toBeFocused();
      await form
        .getByRole('textbox', { name: 'Name' })
        .fill('Ohne Vorgabe angelegt');
      await form.getByRole('button', { name: 'Speichern' }).press('Enter');
      await expect(form).toHaveCount(0);
      await page
        .getByRole('link', { name: 'Ohne Vorgabe angelegt' })
        .press('Enter');
      await page
        .getByRole('button', { name: 'Aktionen für Ohne Vorgabe angelegt' })
        .first()
        .click();
      await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
      const edit = page.getByRole('form', { name: 'Bearbeiten' });
      await expect(
        edit.getByRole('combobox', { name: 'Versandlager' }),
      ).toHaveValue('');
      await expect(edit.getByText('Profilvorgabe')).toHaveCount(0);
      const stored = await db
        .selectFrom('officeBusinessRecords')
        .select('values')
        .where('tableId', '=', table.id)
        .where('name', '=', 'Ohne Vorgabe angelegt')
        .executeTakeFirstOrThrow();
      expect(jsonValue(stored.values)).not.toHaveProperty(shipping.id);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      expect(privateReads).toEqual([]);
      expect(unexpected).toEqual([]);
      expect(outboundRequests).toBe(0);
      await mkdir(defaultCapture, { recursive: true });
      await page.screenshot({
        path: join(defaultCapture, 'relation-default-mobile.png'),
        fullPage: true,
      });
      await writeFile(
        join(defaultCapture, 'relation-default-mobile.txt'),
        'Default shown by permitted label, skipped with keyboard, empty after real save and edit. 320px. No outbound traffic.\n',
      );
      break browserCheck;
    }
    if (relationCapture) {
      for (let index = 0; index < 42; index++)
        await location(newDepot.id, 'Sammellager');
      await mkdir(relationCapture, { recursive: true });
    }
    const create = async (
      name: string,
      value: string,
      linkedCompany?: string,
    ) =>
      data<{ id: string }>(
        await mutate(session, endpoint + '/businessRecords', {
          profileId,
          tableId: table.id,
          schemaRevision,
          revision: 0,
          name,
          values: {
            [units.id]: value,
            [extra.id]: '2',
            [due.id]: '2028-02-29',
            [shipping.id]: previous.id,
            ...(typedCapture && {
              [approval.id]:
                name === 'Lieferung A'
                  ? approvalOriginal
                  : scalarCapture
                    ? checkedDate
                    : 'Ja',
            }),
            ...(currencyCapture && {
              [money.id]: value === '5' ? '02,01' : '0003.50',
            }),
          },
          ...(linkedCompany && {
            native: { entity: 'companies', id: linkedCompany },
          }),
        }),
      );
    const first = await create('Lieferung A', '5', companyId);
    const evidence = process.env.OFFICE_K12_ORIGINAL_CAPTURE;
    const secondDelivery = await create('Lieferung B', '17');
    const formerLink = ' ' + previous.id + ' ';
    const storedLink = async () => {
      const row = await db
        .selectFrom('officeBusinessRecords')
        .select('values')
        .where('id', '=', first.id)
        .executeTakeFirstOrThrow();
      return jsonValue(row.values) as Record<string, unknown>;
    };
    if (typedCapture) {
      await page.setViewportSize({ width: 320, height: 780 });
      await page.goto(`${origin}${surface.base}reports?${query}#delivery`);
      const schema = page.getByRole('button', { name: 'Feldstruktur ändern' });
      const field = page.getByRole('combobox', { name: 'Feld', exact: true });
      const preview = page.getByRole('button', { name: 'Auswirkungen prüfen' });
      const confirm = page.getByRole('button', { name: 'Änderung bestätigen' });
      await schema.click();
      await chooseTransferValue(field, approval.id);
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Neuer Feldtyp' }),
        scalarCapture ? 'Datum und Uhrzeit' : 'Ja/Nein',
      );
      await preview.click();
      await expect(confirm).toHaveCount(0);
      if (scalarCapture) {
        const correction = page.getByRole('textbox', {
          name: 'Bestätigter Wert für Lieferung A',
        });
        await correction.fill('2027-02-29T02:30');
        await expect(correction).toHaveAttribute('aria-invalid', 'true');
        await expect(preview).toBeDisabled();
        await correction.fill(checkedDate);
        await expect(correction).toHaveAttribute('aria-invalid', 'false');
      } else {
        await chooseTransferValue(
          page.getByRole('combobox', {
            name: 'Bestätigter Ja/Nein-Wert für Lieferung A',
          }),
          'false',
        );
      }
      await expect(confirm).toHaveCount(0);
      await preview.click();
      await page
        .getByRole('button', { name: 'Korrekturen prüfen · 1' })
        .click();
      await expect(
        page.getByText(
          'Lieferung A → ' + (scalarCapture ? checkedDate : 'Nein'),
        ),
      ).toBeVisible();
      expect((await storedLink())[approval.id]).toBe(approvalOriginal);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(320);
      await mkdir(typedCapture, { recursive: true });
      await page.screenshot({
        path: join(
          typedCapture,
          scalarCapture
            ? 'kalenderwert-fachlich-bestaetigt.png'
            : 'ja-nein-fachlich-bestaetigt.png',
        ),
      });
      await confirm.click();
      await expect
        .poll(async () => (await storedLink())[approval.id])
        .toBe(scalarCapture ? checkedDate : false);
      await expect(schema).toHaveAttribute('aria-expanded', 'false');
      await schema.click();
      await chooseTransferValue(field, approval.id);
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Vorgang' }),
        'undo',
      );
      await preview.click();
      await expect(
        page.getByText('Exakte Alttexte bei Rücknahme · 1'),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Rücknahme bestätigen' }).click();
      await expect
        .poll(async () => (await storedLink())[approval.id])
        .toBe(approvalOriginal);
      expect(privateReads).toEqual([]);
      expect(unexpected).toEqual([]);
      expect(outboundRequests).toBe(0);
      break browserCheck;
    }
    if (repairCapture) {
      const earlier = ' Altes Lager ohne gebundene ID ';
      await db
        .updateTable('officeBusinessRecords')
        .set({
          values: JSON.stringify({
            ...(await storedLink()),
            [shipping.id]: earlier,
          }),
        })
        .where('id', '=', first.id)
        .execute();
      await page.setViewportSize({ width: 320, height: 780 });
      await page.goto(`${origin}${surface.base}reports?${query}#delivery`);
      const schema = page.getByRole('button', { name: 'Feldstruktur ändern' });
      const field = page.getByRole('combobox', { name: 'Feld', exact: true });
      const preview = page.getByRole('button', { name: 'Auswirkungen prüfen' });
      const before = page.getByRole('button', { name: 'Änderung bestätigen' });
      await schema.click();
      await chooseTransferValue(field, shipping.id);
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Neue Zieltabelle' }),
        newDepot.id,
      );
      for (const [label, value] of [
        ['Bisherige Datensätze', 'Nordrampe'],
        ['Neuer Datensatz', 'Südtor'],
      ]) {
        await page.getByRole('combobox', { name: label }).click();
        await page.getByRole('option', { name: new RegExp(value) }).click();
      }
      await page.getByRole('button', { name: 'Zuordnung übernehmen' }).click();
      await preview.click();
      const fix = page.getByRole('combobox', {
        name: 'Bestätigtes Ziel für den Altwert',
      });
      await expect(fix).toBeVisible();
      await expect(before).toHaveCount(0);
      await fix.click();
      await page.getByRole('option', { name: /Südtor/u }).click();
      await expect(before).toHaveCount(0);
      await preview.click();
      await page
        .getByRole('button', { name: 'Korrekturen prüfen · 1' })
        .click();
      await expect(page.getByText('Lieferung A → Südtor')).toBeVisible();
      expect((await storedLink())[shipping.id]).toBe(earlier);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(320);
      await mkdir(repairCapture, { recursive: true });
      await page.screenshot({
        path: join(repairCapture, 'bestaetigte-korrektur.png'),
      });
      await before.click();
      await expect
        .poll(async () => (await storedLink())[shipping.id])
        .toBe(replacement.id);
      await expect(schema).toHaveAttribute('aria-expanded', 'false');
      await schema.click();
      await chooseTransferValue(field, shipping.id);
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Vorgang' }),
        'undo',
      );
      await preview.click();
      await expect(
        page.getByText('Altwerte wiederherstellen · 1.', { exact: false }),
      ).toBeVisible();
      await page.screenshot({
        path: join(repairCapture, 'ruecknahme-altwert.png'),
      });
      await page.getByRole('button', { name: 'Rücknahme bestätigen' }).click();
      await expect
        .poll(async () => (await storedLink())[shipping.id])
        .toBe(earlier);
      expect(privateReads).toEqual([]);
      expect(unexpected).toEqual([]);
      expect(outboundRequests).toBe(0);
      break browserCheck;
    }
    if (relationCapture) {
      await db
        .updateTable('officeBusinessRecords')
        .set({
          values: JSON.stringify({
            ...(await storedLink()),
            [shipping.id]: formerLink,
          }),
        })
        .where('id', '=', first.id)
        .execute();
    }
    const formerChoice = ' Veraltete Zone ';
    if (selectionCapture) {
      await mkdir(selectionCapture, { recursive: true });
      for (const [id, value] of [
        [first.id, formerChoice],
        [secondDelivery.id, 'Nord'],
      ]) {
        const row = await db
          .selectFrom('officeBusinessRecords')
          .select('values')
          .where('id', '=', id)
          .executeTakeFirstOrThrow();
        await db
          .updateTable('officeBusinessRecords')
          .set({
            values: JSON.stringify({
              ...(jsonValue(row.values) as object),
              [legacy.id]: value,
            }),
          })
          .where('id', '=', id)
          .execute();
      }
    }
    await page.goto(
      `${origin}${surface.base}reports?${query}&formulaPage=1#delivery`,
    );
    const report = page
      .getByText('Fachbericht', { exact: true })
      .locator('../..');
    await expect(
      report.getByText('Ergebnisse: 2', { exact: true }),
    ).toBeVisible();
    const schemaPanel = page.getByRole('button', {
      name: 'Feldstruktur ändern',
    });
    if (selectionCapture) {
      const readChoice = async () =>
        (
          await data<{ rows: { values: Record<string, string> }[] }>(
            await session.fetch(
              endpoint +
                '/businessRecords?' +
                new URLSearchParams({
                  profileId,
                  tableId: table.id,
                  recordId: first.id,
                }),
            ),
          )
        ).rows[0].values[legacy.id];
      const chooseField = async () => {
        await expect(schemaPanel).toHaveAttribute('aria-expanded', 'false');
        await schemaPanel.click();
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Feld', exact: true }),
          legacy.id,
        );
      };
      await page.setViewportSize({ width: 320, height: 740 });
      await chooseField();
      const preview = page.getByRole('button', { name: 'Auswirkungen prüfen' });
      await preview.press('Enter');
      const row = page
        .getByRole('list', { name: 'Betroffene Datensätze prüfen' })
        .getByRole('link', { name: 'Lieferung A', exact: true });
      await row.press('Enter');
      await expect(page).toHaveURL(new RegExp(first.id));
      await expect(
        page.getByRole('link', { name: 'Alle Datensätze der Tabelle' }),
      ).toBeVisible();
      await expect(
        report.getByText('Ergebnisse: 1', { exact: true }),
      ).toBeVisible();
      await page.goBack();
      await expect(schemaPanel).toBeFocused();
      await preview.press('Enter');
      const correction = page.getByRole('combobox', {
        name: 'Passende Auswahl für Lieferung A',
      });
      await correction.press('Enter');
      await expect(
        page.getByRole('option', { name: 'Prüfplatz 42' }),
      ).toBeVisible();
      await page.getByRole('option', { name: 'Süd', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'Änderung bestätigen' }),
      ).toHaveCount(0);
      await page.screenshot({
        path: join(selectionCapture, 'auswahl-altwert-320.png'),
        animations: 'disabled',
      });
      await preview.press('Enter');
      await expect(
        page.getByText('Ausdrücklich neu zugeordnete Datensätze · 1'),
      ).toBeVisible();
      expect(await readChoice()).toBe(formerChoice);
      await page
        .getByRole('button', { name: 'Änderung bestätigen' })
        .press('Enter');
      await expect.poll(readChoice).toMatch(/^[a-f0-9-]{36}$/u);
      await chooseField();
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Vorgang' }),
        'undo',
      );
      await preview.press('Enter');
      await page
        .getByRole('button', { name: 'Rücknahme bestätigen' })
        .press('Enter');
      await expect.poll(readChoice).toBe(formerChoice);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      expect(privateReads).toEqual([]);
      expect(unexpected).toEqual([]);
      expect(outboundRequests).toBe(0);
      console.info(
        'PASS exact legacy selection correction and reversal in the 320px business report',
      );
      break browserCheck;
    }
    if (currencyCapture) {
      await mkdir(currencyCapture, { recursive: true });
      const readAmount = async () =>
        (
          await data<{ rows: { values: Record<string, string> }[] }>(
            await session.fetch(
              endpoint +
                '/businessRecords?' +
                new URLSearchParams({
                  profileId,
                  tableId: table.id,
                  recordId: first.id,
                }),
            ),
          )
        ).rows[0].values[money.id];
      const chooseAmount = async () => {
        await expect(schemaPanel).toHaveAttribute('aria-expanded', 'false');
        await schemaPanel.click();
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Feld', exact: true }),
          money.id,
        );
      };
      await page.setViewportSize({ width: 320, height: 740 });
      await chooseAmount();
      await page.getByRole('button', { name: 'Wechselkurs hinterlegen' }).tap();
      await expect(
        page.getByRole('combobox', { name: 'Ausgangswährung' }),
      ).toHaveAttribute('data-value', 'USD');
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Zielwährung' }),
        'EUR',
      );
      await page
        .getByRole('textbox', { name: 'Kurs pro Einheit' })
        .fill('0,913');
      await page
        .getByRole('textbox', { name: 'Kursquelle' })
        .fill('Synthetischer Kursbeleg');
      const placeRate = page.getByRole('button', {
        name: 'Kursgrundlage übernehmen',
      });
      await expect(placeRate).toBeDisabled();
      await page.getByRole('button', { name: 'Kursdatum' }).tap();
      const today = await page.evaluate(() => new Date().toLocaleDateString());
      await page.locator(`button[data-day="${today}"]`).tap();
      await placeRate.press('Enter');
      await expect(
        page.getByRole('button', { name: 'Bestätigter Wechselkurs' }),
      ).toBeFocused();
      const preview = page.getByRole('button', { name: 'Auswirkungen prüfen' });
      await preview.tap();
      await expect(page.getByText('02,01 USD → 1.84 EUR')).toBeVisible();
      await expect(
        page.getByText('2 Datensatzbeträge werden gerundet.'),
      ).toBeVisible();
      expect(await readAmount()).toBe('02,01');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      await page.screenshot({
        path: join(currencyCapture, 'waehrungswechsel-320.png'),
        animations: 'disabled',
      });
      await page.getByRole('button', { name: 'Änderung bestätigen' }).tap();
      await expect.poll(readAmount).toBe('1.84');
      await chooseAmount();
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Vorgang' }),
        'undo',
      );
      await preview.tap();
      await expect(page.getByText('1.84 EUR → 02,01 USD')).toBeVisible();
      await page
        .getByRole('button', { name: 'Rücknahme bestätigen' })
        .press('Enter');
      await expect.poll(readAmount).toBe('02,01');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
      expect(privateReads).toEqual([]);
      expect(unexpected).toEqual([]);
      expect(outboundRequests).toBe(0);
      console.info(
        'PASS exact currency migration and reversal in the 320px business report',
      );
      break browserCheck;
    }
    if (!relationCapture) {
      await expect(report.getByText('7', { exact: true })).toBeVisible();
      await expect(report.getByText('19', { exact: true })).toBeVisible();
      const originLink = report.getByRole('link', {
        name: new RegExp(crmName),
      });
      await expect(originLink).toHaveAttribute(
        'href',
        new RegExp('/companies/' + companyId + '$'),
      );
      await originLink.press('Enter');
      const crmDrawer = page.getByRole('dialog');
      await expect(
        crmDrawer.locator('[data-office-record-title]'),
      ).toContainText(crmName);
      expect(new URL(page.url()).searchParams.get('formulaBusinessTable')).toBe(
        table.id,
      );
      await page.keyboard.press('Escape');
      await expect(crmDrawer).toHaveCount(0);
      await expect(originLink).toBeFocused();
      expect(new URL(page.url()).hash).toBe('#delivery');
      const drilldown = report.getByRole('link', { name: 'Lieferung A' });
      await expect
        .poll(() =>
          drilldown.evaluate((el) => el.getBoundingClientRect().height),
        )
        .toBeGreaterThanOrEqual(44);
      await drilldown.click();
      expect(new URL(page.url()).hash).toBe('#delivery');
      await expect(page).toHaveURL(new RegExp(`formulaRecord=${first.id}`));
      await expect(
        report.getByText('Ergebnisse: 1', { exact: true }),
      ).toBeVisible();
      await expect(report.getByText('19', { exact: true })).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
      expect(new URL(page.url()).searchParams.get('formulaField')).toBe(
        total.id,
      );
      await page
        .getByRole('link', { name: 'Alle Datensätze der Tabelle' })
        .click();
      await expect(drilldown).toBeFocused();
      await drilldown.press('Enter');
      await expect(page).toHaveURL(new RegExp(`formulaRecord=${first.id}`));
      await page.getByRole('button', { name: 'Team', exact: true }).click();
      await expect(page).toHaveURL(/[?&]scope=team/u);
      const teamQuery = new URL(page.url()).searchParams;
      for (const key of [
        'formulaProfile',
        'formulaRecord',
        'formulaPage',
        'formulaBusinessTable',
        'formulaView',
      ])
        expect(teamQuery.has(key)).toBe(false);

      await page.keyboard.press('Control+k');
      const palette = page.locator('[data-crm-search]');
      await chooseTransferValue(
        palette.getByRole('combobox', { name: 'Profil für Formeln' }),
        profileId,
      );
      await chooseTransferValue(
        palette.getByRole('combobox', { name: 'Geschäftstabelle' }),
        table.id,
      );
      await palette.locator('[cmdk-input]').fill('Lieferung B');
      const found = palette.getByText('Lieferung B', { exact: true });
      await expect(found).toBeVisible();
      await expect(palette.getByText('Keine passenden Datensätze')).toHaveCount(
        0,
      );
      expect(
        await palette.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      if (evidence) {
        await mkdir(evidence, { recursive: true });
        await page.screenshot({ path: join(evidence, 'palette.png') });
      }
      await found.click();
      await expect(page).toHaveURL(
        new RegExp(`formulaRecord=${secondDelivery.id}`),
      );
      expect(new URL(page.url()).searchParams.get('formulaField')).toBe(
        total.id,
      );
      await expect(report.getByText('19', { exact: true })).toBeVisible();
      await expect(report.getByText('7', { exact: true })).toHaveCount(0);
      await page.keyboard.press('Control+k');
      await chooseTransferValue(
        palette.getByRole('combobox', { name: 'Profil für Formeln' }),
        profileId,
      );
      await chooseTransferValue(
        palette.getByRole('combobox', { name: 'Geschäftstabelle' }),
        'all',
      );
      await palette.locator('[cmdk-input]').fill('Lieferung B');
      await found.click();
      await expect(page).toHaveURL(/formulaView=allRecords/);
      await page
        .getByRole('link', {
          name: 'Zurück zum tabellenübergreifenden Bericht',
        })
        .click();
      const combined = page.getByRole('link', {
        name: table.name + ' · Lieferung B',
      });
      await expect(combined).toBeVisible();
      await combined.click();
      await page
        .getByRole('link', {
          name: 'Zurück zum tabellenübergreifenden Bericht',
        })
        .click();
      await expect(combined).toBeFocused();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
      if (evidence)
        await page.screenshot({ path: join(evidence, 'combined.png') });
      await page.goto(`${origin}${surface.base}reports?${query}`);
      await page.getByRole('button', { name: 'Feldstruktur ändern' }).click();
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Feld', exact: true }),
        units.id,
      );
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Neuer Feldtyp' }),
        'Dezimalzahl',
      );
      await page.getByRole('button', { name: 'Auswirkungen prüfen' }).click();
      await expect(page.getByText('Betroffene Datensätze · 2')).toBeVisible();
      await page.getByRole('button', { name: 'Änderung bestätigen' }).click();
      await expect(
        report.getByText('Ergebnisse: 2', { exact: true }),
      ).toBeVisible();

      const readType = async (fieldId = units.id) => {
        const current = await data<Profile>(
          await session.fetch(`${endpoint}?profileId=${profileId}`),
        );
        return current.model.tables
          .find(({ id }) => id === table.id)
          ?.fields.find(({ id }) => id === fieldId)?.type;
      };
      await expect.poll(readType).toBe('Dezimalzahl');
      await expect(schemaPanel).toHaveAttribute('aria-expanded', 'false');
      await schemaPanel.click();
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Feld', exact: true }),
        units.id,
      );
      await chooseTransferOption(
        page.getByRole('combobox', { name: 'Vorgang' }),
        'Letzte Änderung zurücknehmen',
      );
      await page.getByRole('button', { name: 'Auswirkungen prüfen' }).click();
      await expect(page.getByText('Betroffene Datensätze · 2')).toBeVisible();
      await page.getByRole('button', { name: 'Rücknahme bestätigen' }).click();
      await expect.poll(readType).toBe('Ganzzahl');
      await expect(
        report.getByText('Ergebnisse: 2', { exact: true }),
      ).toBeVisible();

      for (const undo of [false, true]) {
        await expect(schemaPanel).toHaveAttribute('aria-expanded', 'false');
        await schemaPanel.click();
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Feld', exact: true }),
          due.id,
        );
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Vorgang' }),
          undo ? 'undo' : 'change',
        );
        if (!undo)
          await chooseTransferValue(
            page.getByRole('combobox', { name: 'Neuer Feldtyp' }),
            'Datum',
          );
        await page.getByRole('button', { name: 'Auswirkungen prüfen' }).click();
        await expect(
          page.getByText(
            undo ? 'Feldtyp · Datum → Text' : 'Feldtyp · Text → Datum',
          ),
        ).toBeVisible();
        await expect(page.getByText('Betroffene Datensätze · 2')).toBeVisible();
        await page
          .getByRole('button', {
            name: undo ? 'Rücknahme bestätigen' : 'Änderung bestätigen',
          })
          .click();
        await expect.poll(() => readType(due.id)).toBe(undo ? 'Text' : 'Datum');
        await expect(
          report.getByText('Ergebnisse: 2', { exact: true }),
        ).toBeVisible();
      }
    }

    const assignments = async () => {
      const current = await data<{
        rows: { values: Record<string, string> }[];
      }>(
        await session.fetch(
          endpoint +
            '/businessRecords?' +
            new URLSearchParams({ profileId, tableId: table.id }),
        ),
      );
      return current.rows.map((row) => row.values[shipping.id]);
    };
    let capture: { desktop: Buffer; mobile: Buffer } | undefined;
    for (const undo of [false, true]) {
      if (relationCapture && undo)
        await page.goto(`${origin}${surface.base}reports?${query}`);
      await expect(schemaPanel).toHaveAttribute('aria-expanded', 'false');
      await schemaPanel.click();
      await chooseTransferValue(
        page.getByRole('combobox', { name: 'Feld', exact: true }),
        shipping.id,
      );
      if (undo) {
        const action = page.getByRole('combobox', { name: 'Vorgang' });
        await chooseTransferValue(action, 'undo');
        const { revision } = await data<Profile>(
          await session.fetch(`${endpoint}?profileId=${profileId}`),
        );
        const ledger = await db
          .selectFrom('officeEditorLedger')
          .select(['stream', 'entry'])
          .where('revision', '=', revision)
          .where('kind', '=', 'businessSchemaApply')
          .executeTakeFirstOrThrow();
        const entry = jsonValue(ledger.entry) as Record<string, unknown>;
        const { relationOrigins, ...legacy } = entry;
        expect(relationOrigins).toBeDefined();
        const writeReceipt = (nextEntry: Record<string, unknown>) =>
          db
            .updateTable('officeEditorLedger')
            .set({ entry: JSON.stringify(nextEntry) })
            .where('stream', '=', String(ledger.stream))
            .where('revision', '=', revision)
            .execute();
        await writeReceipt(legacy);
        const preview = page.getByRole('button', {
          name: 'Auswirkungen prüfen',
        });
        await page.setViewportSize({ width: 320, height: 740 });
        await preview.press('Enter');
        const legacyNotice = page.getByText(
          'Für diese frühere Änderung fehlen die Originalverknüpfungen.',
          { exact: false },
        );
        await expect(legacyNotice).toBeVisible();
        await expect(legacyNotice).toBeFocused();
        await expect(
          page.getByRole('button', { name: 'Rücknahme bestätigen' }),
        ).toHaveCount(0);
        expect(await assignments()).toEqual([replacement.id, replacement.id]);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        if (relationCapture)
          await page.screenshot({
            path: join(relationCapture, 'altbestand-320.png'),
          });
        await chooseTransferValue(action, 'change');
        await expect(legacyNotice).toHaveCount(0);
        await expect(
          page.getByRole('combobox', { name: 'Neue Zieltabelle' }),
        ).toBeVisible();
        await writeReceipt(entry);
        await chooseTransferValue(action, 'undo');
        await page.setViewportSize({ width: 390, height: 740 });
      } else {
        await chooseTransferValue(
          page.getByRole('combobox', { name: 'Neue Zieltabelle' }),
          newDepot.id,
        );
        if (relationCapture) {
          const fitsViewport = () =>
            page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            );
          await page.setViewportSize({ width: 1440, height: 900 });
          await page
            .getByRole('button', { name: 'Nächste offene Quelle' })
            .click();
          const source = page.getByRole('combobox', {
            name: 'Bisherige Datensätze',
          });
          await expect(source).toHaveValue('Nordrampe');
          const target = page.getByRole('combobox', {
            name: 'Neuer Datensatz',
          });
          await expect(target).toBeFocused();
          const apply = page.getByRole('button', {
            name: 'Zuordnung übernehmen',
          });
          await expect(apply).toBeDisabled();
          await target.fill('Sammellager');
          await expect(page.getByText('1–40 von 42')).toBeVisible();
          await target.press('PageDown');
          await expect(page.getByText('41–42 von 42')).toBeVisible();
          await expect(target).toBeFocused();
          await expect(
            page.getByRole('option', { name: /^Sammellager · [a-f0-9-]+$/u }),
          ).toHaveCount(2);
          expect(await fitsViewport()).toBe(true);
          const desktop = await page.screenshot({ animations: 'disabled' });
          await target.press('Escape');
          await page.setViewportSize({ width: 375, height: 844 });
          await target.tap();
          await expect(target).toHaveAttribute('aria-expanded', 'true');
          await target.fill('Sammellager');
          await expect(page.getByText('1–40 von 42')).toBeVisible();
          await page.getByRole('button', { name: 'Weiter', exact: true }).tap();
          await expect(page.getByText('41–42 von 42')).toBeVisible();
          await page
            .getByRole('option', { name: /^Sammellager · [a-f0-9-]+$/u })
            .first()
            .tap();
          await expect(apply).toBeEnabled();
          await expect(page.getByText('Zuordnungen · 0 von 1')).toBeVisible();
          await apply.tap();
          const review = page.getByRole('button', {
            name: 'Übernommene Zuordnungen · 1',
          });
          await review.tap();
          await expect(
            page.getByText(/^Sammellager · [a-f0-9-]+$/u),
          ).toBeVisible();
          const edit = page.getByRole('button', {
            name: 'Zuordnung bearbeiten · Nordrampe',
          });
          await edit.tap();
          await expect(target).toBeFocused();
          await expect
            .poll(() =>
              target.evaluate((input) => {
                const { left, top, width, height } =
                  input.getBoundingClientRect();
                return input.contains(
                  document.elementFromPoint(left + width / 2, top + height / 2),
                );
              }),
            )
            .toBe(true);
          await target.fill(replacement.id);
          await page.getByRole('option', { name: 'Südtor', exact: true }).tap();
          await apply.tap();
          await expect(page.getByText('Südtor', { exact: true })).toBeVisible();
          await expect(edit).toBeEnabled();
          expect(await fitsViewport()).toBe(true);
          await edit.tap();
          await expect(target).toBeFocused();
          const mobile = await page.screenshot({ animations: 'disabled' });
          capture = { desktop, mobile };
          await page.setViewportSize({ width: 390, height: 740 });
        } else {
          for (const [label, name] of [
            ['Bisherige Datensätze', 'Nordrampe'],
            ['Neuer Datensatz', 'Südtor'],
          ]) {
            await page.getByRole('combobox', { name: label }).click();
            await page.getByRole('option', { name: new RegExp(name) }).click();
          }
          await page
            .getByRole('button', { name: 'Zuordnung übernehmen' })
            .click();
          await expect(page.getByText('Zuordnungen · 1 von 1')).toBeVisible();
        }
      }
      await page.getByRole('button', { name: 'Auswirkungen prüfen' }).click();
      await expect(page.getByText('Betroffene Datensätze · 2')).toBeVisible();
      if (relationCapture) {
        const description = undo
          ? 'Bei einem Verweis wird die ursprüngliche Schreibweise wiederhergestellt.'
          : 'Ein älterer Verweis wurde anhand seiner gespeicherten ID eindeutig erkannt.';
        await page.setViewportSize({ width: 320, height: 740 });
        await expect(page.getByText(description)).toBeVisible();
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(320);
        await page.screenshot({
          path: join(
            relationCapture,
            undo
              ? 'exakte-schreibweise-ruecknahme.png'
              : 'eindeutige-alt-id.png',
          ),
        });
      }
      const before = undo ? replacement.id : previous.id;
      expect(await assignments()).toEqual([before, before]);
      await page
        .getByRole('button', {
          name: undo ? 'Rücknahme bestätigen' : 'Änderung bestätigen',
        })
        .click();
      const after = undo ? previous.id : replacement.id;
      await expect.poll(assignments).toEqual([after, after]);
      if (relationCapture)
        expect((await storedLink())[shipping.id]).toBe(
          undo ? formerLink : replacement.id,
        );
      await expect(
        report.getByText('Ergebnisse: 2', { exact: true }),
      ).toBeVisible();
    }

    if (relationCapture) {
      expect(privateReads).toEqual([]);
      expect(unexpected).toEqual([]);
      expect(outboundRequests).toBe(0);
      if (!capture) throw new Error('Missing relationship screenshots');
      await writeFile(
        join(relationCapture, 'ziel-desktop-treffer.png'),
        capture.desktop,
      );
      await writeFile(
        join(relationCapture, 'ziel-mobil-zuordnung.png'),
        capture.mobile,
      );
      break browserCheck;
    }

    const crmUrl = `${origin}${surface.base}companies/${companyId}`;
    const companyHeading = page.getByRole('heading', { level: 1 });
    await page.goto(crmUrl);
    await expect(companyHeading).toContainText(crmName);
    await expect(
      page.getByRole('heading', { name: 'Verknüpfte Geschäftsdatensätze' }),
    ).toBeVisible();
    const companyDetailUrl = page.url();
    await expect(
      page.getByText(`${profileName} · ${table.name}`, { exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Lieferung A', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`formulaRecord=${first.id}`));
    await expect(
      page.locator('[data-slot=card-title]').filter({ hasText: table.name }),
    ).toBeVisible();
    const deliveryLocation = page.url();
    await page.getByRole('link', { name: 'Nordrampe', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('formulaRecord=' + previous.id));
    const references = page.getByRole('region', {
      name: 'Verweise auf diesen Datensatz',
    });
    await expect(references.getByRole('link')).toHaveCount(2);
    await expect(
      page.locator('[data-slot=card-title]').filter({ hasText: 'Nordrampe' }),
    ).toBeVisible();
    await expect(
      references.getByText(new RegExp(shipping.name)).first(),
    ).toBeVisible();
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await references.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: join(evidence, 'references.png'),
        animations: 'disabled',
      });
    }
    const depotLocation = page.url();
    await references.getByRole('link', { name: 'Lieferung B' }).click();
    await expect(
      page.getByRole('button', { name: 'Aktionen für Lieferung B' }),
    ).toBeVisible();
    await page
      .getByRole('link', { name: 'Zurück zum Ausgangsdatensatz' })
      .click();
    await expect(page).toHaveURL(depotLocation);
    await page
      .getByRole('link', { name: 'Zurück zum Ausgangsdatensatz' })
      .click();
    await expect(page).toHaveURL(deliveryLocation);
    await expect(
      page.getByRole('link', { name: crmName, exact: true }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Aktionen für Lieferung A' })
      .click();
    await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
    const form = page.getByRole('form', { name: 'Bearbeiten' });
    await expect(form.getByLabel('Packungen')).toHaveValue('5');
    const savedName = 'Lieferung A geprüft';
    await form
      .getByRole('textbox', { name: 'Name', exact: true })
      .fill(savedName);
    await form.getByLabel('Packungen').fill('13');
    await form.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByText('Datensatz gespeichert.')).toBeVisible();
    await expect(report.getByText('15', { exact: true })).toBeVisible();

    const preferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    await preferences.set(session.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern, Anhänge',
    });
    const storedReceipt = {
      ownerId: session.user.id,
      profileId,
      companyId,
      category: 'Bestellung',
      number: 'SYN-404',
      flowId: randomUUID(),
      revision: 1,
      at: '2026-01-03T08:30:00.000Z',
      digest: 'c'.repeat(64),
      pdf: Buffer.from('%PDF-1.7 synthetic').toString('base64'),
      items: JSON.stringify([
        { position: '01', sku: 'KARTON-13', quantity: 13, cents: 15083 },
      ]),
    };
    await db
      .insertInto('officeDocuments')
      .values([
        storedReceipt,
        ...Array.from({ length: 10 }, (_, index) => ({
          ...storedReceipt,
          number: 'PAGE-' + String(index + 1).padStart(2, '0'),
          at: '2026-01-02T08:30:00.000Z',
          items: JSON.stringify([
            {
              position: '01',
              sku: 'STUECK-' + (index + 1),
              quantity: 1,
              cents: 450,
            },
          ]),
        })),
      ])
      .execute();
    await page.reload();
    await page
      .getByRole('button', { name: 'Aktionen für ' + savedName })
      .click();
    await page.getByRole('menuitem', { name: 'Ansehen' }).click();
    const reopened = page.getByRole('region', { name: savedName });
    await expect(reopened.getByText('13', { exact: true })).toBeVisible();
    await page
      .getByRole('button', { name: 'Lokales Beleg-Testarchiv' })
      .click();
    await page.getByRole('button', { name: 'Bestellung SYN-404' }).click();
    await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    await expect(page.getByText(/SYN-404/)).toBeVisible();
    await expect(page.getByText(/150,83/)).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.getByRole('link', { name: crmName, exact: true }).click();
    await expect(page).toHaveURL(companyDetailUrl);
    await expect(companyHeading).toContainText(crmName);
    await expect(page.getByRole('link', { name: savedName })).toBeVisible();
    const taskName = 'Lieferung nachprüfen';
    const createdTask = await mutate(seller, '/tasks?followUp=false', {
      name: taskName,
      companyId,
    });
    const body = await createdTask.json();
    expect(createdTask.status, JSON.stringify(body)).toBe(201);
    const taskId: string = body.data.id;
    const freshProfile = await data<Profile>(
      await session.fetch(endpoint + '?profileId=' + profileId),
    );
    await data(
      await mutate(session, endpoint + '/businessRecords', {
        profileId,
        tableId: table.id,
        schemaRevision: freshProfile.revision,
        revision: 0,
        name: 'Kontrolle der Lieferung',
        values: { [units.id]: '13', [extra.id]: '2' },
        native: { entity: 'tasks', id: taskId },
      }),
    );
    const archive = page.getByRole('button', {
      name: 'Lokales Beleg-Testarchiv · ' + profileName,
    });
    // Desktop opens the task over the company. The return link must
    // restore both layers, including the selected parent tab and filters.
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto(crmUrl + '/tasks?scope=mine#delivery');
    await page.getByRole('link', { name: taskName, exact: true }).click();
    const crmDrawer = page.getByRole('dialog');
    const linked = crmDrawer.getByRole('link', {
      name: 'Kontrolle der Lieferung',
    });
    await expect(linked).toBeVisible();
    const drawerLocation = page.url();
    expect(new URL(drawerLocation).searchParams.get('open')).toBe(
      'tasks/' + taskId,
    );
    await linked.press('Enter');
    const originalTask = page.getByRole('link', {
      name: taskName,
      exact: true,
    });
    await expect(originalTask).toBeVisible();
    await originalTask.press('Enter');
    await expect(page).toHaveURL(drawerLocation);
    await expect(linked).toBeVisible();

    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await page.screenshot({
        path: join(evidence, 'crm-return.png'),
        animations: 'disabled',
      });
    }
    await page.keyboard.press('Escape');
    await expect(crmDrawer).toBeHidden();
    await expect(page.getByRole('tab', { name: /Aufgaben/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.setViewportSize({ width: 390, height: 740 });
    const rootMail = origin + surface.base + 'mail?work=delivery#review';
    const mailStart = rootMail.replace(
      '#review',
      '&open=companies%2F' + companyId + '&openTab=tasks#review',
    );
    await page.goto(mailStart);
    const mailPanel = page.getByRole('dialog');
    await mailPanel.getByRole('link', { name: taskName }).click();
    const mailTask = page.url();
    expect(new URL(mailTask).searchParams.get('open')).toBe('tasks/' + taskId);
    await mailPanel
      .getByRole('link', { name: 'Kontrolle der Lieferung' })
      .click();
    await archive.click();
    await page.getByRole('button', { name: 'Bestellung SYN-404' }).click();
    await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: taskName, exact: true }).click();
    await expect(page).toHaveURL(mailTask);
    await expect(
      mailPanel.getByRole('link', { name: 'Kontrolle der Lieferung' }),
    ).toBeFocused();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 740 });
      const heading = mailPanel.locator('[data-office-record-title]');
      await expect(heading).toContainText(taskName);
      await expect
        .poll(() => heading.evaluate((n) => n.clientWidth))
        .toBeGreaterThan(width * 0.55);
      const actions = mailPanel.locator('[data-ai-office-task-action]');
      await expect(actions).toHaveCount(2);
      await expect
        .poll(() =>
          actions.evaluateAll((nodes) =>
            Math.min(
              ...nodes.map((node) => node.getBoundingClientRect().height),
            ),
          ),
        )
        .toBeGreaterThanOrEqual(44);
      expect(
        await mailPanel.evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
      ).toBe(true);
    }
    if (evidence)
      await page.screenshot({
        path: join(evidence, 'mail-return.png'),
        animations: 'disabled',
      });
    await mailPanel
      .getByRole('button', { name: 'Zurück zum Unternehmen' })
      .click();
    await expect(page).toHaveURL(mailStart);
    await expect(mailPanel.getByRole('link', { name: taskName })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(rootMail);
    await page.goto(companyDetailUrl);
    await page.getByRole('tab', { name: /Aufgaben/ }).click();
    await page.getByRole('link', { name: taskName, exact: true }).click();
    await expect(companyHeading).toContainText(taskName);
    const taskLocation = page.url();
    await archive.click();
    await page.getByRole('button', { name: 'Bestellung SYN-404' }).click();
    await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    await expect(page.getByText(/150,83/)).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 740 });
    const archivePanel = archive.locator('..');
    await expect(archivePanel.getByText('1–10 von 11')).toBeVisible();
    await archivePanel
      .getByRole('button', { name: 'Weiter', exact: true })
      .press('Enter');
    const lastDocument = archivePanel.getByRole('button', {
      name: 'Bestellung PAGE-10',
    });
    await expect(lastDocument).toBeFocused();
    await lastDocument.press('Space');
    await expect(
      archivePanel.getByText('STUECK-10', { exact: true }),
    ).toBeVisible();
    await expect(archivePanel.getByText('11–11 von 11')).toBeVisible();
    const companyOriginal = archivePanel.getByRole('button', {
      name: 'Unternehmen des Belegs',
      exact: true,
    });
    await companyOriginal.press('Enter');
    const originalCompanyPanel = page.getByRole('dialog');
    await expect(
      originalCompanyPanel.locator('[data-office-record-title]'),
    ).toContainText(crmName);
    await page.keyboard.press('Escape');
    await expect(originalCompanyPanel).toHaveCount(0);
    await expect(companyOriginal).toBeFocused();
    await expect(lastDocument).toHaveAttribute('aria-expanded', 'true');
    await expect(page).toHaveURL(taskLocation);
    const receiptSearch = archivePanel.getByRole('searchbox', {
      name: 'Belegnummer oder Art',
    });
    await receiptSearch.fill('%');
    await receiptSearch.press('Enter');
    await expect(
      archivePanel.getByText('Keine passenden Belege vorhanden.'),
    ).toBeVisible();
    await receiptSearch.fill('syn-404');
    await receiptSearch.press('Enter');
    await archivePanel
      .getByRole('button', { name: 'Bestellung SYN-404' })
      .click();
    await expect(
      archivePanel.getByText('KARTON-13', { exact: true }),
    ).toBeVisible();
    await expect(lastDocument).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.setViewportSize({ width: 390, height: 740 });
    for (const label of ['Aufgaben', 'E-Mail', 'Dateien']) {
      await page
        .getByRole('button', { name: label + ' · Unternehmen des Belegs' })
        .click();
      const companyPanel = page.getByRole('dialog');
      await expect(
        companyPanel.getByRole('tab', { name: new RegExp(label) }),
      ).toHaveAttribute('aria-selected', 'true');
      if (label === 'Aufgaben') {
        await companyPanel.getByRole('link', { name: taskName }).click();
        await expect(
          companyPanel.getByText(taskName, { exact: true }).first(),
        ).toBeVisible();
        await companyPanel
          .getByRole('button', { name: 'Zurück zum Unternehmen' })
          .click();
        await expect(
          companyPanel.getByRole('tab', { name: /Aufgaben/ }),
        ).toHaveAttribute('aria-selected', 'true');
      }
      await page.keyboard.press('Escape');
      await expect(companyPanel).not.toBeVisible();
      await expect(page).toHaveURL(taskLocation);
      await expect(
        page.getByRole('button', { name: label + ' · Unternehmen des Belegs' }),
      ).toBeFocused();
      await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    }
    for (const label of ['E-Mail', 'Dateien']) {
      await page.getByRole('button', { name: label + ' · ' + crmName }).click();
      const sheet = page.getByRole('dialog');
      await expect(
        sheet.getByRole('tab', { name: new RegExp(label) }),
      ).toHaveAttribute('aria-selected', 'true');
      if (label === 'Dateien')
        await expect(
          sheet.getByRole('button', { name: /Lokales Beleg-Testarchiv/ }),
        ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(sheet).not.toBeVisible();
      await expect(page).toHaveURL(taskLocation);
      await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    }
    await page.getByRole('link', { name: 'Kontrolle der Lieferung' }).click();
    await archive.click();
    await page.getByRole('button', { name: 'Bestellung SYN-404' }).click();
    await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: taskName, exact: true }).click();
    await expect(page).toHaveURL(taskLocation);
    await archive.click();
    await page.getByRole('button', { name: 'Bestellung SYN-404' }).click();
    await expect(page.getByText('KARTON-13', { exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    // The same protected receipt is open in both the originating task and
    // the nested task reached through the company's task list.
    await page
      .getByRole('button', { name: 'Aufgaben · Unternehmen des Belegs' })
      .click();
    const nested = page.getByRole('dialog');
    await nested.getByRole('link', { name: taskName }).click();
    await nested
      .getByRole('button', {
        name: 'Lokales Beleg-Testarchiv · ' + profileName,
      })
      .click();
    await nested.getByRole('button', { name: 'Bestellung SYN-404' }).click();
    await expect(nested.getByText('KARTON-13', { exact: true })).toBeVisible();
    await expect(page.getByText('KARTON-13', { exact: true })).toHaveCount(2);
    await preferences.set(session.user.id, profileRightsKey(profileId), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern',
    });
    const refreshed = page.waitForResponse(
      (r) =>
        r.url().includes('officeProfile/nativeLinks') && r.status() === 200,
    );
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent('office-r14-access-change', { detail: id }),
        ),
      profileId,
    );
    await refreshed;
    await expect(nested).toHaveCount(0);
    await expect(archive).toHaveCount(0);
    await expect(page.getByText('KARTON-13', { exact: true })).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Kontrolle der Lieferung' }),
    ).toBeVisible();
    await expect(page).toHaveURL(taskLocation);
    expect(privateReads).toEqual([]);
    expect(unexpected).toEqual([]);
  } finally {
    await browser.close();
  }
  expect(outboundRequests).toBe(0);
} finally {
  await app?.close();
  globalThis.fetch = fetchOriginal;
}
