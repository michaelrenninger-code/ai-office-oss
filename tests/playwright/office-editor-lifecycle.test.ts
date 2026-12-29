import { chooseTransferOption } from './transfer-select.js';
import { databaseManagerToken } from '@nocobase/db';
import { fixture as replyFixture } from '../logic/helpers/office-b-fixture.js';
import { setup as prepareReply } from '../logic/helpers/office-response-fixture.js';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { userPreferencesServiceToken } from '@nocobase/app-plugin-users/server/tokens';
import type { TestApp } from '@nocobase/app-testing/server';
import type { AgentSnapshot } from '../../client/pages/settings/office-agent-editor.js';
import {
  step,
  sourceDefaults,
  type Definition,
  type FlowProposalInput,
  type Version,
} from '../../client/pages/settings/office-draft.js';
import {
  agents,
  buildEditorFixture,
  data,
  editorSession,
  flows,
  installEditorFixture,
  mutate,
  origin,
  preferences,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { reviewDraft } from './helpers/office-review.mjs';

test.use({ viewport: { width: 1280, height: 720 } });

const workflowAgent = 'Synthetischer Prüfassistent';

let app: TestApp;
let assets: Awaited<ReturnType<typeof buildEditorFixture>>;

test.beforeAll(async () => {
  assets = await buildEditorFixture();
  app = await startEditorTestApp();
});

test.afterAll(async () => {
  await app?.close();
});

async function setup(
  page: Page,
  area: 0 | 1,
  subject: string,
  options?: Parameters<typeof installEditorFixture>[4],
  seedAgent = subject === 'Bestellprüfung Muster',
) {
  page.setDefaultTimeout(10_000);
  const session = await editorSession(app);
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: 'Synthetische Editorabnahme · ' + subject,
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  if (area === 0) {
    await data(
      await mutate(
        session,
        preferences + '/office.r14.' + profileId + '.5.0',
        {
          value: {
            'Rolle der Testperson': 'Team',
            'Aktionen je Profil': 'Freigeben',
          },
          expectedUserId: session.user.id,
        },
        'PUT',
      ),
    );
  }
  if (seedAgent) {
    // A definition stored before revision enforcement is still selectable.
    const nativePreferences = app.application.container.resolve(
      userPreferencesServiceToken,
    );
    await nativePreferences.set(
      session.user.id,
      'office.r14.' + profileId + '.1.0.000000000001',
      {
        Name: workflowAgent,
        Aufgabe: 'Bestellangaben prüfen',
        Modell: 'Lokal',
        Anweisung: 'Nur freigegebene synthetische Eingaben prüfen.',
        Skills: 'Abgleich',
        Aktionen: 'lesen, vorschlagen',
      },
    );
  }
  const url = origin + '/settings?area=' + area + '&profile=' + profileId;
  const unexpected = await installEditorFixture(
    page,
    app,
    assets,
    session,
    options,
  );
  try {
    await page.goto(url);
    await expect(
      page.getByRole('heading', {
        name: area === 0 ? 'Abläufe' : 'Fachagenten',
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Fachprofil wechseln' }),
    ).toContainText('Synthetische Editorabnahme · ' + subject);
  } catch (error) {
    throw new Error('Editor failed to load. ' + unexpected.join(' | '), {
      cause: error,
    });
  }
  return { session, profileId, unexpected, url };
}

const openTab = (page: Page, label: string) =>
  page
    .getByRole('button', { name: label, exact: true })
    .and(page.locator('[data-f7="tab"]'))
    .click();

const flowName = (page: Page) => page.locator('[data-k="name"]');
const instructions = (page: Page) => page.locator('#flow-steps');
const saveDraft = (page: Page) =>
  page.getByRole('button', { name: 'Entwurf speichern', exact: true });

function record(page: Page, name: string) {
  return page.locator('.record8').filter({
    has: page.getByRole('heading', { name, exact: true }),
  });
}

function waitForSave(page: Page, endpoint: string, method = 'POST') {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.includes(endpoint) &&
      response.request().method() === method,
  );
}

for (const [index, kind, name] of [
  [0, 'automation', 'Interne Mengenregel'],
  [1, 'workflow', 'Bestellprüfung Muster'],
  [2, 'chat', 'Fachchat Musteranfrage'],
] as const) {
  test(
    kind + ' creates, reopens, revises, copies and discards a manual draft',
    async ({ page }) => {
      const { session, profileId, unexpected } = await setup(page, 0, name);
      const list = () =>
        page
          .locator('.launch')
          .nth(index)
          .getByRole('button', { name: 'Bestehende', exact: true })
          .click();
      const button = (label: string) =>
        record(page, name).getByRole('button', { name: label, exact: true });
      const versions = async () =>
        (await data<Version[]>(await session.fetch(flows))).filter(
          (version) => version.definition.profileId === profileId,
        );
      const versionedInstructions = 'Nur synthetische Angaben prüfen.';

      await page
        .locator('.launch')
        .nth(index)
        .getByRole('button', { name: 'Neu erstellen', exact: true })
        .click();
      await flowName(page).fill(name);
      await openTab(page, 'Schritte');
      await instructions(page).fill(versionedInstructions);
      if (kind === 'workflow') {
        await page
          .getByRole('button', { name: 'Schrittfolge bearbeiten', exact: true })
          .click();
        await page
          .getByRole('button', { name: '1 · Agent · auswählen', exact: true })
          .click();
        await page
          .locator(
            '[data-field8="steps.0.agent"] [data-slot="collapsible-trigger"]',
          )
          .click();
        await page
          .getByRole('button', { name: workflowAgent, exact: true })
          .click();
      }
      await openTab(page, 'Ergebnis');
      await page
        .locator('[data-field8="outputs"] [data-slot="collapsible-trigger"]')
        .click();
      await page.locator('[data-v="outputs|O1"]').click();
      await saveDraft(page).click();
      await expect(record(page, name)).toContainText('V1');

      await page.reload();
      await list();
      await button('Bearbeiten').click();
      await expect(flowName(page)).toHaveValue(name);
      await openTab(page, 'Schritte');
      await expect(instructions(page)).toHaveValue(versionedInstructions);
      await instructions(page).fill('Musterangaben einzeln prüfen.');
      await saveDraft(page).click();
      await expect(record(page, name)).toContainText('V2');

      await button('Bearbeiten').click();
      await openTab(page, 'Versionen');
      await page
        .getByRole('button', { name: 'Stand öffnen · V1 · ' + name })
        .click();
      await openTab(page, 'Schritte');
      await expect(instructions(page)).toHaveValue(versionedInstructions);
      await saveDraft(page).click();
      await expect(record(page, name)).toContainText('V3');

      await button('Kopieren').click();
      await expect(flowName(page)).toHaveValue(name + ' · Kopie');
      await saveDraft(page).click();
      await expect(record(page, name + ' · Kopie')).toContainText('V1');

      await button('Bearbeiten').click();
      await flowName(page).fill(name + ' Verwerfen');
      await page.locator('.cancel-editor').click();
      await expect(
        page.getByRole('alertdialog', { name: 'Bearbeitung verlassen?' }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Verwerfen', exact: true })
        .click();
      await expect(record(page, name)).toContainText('V3');
      const stored = await versions();
      const original = stored.filter(
        (version) => version.definition.name === name,
      );
      expect(original.map((version) => version.revision).sort()).toEqual([
        1, 2, 3,
      ]);
      const v3 = original.find((version) => version.revision === 3)!;
      expect(v3).toMatchObject({
        active: false,
        definition: {
          kind,
          instructions: versionedInstructions,
          goals: ['O1'],
        },
      });
      const duplicate = stored.find(
        (version) => version.definition.name === name + ' · Kopie',
      );
      expect(duplicate).toMatchObject({
        revision: 1,
        active: false,
        definition: { kind, instructions: versionedInstructions },
      });
      expect(duplicate?.flowId).not.toBe(v3.flowId);
      expect(stored).toHaveLength(4);

      await test.step('Confirm and pause a local test revision', async () => {
        const row = record(page, name);
        await button('Für Test aktivieren').click();
        const confirmation = row.getByRole('button', {
          name: 'Aktivierung bestätigen',
        });
        await expect(confirmation).toBeDisabled();
        const reviewed = waitForSave(page, flows + '/checkRevision');
        await row.locator('[data-review-revision]').click();
        const response = await reviewed;
        const body = await response.text();
        expect(response.status(), body).toBe(200);
        expect(JSON.parse(body).data, body).toMatchObject({ passed: true });
        await expect(confirmation).toBeEnabled();
        const scope = row.getByRole('region', { name: 'Umfang der Bestätigung' });
        await expect(scope).toContainText('V3');
        await expect(scope).toContainText(name);
        await expect(scope).toContainText('Manuellen Testbetrieb freigeben');
        expect(
          (await versions()).find(
            (v) => v.flowId === v3.flowId && v.revision === 3,
          )?.active,
        ).toBe(false);
        await confirmation.click();
        await expect(row).toContainText('Test aktiv');
        await button('Bearbeiten').click();
        await openTab(page, 'Versionen');
        await page
          .getByRole('button', { name: 'Pausieren', exact: true })
          .click();
        await page
          .getByRole('button', { name: 'Aussetzen bestätigen', exact: true })
          .click();
        await expect(
          page.getByRole('button', {
            name: 'Für Test aktivieren',
            exact: true,
          }),
        ).toBeVisible();
        expect(
          (await versions()).find(
            (v) => v.flowId === v3.flowId && v.revision === 3,
          )?.active,
        ).toBe(false);
        await page.locator('.cancel-editor').click();
      });

      if (kind === 'workflow') {
        await button('Bearbeiten').click();
        await openTab(page, 'Schritte');
        await instructions(page).fill('Ältere Eingabe aus Browser.');
        const secondSession = await editorSession(app);
        const concurrent = await data<Version>(
          await mutate(secondSession, flows, {
            flowId: v3.flowId,
            expectedRevision: v3.revision,
            definition: {
              ...v3.definition,
              instructions: 'Neuere Eingabe aus zweiter Sitzung.',
            },
          }),
        );
        expect(concurrent.revision).toBe(4);
        const outcome = waitForSave(page, flows);
        await saveDraft(page).click();
        expect((await outcome).status()).toBe(409);
        await expect(
          page.getByText('Speichern oder Prüfung fehlgeschlagen'),
        ).toBeVisible();
        await expect(instructions(page)).toHaveValue(
          'Ältere Eingabe aus Browser.',
        );
        const latest = (await versions())
          .filter((v) => v.flowId === v3.flowId)
          .sort((a, b) => b.revision - a.revision)[0];
        expect(latest).toMatchObject({ ...concurrent });
      }
      expect(unexpected).toEqual([]);
    },
  );
}

const agentPrompt = (page: Page) =>
  page.getByRole('textbox', { name: 'Anweisung', exact: true });
const agentName = (page: Page) =>
  page.getByRole('textbox', { name: 'Name', exact: true });
const agentTask = (page: Page) =>
  page.getByRole('textbox', { name: 'Aufgabe', exact: true });
const agentRow = (page: Page, name: string) =>
  page.locator('[data-r9-part="entry14"]').filter({
    has: page.getByRole('button', {
      name: new RegExp('^' + name + ' Sendungen'),
    }),
  });
const openAgent = (page: Page, name: string) =>
  agentRow(page, name)
    .getByRole('button', { name: new RegExp('^' + name + ' Sendungen') })
    .click();
const conflictPanel = (page: Page) =>
  page.getByRole('region', { name: 'Fassungen vergleichen' });
const model = (page: Page) =>
  page.locator('[data-field8="model"] [data-slot="collapsible-trigger"]');

async function chooseLocalModel(page: Page) {
  await model(page).click();
  await page.getByRole('button', { name: 'Lokal', exact: true }).click();
}

async function submitAgent(page: Page, status = 200, label = 'Übernehmen') {
  const waiting = waitForSave(page, agents);
  await page.getByRole('button', { name: label, exact: true }).click();
  const response = await waiting;
  expect(response.status(), await response.text()).toBe(status);
  return response;
}

async function createAgent(page: Page, name: string, instruction: string) {
  await page
    .getByRole('button', { name: 'Agent anlegen', exact: true })
    .click();
  await agentName(page).fill(name);
  await agentTask(page).fill('Sendungen prüfen');
  await agentPrompt(page).fill(instruction);
  await chooseLocalModel(page);
  await submitAgent(page);
}

test('agents use independent revisions in two browser sessions, with copy and archive conflicts', async ({
  page,
  browser,
}) => {
  const { session, profileId, unexpected, url } = await setup(
    page,
    1,
    'Fachagent',
  );
  const secondSession = await editorSession(app);
  const secondContext = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  try {
    const second = await secondContext.newPage();
    const unexpectedSecond = await installEditorFixture(
      second,
      app,
      assets,
      secondSession,
    );
    const name = 'Synthetischer Fachagent';
    const independent = 'Unabhängiger Fachagent';
    const prompt = 'Prüfe nur synthetische Bestellangaben.';
    const savedAgents = () =>
      session
        .fetch(agents + '?profileId=' + profileId)
        .then(data<AgentSnapshot[]>);

    const endpoint = agents + '?profileId=' + profileId;
    const unauthenticated = await app.fetch(
      new Request(origin + app.publicBasePath + '/api' + endpoint),
    );
    expect(unauthenticated.status).toBe(401);
    const credentials = {
      email: 'agent-editor-reader@example.test',
      password: 'synthetic-agent-reader-password',
    };
    const newReader = await mutate(session, '/users', {
      ...credentials,
      name: 'Synthetische Leserin',
      roleScopes: { app: [] },
    });
    expect(newReader.status, await newReader.text()).toBe(201);
    const reader = await editorSession(app, credentials);
    expect((await reader.fetch(endpoint)).status).toBe(403);
    const forbiddenSave = await mutate(reader, agents, {
      profileId,
      slot: 'aaaaaaaaaaaa',
      expectedUserId: reader.user.id,
      expected: null,
      action: 'save',
      value: {
        Name: 'Private Probe',
        Aufgabe: 'Lesen',
        Modell: 'Lokal',
        Anweisung: 'Nur prüfen',
      },
    });
    expect(forbiddenSave.status).toBe(403);

    await createAgent(page, name, prompt);
    await page.goto(url);
    await createAgent(page, independent, 'Zweite Definition.');
    await page.goto(url);
    await openAgent(page, name);
    await expect(agentPrompt(page)).toHaveValue(prompt);
    await expect(
      page.locator('.rail7').getByText('Sendungen prüfen', { exact: true }),
    ).toBeVisible();

    await agentPrompt(page).fill('Ungespeicherte Eingabe.');
    await page.reload();
    await expect(agentPrompt(page)).toHaveValue(prompt);

    await second.goto(url);
    await openAgent(second, name);
    await agentPrompt(page).fill('Ältere Eingabe aus Browser.');
    const concurrentPrompt = 'Neuere Eingabe aus zweiter Sitzung.';
    await agentTask(second).fill('Sendungen mit neuer Quellenprüfung');
    await agentPrompt(second).fill(concurrentPrompt);
    await submitAgent(second);
    await submitAgent(page, 409);
    await expect(agentPrompt(page)).toHaveValue('Ältere Eingabe aus Browser.');
    await expect(conflictPanel(page)).toContainText('V1');
    await expect(conflictPanel(page)).toContainText('V2');
    await expect(conflictPanel(page)).toContainText(concurrentPrompt);
    expect(
      (await savedAgents()).find((v) => v.value.Name === name)?.value.Anweisung,
    ).toBe(concurrentPrompt);
    await conflictPanel(page)
      .getByRole('button', {
        name: 'Meine Änderungen auf aktuelle Fassung übertragen',
      })
      .click();
    expect(
      (await savedAgents()).find((v) => v.value.Name === name)?.revision,
    ).toBe(2);

    await second.goto(url);
    await openAgent(second, independent);
    await agentPrompt(second).fill('Unabhängige Änderung im selben Profil.');
    await submitAgent(second);
    await submitAgent(page);
    const changed = (await savedAgents()).find((v) => v.value.Name === name)!;
    expect(changed).toMatchObject({
      revision: 3,
      archived: false,
      value: {
        Aufgabe: 'Sendungen mit neuer Quellenprüfung',
        Anweisung: 'Ältere Eingabe aus Browser.',
      },
    });

    await page.goto(url);
    await agentRow(page, name)
      .getByRole('button', { name: 'Kopieren', exact: true })
      .click();
    await expect(agentName(page)).toHaveValue(name + ' Kopie');
    await expect(model(page)).toContainText('Bitte wählen');
    await chooseLocalModel(page);
    await second.goto(url);
    await openAgent(second, name);
    await agentPrompt(second).fill(
      'Quellfassung nach dem Duplizieren geändert.',
    );
    await submitAgent(second);
    await submitAgent(page, 409);
    await expect(conflictPanel(page)).toContainText(
      'Quellfassung nach dem Duplizieren geändert.',
    );
    expect(await savedAgents()).toHaveLength(2);
    await conflictPanel(page)
      .getByRole('button', {
        name: 'Meine Änderungen auf aktuelle Fassung übertragen',
      })
      .click();
    await expect(agentName(page)).toHaveValue(name + ' Kopie');
    await expect(agentPrompt(page)).toHaveValue(
      'Quellfassung nach dem Duplizieren geändert.',
    );
    await submitAgent(page);
    const copy = (await savedAgents()).find(
      (v) => v.value.Name === name + ' Kopie',
    )!;
    expect(copy).toMatchObject({ revision: 1, archived: false });
    expect(copy.slot).not.toBe(changed.slot);

    await page.goto(url);
    const archiveRow = agentRow(page, name);
    await archiveRow
      .getByRole('button', { name: 'Archivieren', exact: true })
      .click();
    await second.goto(url);
    await openAgent(second, name);
    await agentPrompt(second).fill('Nach Auswahl zum Archivieren bearbeitet.');
    await submitAgent(second);
    await submitAgent(page, 409, 'Archivierung bestätigen');
    await expect(conflictPanel(page)).toContainText(
      'Nach Auswahl zum Archivieren bearbeitet.',
    );
    expect(
      (await savedAgents()).find((v) => v.slot === changed.slot)?.archived,
    ).toBe(false);
    await conflictPanel(page)
      .getByRole('button', {
        name: 'Aktuelle Fassung zur Archivierung auswählen',
      })
      .click();
    await submitAgent(page, 200, 'Archivierung bestätigen');
    await expect(archiveRow).toHaveCount(0);
    // An editor still open on the archived agent can recover its input as a new draft.
    await agentPrompt(second).fill(
      'Eigene Eingabe nach paralleler Archivierung.',
    );
    await submitAgent(second, 409);
    await expect(conflictPanel(second)).toContainText('Archiviert');
    await conflictPanel(second)
      .getByRole('button', { name: 'Als neuen Entwurf weiterbearbeiten' })
      .click();
    await expect(agentPrompt(second)).toHaveValue(
      'Eigene Eingabe nach paralleler Archivierung.',
    );
    expect(await savedAgents()).toHaveLength(3);
    await agentName(second).fill('Separater Wiederaufnahmeentwurf');
    await submitAgent(second);
    const final = await savedAgents();
    expect(final.find((v) => v.slot === changed.slot)).toMatchObject({
      revision: 6,
      archived: true,
    });
    const originalPreference =
      'office.r14.' + profileId + '.1.0.' + changed.slot;
    const archivePreference = 'office.r14.' + profileId + '.archive.1.0';
    const legacyOverwrite = {
      value: { ...changed.value, Anweisung: 'Veraltetes JavaScript' },
    };
    expect(
      (
        await mutate(
          secondSession,
          preferences + '/' + originalPreference,
          legacyOverwrite,
          'PUT',
        )
      ).status,
    ).toBe(409);
    const legacyDelete = await secondSession.fetch(
      preferences + '/' + originalPreference,
      {
        method: 'DELETE',
        headers: { Origin: origin },
      },
    );
    expect(legacyDelete.status).toBe(409);
    expect(
      (
        await mutate(
          secondSession,
          preferences,
          {
            [archivePreference]: {},
            'office.test-editor': 'unsafe mixed patch',
          },
          'PATCH',
        )
      ).status,
    ).toBe(409);
    const tooLarge = await mutate(
      secondSession,
      preferences,
      {
        'office.test-editor': 'x'.repeat(65 * 1024),
      },
      'PATCH',
    );
    expect(tooLarge.status).toBe(413);
    const currentPrefs = () =>
      secondSession.fetch(preferences).then(data<Record<string, unknown>>);
    expect((await currentPrefs())['office.test-editor']).toBeUndefined();
    await data(
      await mutate(
        secondSession,
        preferences,
        { 'office.test-editor': 'permitted' },
        'PATCH',
      ),
    );
    expect((await currentPrefs())['office.test-editor']).toBe('permitted');
    expect(
      (await savedAgents()).find((v) => v.slot === changed.slot),
    ).toMatchObject({ archived: true, revision: 6 });
    expect(final.find((v) => v.slot === copy.slot)?.archived).toBe(false);
    expect(final.find((v) => v.value.Name === independent)).toMatchObject({
      revision: 2,
      archived: false,
      value: { Anweisung: 'Unabhängige Änderung im selben Profil.' },
    });
    expect(
      (await data<Version[]>(await session.fetch(flows))).filter(
        (version) => version.definition.profileId === profileId,
      ),
    ).toEqual([]);
    expect([...unexpected, ...unexpectedSecond]).toEqual([]);
  } finally {
    await secondContext.close();
  }
});

test('agent retries a committed save after losing the response without creating another revision', async ({
  page,
}) => {
  const keys: string[] = [];
  const { session, profileId, unexpected } = await setup(
    page,
    1,
    'Antwortverlust',
    {
      loseAgentResponse(key) {
        keys.push(key);
        return keys.length === 1 || keys.length === 3;
      },
    },
  );
  const savedAgents = () =>
    session
      .fetch(agents + '?profileId=' + profileId)
      .then(data<AgentSnapshot[]>);
  await page
    .getByRole('button', { name: 'Agent anlegen', exact: true })
    .click();
  await agentName(page).fill('Fachagent mit Antwortverlust');
  await agentTask(page).fill('Sendungen prüfen');
  await agentPrompt(page).fill('Einmalig speichern.');
  await chooseLocalModel(page);
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(
    page.getByText('Die Speicherantwort fehlt.', { exact: false }),
  ).toBeVisible();
  expect(await savedAgents()).toMatchObject([
    { revision: 1, value: { Anweisung: 'Einmalig speichern.' } },
  ]);
  await agentPrompt(page).fill('Nach Antwortverlust ergänzt.');
  await submitAgent(page, 200, 'Denselben Vorgang wiederholen');
  await expect(
    page.getByText('Neuere Eingaben sind noch im Entwurf.', { exact: false }),
  ).toBeVisible();
  await expect(agentPrompt(page)).toHaveValue('Nach Antwortverlust ergänzt.');
  const saved = await savedAgents();
  expect(saved).toHaveLength(1);
  expect(saved[0].revision).toBe(1);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^\d{13}\.[a-f0-9-]{36}$/u);
  expect(keys[0]).toBe(keys[1]);
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(
    page.getByText('Die Speicherantwort fehlt.', { exact: false }),
  ).toBeVisible();
  expect((await savedAgents())[0].revision).toBe(2);

  await page.reload();
  await page
    .getByRole('button', { name: 'Speicherstand prüfen', exact: true })
    .click();
  await expect(
    page.getByText('Der ursprüngliche Vorgang ist bestätigt.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Übernehmen', exact: true }),
  ).toBeEnabled();
  await expect(agentPrompt(page)).toHaveValue('Nach Antwortverlust ergänzt.');
  expect((await savedAgents())[0].revision).toBe(2);
  expect(keys).toHaveLength(3);
  expect(unexpected).toEqual([]);
});

test('the agent editor confirms all current references and invalidates their existing test approval', async ({
  page,
}) => {
  const { session, profileId, unexpected, url } = await setup(
    page,
    1,
    'Geteilter Fachagent',
  );
  const name = 'Geteilter Prüfassistent';
  const legacyId = randomUUID();
  const native = app.application.container.resolve(userPreferencesServiceToken);
  await native.setMany(session.user.id, {
    ['office.r14.' + profileId + '.5.0']: {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Freigeben',
    },
    ['office.r14.' + profileId + '.1.0.000000000001']: {
      Name: name,
      Aufgabe: 'Sendungen prüfen',
      Modell: 'Lokal',
      Anweisung: 'Nur synthetische Eingaben prüfen.',
      Skills: 'Abgleich',
      Aktionen: 'lesen, vorschlagen',
      Kennung: legacyId,
    },
  });
  const snapshot = () =>
    session
      .fetch(agents + '?profileId=' + profileId)
      .then(data<AgentSnapshot[]>);
  const versions = () => session.fetch(flows).then(data<Version[]>);
  const save = (
    kind: Version['definition']['kind'],
    label: string,
    old?: Version,
    patch?: Partial<Version['definition']>,
  ) =>
    mutate(session, flows, {
      flowId: old?.flowId ?? randomUUID(),
      expectedRevision: old?.revision ?? 0,
      definition: {
        name: label,
        profileId,
        profileName: 'Synthetische Editorabnahme · Geteilter Fachagent',
        kind,
        start: kind === 'chat' ? 'dialog' : 'manual',
        event: '',
        instructions: 'Nur Beispieldaten prüfen.',
        goals: ['O1'],
        mapping: [],
        ...(kind === 'workflow'
          ? {
              steps: old?.definition.steps ?? [
                step('Agent', 'Testdaten prüfen', name),
                step('Zielaktion', 'Testdaten zur Prüfung anzeigen'),
              ],
            }
          : { agent: name }),
        ...patch,
      },
    }).then(data<Version>);

  const subject = (flow: Version, sequence = 0) => ({
    flowId: flow.flowId,
    profileId,
    revision: flow.revision,
    sequence,
  });
  async function activate(flow: Version, sequence = 0) {
    const target = subject(flow, sequence);
    const proof = await mutate(session, flows + '/checkRevision', target).then(
      data<{ passed: boolean; proofId: string }>,
    );
    expect(proof).toMatchObject({ passed: true });
    const result = await mutate(session, flows + '/state', {
      ...target,
      state: 'active',
      confirm: true,
      proofId: proof.proofId,
    }).then(data<{ sequence: number }>);
    return result.sequence;
  }
  function dispatch(flow: Version, sequence: number) {
    const chat = flow.definition.kind === 'chat';
    return mutate(session, flows + '/dispatch', {
      ...subject(flow, sequence),
      eventId: randomUUID(),
      startView: chat ? 16 : 4,
      trigger: chat ? 'dialog' : 'manual',
      source: 'Synthetische Sendung.',
      modelReply: 'Synthetische Testantwort.',
      facts: { matches: 1, elapsed: 1, signal: 'Keines' },
    });
  }

  const automationDraft = await save('automation', 'Historischer Stand');
  const automation = await save(
    'automation',
    'Automatische Mengenprüfung',
    automationDraft,
  );
  const workflow = await save('workflow', 'Bestellprüfung');
  const chat = await save('chat', 'Fachchat Sendungen');
  const active: { flow: Version; sequence: number }[] = [];
  for (const flow of [automation, workflow, chat]) {
    const sequence = await activate(flow);
    const launch = await dispatch(flow, sequence);
    expect(await data<{ status: string }>(launch)).toMatchObject({
      status: 'completed',
    });
    active.push({ flow, sequence });
  }
  await save('workflow', 'Entwurf zur Bestellprüfung', workflow);

  const legacyStep = step('Agent', 'Alte Musteranweisung', legacyId);
  const legacy = await save('chat', 'Alter Musterentwurf', undefined, {
    agent: undefined,
    instructions: '1. Agent · ' + legacyStep.instruction,
  });
  await native.set(session.user.id, 'office.example.' + legacy.flowId, {
    original: JSON.stringify({ steps: [legacyStep] }),
  });
  const { profileId: foreignProfile } = await mutate(
    session,
    '/systemSettings/officeDirectory',
    {
      action: 'new',
      name: 'Anderes Fachprofil',
      kind: 1,
      private: true,
      blank: true,
    },
  ).then(data<{ profileId: string }>);
  await native.set(
    session.user.id,
    'office.r14.' + foreignProfile + '.1.0.000000000002',
    {
      Name: name,
      Aufgabe: 'Nur das zweite Fachprofil prüfen',
      Modell: 'Lokal',
      Anweisung: 'Nur die dortigen synthetischen Eingaben prüfen.',
      Skills: 'Abgleich',
    },
  );
  await save('chat', 'Paralleles Fachprofil', undefined, {
    profileId: foreignProfile,
    profileName: 'Anderes Fachprofil',
  });

  const [unreviewed] = await snapshot();
  const triedWithoutReview = await mutate(session, agents, {
    action: 'save',
    profileId,
    slot: unreviewed.slot,
    expectedUserId: session.user.id,
    expected: unreviewed.stamp,
    value: {
      ...unreviewed.value,
      Anweisung: 'Speicherung ohne bestätigte Liste.',
    },
  });
  expect(triedWithoutReview.status).toBe(409);
  expect(await triedWithoutReview.json()).toMatchObject({
    error: { reason: 'OFFICE_AGENT_IMPACT_CHANGED' },
  });

  await page.goto(url);
  await openAgent(page, name);
  await agentPrompt(page).fill('Neue Anweisung für synthetische Eingaben.');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  const review = page.getByRole('region', { name: 'Betroffene Abläufe' });
  await expect(review).toBeFocused();
  for (const name of [
    'Automatische Mengenprüfung',
    'Bestellprüfung',
    'Entwurf zur Bestellprüfung',
    'Fachchat Sendungen',
    'Alter Musterentwurf',
  ])
    await expect(review.getByText(name, { exact: true })).toBeVisible();
  for (const name of ['Historischer Stand', 'Paralleles Fachprofil'])
    await expect(review.getByText(name, { exact: true })).toHaveCount(0);
  expect((await snapshot())[0].revision).toBe(1);

  await save('chat', 'Parallel ergänzter Fachchat');
  await submitAgent(page, 409, 'Änderung bestätigen');
  await expect(
    review.getByText('Parallel ergänzter Fachchat', { exact: true }),
  ).toBeVisible();
  await expect(review.getByRole('alert')).toContainText('hat sich geändert');
  expect((await snapshot())[0].revision).toBe(1);
  await submitAgent(page, 200, 'Änderung bestätigen');
  await expect(review).toHaveCount(0);
  expect((await snapshot())[0].revision).toBe(2);

  for (const { flow, sequence } of active) {
    expect((await dispatch(flow, sequence)).status).toBe(403);
    expect(
      (await versions()).find(
        (v) => v.flowId === flow.flowId && v.revision === flow.revision,
      ),
    ).toMatchObject({ active: true, launchBlocked: true });
  }
  expect(
    await mutate(session, flows + '/checkRevision', subject(chat, 1)).then(
      data<{ passed: boolean }>,
    ),
  ).toMatchObject({ passed: false });
  const recorded = await app.connection.query
    .selectFrom('officeTrials')
    .select(['flowId', 'revision'])
    .where('ownerId', '=', session.user.id)
    .where(
      'flowId',
      'in',
      active.map(({ flow }) => flow.flowId),
    )
    .execute();
  expect(recorded).toHaveLength(3);
  expect(recorded.map(({ revision }) => Number(revision)).sort()).toEqual([
    1, 1, 2,
  ]);
  const refreshedChat = await save('chat', 'Fachchat Sendungen', chat);
  expect((await dispatch(refreshedChat, 1)).status).toBe(409);
  const newSequence = await activate(refreshedChat, 1);
  expect(
    await dispatch(refreshedChat, newSequence).then(data<{ status: string }>),
  ).toMatchObject({ status: 'completed' });

  await page.goto(url);
  await agentRow(page, name)
    .getByRole('button', { name: 'Archivieren', exact: true })
    .click();
  await expect(
    review.getByText('Fachchat Sendungen', { exact: true }),
  ).toBeVisible();
  await expect(
    review.getByText('Parallel ergänzter Fachchat', { exact: true }),
  ).toBeVisible();
  expect((await snapshot())[0].archived).toBe(false);
  await submitAgent(page, 200, 'Archivierung bestätigen');
  expect((await snapshot())[0]).toMatchObject({ archived: true, revision: 3 });
  expect((await dispatch(refreshedChat, newSequence)).status).toBe(403);
  expect(unexpected).toEqual([]);
});

test('earlier and archived agent versions open as separately editable drafts', async ({
  page,
}) => {
  const { session, profileId, unexpected, url } = await setup(
    page,
    1,
    'Wiederherstellung',
  );
  const native = app.application.container.resolve(userPreferencesServiceToken);
  const slot = '000000000001';
  const name = 'Prüfrolle Wiederherstellung';
  const original = {
    Name: name,
    Aufgabe: 'Sendungen prüfen',
    Anweisung: 'Nur ursprüngliche Angaben prüfen.',
    Modell: 'Lokal',
    Kennung: randomUUID(),
    Skills: 'Abgleich',
    Aktionen: 'lesen, vorschlagen',
  };
  await native.set(
    session.user.id,
    'office.r14.' + profileId + '.1.0.' + slot,
    original,
  );
  const rows = () =>
    session
      .fetch(agents + '?profileId=' + profileId)
      .then(data<AgentSnapshot[]>);
  const source = async () =>
    (await rows()).find((agent) => agent.slot === slot)!;
  const command = (before: AgentSnapshot) => ({
    profileId,
    expectedUserId: session.user.id,
    slot,
    expected: before.stamp,
    reviewedImpact: before.impact.stamp,
  });
  const secondSession = await editorSession(app);
  const revise = async (prompt: string) =>
    mutate(secondSession, agents, {
      ...command(await source()),
      action: 'save',
      value: { ...original, Anweisung: prompt },
    }).then(data);
  await revise('Zweite Fassung prüfen.');
  const flow = await mutate(session, flows, {
    flowId: randomUUID(),
    expectedRevision: 0,
    definition: {
      profileId,
      profileName: 'Wiederherstellung',
      name: 'Fachchat mit alter Bindung',
      kind: 'chat',
      start: 'dialog',
      event: '',
      instructions: 'Nur Beispieldaten prüfen.',
      agent: name,
      mapping: [],
      goals: ['O1'],
    },
  }).then(data<Version>);

  await page.goto(url);
  const versions = page.getByRole('button', {
    name: 'Fachagentenfassungen',
    exact: true,
  });
  const compare = page.getByRole('region', {
    name: 'Quellfassung vergleichen',
  });
  await versions.click();
  await page.getByRole('button', { name: name + ' · V1', exact: true }).click();
  await expect(compare).toContainText('Nur ursprüngliche Angaben prüfen.');
  await expect(compare).toContainText('Zweite Fassung prüfen.');
  await compare
    .getByRole('button', { name: 'Als neuen Entwurf übernehmen', exact: true })
    .click();
  await expect(agentPrompt(page)).toHaveValue(original.Anweisung);
  await expect(model(page)).toContainText('Bitte wählen');
  await agentPrompt(page).fill('Korrigierte frühere Fassung.');
  await chooseLocalModel(page);
  await revise('Dritte Fassung aus zweiter Sitzung.');
  await submitAgent(page, 409);
  await expect(agentPrompt(page)).toHaveValue('Korrigierte frühere Fassung.');
  await expect(compare).toContainText('Dritte Fassung aus zweiter Sitzung.');
  await compare
    .getByRole('button', {
      name: 'Quellfassung erneut bestätigen',
      exact: true,
    })
    .click();
  await submitAgent(page);
  const earlier = (await rows()).find((agent) => agent.slot !== slot)!;
  expect(earlier).toMatchObject({ archived: false, revision: 1 });
  expect(earlier.value).toEqual({
    Name: name + ' · Neuer Entwurf',
    Aufgabe: original.Aufgabe,
    Anweisung: 'Korrigierte frühere Fassung.',
    Modell: 'Lokal',
  });
  expect((await source()).revision).toBe(3);

  await mutate(session, agents, {
    ...command(await source()),
    action: 'archive',
  }).then(data);
  const head = await source();
  const restoreInput = {
    action: 'save',
    slot: '000000000009',
    profileId,
    expectedUserId: session.user.id,
    expected: null,
    restoration: {
      slot,
      revision: head.revision,
      stamp: head.stamp,
      headStamp: head.stamp,
    },
    value: {
      Name: 'Probeziel',
      Aufgabe: original.Aufgabe,
      Anweisung: original.Anweisung,
      Modell: 'Lokal',
    },
  };
  const alteredScope = await mutate(session, agents, {
    ...restoreInput,
    profileId: randomUUID(),
  });
  expect(alteredScope.status).toBe(409);
  expect(await alteredScope.json()).toMatchObject({
    error: { reason: 'OFFICE_AGENT_RESTORE_CHANGED' },
  });
  const inheritedRights = await mutate(session, agents, {
    ...restoreInput,
    value: { ...restoreInput.value, Aktionen: original.Aktionen },
  });
  expect(inheritedRights.status).toBe(400);
  const triesOldName = await mutate(session, agents, {
    ...restoreInput,
    value: { ...restoreInput.value, Name: name },
  });
  expect(triesOldName.status).toBe(400);
  expect(await triesOldName.json()).toMatchObject({
    error: { reason: 'OFFICE_AGENT_RESTORE_NAME_RESERVED' },
  });
  expect((await rows()).some((agent) => agent.slot === restoreInput.slot)).toBe(
    false,
  );
  await page.goto(url);
  await versions.click();
  await page
    .getByRole('button', { name: name + ' · V4 · Archiviert', exact: true })
    .click();
  await expect(compare).toContainText('Dritte Fassung aus zweiter Sitzung.');
  await compare
    .getByRole('button', { name: 'Als neuen Entwurf übernehmen', exact: true })
    .click();
  await agentName(page).fill('Eigenständiger Altentwurf');
  await chooseLocalModel(page);
  await submitAgent(page);
  expect(await source()).toMatchObject({
    archived: true,
    revision: 4,
    value: {
      Kennung: original.Kennung,
      Anweisung: 'Dritte Fassung aus zweiter Sitzung.',
    },
  });
  const restored = (await rows()).find(
    (agent) => agent.value.Name === 'Eigenständiger Altentwurf',
  )!;
  expect(restored).toMatchObject({ archived: false, revision: 1 });
  const bound = (await data<Version[]>(await session.fetch(flows))).filter(
    (version) => version.definition.profileId === profileId,
  );
  expect(bound).toHaveLength(1);
  expect(bound[0]).toMatchObject({
    flowId: flow.flowId,
    revision: flow.revision,
    active: false,
    definition: { agent: name, agentStamp: flow.definition.agentStamp },
  });
  expect(restored.value.Kennung).toBeUndefined();
  expect(restored.value.Aktionen).toBeUndefined();
  expect(unexpected).toEqual([]);
});

test('D2 agent dialog and form reopen the same saved revision in both directions', async ({
  page,
}) => {
  const { session, profileId, url, unexpected } = await setup(page, 1, 'D2');
  const records = () =>
    session
      .fetch(agents + '?profileId=' + profileId)
      .then(data<AgentSnapshot[]>);
  const propose = async (text: string) => {
    const dialog = page.getByRole('region', {
      name: 'Entwicklerdialog ohne Modell',
    });
    await dialog.getByRole('textbox').fill(text);
    await dialog.getByRole('button', { name: 'Änderungen prüfen' }).click();
    await dialog
      .getByRole('button', { name: 'Ins Formular übernehmen' })
      .click();
  };
  const initial = 'Prüfe nur synthetische Eingaben.';
  const changed = 'Vergleiche die freigegebenen Angaben.';
  for (const manual of [true, false]) {
    const name = manual ? 'Formular D2' : 'Dialog D2';
    if (manual) await createAgent(page, name, initial);
    else {
      await page
        .getByRole('button', { name: 'Agent anlegen', exact: true })
        .click();
      await propose(
        [
          'Name = ' + name,
          'Aufgabe = Sendungen prüfen',
          'Modell = Lokal',
          'Anweisung = ' + initial,
        ].join('\n'),
      );
      await expect(agentName(page)).toHaveValue(name);
      expect((await records()).some((row) => row.value.Name === name)).toBe(
        false,
      );
      await submitAgent(page);
    }
    await page.goto(url);
    await openAgent(page, name);
    await expect(agentPrompt(page)).toHaveValue(initial);
    const before = (await records()).find((row) => row.value.Name === name)!;
    if (manual) await propose('Anweisung = ' + changed);
    else await agentPrompt(page).fill(changed);
    await expect(agentPrompt(page)).toHaveValue(changed);
    expect((await records()).find((row) => row.slot === before.slot)).toEqual(
      before,
    );
    await submitAgent(page);
    await page.goto(url);
    await openAgent(page, name);
    await expect(agentPrompt(page)).toHaveValue(changed);
    expect(
      (await records()).find((row) => row.slot === before.slot),
    ).toMatchObject({
      revision: 2,
      value: { ...before.value, Anweisung: changed },
    });
    await page.goto(url);
  }
  expect(unexpected).toEqual([]);
});

const flowProposal = flows + '/proposal';

function flowResponse<T>(page: Page, endpoint: string) {
  return page
    .waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/api' + endpoint) &&
        response.request().method() === 'POST',
    )
    .then(async (response) => {
      const body = await response.text();
      expect(response.status(), body).toBe(200);
      return {
        data: JSON.parse(body).data as T,
        request: response.request().postDataJSON(),
      };
    });
}

function comparableFlow({ name: _name, agent, steps, ...fields }: Definition) {
  return {
    ...fields,
    agent: agent || undefined,
    // These are independently created drafts. Revisions of each draft must
    // retain its own step IDs, which we assert against the complete definition.
    steps: steps?.map(({ id: _id, ...fields }) => fields),
  };
}

function withWait({ definition }: Version, days: number) {
  return {
    ...definition,
    steps: definition.steps?.map((row) =>
      row.type === 'Warten' ? { ...row, days } : row,
    ),
  };
}

for (const [index, kind, label] of [
  [0, 'automation', 'Automatisierung'],
  [1, 'workflow', 'Workflow'],
  [2, 'chat', 'Fachchat'],
] as const) {
  test(
    'D2 flow ' + kind + ' keeps the same draft across both entry points',
    async ({ page }) => {
      const { session, profileId, unexpected, url } = await setup(
        page,
        0,
        'D2 ' + kind,
        undefined,
        kind !== 'automation',
      );
      const section = page.locator('.launch').nth(index);
      const dialog = page.getByRole('dialog');
      const formName = label + ' D2 Formular';
      const dialogName = label + ' D2 Entwickler';
      const brief = (name: string) =>
        label + ' "' + name + '": Prüfe Musterbelege. Warte 2 Tage.';
      const versions = async () =>
        (await data<Version[]>(await session.fetch(flows))).filter(
          ({ definition }) => definition.profileId === profileId,
        );

      async function formSave() {
        const [saved] = await Promise.all([
          flowResponse<Version>(page, flows),
          saveDraft(page).click(),
        ]);
        await expect(record(page, saved.data.definition.name)).toContainText(
          'V' + saved.data.revision,
        );
        return saved.data;
      }

      async function reopenForm(saved: Version) {
        await page.goto(url);
        await section
          .getByRole('button', { name: 'Bestehende', exact: true })
          .click();
        await record(page, saved.definition.name)
          .getByRole('button', { name: 'Bearbeiten', exact: true })
          .click();
        await expect(flowName(page)).toHaveValue(saved.definition.name);
        await openTab(page, 'Schritte');
        await expect(instructions(page)).toHaveValue(
          saved.definition.instructions,
        );
        for (const [position, row] of (
          saved.definition.steps ?? []
        ).entries()) {
          const heading = position + 1 + ' · ' + row.type;
          await expect(
            page.locator('[data-step-id="' + row.id + '"]'),
          ).toContainText(row.agent ? heading + ' · ' + row.agent : heading);
        }
      }

      async function startDialog(name: string) {
        await page.goto(origin + '/settings?profile=' + profileId);
        await page
          .getByRole('button', { name: 'Entwickler', exact: true })
          .click();
        await dialog
          .getByRole('textbox', { name: 'Dein Wunsch' })
          .fill(brief(name));
        await dialog.getByRole('button', { name: 'Ablauf entwerfen' }).click();
        await expect(
          dialog.getByRole('heading', { name, exact: true }),
        ).toBeVisible();
      }

      async function reopenDialog(saved: Version) {
        const { name } = saved.definition;
        await startDialog(name);
        await dialog
          .locator('.r-advice')
          .filter({ hasText: name + ' · Entwurf V' + saved.revision })
          .getByRole('button', {
            name: 'Gespeicherte Fassung bearbeiten',
            exact: true,
          })
          .click();
        const plan = dialog.locator('[data-plan-id]');
        await expect(plan).toHaveAttribute('data-plan-id', saved.flowId);
        await expect(plan).toHaveAttribute(
          'data-plan-revision',
          String(saved.revision),
        );
        await dialog
          .getByRole('button', { name: 'Übersicht', exact: true })
          .click();
      }

      async function previewDialog() {
        const [checked] = await Promise.all([
          flowResponse<{
            definition: Definition;
            preview: unknown;
            proof: string;
          }>(page, flowProposal),
          dialog
            .getByRole('button', { name: 'Mit Musterdaten testen' })
            .click(),
        ]);
        await expect(
          dialog.getByText('Probe bestanden', { exact: true }),
        ).toBeVisible();
        for (const lock of [
          'Fremdes Profil',
          'Doppelstart',
          'Mehrdeutige Zuordnung',
        ]) {
          await expect(
            dialog.getByText(lock + ' · gesperrt', { exact: true }),
          ).toBeVisible();
        }
        expect(checked.data.proof).toMatch(/^[a-f0-9]{64}$/u);
        return checked;
      }

      async function dialogSave() {
        await dialog
          .getByRole('button', { name: 'Geprüfte Version speichern' })
          .click();
        const [saved] = await Promise.all([
          flowResponse<Version>(page, flowProposal + '/save'),
          dialog.getByRole('button', { name: 'Speichern bestätigen' }).click(),
        ]);
        await expect(
          dialog.getByText('Gespeichert · V' + saved.data.revision),
        ).toBeVisible();
        return saved.data;
      }

      const form =
        await test.step('Enter and save the first draft in the form', async () => {
          await section
            .getByRole('button', { name: 'Neu erstellen', exact: true })
            .click();
          await flowName(page).fill(formName);
          await openTab(page, 'Schritte');
          await instructions(page).fill(brief(formName));
          await page
            .getByRole('button', {
              name: 'Schrittfolge bearbeiten',
              exact: true,
            })
            .click();
          if (kind !== 'automation') {
            await page
              .getByRole('button', {
                name: '1 · Agent · auswählen',
                exact: true,
              })
              .click();
            await page
              .locator(
                '[data-field8="steps.0.agent"] [data-slot="collapsible-trigger"]',
              )
              .click();
            await page
              .getByRole('button', { name: workflowAgent, exact: true })
              .click();
          }
          await page.getByRole('button', { name: /Schritt einfügen/ }).click();
          await page
            .locator('[data-k="steps.1.instruction"]')
            .fill('Auf fachliche Antwort warten');
          await openTab(page, 'Ergebnis');
          await page
            .locator(
              '[data-field8="outputs"] [data-slot="collapsible-trigger"]',
            )
            .click();
          await page.locator('[data-v="outputs|O1"]').click();
          const saved = await formSave();
          expect(saved).toMatchObject({
            revision: 1,
            definition: { name: formName, kind, profileId, goals: ['O1'] },
          });
          return saved;
        });

      const developed =
        await test.step('Create, preview and confirm the same configuration in the dialog', async () => {
          await startDialog(dialogName);
          if (kind !== 'automation') {
            const picker = dialog.locator('[data-office-flow-choices]');
            await picker
              .getByRole('button', { name: 'Zulässige Optionen suchen' })
              .click();
            await picker
              .getByRole('button', {
                name: 'Auswählen ' + workflowAgent + ' (agent:000000000001)',
                exact: true,
              })
              .click();
          }
          await reviewDraft(page);
          const checked = await previewDialog();
          const manualPreview = await data(
            await mutate(session, flows + '/preview', form.definition),
          );
          expect(checked.data.preview).toEqual(manualPreview);
          expect(checked.data.preview).toMatchObject({
            ok: true,
            foreign: true,
            duplicate: true,
            ambiguous: true,
            revoked: true,
          });
          expect(await versions()).toMatchObject([
            { flowId: form.flowId, revision: 1, active: false },
          ]);
          const saved = await dialogSave();
          expect(saved).toMatchObject({
            revision: 1,
            definition: { name: dialogName, kind, profileId, goals: ['O1'] },
          });
          const manual = comparableFlow(form.definition);
          const planned = comparableFlow(saved.definition);
          // The title is part of each synthetic brief, so compare matching briefs.
          expect(planned).toEqual({
            ...manual,
            instructions: manual.instructions.replace(formName, dialogName),
            steps: manual.steps?.map((row) => ({
              ...row,
              instruction: row.instruction.replace(formName, dialogName),
            })),
          });
          if (kind !== 'automation')
            expect(saved.definition.agentStamp).toMatch(/^[a-f0-9]{64}$/u);
          return saved;
        });

      const editedInForm =
        await test.step('Reopen the dialog draft in the form and edit only its wait', async () => {
          await reopenForm(developed);
          await page
            .getByRole('button', { name: '2 · Warten', exact: true })
            .click();
          await expect(page.locator('[data-k="steps.1.days"]')).toHaveValue(
            '2',
          );
          await page.locator('[data-k="steps.1.days"]').fill('8');
          const saved = await formSave();
          expect(saved).toMatchObject({
            flowId: developed.flowId,
            revision: 2,
          });
          expect(saved.definition).toEqual(withWait(developed, 8));
          return saved;
        });

      const editedInDialog =
        await test.step('Reopen the form draft in the developer and edit only its wait', async () => {
          await reopenDialog(form);
          const wait = dialog.getByRole('spinbutton', {
            name: /Warten in Tagen/,
          });
          await expect(wait).toHaveValue('2');
          await wait.fill('8');
          await reviewDraft(page);
          const checked = await previewDialog();
          expect(checked.data.preview).toEqual(
            await data(
              await mutate(
                session,
                flows + '/preview',
                editedInForm.definition,
              ),
            ),
          );
          const request: FlowProposalInput = checked.request;
          expect(request.flowId).toBe(form.flowId);
          expect(request.expectedRevision).toBe(1);
          expect(request.definition).toEqual(form.definition);
          expect(request.changes).toEqual({
            steps: [
              { id: form.definition.steps?.[1].id, changes: { days: 8 } },
            ],
          });
          expect(
            (await versions()).filter(({ flowId }) => flowId === form.flowId),
          ).toMatchObject([{ revision: 1, active: false }]);
          const saved = await dialogSave();
          expect(saved).toMatchObject({ flowId: form.flowId, revision: 2 });
          expect(saved.definition).toEqual(withWait(form, 8));
          return saved;
        });

      await reopenForm(editedInDialog);
      await page
        .getByRole('button', { name: '2 · Warten', exact: true })
        .click();
      await expect(page.locator('[data-k="steps.1.days"]')).toHaveValue('8');
      await reopenDialog(editedInForm);
      await expect(
        dialog.getByRole('spinbutton', { name: /Warten in Tagen/ }),
      ).toHaveValue('8');

      const stored = await versions();
      expect(stored).toHaveLength(4);
      for (const saved of [form, developed, editedInForm, editedInDialog]) {
        expect(stored).toContainEqual(
          expect.objectContaining({
            flowId: saved.flowId,
            revision: saved.revision,
            definition: saved.definition,
            active: false,
            sequence: 0,
          }),
        );
      }
      expect(unexpected).toEqual([]);
    },
  );
}

test('B-UI06 connected country proposal returns to the original draft at both widths', async ({
  page,
}, info) => {
  const name = 'Druckerei · Länderprüfung';
  const { session, profileId, unexpected, url } = await setup(page, 0, name);
  await data(
    await mutate(
      session,
      preferences + '/office.r14.' + profileId + '.5.0',
      {
        value: {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Freigeben, Tabelle lesen',
        },
        expectedUserId: session.user.id,
      },
      'PUT',
    ),
  );
  const flowId = randomUUID();
  const saved = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Druckerei',
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Firmen prüfen',
        sourceSettings: {
          ...sourceDefaults,
          origin: 'Kunde',
          secondary: false,
          parts: [],
          readTables: ['crm:crmCompanies'],
          conditions: [],
        },
      },
    }),
  );
  const body = { flowId, profileId, revision: saved.revision };
  const endpoint = flows + '/proposal/country';
  const anonymous = await app.fetch(
    new Request(origin + app.publicBasePath + '/api' + endpoint, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  expect(anonymous.status).toBe(401);
  expect(
    (await mutate(session, endpoint, { ...body, profileId: randomUUID() }))
      .status,
  ).toBe(403);
  await page.goto(url);
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await expect(flowName(page)).toHaveValue(name);
  await button('Automatik').press('Enter');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button('Automatik')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath('start.png') });
  await page.getByRole('button', { name: /Länder selbst auswählen/ }).click();
  await expect(page.getByRole('combobox')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 540 });
  const picker = page.getByRole('combobox');
  await picker.fill('Deut');
  const germany = page.getByRole('option', { name: 'Deutschland' });
  await expect(germany).toBeVisible();
  await page.screenshot({ path: info.outputPath('selection.png') });
  await germany.click();
  await expect(button('Änderung prüfen')).toBeEnabled();
  await page.getByRole('button', { name: /entfernen.*Deutschland/i }).click();
  await expect(button('Änderung prüfen')).toBeDisabled();
  await page
    .locator('.guide-review button')
    .filter({ hasText: /Abbrechen|Verwerfen/ })
    .click();
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();
  await page
    .locator('#guide-search')
    .fill('Nur Deutschland und Österreich, sonst alles gleich.');
  await page.locator('#guide-search').press('Enter');
  await expect(button('Länderfilter prüfen')).toBeVisible();
  await button('Vorschlag verwerfen').click();
  const [response] = await Promise.all([
    waitForSave(page, endpoint),
    page.getByRole('button', { name: /Länderfilter vorschlagen/ }).click(),
  ]);
  expect(response.status(), await response.text()).toBe(200);
  await expect(button('Länderfilter prüfen')).toBeVisible();
  for (const width of [1280, 1024, 320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await button('Länderfilter prüfen').scrollIntoViewIfNeeded();
    await button('Länderfilter prüfen').click({ trial: true });
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: info.outputPath('dialog-' + width + '.png'),
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width + 1);
  }
  await button('Länderfilter prüfen').click();
  await expect(button('Länderfilter prüfen')).toHaveCount(0);
  await expect(button('Änderung prüfen')).toBeEnabled();
  await button('Änderung prüfen').click();
  await expect(button('Änderung bestätigen')).toBeVisible();
  await page.screenshot({ path: info.outputPath('review.png') });
  await button('Manuell').click();
  await expect(flowName(page)).toHaveValue(name);
  expect(
    (await data<Version[]>(await session.fetch(flows))).filter(
      (v) => v.flowId === flowId,
    ),
  ).toMatchObject([{ ...saved, active: false, sequence: 0 }]);
  await button('Automatik').click();
  await button('Änderung bestätigen').click();
  await button('Als neue Version speichern').click();
  await expect
    .poll(async () =>
      (await data<Version[]>(await session.fetch(flows))).filter(
        (v) => v.flowId === flowId,
      ),
    )
    .toMatchObject([
      {
        revision: 2,
        active: false,
        definition: { sourceSettings: { companyCountries: ['DE', 'AT'] } },
      },
      { revision: 1, active: false },
    ]);
  await expect(page.getByText('Neue Version gespeichert')).toBeVisible();
  await button('Neuere Fassung öffnen').click();
  await expect(flowName(page)).toHaveValue(name);
  expect(unexpected).toEqual([]);
});

