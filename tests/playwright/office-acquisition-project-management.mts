import { randomUUID } from 'node:crypto';
import {
  chromium,
  expect as playwrightExpect,
  type Locator,
  type Page,
} from '@playwright/test';
import { mandate, origin, setup } from './c-access-backend.mts';
import { editorSession, mutate } from './office-editor-lifecycle-api.js';
import { desktopBrowser, desktopNavigation } from './office-visual-proof.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import {
  mailContextData,
  profileDraft,
} from '../logic/helpers/coding06-mail-context.js';

const expect = playwrightExpect.configure({ timeout: 15000 });
const backend = await setup();
const endpoint = '/workspace/acquisition/projects';
try {
  const { app } = backend;
  const admin = await editorSession(app);
  const permissions = await mailContextData<{ roleScopes: { app: string[] } }>(
    admin.fetch('/users/' + admin.user.id),
  );
  await mailContextData(
    mutate(
      admin,
      '/users/' + admin.user.id,
      {
        roleScopes: {
          app: [...permissions.roleScopes.app, 'crm-sales-manager'],
        },
      },
      'PATCH',
    ),
  );
  const company = await mailContextData<{ id: string; name: string }>(
    mutate(admin, '/companies', { name: 'Synthetische Nordwerke' }),
    201,
  );
  const contact = await mailContextData<{ id: string; name: string }>(
    mutate(admin, '/contacts', {
      name: 'Synthetische Kontaktperson',
      companyId: company.id,
    }),
    201,
  );
  const query = app.database.query();
  await query
    .insertInto('officeAcqMembers')
    .values({
      id: randomUUID(),
      mandateId: mandate,
      companyId: company.id,
      externalId: 'NORD',
      industry: 'Hydraulik',
    })
    .execute();
  await query
    .insertInto('officeAcqPeople')
    .values({
      id: randomUUID(),
      mandateId: mandate,
      companyId: company.id,
      contactId: contact.id,
      externalId: 'PERSON',
    })
    .execute();
  const manual = randomUUID();
  const developer = randomUUID();
  for (const [id, name] of [
    [manual, 'Regionalvertrieb'],
    [developer, 'Kontaktrückgewinnung'],
  ]) {
    const profile = {
      ...profileDraft(backend.accounts[0], name),
      id,
      scope: mandate,
      accounts: [],
      companies: [company.id],
      contacts: [contact.id],
    };
    await query
      .insertInto('officeProfileBindings')
      .values({
        id,
        scope: mandate,
        ownerId: admin.user.id,
        revision: 1,
        config: JSON.stringify(profile),
      })
      .execute();
  }
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      ...desktopBrowser,
      locale: 'de-DE',
      viewport: { width: 1440, height: 900 },
    });
    const { unexpected } = await mountOffice(page, app, surface, admin);
    // The application harness only forwards preapproved writes. Forward these
    // tested writes to the real router and nowhere outside the isolated app.
    await page.route(
      /\/api\/workspace\/acquisition\/projects(?:\/(?:run|follow))?$/u,
      async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') return route.fallback();
        const headers = new Headers(await request.allHeaders());
        headers.set('Cookie', admin.cookie);
        const body = request.postDataBuffer();
        const response = await app.fetch(
          new Request(request.url(), {
            method: 'POST',
            headers,
            ...(body && { body: Uint8Array.from(body) }),
          }),
        );
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      },
    );
    const url = origin + surface.base;
    const projectResponse = (page: Page) =>
      page.waitForResponse(
        (response) =>
          response.url().endsWith(endpoint) &&
          response.request().method() === 'POST',
      );
    async function apply(dialog: Locator, action: string, via: string) {
      const field = dialog.getByRole('textbox', { name: 'Projektname' });
      await expect(dialog.locator('#wish12')).toBeHidden();
      expect((await field.boundingBox())?.width).toBeGreaterThan(240);
      const preview = projectResponse(page);
      await dialog.getByRole('button', { name: action, exact: true }).click();
      const proof = await preview;
      expect(proof.status(), await proof.text()).toBe(200);
      expect(proof.request().postDataJSON().via).toBe(via);
      await expect(
        dialog.getByRole('heading', { name: 'Berechtigte Vorschau' }),
      ).toBeVisible();
      await expect(dialog.locator('#wish12')).toBeHidden();
      await expect(
        dialog.getByRole('textbox', { name: 'Projektname' }),
      ).toBeHidden();
      const bounds = await dialog
        .getByRole('heading', { name: 'Berechtigte Vorschau' })
        .boundingBox();
      expect(bounds?.width).toBeGreaterThan(240);
      if (process.env.OFFICE_PROOF === '1') {
        await dialog
          .getByRole('button', { name: 'Geprüfte Änderung bestätigen' })
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: 'node_modules/.tmp/p181/review-' + via + '.png',
          animations: 'disabled',
        });
      }
      const saving = projectResponse(page);
      await dialog
        .getByRole('button', { name: 'Geprüfte Änderung bestätigen' })
        .click();
      const saved = await saving;
      expect(saved.status(), await saved.text()).toBe(200);
      await expect(
        dialog.getByText('Projektänderung bestätigt.'),
      ).toBeVisible();
      return (await saved.json()).data as { id: string; revision: number };
    }
    await desktopNavigation(page, url, 'settings?profile=' + manual);
    await page
      .getByRole('button', { name: 'Kaltakquiseprojekte', exact: true })
      .click();
    let dialog = page.getByRole('dialog', { name: 'Kaltakquiseprojekte' });
    await dialog.getByRole('button', { name: 'Neues Projekt' }).click();
    const name = dialog.getByRole('textbox', { name: 'Projektname' });
    await name.fill('Nordregion');
    await dialog
      .getByRole('textbox', { name: 'Ziel' })
      .fill('Akquise in der Nordregion');
    const companies = dialog.getByRole('combobox', { name: 'Einzelfirmen' });
    await companies.fill('Nordwerke');
    await page.getByRole('option', { name: company.name }).click();
    await dialog.getByRole('button', { name: /Anbieterwissen/ }).click();
    await dialog.getByRole('button', { name: 'Wissen hinzufügen' }).click();
    await dialog
      .getByRole('region', { name: 'Wissenseintrag' })
      .getByRole('textbox', { name: 'Bezeichnung' })
      .fill('Materialliste');
    const knowledge = dialog.getByRole('region', { name: 'Materialliste' });
    await knowledge
      .getByRole('textbox', { name: 'Beleg oder Fundstelle' })
      .fill('Freigabe H1');
    await knowledge
      .getByRole('textbox', { name: 'Bestätigtes Wissen' })
      .fill('Hydraulische Drehteile nach Zeichnung');
    await dialog.getByRole('button', { name: /^Skills/u }).click();
    await dialog.getByRole('button', { name: 'Skill hinzufügen' }).click();
    await dialog
      .getByRole('region', { name: 'Skill', exact: true })
      .getByRole('textbox', { name: 'Bezeichnung' })
      .fill('Werkstoffprüfung');
    const skill = dialog.getByRole('region', {
      name: 'Werkstoffprüfung',
      exact: true,
    });
    await skill
      .getByRole('textbox', { name: 'Vorgehensweise und Prüfkriterien' })
      .fill('Merkmal: Hydraulik → Hydraulikprofil passt\nPrüfe: Werkstoff');
    await dialog
      .getByRole('button', { name: /Ausführbare Fähigkeiten/ })
      .click();
    async function addStep(name: string, type: 'Ablauf' | 'Automatisierung') {
      await dialog
        .getByRole('button', { name: 'Fähigkeit hinzufügen' })
        .click();
      await dialog
        .getByRole('region', { name: 'Fähigkeit', exact: true })
        .getByRole('textbox', { name: 'Bezeichnung' })
        .fill(name);
      const step = dialog.getByRole('region', { name, exact: true });
      await step.getByRole('combobox', { name: 'Art der Fähigkeit' }).click();
      await page.getByRole('option', { name: type, exact: true }).click();
      await step.getByRole('combobox', { name: 'Zugeordneter Skill' }).click();
      await page
        .getByRole('option', { name: 'Werkstoffprüfung', exact: true })
        .click();
      if (type === 'Automatisierung') {
        await step
          .getByRole('combobox', { name: 'Zielfeld für das Ergebnis' })
          .click();
        await page
          .getByRole('option', { name: 'Aufgabenvorschlag', exact: true })
          .click();
        await step.getByRole('combobox', { name: 'Auslöser' }).click();
        await page
          .getByRole('option', { name: 'Bei Prüfung', exact: true })
          .click();
        await step
          .getByRole('combobox', { name: 'Nach diesem manuellen Schritt' })
          .click();
        await page
          .getByRole('option', { name: 'Firmenanalyse', exact: true })
          .click();
      }
      await step.getByRole('switch').click();
    }
    await addStep('Firmenanalyse', 'Ablauf');
    await addStep('Beleglücken prüfen', 'Automatisierung');
    const first = await apply(dialog, 'Aktivieren', 'editor');

    await dialog.getByRole('button', { name: 'Neues Projekt' }).click();
    await dialog
      .getByRole('textbox', { name: 'Projektname' })
      .fill('Übernommener Ablauf');
    await dialog
      .getByRole('button', { name: /Ausführbare Fähigkeiten/ })
      .click();
    await dialog
      .getByRole('button', { name: 'Fähigkeit aus Projekt übernehmen' })
      .click();
    await dialog.getByRole('combobox', { name: 'Quellprojekt' }).click();
    await page.getByRole('option', { name: 'Nordregion', exact: true }).click();
    await dialog
      .getByRole('combobox', { name: 'Zu übernehmende Fähigkeit' })
      .click();
    await page
      .getByRole('option', { name: 'Firmenanalyse', exact: true })
      .click();
    await dialog
      .getByRole('textbox', { name: 'Name der übernommenen Fähigkeit' })
      .fill('Firmenanalyse Vorlage');
    await dialog
      .getByRole('textbox', { name: 'Name des übernommenen Skills' })
      .fill('Werkstoffprüfung Vorlage');
    await dialog
      .getByRole('button', { name: 'In Entwurf übernehmen', exact: true })
      .click();
    await expect(
      dialog
        .getByRole('region', { name: 'Firmenanalyse Vorlage' })
        .getByRole('switch'),
    ).not.toBeChecked();
    const reused = await apply(dialog, 'Entwurf speichern', 'editor');

    await desktopNavigation(page, url, 'settings?profile=' + developer);
    await page.getByRole('button', { name: 'Entwickler', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Einstellungen-Entwickler' });
    await dialog
      .getByRole('button', {
        name: 'Kaltakquiseprojekt mit Entwickler gestalten',
      })
      .click();
    await dialog.getByRole('button', { name: 'Neues Projekt' }).click();
    await dialog
      .getByRole('textbox', { name: 'Auftrag an den Entwickleragenten' })
      .fill(
        [
          'Projektname: Rückgewinnung',
          'Kontakte: Synthetische Kontaktperson',
          'Einzelfirmen: Synthetische Nordwerke',
          'Ziel: Ansprechpartner wiederfinden',
          'Anbieterwissen: Rollenprofil | Zuständigkeit nach Wechsel bestätigen | Freigabe P2 | | Aktiviert',
          'Skills: Zuständigkeit prüfen | Prüfe: Zuständigkeit | Aktiviert',
          'Ausführbare Fähigkeiten: Ansprechpartner prüfen | Agent | Zuständigkeit prüfen | Kontakte | Antwortbriefing | Manuell | Aktiviert',
          'Ausführbare Fähigkeiten: Klärungsbedarf erfassen | Automatisierung | Zuständigkeit prüfen | Kontakte | Aufgabenvorschlag | Bei Prüfung | Aktiviert | Ansprechpartner prüfen',
        ].join('\n'),
      );
    await dialog
      .getByRole('button', { name: 'Auftrag in Entwurf übernehmen' })
      .click();
    await expect(dialog.getByRole('textbox', { name: 'Ziel' })).toHaveValue(
      'Ansprechpartner wiederfinden',
    );
    const ask = dialog.getByRole('textbox', {
      name: 'Auftrag an den Entwickleragenten',
    });
    const answer = async (name: string) =>
      dialog.getByRole('button', { name, exact: true }).click();
    await ask.pressSequentially(
      'Bitte prüfe, ob PET und Verpackung belegt sind. Danach möchte ich nachfassen.',
    );
    await answer('Auftrag besprechen');
    await answer('Kontakte');
    await answer('Vorherige Antwort ändern');
    await answer('Einzelfirmen');
    await answer('Ablauf');
    await answer('Chancenvorschlag');
    await answer('Aktiviert');
    await answer('Vorschlag in den Entwurf übernehmen');
    const second = await apply(dialog, 'Aktivieren', 'developer');

    const listing = await mailContextData<{
      projects: {
        id: string;
        name: string;
        profileId: string;
        definition: unknown;
      }[];
    }>(admin.fetch(endpoint));
    expect(listing.projects).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: first.id,
          name: 'Nordregion',
          profileId: manual,
        }),
        expect.objectContaining({
          id: second.id,
          name: 'Rückgewinnung',
          profileId: developer,
        }),
      ]),
    );
    const manualProjects = await mailContextData<typeof listing>(
      admin.fetch(endpoint + '?' + new URLSearchParams({ profileId: manual })),
    );
    const transfer = manualProjects.projects.find(({ id }) => id === reused.id);
    expect(transfer?.definition).toMatchObject({
      name: 'Übernommener Ablauf',
      companies: [],
      chats: [],
      process: {
        knowledge: [],
        skills: [{ name: 'Werkstoffprüfung Vorlage', active: false }],
        steps: [
          {
            name: 'Firmenanalyse Vorlage',
            skill: 'Werkstoffprüfung Vorlage',
            active: false,
          },
        ],
      },
    });
    for (const [saved, name, profile] of [
      [first, 'Nordregion', manual],
      [second, 'Rückgewinnung', developer],
    ] as const) {
      const path =
        'kaltakquise?' +
        new URLSearchParams({ projectId: saved.id, profileId: profile });
      await desktopNavigation(page, url, path);
      await expect(
        page.getByRole('combobox', { name: 'Arbeitsprofil' }),
      ).toHaveValue(
        profile === manual ? 'Regionalvertrieb' : 'Kontaktrückgewinnung',
      );
      const listing = await mailContextData<{ rows: { id: string }[] }>(
        admin.fetch('/' + path.replace('kaltakquise', 'workspace/acquisition')),
      );
      expect(listing.rows.map(({ id }) => id)).toEqual([company.id]);
      await page.getByRole('button', { name: /Projektabläufe/ }).click();
      await page
        .getByRole('button', { name: 'Ergebnis prüfen', exact: true })
        .click();
      const manualRun = profile === manual;
      await expect(
        page.getByRole('heading', {
          name: manualRun
            ? 'Bewertung · Firmenanalyse'
            : 'Antwortbriefing · Ansprechpartner prüfen',
        }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', {
          name: manualRun
            ? 'Aufgabenvorschlag · Beleglücken prüfen'
            : 'Aufgabenvorschlag · Klärungsbedarf erfassen',
        }),
      ).toBeVisible();
      await expect(
        page
          .getByText(
            manualRun
              ? 'Werkstoff · Beleg fehlt'
              : 'Zuständigkeit · Beleg fehlt',
            { exact: true },
          )
          .first(),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Beleg und Grundlagen' }).click();
      await expect(
        page.getByText(manualRun ? 'Freigabe H1' : 'Freigabe P2', {
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Im Projekt dokumentieren' })
        .click();
      await expect(page.getByText(/Dokumentiert ·/u)).toBeVisible();
      if (manualRun) {
        const createTask = page.getByRole('button', {
          name: 'Aufgabe anlegen',
          exact: true,
        });
        await createTask.click();
        await page
          .getByRole('textbox', { name: 'Bezeichnung', exact: true })
          .fill('Werkstoff nachprüfen');
        await page.getByText('Datum wählen', { exact: true }).click();
        await page
          .locator('button[data-day]')
          .filter({ hasText: /^15$/u })
          .first()
          .click();
        await page.getByLabel(/Uhrzeit für Wiedervorlage/).fill('11:15');
        const response = page.waitForResponse((r) =>
          r.url().endsWith('/acquisition/projects/follow'),
        );
        await createTask.click();
        const result = await response;
        expect(result.status(), await result.text()).toBe(200);
        await expect(
          page.getByRole('link', { name: 'Werkstoff nachprüfen', exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('link', { name: /Im Kalender öffnen · Werkstoff/ }),
        ).toBeVisible();
      }
      if (!manualRun) {
        await page
          .getByRole('combobox', { name: 'Ausführbare Fähigkeiten' })
          .click();
        await page
          .getByRole('option', { name: 'Ablauf · PET + Verpackung' })
          .click();
        await page
          .getByRole('button', { name: 'Ergebnis prüfen', exact: true })
          .click();
        await expect(
          page.getByText('PET · Beleg fehlt', { exact: true }).first(),
        ).toBeVisible();
        await expect(
          page.getByText('Verpackung · Beleg fehlt', { exact: true }).first(),
        ).toBeVisible();
        await page
          .getByRole('button', { name: 'Im Projekt dokumentieren' })
          .click();
        await expect(page.getByText(/Dokumentiert ·/u)).toBeVisible();
        const createChance = page.getByRole('button', {
          name: 'Verkaufschance anlegen',
          exact: true,
        });
        await createChance.click();
        await page
          .getByRole('textbox', { name: 'Bezeichnung', exact: true })
          .fill('Muster anfragen');
        await page.getByText('Datum wählen', { exact: true }).click();
        await page
          .locator('button[data-day]')
          .filter({ hasText: /^15$/u })
          .first()
          .click();
        await expect(createChance).toBeDisabled();
        await page
          .getByLabel(/Belegter Bedarf aus dem Original/)
          .fill('Synthetische Anfrage T02, Muster für Verpackung');
        const result = page.waitForResponse((r) =>
          r.url().endsWith('/acquisition/projects/follow'),
        );
        await createChance.click();
        expect((await result).status()).toBe(200);
        await expect(
          page.getByRole('link', { name: 'Muster anfragen', exact: true }),
        ).toBeVisible();
      }
      await page
        .getByRole('button', { name: 'Kaltakquise einrichten' })
        .click();
      const management = page.getByRole('dialog', {
        name: 'Kaltakquiseprojekte',
      });
      await expect(
        management.getByRole('textbox', { name: 'Projektname' }),
      ).toHaveValue(name);
      if (process.env.OFFICE_PROOF === '1') {
        await page.screenshot({
          path: 'node_modules/.tmp/p181/project-' + name + '.png',
          animations: 'disabled',
        });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      expect(
        await management.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await management.getByRole('button', { name: 'Zur Kaltakquise' }).click();
      await expect(
        page.getByRole('combobox', { name: 'Arbeitsprofil' }),
      ).toHaveValue(
        profile === manual ? 'Regionalvertrieb' : 'Kontaktrückgewinnung',
      );
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await desktopNavigation(page, url, 'settings?profile=' + manual);
    await page.getByRole('button', { name: 'Entwickler', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'Einstellungen-Entwickler' });
    await answer('Kaltakquiseprojekt mit Entwickler gestalten');
    await dialog
      .getByRole('combobox', { name: 'Projekt', exact: true })
      .click();
    await page.getByRole('option', { name: 'Nordregion', exact: true }).click();
    await expect(
      dialog.getByRole('textbox', { name: 'Projektname' }),
    ).toHaveValue('Nordregion');
    await dialog
      .getByRole('textbox', { name: 'Auftrag an den Entwickleragenten' })
      .pressSequentially(
        'Prüfe bei den Firmen, ob Drehteile und Pressteile belegt sind. Schlage eine Wiedervorlage vor.',
      );
    await answer('Auftrag besprechen');
    await expect(
      dialog.getByRole('button', { name: 'Aktivieren', exact: true }),
    ).toBeDisabled();
    await answer('Agent');
    await answer('Aktiviert');
    await answer('Vorschlag in den Entwurf übernehmen');
    const changed = await apply(dialog, 'Aktivieren', 'developer');
    expect(changed.id).toBe(first.id);
    expect(changed.revision).toBeGreaterThan(first.revision);
    await desktopNavigation(
      page,
      url,
      'kaltakquise?' +
        new URLSearchParams({ projectId: first.id, profileId: manual }),
    );
    await page.getByRole('button', { name: /Projektabläufe/ }).click();
    await page
      .getByRole('combobox', { name: 'Ausführbare Fähigkeiten' })
      .click();
    await expect(
      page.getByRole('option', { name: 'Firmenanalyse', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('option', { name: 'Agent · Drehteile + Pressteile' })
      .click();
    await page
      .getByRole('button', { name: 'Ergebnis prüfen', exact: true })
      .click();
    for (const term of ['Drehteile', 'Pressteile'])
      await expect(
        page.getByText(term + ' · Beleg fehlt', { exact: true }).first(),
      ).toBeVisible();
    await expect(
      page.getByRole('heading', {
        name: /Aufgabenvorschlag · Automatisierung/,
      }),
    ).toBeVisible();
    expect(
      unexpected.filter((value) => !value.includes('/api/auth/get-session')),
    ).toEqual([]);
    console.log(
      'ACQ184 desktop browser passed. Typed decisions, revised selection, stored workflows, linked task and opportunity, isolated skills.',
    );
  } finally {
    await browser.close();
  }
} finally {
  await backend.close();
}
