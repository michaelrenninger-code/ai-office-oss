// pnpm exec tsx tests/playwright/office-agent-development-isolated.mts
import { randomUUID } from 'node:crypto';
import { chromium, expect as check } from '@playwright/test';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { modelAuthorizationId } from '../../server/providers/crm/office-model-turn.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { languageModelOf } from '../setup/model-fake.js';
import {
  agents,
  buildEditorFixture,
  data,
  mutate,
  editorSession,
  startEditorTestApp,
  installEditorFixture,
  origin,
} from './office-editor-lifecycle-api.js';

const assets = await buildEditorFixture();
const expect = check.configure({ timeout: 12000 });
const app = await startEditorTestApp();
const browser = await chromium.launch();
const gateway = app.application.container.resolve(agentsToken).models.gateway;
const original = {
  catalog: gateway.catalog,
  languageModel: gateway.languageModel,
};
const oldFetch = globalThis.fetch;
let attempts = 0,
  plans = 0;
globalThis.fetch = async () => {
  attempts++;
  throw Error('No external requests');
};
Object.assign(gateway, {
  catalog: async () => ({
    services: [
      {
        name: 'local',
        title: 'Fixture',
        provider: 'local',
        models: [
          { value: 'test', label: 'Fixture', kind: 'chat', dimensions: null },
        ],
      },
    ],
  }),
  languageModel: async (ref: unknown) =>
    languageModelOf(ref, async (call) => {
      plans++;

      expect(call.prompt).not.toContain('Vertraulicher Testauftrag');
      if (call.prompt.includes('Retouren')) {
        return JSON.stringify({
          instruction: 'Vergleiche bei Retouren jede Chargennummer.',
        });
      }
      const common = {
        task: 'Sendungen mit Lieferschein vergleichen',
        skills: ['reconcile'],
      };
      return JSON.stringify({
        question: 'Welche Nachweise sind wichtig?',
        reason: 'Der zweite Vergleich enthält auch die Chargen.',
        recommended: 1,
        choices: [
          {
            label: 'Nur Artikel',
            consequence: 'Nur Artikelnummern vergleichen.',
            changes: {
              ...common,
              instruction: 'Vergleiche die Artikelnummer.',
            },
          },
          {
            label: 'Auch Chargen',
            consequence: 'Die Charge gehört zum Vergleich.',
            changes: {
              ...common,
              instruction: 'Vergleiche Artikel und Chargennummer.',
            },
          },
        ],
      });
    }),
});
try {
  const session = await editorSession(app);
  const personId = session.user.id;
  const profile = 'Prüfstelle';
  const { profileId } = await data<{ profileId: string }>(
    await mutate(session, '/systemSettings/officeDirectory', {
      action: 'new',
      name: profile,
      kind: 0,
      private: true,
      blank: true,
    }),
  );
  const q = app.database.query();
  const mandateId = 'personal:' + personId;
  const modelId = 'local/test';
  const write = (id: string, value: unknown) =>
    q
      .insertInto('crmSettings')
      .values({
        id,
        value: JSON.stringify(value),
        updatedAt: new Date().toISOString(),
      })
      .execute();
  await write(officeModelPolicyId('editor'), {
    version: 1,
    primary: modelId,
    fallbacks: [],
    regions: ['test'],
    grants: [
      {
        key: modelId,
        provider: 'local',
        region: 'test',
        contexts: ['manual'],
        dataTypes: ['crm', 'text'],
        tools: [],
      },
    ],
  });
  await write(
    modelAuthorizationId(
      {
        personId,
        mandateId,
        profileId,
        runId: randomUUID(),
        operationId: randomUUID(),
      },
      'developer-plan',
    ),
    {
      enabled: true,
      personId,
      profileId,
      mandateId,
      price: { version: 'v1', modelId, input: '1', output: '1', tools: '0' },
      limits: {
        day: '900000',
        mandate: '900000',
        profile: '900000',
        person: '900000',
        run: '900000',
      },
      maximum: { input: 40000, output: 2000 },
      timeoutMs: 10000,
    },
  );

  const slot = 'abcdef100021';
  const originalDraft = {
    Name: 'Prüfstelle',
    Aufgabe: 'Sendungen prüfen',
    Anweisung: 'Vertraulicher Testauftrag',
    Modell: 'Lokal',
    Skills: 'Extraktion',
  };
  await data(
    await mutate(session, agents, {
      action: 'save',
      profileId,
      slot,
      expectedUserId: personId,
      expected: null,
      value: originalDraft,
    }),
  );
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
    hasTouch: true,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(12000);
  const unexpected = await installEditorFixture(page, app, assets, session);
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  const open = async () => {
    await page.goto(origin + '/settings?area=1&profile=' + profileId);
    await page.getByRole('button', { name: /^Prüfstelle Sendungen/u }).click();
  };
  const writes: string[] = [];
  page.on('request', (req) => {
    if (
      req.method() === 'POST' &&
      new URL(req.url()).pathname === app.publicBasePath + '/api' + agents
    )
      writes.push(req.postData() ?? '');
  });
  const task =
    'Gleiche die Lieferung mit dem Lieferschein ab. Frag mich nach den Nachweisen.';
  const request = async () => {
    await page.getByRole('textbox', { name: 'Änderungswunsch' }).fill(task);
    await button('Mit KI planen').click();
    await expect(
      page.getByText('Welche Nachweise sind wichtig?'),
    ).toBeVisible();
  };
  try {
    await open();
    await button('Automatik').click();
    await request();
    await button('Vorschlag verwerfen').click();
    expect(writes).toEqual([]);
    await request();

    await button('Nur Artikel').click();
    await expect(
      page.getByText('Vergleiche die Artikelnummer.', { exact: true }),
    ).toBeVisible();
    await button('Zu den Änderungen').click();
    await button('Auch Chargen · Empfohlen').click();
    expect(plans).toBe(2);
    await expect(
      page.getByText('Vergleiche Artikel und Chargennummer.', { exact: true }),
    ).toBeVisible();
    await button('Ins Formular übernehmen').click();
    const instruction = page.getByRole('textbox', {
      name: 'Anweisung',
      exact: true,
    });
    await expect(instruction).toHaveValue(
      'Vergleiche Artikel und Chargennummer.',
    );
    expect(writes).toEqual([]);
    await button('Übernehmen').click();
    await expect.poll(() => writes.length).toBe(1);
    const list = () =>
      session
        .fetch(agents + '?profileId=' + profileId)
        .then(
          data<
            { slot: string; revision: number; value: typeof originalDraft }[]
          >,
        );
    await expect.poll(async () => (await list())[0]?.revision).toBe(2);
    expect((await list())[0]).toMatchObject({
      slot,
      value: {
        ...originalDraft,
        Aufgabe: 'Sendungen mit Lieferschein vergleichen',
        Anweisung: 'Vergleiche Artikel und Chargennummer.',
        Skills: 'Abgleich',
      },
    });
    await open();
    await expect(instruction).toHaveValue(
      'Vergleiche Artikel und Chargennummer.',
    );
    expect(writes).toHaveLength(1);
    await page.setViewportSize({ width: 390, height: 720 });
    await page.goto(origin + '/settings?area=1&profile=' + profileId);
    await page.getByRole('button', { name: /^Prüfstelle Sendungen/u }).tap();
    await button('Automatik').tap();
    const prompt = page.getByRole('textbox', { name: 'Änderungswunsch' });
    await prompt.tap();
    await expect(prompt).toBeFocused();
    await prompt.fill(
      'Ändere die Anweisung für Retouren auf eine vollständige Chargenprüfung.',
    );
    await button('Mit KI planen').scrollIntoViewIfNeeded();
    await button('Mit KI planen').tap();
    await expect(
      page.getByText('Vergleiche bei Retouren jede Chargennummer.', {
        exact: true,
      }),
    ).toBeVisible();
    await button('Ins Formular übernehmen').tap();
    await expect(instruction).toHaveValue(
      'Vergleiche bei Retouren jede Chargennummer.',
    );
    await button('Übernehmen').tap();
    await expect.poll(async () => (await list())[0]?.revision).toBe(3);
    await open();
    await expect(instruction).toHaveValue(
      'Vergleiche bei Retouren jede Chargennummer.',
    );
    expect(writes).toHaveLength(2);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(origin + '/settings?area=1&profile=' + profileId);
    await button('Fachagentenfassungen').tap();
    const earlier = button('Prüfstelle · V2');
    expect((await earlier.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await earlier.tap();
    await expect(
      page.getByRole('heading', { name: 'Quellfassung vergleichen' }),
    ).toBeFocused();
    await expect(
      page.getByText(
        'Gewählte Fassung · Vergleiche Artikel und Chargennummer.',
      ),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(321);
    await button('Zurück zu den Fassungen').tap();
    await expect(earlier).toBeFocused();
    await earlier.tap();
    await page.evaluate((id) => {
      window.dispatchEvent(
        new CustomEvent('office-r14-access-change', { detail: id }),
      );
    }, profileId);
    await expect(
      page.getByRole('heading', { name: 'Quellfassung vergleichen' }),
    ).toHaveCount(0);
    expect(writes).toHaveLength(2);
    expect(plans).toBe(3);
    expect(unexpected).toEqual([]);
    expect(attempts).toBe(0);
    console.log(
      'Specialist goal, cancellation, correction, desktop and mobile native saves and reopening passed',
    );
  } catch (error) {
    console.error(
      (await page.locator('body').innerText()).slice(-900),
      unexpected,
    );
    throw error;
  }
} finally {
  globalThis.fetch = oldFetch;
  Object.assign(gateway, original);
  await browser.close();
  await app.close();
}