test.describe('B-UI07', () => {
  test.use({ hasTouch: true, reducedMotion: 'reduce' });
  test('touch choices, dark theme and isolated empty catalog', async ({
    page,
  }, info) => {
    const session = await editorSession(app);
    const unexpected = await installEditorFixture(page, app, assets, session);
    for (const width of [1024, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 480 : 660 });
      await page.goto(
        origin + '/settings?decision' + (width === 320 ? '&night' : ''),
      );
      const park = page.getByRole('button', { name: /Veranstaltungszentrum/ });
      await expect(park).toBeVisible();
      await page.screenshot({
        path: info.outputPath('choice-' + width + '.png'),
        animations: 'disabled',
      });
      expect(
        await park.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      const contrast = await park.evaluate((el) => {
        const luminance = (rgb: string) => {
          const [red, green, blue] = Array.from(
            rgb.matchAll(/\d+/g),
            (m) => Number(m[0]) / 255,
          ).map((v) =>
            v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
          );
          return red * 0.2126 + green * 0.7152 + blue * 0.0722;
        };
        const bg = luminance(getComputedStyle(el).backgroundColor);
        return Math.min(
          ...[el, ...el.querySelectorAll('span')].map((node) => {
            const fg = luminance(getComputedStyle(node).color);
            return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          }),
        );
      });
      expect(contrast).toBeGreaterThanOrEqual(4.5);
      await park.tap();
      await expect(page.getByRole('status')).toContainText(
        'Antwort angenommen',
      );
    }
    await page.goto(origin + '/settings?catalog');
    await page.getByRole('button', { name: 'Aufträge starten' }).tap();
    await expect(page.getByText('Keine passenden Aufträge.')).toBeVisible();
    await page.screenshot({
      path: info.outputPath('catalog.png'),
      animations: 'disabled',
      fullPage: true,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);
    expect(unexpected).toEqual([]);
  });
});

test('B2-C developer catalog, constrained change, manual save and revision check', async ({
  page,
}, info) => {
  const name = 'Druckerei · Auflage prüfen';
  const { session, profileId, unexpected, url } = await setup(page, 0, name);
  const flowId = randomUUID();
  const saved = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Synthetische Editorabnahme · ' + name,
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Auflage prüfen',
        steps: [
          step('Regel', 'Menge lesen'),
          step('Zielaktion', 'Menge anzeigen'),
        ],
      },
    }),
  );
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto(url);
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await button('Automatik').press('Enter');
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();
  await page.screenshot({
    path: info.outputPath('conversation.png'),
    animations: 'disabled',
  });
  await page
    .locator('#guide-search')
    .fill('Bitte setze den Auftrag auf Auflage in Stück aus dem Auftrag lesen');
  await page.locator('#guide-search').press('Enter');
  const panel = page.locator('.guide-conversation');
  const progress = panel.locator('.office-progress [aria-current=step]');
  await expect(progress).toHaveText(/Auswahl/);
  const option = panel.getByRole('button', { name: /Menge lesen/ });
  await option.hover();
  await expect
    .poll(() => option.evaluate((n) => getComputedStyle(n, '::before').opacity))
    .toBe('1');
  expect(
    await option.evaluate((n) => n.style.getPropertyValue('--mx')),
  ).toMatch(/px$/u);
  await page.screenshot({ path: info.outputPath('hover.png') });
  await option.click();
  const value = panel.getByRole('textbox');
  await expect(value).toHaveValue('Auflage in Stück aus dem Auftrag lesen');
  await button('Rückfrage').click();
  await expect(panel.getByText('Was ändert sich hier?')).toBeVisible();
  await button('Nur ergänzen').click();
  await panel.getByLabel('Gesprächsnotiz').fill('Später Menge klären?');
  await button('Notiz merken').click();
  await expect(panel.getByText(/Später Menge klären/)).toBeVisible();
  await page
    .locator('.office-path')
    .getByRole('button', { name: /Menge lesen/ })
    .click();
  await expect(panel.locator('.guide-hero')).toBeInViewport({ ratio: 0.98 });
  await expect(page.locator('.guide-audit')).toBeInViewport({ ratio: 0.98 });
  await page.screenshot({
    path: info.outputPath('schritt.png'),
    fullPage: true,
  });
  await button('Schritt im Formular öffnen').click();
  await expect(
    page
      .locator(
        '[data-step-id="' +
          saved.definition.steps?.[0].id +
          '"] button[aria-expanded=true]',
      )
      .first(),
  ).toBeVisible();
  await button('Automatik').click();
  await expect(value).toHaveValue('Auflage in Stück aus dem Auftrag lesen');
  const [response] = await Promise.all([
    waitForSave(page, flows + '/proposal'),
    button('Vorschlag prüfen').click(),
  ]);
  expect(response.status(), (await response.text()).slice(0, 250)).toBe(200);
  const command = response.request().postDataJSON() as FlowProposalInput;
  expect(command.changes).toEqual({
    steps: [
      {
        id: saved.definition.steps?.[0].id,
        changes: { instruction: 'Auflage in Stück aus dem Auftrag lesen' },
      },
    ],
  });
  await expect(button('In den Entwurf übernehmen')).toBeEnabled();
  await expect(progress).toHaveText(/Vergleich/);
  await page.screenshot({
    path: info.outputPath('proof.png'),
    animations: 'disabled',
  });
  expect(
    (
      await mutate(session, flows + '/proposal', {
        ...command,
        changes: { ...command.changes, name: 'Fremdes Ziel' },
      })
    ).ok,
  ).toBe(false);
  expect(
    (
      await mutate(session, flows + '/proposal', {
        ...command,
        guided: { ...command.guided, context: '0'.repeat(64) },
      })
    ).status,
  ).toBe(409);
  await button('In den Entwurf übernehmen').click();
  await expect(page.locator('.guide-timeline')).toContainText(
    'Auflage in Stück aus dem Auftrag lesen',
  );
  await button('Zur Prüfung im Formular').click();
  await button('Entwurf speichern').click();
  await expect
    .poll(async () =>
      (await data<Version[]>(await session.fetch(flows))).filter(
        (v) => v.flowId === flowId,
      ),
    )
    .toMatchObject([
      {
        active: false,
        revision: 2,
        definition: {
          name,
          steps: [
            {
              ...saved.definition.steps?.[0],
              instruction: 'Auflage in Stück aus dem Auftrag lesen',
            },
            saved.definition.steps?.[1],
          ],
        },
      },
      saved,
    ]);
  expect(unexpected).toEqual([]);
});

