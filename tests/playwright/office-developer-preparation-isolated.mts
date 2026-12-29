// pnpm exec tsx tests/playwright/office-developer-preparation-isolated.mts
import { randomUUID } from 'node:crypto';
import { chromium, expect as check } from '@playwright/test';
import { buildEditorFixture } from './office-developer-bundle.js';
import {
  mutate,
  data,
  flows,
  editorSession,
  startEditorTestApp,
  installEditorFixture,
  origin,
} from './office-editor-lifecycle-api.js';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server';
import { profileRightsKey } from '../../server/providers/crm/office-grants.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { chooseTransferOption, openTransferSelect } from './transfer-select.js';

const assets = await buildEditorFixture();
const expect = check.configure({ timeout: 15000 });
const app = await startEditorTestApp();
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const gateway = app.application.container.resolve(agentsToken).models.gateway;
const original = {
  catalog: gateway.catalog,
  languageModel: gateway.languageModel,
};
const fetchOriginal = globalThis.fetch;
let attempts = 0;
const offline = async () => {
  attempts++;
  throw Error('Isolated preparation only');
};
Object.assign(gateway, { languageModel: offline, catalog: offline });
globalThis.fetch = offline;
try {
  const session = await editorSession(app);
  const q = app.database.query();
  async function seed(name: string) {
    const { profileId } = await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name,
        kind: 0,
        private: true,
        blank: true,
      }),
    );
    const row = await q
      .selectFrom('officeProfileData')
      .selectAll()
      .where('ownerId', '=', session.user.id)
      .where('profileId', '=', profileId)
      .executeTakeFirstOrThrow();
    const tables = [
      {
        id: randomUUID(),
        name: 'Paletten',
        kind: 'Tabelle',
        fields: [
          ...['Kartons', 'Einzelstücke'].map((name) => ({
            id: randomUUID(),
            name,
            type: 'Ganzzahl',
            read: true,
            write: false,
          })),
          {
            id: randomUUID(),
            name: 'Eingang',
            type: 'Text',
            read: true,
            write: false,
          },
        ],
      },
    ];
    await q
      .updateTable('officeProfileData')
      .set({
        revision: Number(row.revision) + 1,
        model: JSON.stringify({ ...JSON.parse(String(row.model)), tables }),
      })
      .where('ownerId', '=', session.user.id)
      .where('profileId', '=', profileId)
      .execute();
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(profileId), {
        'Rolle der Testperson': 'Eigentümer',
        'Aktionen je Profil': 'Tabelle lesen, Tabelle ändern',
      });
    return { id: profileId, profile: name };
  }
  const a = await seed('Werk Nord'),
    b = await seed('Werk Süd');
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(15000);
  const unexpected = await installEditorFixture(page, app, assets, session);
  const endpoint = app.publicBasePath + '/api' + flows + '/proposal/develop';
  const actions: string[] = [];
  const keys: string[] = [];
  const retries: Array<() => Promise<Response>> = [];
  let checkRequest: ((patch?: object) => Promise<Response>) | undefined;
  let checkCommand: Record<string, unknown> = {};
  let checkMissingAgent = false;
  let catalogChecked = false;
  const types = [
    'Text',
    'Datum',
    'Datum und Uhrzeit',
    'Ganzzahl',
    'Dezimalzahl',
    'Ja / Nein',
    'Auswahlliste',
    'Mehrfachauswahl',
    'Währung',
    'Beziehung',
    'Zahl',
    'E-Mail',
    'Betrag',
  ];
  await page.route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (req.method() !== 'POST') return r.fallback();
    if (url.origin === origin && url.pathname === endpoint) {
      const body = req.postDataJSON();
      if (
        checkMissingAgent &&
        body.goal &&
        !body.prepare &&
        body.definition.kind === 'chat'
      ) {
        checkMissingAgent = false;
        actions.push('missing-agent');
        return r.fallback();
      }
      if (
        !body.goal ||
        [
          'ask',
          'preview',
          'accept',
          'later',
          'open',
          'resume',
          'check',
        ].includes(body.prepare?.action)
      ) {
        if (
          !catalogChecked &&
          body.prepare?.action === 'preview' &&
          body.prepare.changes.kind === 'field'
        ) {
          const { name, criteria, table, fieldEN } = body.prepare.changes;
          const preview = (patch: object) =>
            mutate(session, flows + '/proposal/develop', {
              ...body,
              prepare: {
                ...body.prepare,
                changes: {
                  kind: 'field',
                  name,
                  criteria,
                  table,
                  fieldEN,
                  ...patch,
                },
              },
            });
          for (const type of types) {
            const extra =
              type === 'Währung'
                ? { currency: 'eur' }
                : type === 'Beziehung'
                  ? { relation: table }
                  : ['Auswahlliste', 'Mehrfachauswahl'].includes(type)
                    ? { labels: ['A', 'B'], initialLabels: ['B'] }
                    : ['Ganzzahl', 'Dezimalzahl', 'Zahl'].includes(type)
                      ? {
                          measure: {
                            version: 1,
                            original: 'kg',
                            display: 't',
                            precision: 3,
                          },
                        }
                      : {};
            const response = await data<{ preparation: unknown }>(
              await preview({ type, ...extra }),
            );
            expect(response.preparation).toMatchObject({
              phase: 'preview',
              active: false,
              draft: {
                kind: 'field',
                field: {
                  name,
                  type,
                  read: true,
                  write: false,
                  options: {
                    fieldEN: 'Review status',
                    legacy: false,
                    recordValue: '',
                  },
                },
              },
            });
          }
          for (const bad of [
            { fieldEN: 'case.reference' },
            { initialLabels: ['C'] },
            { initialLabels: ['A', 'B'] },
            { initialLabels: ['A', 'A'] },
            { write: true },
            { legacy: true },
            { visible: ['Leitung'] },
          ]) {
            expect(
              (
                await preview({
                  type: 'Auswahlliste',
                  labels: ['A', 'B'],
                  ...bad,
                })
              ).status,
            ).toBe(400);
          }
          catalogChecked = true;
          console.log('PASS 13 field previews and invalid metadata');
        }
        if (body.prepare?.action === 'check') {
          expect(req.headers()['idempotency-key']).toBeUndefined();
          checkCommand = body.prepare;
          checkRequest = (patch = {}) =>
            session.fetch(flows + '/proposal/develop', {
              method: 'POST',
              headers: { Origin: origin, 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...body, ...patch }),
            });
        }
        if (body.prepare?.action === 'resume') {
          const tamper = async (patch: object) =>
            session.fetch(flows + '/proposal/develop', {
              method: 'POST',
              headers: { Origin: origin, 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...body, ...patch }),
            });
          retries.push(() => tamper({}));
          expect((await tamper({ goal: 'Anderer Auftrag' })).status).toBe(409);
          expect(
            (
              await tamper({
                prepare: {
                  ...body.prepare,
                  origin: { ...body.prepare.origin, proof: 'a'.repeat(64) },
                },
              })
            ).status,
          ).toBe(409);
          expect(
            (await tamper({ expectedRevision: body.expectedRevision + 1 }))
              .status,
          ).toBe(409);
        }
        actions.push(body.prepare?.action ?? 'catalog');
        if (body.prepare?.action === 'accept')
          keys.push(req.headers()['idempotency-key'] ?? '');
        return r.fallback();
      }
    }
    unexpected.push(url.pathname);
    return r.abort();
  });
  const button = (name: string | RegExp) =>
    page.getByRole('button', { name, exact: typeof name === 'string' });
  const position = (id: typeof a) =>
    origin + '/ablaeufe?' + new URLSearchParams(id);
  const input = page.getByRole('textbox', {
    name: 'Dein Änderungswunsch oder deine Zusatzinfo',
  });
  const criteria = page.getByRole('textbox', { name: /Woran erkennst du/ });
  const ready = page.getByText(
    'Im Profil gespeichert. Der Ablauf bleibt unverändert.',
  );
  const go = async (profile: typeof a, width: number) => {
    await page.setViewportSize({ width, height: 840 });
    await page.goto(position(profile));
    await input.fill('Fehlende Paletten je Lieferung ermitteln.');
    await button('Auftrag mit Modell klären').click();
  };
  const fit = async () =>
    expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  const ask = async (field: boolean) => {
    await button(
      field
        ? 'Feld entwerfen oder Entwurf öffnen'
        : 'Fachagent entwerfen oder Entwurf öffnen',
    ).click();
    await expect(criteria).toBeVisible();
    await expect(button('Modellanfrage bestätigen')).toHaveCount(0);
  };
  const count = async () =>
    q
      .selectFrom('officeEditorLedger')
      .select('stream')
      .where('kind', '=', 'inactive-resource')
      .execute();
  const profiles = () =>
    q
      .selectFrom('officeProfileData')
      .selectAll()
      .where('ownerId', '=', session.user.id)
      .orderBy('profileId')
      .execute();
  const before = await profiles();
  try {
    for (const field of [true, false]) {
      const name = field ? 'Prüfstatus' : 'Palettenvergleich';
      const checkText = field
        ? 'Status aus dem Lieferschein übernehmen.'
        : 'Je Position die fehlende Menge nennen.';
      await go(a, field ? 1280 : 390);
      if (!field) {
        checkMissingAgent = true;
        await button('Modellanfrage bestätigen').click();
        await expect(
          page.getByText(/Fehlt für diesen Auftrag ein Fachagent/),
        ).toBeVisible();
        expect(actions.at(-1)).toBe('missing-agent');
        expect(attempts).toBe(0);
        console.log(
          'PASS missing agent leads to a profile question without a model request',
        );
      }
      await ask(field);
      await page.getByRole('textbox', { name: 'Name des Entwurfs' }).fill(name);
      if (field) {
        const select = page.getByRole('combobox', {
          name: 'Datentyp',
          exact: true,
        });
        const typeOptions = await openTransferSelect(select);
        await expect(typeOptions.getByRole('option')).toHaveText([
          '—',
          ...types,
          'Formel',
        ]);
        await typeOptions
          .getByRole('option', { name: 'Mehrfachauswahl', exact: true })
          .click();
        const english = page.getByRole('textbox', {
          name: 'Englischer Feldname',
        });
        await english.fill('case.reference');
        await expect(
          page.getByText(/für eine Fachzuordnung reserviert/),
        ).toBeVisible();
        await english.fill('Review status');
        const options = page.getByRole('textbox', { name: /Auswahlwerte/ });
        await options.fill('Prüfen\nprüfen');
        await criteria.fill('Test');
        await expect(button('Entwurf prüfen')).toBeDisabled();
        await criteria.fill('');
        await options.fill('Prüfen\nFertig');
        await page.getByRole('checkbox', { name: 'Fertig' }).check();
      } else {
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Modellvorgabe', exact: true }),
          'Lokal',
        );
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Fähigkeit', exact: true }),
          'Abgleich',
        );
        await page.getByRole('checkbox', { name: 'Extraktion' }).check();
      }
      await expect(button('Entwurf prüfen')).toBeDisabled();
      await criteria.fill('Ursprüngliches Kriterium');
      await button('Entwurf prüfen').click();
      await button('Antwort korrigieren').click();
      await criteria.fill(checkText);
      await button('Entwurf prüfen').click();
      await expect(page.getByText(checkText, { exact: true })).toBeVisible();
      await expect(
        page.getByText(field ? /Prüfen, Fertig/ : /Extraktion, Abgleich/),
      ).toBeVisible();
      await fit();
      await button('Inaktiv im Profil speichern').click();
      await expect(ready).toBeVisible();
      await expect(count()).resolves.toHaveLength(field ? 1 : 3);
      const resume = button('Im Ursprungsauftrag bearbeiten');
      await expect(resume).toBeVisible();
      await button('Zurück zum Auftrag').click();
      await expect(input).toHaveValue(
        'Fehlende Paletten je Lieferung ermitteln.',
      );
      await resume.click();
      await expect(criteria).toHaveValue(checkText);
      await expect(
        page.getByText(/Vorlage · inaktiver Entwurf #1/),
      ).toBeVisible();
      const renamed = name + ' korrigiert';
      const nameInput = page.getByRole('textbox', {
        name: 'Name des Entwurfs',
      });
      if (field) {
        const label = page.getByRole('textbox', { name: 'Optionsname 2' });
        await expect(label).toHaveValue('Fertig');
        await label.fill('Bestätigt');
        await expect(
          page.getByRole('checkbox', { name: 'Bestätigt' }),
        ).toBeChecked();
        await expect(
          page.getByRole('textbox', { name: 'Englischer Feldname' }),
        ).toHaveValue('Review status');
        await nameInput.fill(renamed);
        await expect(
          page.locator('[data-control-id="pick.visible"]'),
        ).toHaveCount(0);
      } else {
        await button('Name').click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('textbox').fill(renamed);
        await dialog
          .getByRole('button', { name: 'Zum Vorschlag hinzufügen' })
          .click();
        await expect(nameInput).toHaveValue(renamed);
        await expect(button('Werkzeuge')).toHaveCount(0);
        await expect(
          page.getByRole('checkbox', { name: 'Extraktion' }),
        ).toBeChecked();
      }
      await fit();
      await button('Entwurf prüfen').click();
      await expect(page.getByText(new RegExp(renamed))).toBeVisible();
      if (field)
        await expect(page.getByText(/Prüfen, Bestätigt/)).toBeVisible();
      await button('Antwort korrigieren').click();
      await criteria.fill(checkText + ' Nur intern.');
      await button('Entwurf prüfen').click();
      await button('Inaktiv im Profil speichern').click();
      await expect(ready).toBeVisible();
      await expect(count()).resolves.toHaveLength(field ? 2 : 4);
      if (field) {
        const rows = await q
          .selectFrom('officeEditorLedger')
          .select('entry')
          .where('kind', '=', 'inactive-resource')
          .orderBy('revision')
          .execute();
        const fields = rows.map(
          (row) => JSON.parse(String(row.entry)).result.draft.field,
        );
        expect(fields[0].id).not.toEqual(fields[1].id);
        for (const [index, entry] of fields.entries()) {
          const binding = entry.options.selection;
          expect(entry.options).toMatchObject({
            initial: index ? 'Bestätigt' : 'Fertig',
            fieldEN: 'Review status',
            recordValue: '',
          });
          expect(binding.initialIds).toEqual([binding.items[1].id]);
          expect(binding.recordIds).toEqual([]);
        }
        expect(fields[0].options.selection.items[1].id).not.toEqual(
          fields[1].options.selection.items[1].id,
        );
      }
      await expect(
        page.getByText(/Vorlage · inaktiver Entwurf #1/),
      ).toBeVisible();
      console.log('PASS native revision, inactive copy and return', name);
      await go(b, 375);
      await ask(field);
      await expect(button(/Entwurf öffnen ·/)).toHaveCount(0);
      await expect(page.getByText(name, { exact: false })).toHaveCount(0);
      await button('Später entscheiden').click();
      await expect(criteria).toHaveCount(0);
      await go(a, field ? 390 : 1280);
      await ask(field);
      await expect(
        button('Entwurf öffnen · ' + renamed + ' · 2'),
      ).toBeVisible();
      await button('Entwurf öffnen · ' + name + ' · 1').click();
      await expect(resume).toHaveCount(0);
      await expect(ready).toBeVisible();
      await expect(page.getByText(checkText, { exact: true })).toBeVisible();
      await expect(
        page.getByText(field ? /Prüfen, Fertig/ : /Extraktion, Abgleich/),
      ).toBeVisible();
      await expect(page.getByText(/Inaktiver Entwurf · Profil/)).toBeVisible();
      if (field) {
        await expect(
          page.getByText(/Englischer Feldname · Review status/),
        ).toBeVisible();
        await expect(page.getByText(/Vorauswahl · Fertig/)).toBeVisible();
        await button('Zurück zum Auftrag').click();
        await ask(true);
        await button('Entwurf öffnen · ' + renamed + ' · 2').click();
        await expect(page.getByText(/Vorauswahl · Bestätigt/)).toBeVisible();
        await expect(
          page.getByText(/Vorlage · inaktiver Entwurf #1/),
        ).toBeVisible();
      }
      await expect(button('Inaktiv im Profil speichern')).toHaveCount(0);
      await fit();
      console.log(
        'PASS',
        name,
        'create, revise, inactive save, fresh profile, reopen',
      );
    }
    await go(a, 390);
    const checkPlan = button('Auftrag mit Entwürfen prüfen');
    const region = page.getByRole('region', {
      name: 'Auftrag mit Entwürfen prüfen',
    });
    for (const field of [true, false]) {
      await ask(field);
      await page
        .getByRole('textbox', { name: 'Name des Entwurfs' })
        .fill(field ? 'Lieferstatus' : 'Abgleich intern');
      const choose = (name: string, value: string) =>
        chooseTransferOption(
          page.getByRole('combobox', { name, exact: true }),
          value,
        );
      if (field) {
        await choose('Datentyp', 'Auswahlliste');
        await page
          .getByRole('textbox', { name: /Auswahlwerte/ })
          .fill('Offen\nGeprüft');
      } else {
        await choose('Modellvorgabe', 'Lokal');
        await choose('Fähigkeit', 'Abgleich');
      }
      await criteria.fill(
        field
          ? 'Ungeprüfte Lieferung markieren.'
          : 'Differenz je Lieferung berechnen.',
      );
      await button('Entwurf prüfen').click();
      await button('Inaktiv im Profil speichern').click();
      await expect(ready).toBeVisible();
      await button('Zurück zum Auftrag').click();
      if (field) {
        await checkPlan.click();
        await expect(region).toContainText('Lieferstatus #3');
        await expect(region).not.toContainText('Fachagent');
      }
    }
    const step = page.getByRole('combobox', { name: 'Prüfschritt auswählen' });
    await chooseTransferOption(step, 'Weiterer Prüfschritt');
    for (const field of [true, false]) {
      await ask(field);
      await page
        .getByRole('textbox', { name: 'Name des Entwurfs' })
        .fill(field ? 'Bestellmenge' : 'Mengenkontrolle');
      if (field) {
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Datentyp', exact: true }),
          'Formel',
        );
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Erstes Feld', exact: true }),
          'Kartons',
        );
        await expect(button('Entwurf prüfen')).toBeDisabled();
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Zweites Feld', exact: true }),
          'Einzelstücke',
        );
      } else {
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Modellvorgabe', exact: true }),
          'Lokal',
        );
        await chooseTransferOption(
          page.getByRole('combobox', { name: 'Fähigkeit', exact: true }),
          'Abgleich',
        );
      }
      await criteria.fill('Stückzahl prüfen.');
      await button('Entwurf prüfen').click();
      await button('Inaktiv im Profil speichern').click();
      await expect(ready).toBeVisible();
      await button('Zurück zum Auftrag').click();
    }
    await chooseTransferOption(step, /^1 · Lieferstatus/u);
    const initialSample = page.getByRole('combobox', {
      name: 'Beispielwert für die Prüfung',
    });
    await chooseTransferOption(initialSample, 'Offen');
    // Open the first pair from an empty third position and edit it there.
    await chooseTransferOption(step, 'Weiterer Prüfschritt');
    await ask(true);
    await button('Entwurf öffnen · Lieferstatus · 3').click();
    await button('Im Ursprungsauftrag bearbeiten').click();
    await criteria.fill(
      'Ungeprüfte Lieferung markieren. Nur Belege berücksichtigen.',
    );
    await button('Entwurf prüfen').click();
    await button('Inaktiv im Profil speichern').click();
    await expect(ready).toBeVisible();
    await button('Zurück zum Auftrag').click();
    await expect(step).toContainText('1 · Lieferstatus');
    await expect(initialSample).toContainText('—');
    await expect(
      (await openTransferSelect(step)).getByRole('option'),
    ).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await chooseTransferOption(step, 'Weiterer Prüfschritt');
    await ask(false);
    await button('Entwurf öffnen · Abgleich intern · 3').click();
    await button('Im Ursprungsauftrag bearbeiten').click();
    await criteria.fill('Differenz je Lieferung berechnen. Nur intern.');
    await button('Entwurf prüfen').click();
    await button('Inaktiv im Profil speichern').click();
    await expect(ready).toBeVisible();
    await button('Zurück zum Auftrag').click();
    await expect(step).toContainText('1 · Lieferstatus');
    await expect(
      (await openTransferSelect(step)).getByRole('option'),
    ).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    const ledger = () =>
      q
        .selectFrom('officeEditorLedger')
        .selectAll()
        .orderBy('stream')
        .orderBy('revision')
        .execute();
    const snapshot = await ledger();
    const sample = page.getByRole('combobox', {
      name: 'Beispielwert für die Prüfung',
    });
    await chooseTransferOption(sample, 'Offen');
    await checkPlan.click();
    await expect(region).toContainText('Lieferstatus → Abgleich intern');
    await expect(region).toContainText('Lieferstatus #5');
    await expect(region).toContainText('Abgleich intern #5');
    await expect(region).toContainText('Offen');
    await expect(region).toContainText('Differenz je Lieferung berechnen.');
    await fit();
    const replay = checkRequest!;
    const checked = await data<{ preparation: unknown }>(await replay());
    const limits = {
      configure: true,
      readRecords: false,
      writeRecords: false,
      activate: false,
    };
    expect(checked.preparation).toMatchObject({
      phase: 'checked',
      active: false,
      destination: 'preview',
      source: { limits, example: { label: 'Offen' } },
      specialist: { limits },
      additional: [
        {
          source: { name: 'Bestellmenge', type: 'Formel', limits },
          specialist: { name: 'Mengenkontrolle', limits },
        },
      ],
    });
    await expect(region).toContainText('Bestellmenge → Mengenkontrolle');
    await expect(region).not.toContainText('Lieferstatus → Mengenkontrolle');
    const second = (checkCommand.additional as Record<string, unknown>[])[0];
    for (const additional of [
      [{}],
      [{ field: checkCommand.field }],
      [second, second],
      [{ ...second, activate: true }],
      Array(8).fill(second),
    ]) {
      expect(
        (await replay({ prepare: { ...checkCommand, additional } })).status,
      ).toBe(400);
    }
    for (const patch of [
      {
        prepare: {
          ...checkCommand,
          additional: [
            { ...second, agent: { revision: 4, proof: 'e'.repeat(64) } },
          ],
        },
      },
      { goal: 'Neuer Auftrag' },
      { expectedRevision: 99 },
      { prepare: { ...checkCommand, optionId: randomUUID() } },
      {
        prepare: {
          ...checkCommand,
          field: { ...(checkCommand.field as object), revision: 1 },
        },
      },
      {
        prepare: {
          ...checkCommand,
          agent: { revision: 3, proof: 'f'.repeat(64) },
        },
      },
    ]) {
      const response = await replay(patch);
      expect(response.status).toBe(409);
      expect(await response.text()).not.toMatch(/Lieferstatus|Abgleich intern/);
    }
    for (const patch of [
      { writeRecords: true },
      { activate: true },
      { destination: 'table' },
      { readRecords: true },
    ])
      expect(
        (await replay({ prepare: { ...checkCommand, ...patch } })).status,
      ).toBe(400);
    await page.setViewportSize({ width: 1280, height: 840 });
    await chooseTransferOption(sample, 'Geprüft');
    await expect(region).toHaveCount(0);
    await checkPlan.click();
    await expect(region).toContainText('Geprüft');
    await fit();
    await button('Im Ursprungsauftrag bearbeiten · Lieferstatus').click();
    await expect(criteria).toHaveValue(
      'Ungeprüfte Lieferung markieren. Nur Belege berücksichtigen.',
    );
    await button('Später entscheiden').click();
    await button('Aus Vorschau nehmen · Lieferstatus').click();
    await checkPlan.click();
    await expect(region).toContainText('Abgleich intern #5');
    await expect(region).not.toContainText('Lieferstatus');
    expect(await ledger()).toEqual(snapshot);
    console.log(
      'PASS isolated and paired previews, corrected sample, scope and forbidden targets, unchanged ledger',
    );
    // Remove source access while a previously valid confirmation is visible.
    await go(b, 390);
    await ask(true);
    await page
      .getByRole('textbox', { name: 'Name des Entwurfs' })
      .fill('Widerruf vor Bestätigung');
    await chooseTransferOption(
      page.getByRole('combobox', { name: 'Datentyp', exact: true }),
      'Text',
    );
    await criteria.fill('Nur vor dem Widerruf sichtbar.');
    await button('Entwurf prüfen').click();
    const confirm = button('Inaktiv im Profil speichern');
    await expect(confirm).toBeVisible();
    const prefs = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    await prefs.set(session.user.id, profileRightsKey(b.id), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle ändern',
    });
    await confirm.click();
    await expect(page.getByText(/Zugriff oder Fassung geändert/)).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByText('Nur vor dem Widerruf sichtbar.')).toHaveCount(
      0,
    );
    expect(await ledger()).toEqual(snapshot);
    console.log('PASS read permission revoked before inactive confirmation');
    await page.setViewportSize({ width: 375, height: 840 });
    await page.goto(position(a) + '&subject=contacts');
    await input.fill('Lieferung mit Rückfrage prüfen.');
    const back = button('Zurück zu Kontakten');
    await expect(back).toBeVisible();
    await fit();
    const previous = actions.length;
    await back.click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Abbrechen' })
      .click();
    await expect(input).toHaveValue('Lieferung mit Rückfrage prüfen.');
    await back.click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Verwerfen' })
      .click();
    await expect(page).toHaveURL(origin + '/contacts');
    expect(actions).toHaveLength(previous);
    console.log(
      'PASS T10 cancel preserves input, discard returns to contacts without request data',
    );
    await go(a, 390);
    await ask(false);
    const open = button('Entwurf öffnen · Palettenvergleich · 1');
    await expect(open).toBeVisible();
    await prefs.set(session.user.id, profileRightsKey(a.id), {
      'Rolle der Testperson': 'Eigentümer',
      'Aktionen je Profil': 'Tabelle lesen',
    });
    const partial = await replay();
    expect([403, 409]).toContain(partial.status);
    expect(await partial.text()).not.toMatch(/Lieferstatus|Abgleich intern/);
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, profileRightsKey(a.id), {
        'Rolle der Testperson': 'Leser',
        'Aktionen je Profil': '',
      });
    expect([403, 409]).toContain((await replay()).status);
    expect(await ledger()).toEqual(snapshot);
    expect(retries).toHaveLength(5);
    for (const retry of retries) {
      const response = await retry();
      expect([403, 409]).toContain(response.status);
      expect(await response.text()).not.toMatch(
        /Prüfstatus|Palettenvergleich|Anweisung/,
      );
    }
    await open.click();
    await expect(page.getByText(/Zugriff oder Fassung geändert/)).toBeVisible();
    await expect(ready).toHaveCount(0);
    expect(await count()).toHaveLength(10);
    expect(await profiles()).toEqual(before);
    expect(
      await q.selectFrom('officeFlowStates').selectAll().execute(),
    ).toEqual([]);
    expect(
      await q.selectFrom('officeFlowVersions').selectAll().execute(),
    ).toEqual([]);
    expect(keys).toHaveLength(11);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(11);
    expect(catalogChecked).toBe(true);
    expect(attempts).toBe(0);
    expect(unexpected).toEqual([]);
    console.log(
      'PASS revoked, ten inactive drafts only, no network, model or activation',
    );
  } catch (error) {
    console.error(
      actions,
      unexpected,
      (await page.locator('body').innerText()).slice(-950),
    );
    throw error;
  }
} finally {
  globalThis.fetch = fetchOriginal;
  Object.assign(gateway, original);
  await browser.close();
  await app.close();
}
