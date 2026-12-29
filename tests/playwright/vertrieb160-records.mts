import { expect, type Page } from '@playwright/test';
import { setup, origin } from './c-access-backend.mts';
import { mutate, editorSession } from './office-editor-lifecycle-api.js';
import { mountOffice } from './office-shell-transport.js';
import { mailContextData as data } from '../logic/helpers/coding06-mail-context.js';
import { fixture } from '../logic/acquisition-fixture.js';
import {
  captureProfile,
  profileSurface,
  launchProfileBrowser,
  widths,
} from './profil150-browser.js';
const output = 'node_modules/.tmp/vertrieb160';
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const backend = await setup();
const { app, actor } = backend;
const name = 'Technische Materialprüfung zur Liefervereinbarung';
const firm = 'Nord · Synthetische Industriegesellschaft für Verbindungstechnik';
const person = 'Einkauf Nord · Langfristige Lieferbeziehungen';
try {
  const surface = await profileSurface(app, output);
  const browser = await launchProfileBrowser();
  const address = origin + surface.base;
  const bundle = fixture('Nord');
  bundle.programIndustries = [];
  bundle.mandate = 'browser';
  bundle.label = 'Synthetisches Mandat';
  bundle.companies[0].name = firm;
  bundle.companies[0].contacts[0].name = person;
  bundle.companies[0].contacts[0].jobTitle =
    'Verantwortlich für Vertragsgestaltung und Lieferbedingungen im Einkauf';
  const path = '/workspace/acquisition/import';
  const receipt = await data<{ token: string }>(
    mutate(actor, path, { action: 'preview', bundle }),
  );
  await data(
    mutate(actor, path, {
      action: 'commit',
      bundle,
      confirmation: receipt.token,
    }),
  );
  const { rows } = await data<{ rows: { id: string; name: string }[] }>(
    actor.fetch('/workspace/acquisition?mandate=browser'),
  );
  const company = rows.find((x) => x.name === firm)!;
  const task = await data<{ id: string }>(
    mutate(actor, '/tasks', {
      name,
      companyId: company.id,
      dueAt: '2027-05-04T10:00:00.000Z',
    }),
    201,
  );
  const admin = await editorSession(app);
  const credentials = {
    email: 'reader@example.test',
    password: crypto.randomUUID(),
  };
  expect(
    (
      await mutate(admin, '/users', {
        ...credentials,
        name: 'Leser',
        roleScopes: { app: ['crm-sales-manager'] },
      })
    ).status,
  ).toBe(201);
  const reader = await editorSession(app, credentials);
  const failures: Error[] = [];
  async function check(
    width: number,
    key: string,
    exec: (
      page: Page,
      capture: (state: string) => Promise<void>,
    ) => Promise<void>,
  ) {
    if (
      process.env.VERTRIEB_SCOPE &&
      !process.env.VERTRIEB_SCOPE.split(',').includes(key)
    )
      return;
    const page = await browser.newPage({
      viewport: { width, height: width < 500 ? 810 : 900 },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    });
    try {
      const { unexpected } = await mountOffice(
        page,
        app,
        surface,
        key === 'denied' ? reader : actor,
      );
      await exec(page, (state) =>
        captureProfile(page, width, key + '-' + state, output),
      );
      expect(unexpected).toEqual([]);
      console.log('passed', width, key);
    } catch (e) {
      console.error(
        width,
        key,
        String(e).slice(0, 320),
        (await page.locator('body').innerText()).slice(-900),
      );
      failures.push(new Error(key + ' ' + width, { cause: e }));
    } finally {
      await page.close();
    }
  }
  try {
    for (const width of widths) {
      await check(width, 'potential', async (page, capture) => {
        await page.goto(address + 'kaltakquise');
        await expect(
          page.getByRole('combobox', { name: 'Mandat' }),
        ).toHaveValue('Synthetisches Mandat');
        const analysis = page.getByRole('tab', {
          name: /Analyse|Potenzialanalyse/,
        });
        await analysis.click({ timeout: 10000 });
        const count = page.getByRole('button', { name: /^Unternehmen\s*2$/u });
        await expect(count).toBeVisible();
        await capture('summary');
        await count.click();
        await expect(
          page.getByRole('region', { name: 'Unternehmen' }),
        ).toBeVisible();
        await capture('drill');
        await page.locator('.acq-back-worklist').click({ timeout: 10000 });
        await expect(analysis).toBeFocused();
        await capture('return');
      });
      await check(width, 'import', async (page, capture) => {
        const actions: string[] = [];
        await page.route(
          '**/api/workspace/acquisition/import',
          async (route) => {
            const body = route.request().postDataJSON();
            actions.push(body.action);
            if (body.action !== 'preview') return route.abort();
            const response = await mutate(actor, path, body);
            await route.fulfill({
              status: response.status,
              contentType: 'application/json',
              body: await response.text(),
            });
          },
        );
        await page.goto(address + 'kaltakquise');
        await expect(
          page.getByRole('combobox', { name: 'Mandat' }),
        ).toHaveValue('Synthetisches Mandat');
        await page
          .getByRole('tab', { name: 'Fachbereiche' })
          .click({ timeout: 10000 });
        await page
          .getByRole('button', { name: 'Datenimport', exact: true })
          .click({ timeout: 10000 });
        const form = page.getByRole('form', { name: 'Datenimport' });
        const field = form.locator('textarea');
        await field.fill('externalId\nA', { timeout: 10000 });
        const verify = page.getByRole('button', { name: /^Eingabe prüfen/ });
        await verify.click({ timeout: 10000 });
        await expect(page.getByRole('alert').first()).toBeVisible();
        await capture('missing');
        expect(actions).toEqual([]);
        await field.fill('externalId,name\nZ99,Neuer Betrieb');
        await verify.click();
        await expect(
          page.getByRole('button', { name: 'Geprüfte Übernahme bestätigen' }),
        ).toBeEnabled();
        await capture('corrected');
        await form
          .getByRole('button', { name: 'Schließen', exact: true })
          .click();
        await expect(field).toBeHidden();
        expect(actions).toEqual(['preview']);
        expect(
          (
            await data<{ rows: { id: string }[] }>(
              actor.fetch('/workspace/acquisition?mandate=browser'),
            )
          ).rows.map((r) => r.id),
        ).toEqual(rows.map((r) => r.id));
        await capture('cancel');
      });
      await check(width, 'denied', async (page, capture) => {
        await page.goto(address + 'tasks');
        await expect(
          page.getByRole('heading', { name: 'Aufgaben' }).first(),
        ).toBeVisible();
        await page.goto(address + 'kaltakquise');
        await expect(
          page.getByRole('heading', { name: 'Zugriff verweigert' }),
        ).toBeVisible();
        await expect(page.locator('body')).not.toContainText('crm-sales-round');
        await expect(page.getByText(firm)).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: 'Datenimport' }),
        ).toHaveCount(0);
        await capture('source');
        await page.goBack();
        await expect(
          page.getByRole('heading', { name: 'Aufgaben' }).first(),
        ).toBeVisible();
        await capture('back');
      });
      await check(width, 'relation', async (page, capture) => {
        await page.goto(address + 'kaltakquise');
        await expect(
          page.getByRole('combobox', { name: 'Mandat' }),
        ).toHaveValue('Synthetisches Mandat');
        if (process.env.PROFIL150_REUSE_BUNDLE === '1')
          await page.addStyleTag({
            path: 'client/pages/settings/office-acquisition.css',
          });
        await page.getByRole('tab', { name: 'Kontakte', exact: true }).click();
        const contact = page.getByRole('link', { name: person, exact: true });
        await expect(contact).toBeVisible();
        await capture('people');
        await contact.click();
        const potential = page.getByRole('tab', {
          name: 'Potenzial',
          exact: true,
        });
        await expect(potential).toBeVisible();
        await capture('person');
        await potential.click();
        const research = page.getByRole('heading', {
          name: 'Einkaufszuständigkeit & Recherche',
        });
        await expect(research).toBeVisible();
        await capture('person-research');
        await page
          .getByRole('button', {
            name: 'Original-Klassifizierungen und Quellen',
          })
          .click();
        await capture('sources');
        await page.goto(address + 'companies/' + company.id);
        await potential.click();
        await expect(
          page.getByRole('heading', { name: 'Recherche & Firmenpotenzial' }),
        ).toBeVisible();
        await capture('company-research');
        await page
          .getByRole('button', {
            name: /Original-Klassifizierungen & Rechercheprofil/,
          })
          .click();
        const source = page.getByRole('button', { name: /Quelle · Nord/ });
        await source.click();
        await capture('source-open');
        const personLink = page
          .getByRole('link', { name: new RegExp(person) })
          .filter({ visible: true })
          .first();
        await personLink.click();
        await expect(potential).toBeVisible();
        await capture('from-company');
        await page.goBack();
        await expect(
          page.getByRole('heading', { name: 'Recherche & Firmenpotenzial' }),
        ).toBeVisible();
        await capture('return');
      });
      await check(width, 'task', async (page, capture) => {
        const url =
          address +
          'tasks?view=list&scope=all&status=open&search=Materialpr%C3%BCfung';
        await page.goto(url);
        const entry = page
          .locator('a[href*="/tasks/' + task.id + '"]')
          .filter({ visible: true })
          .first();
        await expect(entry).toBeVisible();
        await capture('filtered');
        const filtered = page.url();
        await entry.click();
        await expect(
          page
            .getByText(name, { exact: true })
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await capture('due');
        await page.goBack();
        await expect(page).toHaveURL(filtered);
        await expect(entry).toBeVisible();
        await capture('return');
        await page.goto(
          address + 'tasks?view=list&scope=all&status=open&search=Leerprobe',
        );
        await expect(page.getByText(/Keine Ergebnisse/).first()).toBeVisible();
        await capture('no-match');
        await page
          .getByRole('button', { name: 'Filter zurücksetzen', exact: true })
          .first()
          .click();
        await expect(entry).toBeVisible();
        await capture('reset');
      });
    }
  } finally {
    await browser.close();
  }
  if (failures.length) throw new AggregateError(failures);
} finally {
  await backend.close();
}