test('B2-J connected single start reads its own stored receipt', async ({
  page,
}, info) => {
  const name = 'Veranstaltungsplanung · Anreise';
  const { session, profileId, unexpected } = await setup(page, 0, name);
  const flowId = randomUUID();
  const saved = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Synthetische Editorabnahme · ' + name,
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Nur Beispieldaten prüfen.',
      },
    }),
  );
  const target = { flowId, profileId, revision: saved.revision, sequence: 0 };
  const proof = await data<{ passed: boolean; proofId: string }>(
    await mutate(session, flows + '/checkRevision', target),
  );
  expect(proof.passed).toBe(true);
  await data(
    await mutate(session, flows + '/state', {
      ...target,
      state: 'active',
      confirm: true,
      proofId: proof.proofId,
    }),
  );
  await page.goto(origin + '/settings?catalog');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Aufträge starten').click();
  await button('Jetzt ausführen').click();
  await page
    .getByRole('textbox', { name: /Synthetische Quelle/ })
    .fill('Beispiel · Anlieferung 14 Uhr');
  await button('Vorschau prüfen').click();
  await page.screenshot({
    path: info.outputPath('trial.png'),
    animations: 'disabled',
  });
  const [reply] = await Promise.all([
    waitForSave(page, flows + '/dispatch'),
    button('Probe bestätigen').click(),
  ]);
  expect(reply.status(), (await reply.text()).slice(0, 160)).toBe(200);
  await expect(button('Erneut ausführen')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('receipt.png'),
    animations: 'disabled',
  });
  expect(unexpected).toEqual([]);
});

test('B2-A specialist conversation from real field catalog to saved form', async ({
  page,
}, info) => {
  const name = 'Planungsassistent';
  const { session, profileId, unexpected, url } = await setup(page, 1, name);
  await createAgent(page, name, 'Nur aktuelle Veranstaltungsangaben lesen.');
  await page.goto(url);
  await openAgent(page, name);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Automatik').click();
  await button('Bausteine öffnen').click();
  await button('Aufgabe').waitFor();
  await button('Geführt auswählen').click();
  const tour = page.getByRole('dialog').last();
  await page.setViewportSize({ width: 390, height: 640 });
  await expect(tour.getByRole('button', { name: 'Weiter' })).toBeVisible();
  expect(
    await tour.evaluate((n) => n.scrollWidth - n.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: info.outputPath('fachagent.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(button('Geführt auswählen')).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({
    path: info.outputPath('agent.png'),
    animations: 'disabled',
  });
  await button('Aufgabe').click();
  const dialog = page.getByRole('dialog', { name: 'Aufgabe' });
  await page.setViewportSize({ width: 390, height: 640 });
  await dialog.getByRole('textbox').fill('Sendungen für den Aufbau prüfen');
  await page.screenshot({
    path: info.outputPath('agent-detail.png'),
    animations: 'disabled',
  });
  await button('Zum Vorschlag hinzufügen').click();
  await button('Änderungen prüfen').click();
  await button('Ins Formular übernehmen').click();
  await expect(agentTask(page)).toHaveValue('Sendungen für den Aufbau prüfen');
  await submitAgent(page);
  await expect
    .poll(
      async () =>
        (
          await data<AgentSnapshot[]>(
            await session.fetch(agents + '?profileId=' + profileId),
          )
        ).find((v) => v.value.Name === name)?.value.Aufgabe,
    )
    .toBe('Sendungen für den Aufbau prüfen');
  expect(unexpected).toEqual([]);
});

test('B2-T specialist text selects only a declared setting and returns without saving', async ({
  page,
}, info) => {
  const name = 'Planungshelfer';
  const { session, profileId, unexpected, url } = await setup(page, 1, name);
  await createAgent(page, name, 'Nur aktuelle Veranstaltungsangaben lesen.');
  await page.goto(url);
  await openAgent(page, name);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Automatik').click();
  await button('Bausteine öffnen').click();
  await button('Aufgabe').waitFor();
  const input = page.getByRole('textbox', { name: 'Änderungswunsch' });
  await input.fill('Bitte setze die Aufgabe auf Termine abgleichen');
  await page.screenshot({
    path: info.outputPath('dialog.png'),
    animations: 'disabled',
  });
  const panel = page.locator('.office-agent-workspace');
  const primary = button('Änderungen prüfen');
  await expect(primary).toBeInViewport({ ratio: 0.99 });
  expect(
    await primary.evaluate((n) => n.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  const zoom = await page.addStyleTag({ content: 'html { zoom: 2; }' });
  await input.focus();
  await input.scrollIntoViewIfNeeded();
  expect(
    await panel.evaluate((n) => n.scrollWidth - n.clientWidth),
  ).toBeLessThanOrEqual(1);
  await primary.click({ trial: true });
  await page.screenshot({ path: info.outputPath('zoom.png') });
  await zoom.evaluate((n) => {
    n.parentNode?.removeChild(n);
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(panel).toBeVisible();
  expect(
    await panel.evaluate((n) => n.scrollWidth - n.clientWidth),
  ).toBeLessThanOrEqual(1);
  await input.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('mobile.png'),
    animations: 'disabled',
  });
  await button('Änderungen prüfen').click();
  await button('Ins Formular übernehmen').click();
  await expect(agentTask(page)).toHaveValue('Termine abgleichen');
  expect(
    (
      await data<AgentSnapshot[]>(
        await session.fetch(agents + '?profileId=' + profileId),
      )
    ).find((v) => v.value.Name === name)?.value.Aufgabe,
  ).toBe('Sendungen prüfen');
  expect(unexpected).toEqual([]);
});

for (const [index, kind] of [
  [1, 'workflow'],
  [2, 'chat'],
] as const) {
  test(
    'B2-N ' +
      kind +
      ' creates one inactive draft across agent and manual controls',
    async ({ page }, info) => {
      const name = 'Disposition ' + kind;
      const { session, profileId, unexpected } = await setup(
        page,
        0,
        name,
        undefined,
        true,
      );
      const button = (name: string) =>
        page.getByRole('button', { name, exact: true });
      const developer = () =>
        page
          .getByRole('button', { name: /Mit dem Entwickleragenten/ })
          .click({ timeout: 4000 });
      await page
        .locator('.launch')
        .nth(index)
        .getByRole('button', { name: 'Neu erstellen', exact: true })
        .click();
      await button('Automatik').click();
      await developer();
      const panel = page.locator('.guide-conversation');
      await panel.getByRole('textbox').fill(name);
      await button('Namen übernehmen').click({ timeout: 3500 });
      await button('Manuell').click();
      await expect(flowName(page)).toHaveValue(name);
      await openTab(page, 'Schritte');
      await instructions(page).fill('Lieferung prüfen');
      await button('Schrittfolge bearbeiten').click();
      await button('1 · Agent · auswählen').click();
      await page
        .locator(
          '[data-field8="steps.0.agent"] [data-slot="collapsible-trigger"]',
        )
        .click();
      await button(workflowAgent).click();
      await openTab(page, 'Ergebnis');
      await page
        .locator('[data-field8="outputs"] [data-slot="collapsible-trigger"]')
        .click();
      await page.locator('[data-v="outputs|O1"]').click();
      await button('Automatik').press('Enter');
      await developer();
      await page.setViewportSize({
        width: kind === 'chat' ? 320 : 640,
        height: 590,
      });
      await page.locator('#guide-search').fill('Auftrag = Liefertermin prüfen');
      await page.locator('#guide-search').press('Enter');
      await panel
        .getByRole('button', { name: 'Auftrag Lieferung prüfen', exact: true })
        .click({ timeout: 4000 });
      await button('Vorschlag prüfen').click();
      await expect(button('In den Entwurf übernehmen')).toBeEnabled({
        timeout: 4000,
      });
      await expect(panel.locator('.guide-difference')).toHaveCount(1);
      await expect(panel).not.toContainText('agentSlot');
      await page.screenshot({
        path: info.outputPath(kind + '.png'),
        animations: 'disabled',
      });
      expect(
        await panel.evaluate((n) => n.scrollWidth - n.clientWidth),
      ).toBeLessThanOrEqual(1);
      await button('In den Entwurf übernehmen').click();
      await page.setViewportSize({ width: 1280, height: 720 });
      await button('Zur Prüfung im Formular').click();
      await saveDraft(page).click();
      await expect
        .poll(async () =>
          (await data<Version[]>(await session.fetch(flows))).filter(
            (v) => v.definition.profileId === profileId,
          ),
        )
        .toMatchObject([
          {
            active: false,
            revision: 1,
            definition: { name, kind, instructions: 'Liefertermin prüfen' },
          },
        ]);
      expect(unexpected).toEqual([]);
    },
  );
}

test('B2-Q interrupted answer reconciles the personal receipt without sending a second command', async ({
  page,
}, info) => {
  await using f = await replyFixture();
  const local = await prepareReply(f, 'Noch keine Entscheidung.');
  const pending = await local.api('event').start();
  expect(pending.status).toBe('waiting');
  const { url, unexpected } = await setup(page, 0, 'Rückfrage');
  let submissions = 0;
  // Playwright does not carry custom Error properties across this boundary.
  await page.exposeFunction('reviewRead', async () => {
    try {
      return { value: await local.api('chat').inspect() };
    } catch (error) {
      return { failure: (error as { status?: number }).status ?? 500 };
    }
  });
  await page.exposeFunction('reviewAnswer', async (answer: unknown) => {
    submissions++;
    const done = await local.api('click').answer(answer);
    expect(done.status).toBe('completed');
    throw Error('Interrupted after commit');
  });
  await page.addInitScript(
    ({ profileId, runId }) => {
      const w = window as unknown as {
        reviewRead: () => Promise<{ value?: unknown; failure?: number }>;
        reviewAnswer: (value: unknown) => Promise<unknown>;
        isolatedReview: unknown;
      };
      w.isolatedReview = {
        profileId,
        runId,
        inspect: async () => {
          const message = await w.reviewRead();
          if (message.failure)
            throw Object.assign(Error(), { status: message.failure });
          return message.value;
        },
        answer: (value: unknown) => w.reviewAnswer(value),
      };
    },
    { profileId: f.run.binding.profileId, runId: f.run.runId },
  );
  await page.goto(url + '&reply=1');
  await page.getByRole('radio', { name: /Korrektur/ }).check({ timeout: 4000 });
  await page.getByRole('textbox').fill('Telefonisch geklärt.');
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    expect(
      await page.getByRole('textbox').evaluate((n) => n.clientWidth),
    ).toBeGreaterThan(width === 320 ? 200 : 550);
    expect(
      await page
        .locator('.office-decision')
        .evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (width === 320)
      await page.screenshot({
        path: info.outputPath('frage-320.png'),
        fullPage: true,
      });
  }
  await page.screenshot({
    path: info.outputPath('frage.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Antwort senden' }).click();
  const receipt = page.getByRole('button', { name: 'Empfang prüfen' });
  await expect(receipt).toBeVisible();
  await f.restart();
  await receipt.click();
  const result = page.getByText('Persönlicher Testentwurf', { exact: true });
  await expect(result).toBeVisible({ timeout: 3500 });
  await expect(
    page.getByText('Korrektur zur Bestellung prüfen', { exact: true }),
  ).toBeVisible();
  expect(submissions).toBe(1);
  const card = page.locator('.guide-answer-card .guide-question');
  expect(await card.evaluate((node) => node.clientWidth)).toBeGreaterThan(550);
  await page.setViewportSize({ width: 320, height: 590 });
  expect(
    await card.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({
    path: info.outputPath('antwort.png'),
    animations: 'disabled',
  });
  f.grant.approved = false;
  await page.getByRole('button', { name: 'Stand neu prüfen' }).click();
  await expect(result).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Zugriff');
  expect(unexpected).toEqual([]);
});

test('B2-L keeps selected authorized table names across searches and fences a changed catalog', async ({
  page,
}, info) => {
  const name = 'Planung · Kapazität';
  const { session, profileId, unexpected, url } = await setup(page, 0, name);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const table = (name: string) => ({
    id: randomUUID(),
    name,
    kind: 'Eigene Tabelle',
    fields: [
      {
        id: randomUUID(),
        name: 'Anzahl',
        type: 'Text',
        read: true,
        write: true,
      },
    ],
  });
  const original = table('Saalplanung'),
    second = table('Bühnenplanung');
  const preferences = app.application.container.resolve(
    userPreferencesServiceToken,
  );
  await preferences.set(session.user.id, 'office.r14.' + profileId + '.5.0', {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Tabelle lesen, Freigeben',
  });
  const q = app.database.query();
  const row = await q
    .selectFrom('officeProfileData')
    .select(['model', 'revision'])
    .where('profileId', '=', profileId)
    .where('ownerId', '=', session.user.id)
    .executeTakeFirstOrThrow();
  const model = JSON.parse(String(row.model)) as { tables: unknown[] };
  await q
    .updateTable('officeProfileData')
    .set({
      model: JSON.stringify({
        ...model,
        tables: [...model.tables, original, second],
      }),
      revision: Number(row.revision) + 1,
    })
    .where('profileId', '=', profileId)
    .where('ownerId', '=', session.user.id)
    .execute();
  const flowId = randomUUID();
  const version = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Synthetische Editorabnahme · ' + name,
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Kapazität prüfen',
        sourceSettings: {
          ...sourceDefaults,
          origin: 'Tabelle',
          readTables: ['profile:' + original.id],
        },
        steps: [
          step('Regel', 'Anzahl lesen'),
          step('Zielaktion', 'Anzahl anzeigen'),
        ],
      },
    }),
  );
  await page.goto(url);
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await button('Automatik').press('Enter');
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();
  await page.locator('#guide-search').fill('Lesbare Tabellen');
  await page.locator('#guide-search').press('Enter');
  const panel = page.locator('.guide-conversation');
  await panel.getByRole('button', { name: /Lesbare Tabellen/ }).click();
  const search = panel.getByRole('textbox', { name: 'Auswahl durchsuchen' });
  await expect(search).toBeVisible();
  for (const table of [original, second]) {
    await search.fill(table.name);
    await search.press('Enter');
    await expect(panel.getByRole('button', { name: table.name })).toBeEnabled({
      timeout: 4000,
    });
  }
  await panel.getByRole('button', { name: second.name }).click();
  await expect(panel.getByRole('status')).toContainText(
    'Saalplanung, Bühnenplanung',
  );
  await button('Vorschlag prüfen').click();
  await expect(button('In den Entwurf übernehmen')).toBeEnabled();
  await page.screenshot({
    path: info.outputPath('tabellen.png'),
    animations: 'disabled',
  });
  await preferences.set(session.user.id, 'office.r14.' + profileId + '.5.0', {
    'Rolle der Testperson': 'Team',
    'Aktionen je Profil': 'Freigeben',
  });
  await button('In den Entwurf übernehmen').click();
  await expect(panel).not.toContainText(second.name);
  const all = await data<Version[]>(await session.fetch(flows));
  expect(
    all
      .filter((v) => v.flowId === flowId)
      .map((v) => v.definition.sourceSettings?.readTables),
  ).toEqual([version.definition.sourceSettings?.readTables]);
  expect(unexpected).toEqual([]);
});

test('B3-FU authorized order choice and confirmed archive read back after reload', async ({
  page,
}, info) => {
  const { officeOrderFixture, digestOrderFixture } =
    await import('../logic/helpers/office-b3-order-fixture.js');
  const f = await officeOrderFixture();
  const { samplePdf } = await import('../logic/office-beleg-fixtures.js');
  const bytes = samplePdf('Synthetische Bestellung 101', ['Lieferung im Juni']);
  f.snapshot.original.bytes = bytes;
  f.snapshot.original.digest = digestOrderFixture(bytes);
  try {
    const { url, unexpected } = await setup(page, 0, 'Bestellung');
    const api = f.open();
    await page.exposeFunction('orderInspect', api.inspect);
    await page.exposeFunction('orderAnswer', api.answer);
    await page.exposeFunction('orderDocument', api.document);
    await page.exposeFunction('orderConfirm', api.confirm);
    await page.exposeFunction('orderCancel', api.cancel);
    await page.addInitScript(
      ({ profileId, runId }) => {
        type Port =
          import('../../client/pages/settings/office-b-order.js').OrderReviewPort;
        const w = window as unknown as {
          orderInspect: Port['inspect'];
          orderAnswer: Port['answer'];
          orderDocument: NonNullable<Port['document']>;
          orderConfirm: Port['confirm'];
          orderCancel: Port['cancel'];
          isolatedOrder: Port;
        };
        w.isolatedOrder = {
          profileId,
          runId,
          inspect: (o) => w.orderInspect(o),
          answer: (a) => w.orderAnswer(a),
          document: (c) => w.orderDocument(c),
          confirm: (c) => w.orderConfirm(c),
          cancel: (c) => w.orderCancel(c),
        };
      },
      { profileId: f.run.binding.profileId, runId: f.run.runId },
    );
    await page.goto(url + '&order=1');
    const pick = page.getByRole('button', { name: /Kunden wählen/ });
    await expect(pick).toBeVisible();
    await pick.hover();
    await page.screenshot({ path: info.outputPath('kunde.png') });
    await pick.click();
    await page.getByRole('radio', { name: /Kunde Nord/ }).check();
    await page.getByRole('button', { name: 'Kunde bestätigen' }).click();
    await expect(page.getByText('folder-1', { exact: true })).toBeVisible();
    expect(f.behavior.writes).toBe(0);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width + 1);
      await page.screenshot({
        path: info.outputPath('ablage-' + width + '.png'),
        fullPage: true,
      });
    }
    const preview = page.getByRole('button', {
      name: 'Dokumentvorschau öffnen',
    });
    await preview.click();
    await expect(page.getByText('Synthetische Bestellung 101')).toBeVisible();
    await expect(page.getByText('Lieferung im Juni')).toBeVisible();
    await page.screenshot({ path: info.outputPath('original.png') });
    await page.getByRole('button', { name: 'Zurück zur Ablage' }).click();
    await expect(preview).toBeFocused();
    expect(f.behavior.writes).toBe(0);
    await page.getByRole('button', { name: 'Ablage bestätigen' }).click();
    await expect(page.getByText('Quittungs-ID', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Quittungs-ID', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('quittung.png') });
    expect(f.behavior.writes).toBe(1);
    expect(unexpected).toEqual([]);
  } finally {
    await f.db.destroy();
  }
});

test('B3-EB native review opens separate confirmations with read-only recovery', async ({
  page,
}, info) => {
  const { setupOfficeB3NativeBrowser } =
    await import('../logic/helpers/office-b3-native-browser.js');
  const { url, unexpected } = await setup(page, 0, 'Kundenantwort');
  const api = await setupOfficeB3NativeBrowser(app);
  let count = 0;
  await page.exposeFunction('readReply', api.inspect);
  await page.exposeFunction('readNative', api.native.inspect);
  await page.exposeFunction('reviewNative', api.native.review);
  await page.exposeFunction('confirmNative', async (input: unknown) => {
    count++;
    const result = await api.native.confirm(input);
    if (result.target === 'draft') throw Error('interrupted');
    return result;
  });
  await page.addInitScript(
    ({ profileId, runId }) => {
      type Port =
        import('../../client/pages/settings/office-b-response.js').ResponseReviewPort;
      type Service = NonNullable<Port['native']>;
      const w = window as unknown as {
        isolatedReview: Port;
        readReply: Port['inspect'];
        readNative: Service['inspect'];
        reviewNative: Service['review'];
        confirmNative: Service['confirm'];
      };
      w.isolatedReview = {
        runId,
        profileId,
        inspect: () => w.readReply(),
        answer: async () => {
          throw Error('already completed');
        },
        native: {
          inspect: (t) => w.readNative(t),
          review: (t) => w.reviewNative(t),
          confirm: (c) => w.confirmNative(c),
        },
      };
    },
    { profileId: api.profileId, runId: api.runId },
  );
  await page.goto(url + '&reply=1');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Aufgabe prüfen').click();
  await button('Entwurf prüfen').click();
  await expect(button('Entwurf speichern')).toBeVisible();
  expect(count).toBe(0);
  await page.screenshot({
    path: info.outputPath('freigaben.png'),
    fullPage: true,
  });
  await button('Vorschlag bestätigen').click();
  await expect(
    page.getByText('Aufgabe vorgeschlagen', { exact: true }),
  ).toBeVisible();
  await button('Entwurf speichern').click();
  await expect(page.getByText(/Stand unklar/)).toBeVisible();
  await page
    .locator('article')
    .filter({ hasText: 'Persönlicher Testentwurf' })
    .getByRole('button', { name: 'Beleg prüfen' })
    .click();
  await expect(
    page.getByText('Entwurf gespeichert', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText('Aufgabe vorgeschlagen', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Entwurf gespeichert', { exact: true }),
  ).toBeVisible();
  await expect(button('Entwurf speichern')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('ergebnis.png') });
  expect(count).toBe(2);
  expect(unexpected).toEqual([]);
});

test('B3-Z free task and unavailable settings keep separate intent at constrained widths', async ({
  page,
}, info) => {
  const name = 'Atelier · Waren prüfen';
  const { session, profileId, url, unexpected } = await setup(page, 0, name);
  const flowId = randomUUID();
  const saved = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Atelier',
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Bestand prüfen',
      },
    }),
  );
  await page.goto(url);
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await page.getByRole('button', { name: 'Automatik', exact: true }).click();
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();
  const panel = page.locator('.guide-conversation');
  const search = panel.locator('#guide-search');
  await search.fill('Nur Deutschland und Österreich');
  await search.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('Firmenablauf');
  await search.fill('Regeln');
  await search.press('Enter');
  await expect(panel.getByText(/keine Regel zur Auswahl/)).toBeVisible();
  const task =
    'Schlage nur für unvollständige Warenangaben einen Prüftermin vor.';
  await panel.getByRole('textbox').fill(task);
  const option = panel.getByRole('button', { name: /Als Auftrag vorschlagen/ });
  await option.focus();
  await option.press('Enter');
  await expect(panel.getByRole('textbox')).toHaveValue(task);
  for (const width of [640, 320]) {
    await page.setViewportSize({ width, height: 360 });
    await expect(panel.getByRole('textbox')).toBeEditable();
    expect(
      await panel.evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1);
    const jump = page.locator('.office-jump');
    await jump.click();
    await expect(
      page.locator('.guide-timeline [aria-current=step]'),
    ).toBeFocused();
    await panel.getByRole('textbox').focus();
  }
  await panel.getByRole('button', { name: 'Vorschlag prüfen' }).click();
  const apply = panel.getByRole('button', {
    name: 'In den Entwurf übernehmen',
  });
  await expect(apply).toBeEnabled();
  await apply.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('schmal.png') });
  await panel.getByRole('button', { name: 'Verwerfen' }).click();
  expect(
    (await data<Version[]>(await session.fetch(flows))).filter(
      (v) => v.flowId === flowId,
    ),
  ).toMatchObject([saved]);
  expect(unexpected).toEqual([]);
});
test('B4-W guided goal, details, correction and full review', async ({
  page,
}, info) => {
  const name = 'Druckerei · Menge abstimmen';
  const { session, profileId, unexpected, url } = await setup(page, 0, name);
  const flowId = randomUUID();
  await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Synthetische Editorabnahme · ' + name,
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Auflage prüfen',
        steps: [
          step('Regel', 'Menge lesen'),
          step('Zielaktion', 'Menge anzeigen'),
        ],
      },
    }),
  );
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto(url);
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await button('Automatik').press('Enter');
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();

  const panel = page.locator('.guide-conversation');
  await panel
    .getByRole('button', { name: /Schritt für Schritt gestalten/ })
    .click();
  await expect(
    panel.getByRole('heading', { name: 'Was soll am Ende entstehen?' }),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'Anzeige', exact: true }).hover();
  await page.screenshot({ path: info.outputPath('ziele.png') });
  await button('Details im Dialog').click();
  await expect(button('Zurück zum Gespräch')).toBeVisible();
  await button('Zurück zum Gespräch').click();
  const keep = panel.getByRole('button', { name: /So belassen/ });
  await keep.click();
  await expect(panel.locator('h2')).toContainText('Auftrag');
  await panel.getByRole('textbox').first().fill('Menge in Stück prüfen');
  await button('Vorschlag prüfen').click();
  await button('In den Entwurf übernehmen').click();
  await expect(keep).toBeVisible();
  await page.setViewportSize({ width: 390, height: 750 });
  await page.screenshot({ path: info.outputPath('weiter.png') });
  for (let i = 0; i < 100 && (await keep.count()); i++) await keep.click();
  await panel.getByRole('button', { name: /Zusammenspiel prüfen/ }).click();
  await button('Entwurf prüfen').click();
  await expect(
    page.getByText('Entwurfsprüfung', { exact: true }),
  ).toBeVisible();
  await button('Zurück zum Gespräch').click();
  await expect(
    panel.getByRole('heading', { name: 'Passen die Bausteine zusammen?' }),
  ).toBeVisible();
  await page
    .locator('.guide-modes')
    .getByRole('button', { name: 'Manuell' })
    .click();
  await openTab(page, 'Schritte');
  await expect(instructions(page)).toHaveValue('Menge in Stück prüfen');
  expect(unexpected).toEqual([]);
});

test('B4-L recipe keeps conditional questions and original controls in sync', async ({
  page,
}, info) => {
  const { unexpected } = await setup(page, 0, 'Konditionale Vorlagenprüfung');
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await page.locator('[data-f7=template]').click();
  const library = page.locator('[data-library]');
  const action = (name: string) =>
    library.getByRole('button', { name, exact: true });
  await action('Geführt bearbeiten').click();
  await expect(library.locator('[data-recipe-progress]')).toHaveText(
    /Frage 1 von/,
  );
  await library
    .locator('input[data-control-id="value.name"]')
    .fill('Eingang am Morgen');
  await action('Nächste Frage').click();
  await action('Zeitplan').hover();
  await page.screenshot({ path: info.outputPath('vorlage.png') });
  await action('Zeitplan').click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Start ändern' })
    .click();
  await action('Nächste Frage').click();
  await expect(library.locator('[data-field-key=zone]')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 720 });
  await page.screenshot({ path: info.outputPath('vorlage-klein.png') });
  await action('Zum Formular').click();
  await action('1 · Name').click();
  await expect(
    library.locator('input[data-control-id="value.name"]'),
  ).toHaveValue('Eingang am Morgen');
  expect(unexpected).toEqual([]);
});

test('B5-G time, source and goals are scoped review choices', async ({
  page,
}, info) => {
  const name = 'Atelier · Tagesbericht';
  const { session, profileId, url, unexpected } = await setup(page, 0, name);
  await app.application.container
    .resolve(userPreferencesServiceToken)
    .set(session.user.id, 'office.r14.' + profileId + '.5.0', {
      'Rolle der Testperson': 'Team',
      'Aktionen je Profil': 'Tabelle lesen, Aufgabe, Freigeben',
    });
  const flowId = randomUUID();
  const saved = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Atelier',
        kind: 'automation',
        start: 'manual',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Bestand prüfen',
      },
    }),
  );
  await page.goto(url);
  await page
    .locator('.launch')
    .first()
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await page.getByRole('button', { name: 'Automatik', exact: true }).click();
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();
  const panel = page.locator('.guide-conversation');
  const search = panel.locator('#guide-search');

  await search.fill(
    'Werktags um 07:15 die Tabelle Waren prüfen, als Bericht anzeigen und eine Aufgabe erstellen.',
  );
  await search.press('Enter');
  const start = panel.locator('[data-suggestion=start]');
  await expect(start).toContainText('Zeitplan');
  await expect(panel.locator('[data-suggestion=goals]')).toBeVisible();
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await start.hover();
    await page.waitForTimeout(260);
    expect(
      await panel.evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: info.outputPath('auswahl-' + width + '.png'),
    });
  }
  await start.focus();
  await start.press('Enter');
  await expect(
    panel.getByText('Zeitplan', { exact: true }).first(),
  ).toBeVisible();
  expect(
    (await data<Version[]>(await session.fetch(flows))).filter(
      (v) => v.flowId === flowId,
    ),
  ).toMatchObject([saved]);
  expect(unexpected).toEqual([]);
});
test('B5-A selects the authorized skill and saves only the local instruction', async ({
  page,
}, info) => {
  const name = 'Atelier · Auftragsvergleich';
  const { session, profileId, unexpected } = await setup(
    page,
    0,
    name,
    undefined,
    true,
  );
  await page
    .locator('.launch')
    .nth(1)
    .getByRole('button', { name: 'Neu erstellen', exact: true })
    .click();
  await flowName(page).fill(name);
  await openTab(page, 'Schritte');
  await instructions(page).fill('Mengen vergleichen.');
  await page
    .getByRole('button', { name: 'Schrittfolge bearbeiten', exact: true })
    .click();
  await page
    .getByRole('button', { name: '1 · Agent · auswählen', exact: true })
    .click();
  await page
    .locator('[data-field8="steps.0.agent"] [data-slot="collapsible-trigger"]')
    .click();
  await page.getByRole('button', { name: workflowAgent, exact: true }).click();
  const brief = page.locator('.office-step-brief');
  await expect(
    brief.getByRole('button', { name: 'Abgleich', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(brief.getByText('Recherche')).toHaveCount(0);
  const append = brief.locator('[data-brief-apply]');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await brief.evaluate((n) => n.scrollIntoView({ block: 'center' }));
    await append.hover();
    await page.waitForTimeout(210);
    expect(
      await brief.evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: info.outputPath('auftrag-' + width + '.png'),
    });
  }
  await append.click();
  await expect(append).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 820 });
  await openTab(page, 'Ergebnis');
  await page
    .locator('[data-field8="outputs"] [data-slot="collapsible-trigger"]')
    .click();
  await page.locator('[data-v="outputs|O1"]').click();
  await saveDraft(page).click();
  await expect(record(page, name)).toContainText('V1');
  const current = (await data<Version[]>(await session.fetch(flows))).find(
    (v) => v.definition.profileId === profileId,
  );
  expect(current?.definition.steps?.[0]).toMatchObject({
    agentSlot: '000000000001',
    skills: ['Abgleich'],
    instruction: expect.stringContaining('Vergleiche Soll und Ist'),
  });
  expect(unexpected).toEqual([]);
});

test('B5-C guided chat uses only permitted prompt suggestions', async ({
  page,
}, info) => {
  const name = 'Atelier · Fachauskunft';
  const { session, profileId, url, unexpected } = await setup(
    page,
    0,
    name,
    undefined,
    true,
  );
  const flowId = randomUUID();
  const saved = await data<Version>(
    await mutate(session, flows, {
      flowId,
      expectedRevision: 0,
      definition: {
        name,
        profileId,
        profileName: 'Atelier',
        kind: 'chat',
        start: 'dialog',
        event: '',
        goals: ['O1'],
        mapping: [],
        instructions: 'Bestand prüfen',
        steps: [
          {
            ...step('Agent', 'Bestand prüfen', workflowAgent),
            action: 'Lesen',
          },
          step('Zielaktion', 'Anzeigen'),
        ],
      },
    }),
  );
  await page.goto(url);
  await page
    .locator('.launch')
    .nth(2)
    .getByRole('button', { name: 'Bestehende', exact: true })
    .click();
  await record(page, name)
    .getByRole('button', { name: 'Bearbeiten', exact: true })
    .click();
  await page.getByRole('button', { name: 'Automatik', exact: true }).click();
  await page.getByRole('button', { name: /Mit dem Entwickleragenten/ }).click();
  const panel = page.locator('.guide-conversation');
  const search = panel.locator('#guide-search');

  await search.fill('Auftrag');
  await search.press('Enter');
  await panel.getByRole('button', { name: /1 · Agent · Auftrag/ }).click();
  const offer = panel.locator('[data-prompt]');
  await expect(offer).toHaveCount(1);
  await expect(offer).toHaveAttribute('data-prompt', 'Abgleich');
  await offer.hover();
  await page.screenshot({
    path: info.outputPath('fachchat.png'),
    animations: 'disabled',
  });
  await offer.click();
  await expect(panel.getByRole('textbox')).toHaveValue(
    /Bestand prüfen\nVergleiche Soll/,
  );
  await panel.getByRole('button', { name: 'Vorschlag prüfen' }).click();
  await expect(
    panel.getByRole('button', { name: 'In den Entwurf übernehmen' }),
  ).toBeEnabled();
  expect(
    (await data<Version[]>(await session.fetch(flows))).filter(
      (v) => v.flowId === flowId,
    ),
  ).toMatchObject([saved]);
  expect(unexpected).toEqual([]);
});

test('B6-N workspace opens the three guided editors with the selected profile', async ({
  page,
}, info) => {
  const { session, unexpected } = await setup(page, 0, 'Nord');
  const scope = randomUUID().replaceAll('-', '').repeat(2);
  await app.application.container
    .resolve(databaseManagerToken)
    .query()
    .insertInto('officeAcqMandates')
    .values({
      id: scope,
      slug: 'nord' + scope.slice(0, 6),
      label: 'Handelsvertretung',
      ownerId: session.user.id,
      programIndustries: '[]',
    })
    .execute();
  const { id: profileId } = await data<{ id: string }>(
    await mutate(session, '/workspace/profileDesk', {
      action: 'save',
      profile: {
        id: '',
        revision: 0,
        scope,
        name: 'Vertrieb Nord',
        icon: 'sales',
        color: 'copper',
        labels: [],
        companies: [],
        contacts: [],
        accounts: [],
        domains: [],
        excluded: [],
        draft: false,
      },
    }),
  );
  await page.goto(origin + '/ablaeufe');
  const choice = page.getByRole('button', { name: /Vertrieb Nord/ });
  await expect(choice).toContainText('Handelsvertretung');
  await choice.hover();
  await page.screenshot({ path: info.outputPath('profile.png') });
  await choice.click();
  await expect(page).toHaveURL(origin + '/ablaeufe?profile=' + profileId);
  const cards = page.locator('.launch');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('#fBadge')).toContainText('Nord');
  for (let i = 0; i < 3; i++) {
    const create = cards
      .nth(i)
      .getByRole('button', { name: 'Mit Agent gestalten' });
    await cards.nth(i).locator('.launch8').click();
    await expect(cards.nth(i).locator('.guide8')).toBeVisible();
    await cards.nth(i).locator('.launch8').click();
    await create.hover();
    if (i === 1) await page.screenshot({ path: info.outputPath('start.png') });
    await create.click();
    await expect(
      page.locator('.guided-office .guide-name input'),
    ).toBeVisible();
    await expect(page.locator('.guide-thread')).toContainText('Vertrieb Nord');
    await expect(page.locator('.cap7')).not.toContainText('Einstellungen');
    if (i === 1) await page.screenshot({ path: info.outputPath('dialog.png') });
    await page.locator('.cap7 [data-f7=back]').click();
    await expect(cards).toHaveCount(3);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('mobil.png') });
  await cards
    .last()
    .getByRole('button', { name: 'Mit Agent gestalten' })
    .click();
  await expect(page.locator('.guide-hero h2')).toContainText('Fachchat');
  await page.locator('.guide-name input').fill('Meine Rückfragen');
  await page.getByRole('button', { name: 'Namen übernehmen' }).click();
  await expect(page.locator('.guide-conversation')).toContainText(
    'Schritt für Schritt gestalten',
  );
  await page.screenshot({ path: info.outputPath('chat-mobil.png') });
  const conversation = page.locator('.guide-conversation');
  await conversation
    .getByRole('button', { name: /Schritt für Schritt gestalten/ })
    .click();
  await expect(conversation.locator('h2')).toContainText(
    'Was soll am Ende entstehen?',
  );
  await page.screenshot({ path: info.outputPath('chat-ziel.png') });
  await page.locator('.cap7 [data-f7=back]').click();
  await page.locator('[data-f7=yes]').click();
  await expect(cards).toHaveCount(3);
  await page.locator('#fBadge').click();
  await expect(choice).toBeVisible();
  await page.goto(origin + '/ablaeufe?profile=' + randomUUID());
  await expect(choice).toBeVisible();
  await expect(cards).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

for (const remove of [true, false])
  test(
    remove
      ? 'B8-D removes trigger details only in a reviewed draft'
      : 'B7-D adds a rule through a reviewed dialog without silently writing the flow',
    async ({ page }, info) => {
      const name = remove ? 'Atelier · Zeitplan' : 'Atelier · Tagesbericht';
      const { session, profileId, url, unexpected } = await setup(
        page,
        0,
        name,
      );
      await app.application.container
        .resolve(userPreferencesServiceToken)
        .set(session.user.id, 'office.r14.' + profileId + '.5.0', {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Tabelle lesen, Aufgabe, Freigeben',
        });
      const flowId = randomUUID();
      await data<Version>(
        await mutate(session, flows, {
          flowId,
          expectedRevision: 0,
          definition: {
            name,
            profileId,
            profileName: 'Atelier',
            kind: 'automation',
            start: remove ? 'both' : 'manual',
            event: remove ? 'Zeitplan' : '',
            ...(remove && {
              sourceSettings: {
                ...sourceDefaults,
                origin: 'Termin',
                time: '07:15',
                trigger: {
                  event: 'Zeitplan',
                  owner: 'probe',
                  date: '2031-02-11',
                  zone: 'Europe/Berlin',
                  dst: 'Verschieben',
                },
              },
            }),
            goals: ['O1'],
            mapping: [],
            instructions: 'Bestand prüfen',
          },
        }),
      );
      await page.goto(url);
      await page
        .locator('.launch')
        .first()
        .getByRole('button', { name: 'Bestehende', exact: true })
        .click();
      await record(page, name)
        .getByRole('button', { name: 'Bearbeiten', exact: true })
        .click();
      await page
        .getByRole('button', { name: 'Automatik', exact: true })
        .click();
      await page
        .getByRole('button', { name: /Mit dem Entwickleragenten/ })
        .click();
      const panel = page.locator('.guide-conversation');
      const search = panel.locator('#guide-search');

      if (remove) {
        await search.fill('Startkonfiguration');
        await search.press('Enter');
        await panel
          .getByRole('button', { name: /Startkonfiguration/ })
          .click({ timeout: 5000 });
        await page.setViewportSize({ width: 390, height: 844 });
        await panel
          .getByRole('button', { name: 'Konkrete Auslöserdaten entfernen' })
          .click({ timeout: 5000 });
        await expect(panel).toContainText(
          'Die Startkonfiguration wird aus dem Entwurf entfernt.',
        );
        await page.screenshot({ path: info.outputPath('trigger.png') });
      } else {
        await search.fill('Schritt einfügen');
        await search.press('Enter');
        await panel.getByRole('button', { name: /Schritt einfügen/ }).click();
        await chooseTransferOption(panel.getByLabel('Schrittart'), 'Regel');
        await panel
          .getByLabel('Auftrag', { exact: true })
          .fill('Nur die aktuelle Lagerliste prüfen');
        await page.setViewportSize({ width: 390, height: 844 });
        await page.screenshot({ path: info.outputPath('structure.png') });
      }
      await panel.getByRole('button', { name: 'Vorschlag prüfen' }).click();
      const apply = panel.getByRole('button', {
        name: 'In den Entwurf übernehmen',
      });
      await expect(apply).toBeEnabled();
      if (remove) {
        await expect(panel).toContainText(
          'Das Ereignis bleibt bestehen · Zeitplan',
        );
        await expect(panel).toContainText(
          'Startkonfiguration · Lokales Startdatum',
        );
        await expect(panel).toContainText('Startkonfiguration · IANA-Zeitzone');
        await expect(panel).toContainText(
          'Startkonfiguration · Fehlende Uhrzeit bei Zeitumstellung',
        );
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(390);
        await expect(panel.locator('.guide-difference').first()).toBeVisible();
      } else {
        await expect(panel).toContainText('Nur die aktuelle Lagerliste prüfen');
        await expect(panel.locator('.guide-difference').first()).toContainText(
          'Reihenfolge der Schritte',
        );
        await expect(panel.locator('.guide-difference').first()).toContainText(
          'Nur die aktuelle Lagerliste prüfen',
        );
      }
      await page.screenshot({ path: info.outputPath('review.png') });
      await apply.click();
      await expect(apply).toHaveCount(0);
      const rows = await data<Version[]>(await session.fetch(flows));
      expect(rows.filter((v) => v.flowId === flowId)).toMatchObject([
        { revision: 1, active: false },
      ]);
      expect(
        rows.find((v) => v.flowId === flowId)?.definition.steps,
      ).toBeUndefined();
      if (remove)
        expect(
          rows.find((v) => v.flowId === flowId)?.definition.sourceSettings
            ?.trigger?.event,
        ).toBe('Zeitplan');
      expect(unexpected).toEqual([]);
    },
  );

test('U12 job catalog keeps the search and results near the trigger', async ({
  page,
}, info) => {
  const session = await editorSession(app);
  const unexpected = await installEditorFixture(page, app, assets, session);
  await page.goto(origin + '/settings?catalog');
  const trigger = page.getByRole('button', { name: 'Aufträge starten' });
  await trigger.press('Enter');
  const search = page.getByLabel('Aufträge suchen');
  await search.fill('Synthetische Leersuche');
  const empty = page.getByText('Keine passenden Aufträge.');
  await expect(empty).toBeVisible();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const heading = page.locator('.guide-start > .guide-hero');
    await expect(heading).toHaveClass(/office-catalog-heading/);
    const before = await heading.evaluate((node) => {
      node.classList.remove('office-catalog-heading');
      const height = node.getBoundingClientRect().height;
      node.classList.add('office-catalog-heading');
      return height;
    });
    const after = (await heading.boundingBox())!.height;
    console.log(
      width,
      before,
      after,
      (await search.boundingBox())!.y,
      (await empty.boundingBox())!.y,
    );
    expect(after).toBeLessThan(before);
    const art = await heading.locator('svg.office-scene').boundingBox();
    expect(art!.height).toBeLessThanOrEqual(after);
    const select = page.locator(
      '.guide-start select[data-slot="native-select"]',
    );
    expect(
      await select.evaluate(
        (node) =>
          !CSS.supports('appearance', 'base-select') ||
          getComputedStyle(node, '::picker-icon').display === 'none',
      ),
    ).toBe(true);

    await expect(search).toHaveValue('Synthetische Leersuche');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath('jobs-' + width + '.png') });
  }
  await trigger.press('Space');
  await expect(search).toBeHidden();
  expect(unexpected).toEqual([]);
});

test('U12 developer brief keeps its composer accessible', async ({
  page,
}, info) => {
  const { profileId, unexpected } = await setup(
    page,
    0,
    'Synthetische Dialogprüfung',
  );
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(origin + '/settings?profile=' + profileId);
    await page.getByRole('button', { name: 'Entwickler', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const wish = dialog.getByRole('textbox', { name: 'Dein Wunsch' });
    await expect(wish).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.screenshot({
      path: info.outputPath('brief-' + width + '.png'),
      animations: 'disabled',
    });
    const box = await wish.boundingBox();
    console.log(width, box, await dialog.locator('.ddIntro').boundingBox());
    expect(box!.y).toBeLessThan(320);
    await expect(wish).toBeInViewport({ ratio: 1 });
    await expect(
      dialog.getByText('KI simuliert', { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Ablauf entwerfen' }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await wish.fill('Synthetische Dialogprüfung');
    await wish.press('ControlOrMeta+a');
    await wish.press('Backspace');
    await dialog.locator('.ddClose').press('Enter');
    await expect(dialog).toBeHidden();
  }
  expect(unexpected).toEqual([]);
});
