import { openTransferSelect, chooseTransferOption } from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { databaseManagerToken } from '@nocobase/db';
import { expect, test } from '@playwright/test';
import type { Version } from '../../client/pages/settings/office-draft.js';
import { officeModelPolicyId } from '../../server/providers/crm-agents/office-model-policy.js';
import { readOfficeCost } from '../../server/providers/crm/office-cost-reservation.js';
import {
  countrySelectionIntent,
  editorChangeModelRunId,
} from '../../server/providers/crm/office-editor-change.js';
import { editorCountryModelAuthorizationId } from '../../server/providers/crm/office-editor-model-country.js';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import { languageModelOf } from '../setup/model-fake.js';
import {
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

test.use({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });

const name = 'Synthetische Länderprüfung';
const countries = ['FR', 'JP'];
const modelPath = flows + '/manual/filterModel';
const changePath = flows + '/manual/filterChange';
type ModelRequest = {
  action: 'preview' | 'confirm';
  mandateId: string;
  owner: string;
  countries: string[];
  subject: Parameters<typeof editorChangeModelRunId>[0];
  reviewId?: string;
  confirm?: boolean;
};

test('uses the second mandate quote to check, save and reopen the inactive country revision', async ({
  page,
}) => {
  page.setDefaultTimeout(7_500);
  const attemptedNetwork: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    attemptedNetwork.push(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    throw new Error('Outbound fetch is disabled in this browser fixture.');
  };
  let app: Awaited<ReturnType<typeof startEditorTestApp>> | undefined;
  const unregister: Array<() => void> = [];
  try {
    const assets = await buildEditorFixture();
    app = await startEditorTestApp();
    const session = await editorSession(app);
    const owner = session.user.id;
    const db = app.application.container.resolve(databaseManagerToken);
    const agents = app.application.container.resolve(agentsToken);
    const q = db.query();

    const { profileId } = await data<{ profileId: string }>(
      await mutate(session, '/systemSettings/officeDirectory', {
        action: 'new',
        name: 'Synthetisches Länderprofil',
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
            'Aktionen je Profil': 'Freigeben, Aufgabe, Tabelle lesen',
          },
          expectedUserId: owner,
        },
        'PUT',
      ),
    );

    const saved = await data<Version>(
      await mutate(session, flows, {
        flowId: randomUUID(),
        expectedRevision: 0,
        definition: flowDefinition.parse({
          profileId,
          name,
          profileName: 'Synthetisches Länderprofil',
          instructions: 'Synthetische Auswahl anhand des Firmenlands prüfen.',
          goals: ['O1'],
          kind: 'automation',
          event: '',
          start: 'manual',
          mapping: [],
          sourceSettings: {
            akLabel: 'Auswahl',
            akView: '4',
            akChat: false,
            origin: 'Kunde',
            view: 'Auswahl',
            secondary: false,
            depth: 1,
            readTables: ['crm:crmCompanies'],
            parts: [],
            before: '',
            after: '',
            time: '10:00',
            repeat: 'Einmalig',
            wait: 1,
            logic: 'Alle',
            conditions: [],
            filter: '',
            except: '',
          },
        }),
      }),
    );

    const calls: string[] = [];
    async function mandate(code: string, label: string, unit: string) {
      const id = code.repeat(64);
      await q
        .insertInto('officeAcqMandates')
        .values({
          id,
          ownerId: owner,
          slug: code,
          label,
          programIndustries: '[]',
        })
        .execute();
      const provider = 'country-browser-' + code;
      unregister.push(
        agents.models.providers.register({
          type: provider,
          title: label,
          kinds: ['chat'],
          defaultBaseUrl: 'http://127.0.0.1',
          create: () => ({
            language: (modelId) =>
              languageModelOf({ provider, modelId }, async () => {
                calls.push(id);
                return JSON.stringify({ companyCountries: countries });
              }),
          }),
        }),
      );
      const service = await agents.models.services.create({
        title: label,
        provider,
        models: [{ value: 'text', kind: 'chat' }],
      });
      const modelId = service.name + '/text';
      const identity = { personId: owner, profileId, mandateId: id };
      const destination = { provider, region: 'isolated-browser' };
      const priceVersion = 'tarif-' + code;
      await q
        .insertInto('crmSettings')
        .values({
          id: editorCountryModelAuthorizationId(identity),
          value: JSON.stringify({
            version: 1,
            destination,
            grant: {
              ...identity,
              enabled: true,
              price: {
                modelId,
                version: priceVersion,
                input: unit,
                output: '3',
                tools: '0',
              },
              maximum: { input: 1000, output: 100 },
              limits: {
                day: '7000',
                mandate: '7000',
                profile: '7000',
                person: '7000',
                run: '7000',
              },
              timeoutMs: 2000,
            },
          }),
          updatedAt: new Date(),
        })
        .execute();
      return { id, label, modelId, priceVersion, identity, destination };
    }
    const alpha = await mandate('a', 'Mandat Alpha', '2');
    const beta = await mandate('b', 'Mandat Beta', '4');
    await q
      .insertInto('crmSettings')
      .values({
        id: officeModelPolicyId('editor'),
        value: JSON.stringify({
          version: 1,
          primary: alpha.modelId,
          fallbacks: [beta.modelId],
          regions: ['isolated-browser'],
          grants: [alpha, beta].map(({ modelId, destination }) => ({
            key: modelId,
            ...destination,
            contexts: ['editor-country'],
            dataTypes: ['text'],
            tools: [],
          })),
        }),
        updatedAt: new Date(),
      })
      .execute();

    const unexpected = await installEditorFixture(page, app, assets, session);
    const sent: ModelRequest[] = [];
    const decisions: Array<{ action: string; mandateId: string }> = [];
    const base = app.publicBasePath + '/api';
    // Forward only the two additional mutations to the real, isolated router.
    // The usual fixture serves the bundle and aborts all other URLs.
    for (const endpoint of [modelPath, changePath]) {
      await page.route(origin + base + endpoint, async (route) => {
        const request = route.request();
        if (request.method() !== 'POST') return route.fallback();
        const body = request.postDataJSON();
        if (endpoint === modelPath) sent.push(body);
        else
          decisions.push({
            action: body.command.action,
            mandateId: body.mandateId,
          });
        const response = await session.fetch(endpoint, {
          method: 'POST',
          headers: await request.allHeaders(),
          body: request.postData() ?? undefined,
        });
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
    }

    const url = origin + '/settings?area=0&profile=' + profileId;
    const button = (label: string) =>
      page.getByRole('button', { name: label, exact: true });
    const versions = async () =>
      (await data<Version[]>(await session.fetch(flows))).filter(
        (item) => item.flowId === saved.flowId,
      );
    await page.goto(url);
    await button('Testverlauf').click();
    await button(name + ' · V1').click();
    await button('Firmenländer auswählen').click();
    for (const country of ['Frankreich', 'Japan']) {
      const select = page.getByRole('combobox', { name: 'Land hinzufügen' });
      await select.fill(country);
      await page.getByRole('option', { name: country, exact: true }).click();
    }
    await button('Modellkosten prüfen').click();

    const selector = page.getByRole('combobox', { name: 'Mandat' });
    const costPreview = button('Kosten prüfen');
    const costConfirm = button(
      'Kostenobergrenze bestätigen und Vorschlag anfragen',
    );
    await expect(
      (await openTransferSelect(selector)).getByRole('option', {
        disabled: false,
      }),
    ).toHaveCount(2);
    await expect(costPreview).toBeDisabled();
    await page
      .getByRole('option', {
        name: alpha.label + ' · ' + alpha.id.slice(0, 8),
        exact: true,
      })
      .click();
    await costPreview.click();
    await expect(page.getByText('2300', { exact: true })).toBeVisible();
    await expect(page.getByText(alpha.modelId, { exact: true })).toBeVisible();
    expect(calls).toEqual([]);

    await chooseTransferOption(
      selector,
      beta.label + ' · ' + beta.id.slice(0, 8),
    );
    await expect(costConfirm).toHaveCount(0);
    await expect(page.getByText('2300', { exact: true })).toHaveCount(0);
    await costPreview.click();
    await expect(page.getByText('4300', { exact: true })).toBeVisible();
    await expect(
      page.getByText(beta.priceVersion, { exact: true }),
    ).toBeVisible();
    expect(sent).toMatchObject([
      { action: 'preview', mandateId: alpha.id, countries },
      { action: 'preview', mandateId: beta.id, countries },
    ]);
    expect(sent[1].subject.operationId).not.toBe(sent[0].subject.operationId);
    expect(calls).toEqual([]);

    await costConfirm.click();
    await expect(
      page.getByText('Prüfung bestanden', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Abgerechnet · 7/)).toBeVisible();
    expect(sent[2]).toMatchObject({
      action: 'confirm',
      mandateId: beta.id,
      confirm: true,
      countries,
      subject: sent[1].subject,
    });
    expect(sent).toHaveLength(3);
    expect(calls).toEqual([beta.id]);
    expect(await versions()).toHaveLength(1);

    await button('Änderung bestätigen').click();
    await expect(
      page.getByText('Bestätigt. Noch nicht gespeichert.', { exact: true }),
    ).toBeVisible();
    expect(await versions()).toHaveLength(1);
    await button('Als neue Version speichern').click();
    await expect(button(name + ' · V2')).toBeVisible();
    expect(decisions).toEqual([
      { action: 'confirm', mandateId: beta.id },
      { action: 'execute', mandateId: beta.id },
    ]);
    expect(
      (await versions()).map(({ revision, active }) => ({ revision, active })),
    ).toEqual(
      expect.arrayContaining([
        { revision: 1, active: false },
        { revision: 2, active: false },
      ]),
    );

    await page.reload();
    await button('Testverlauf').click();
    await button(name + ' · V2').click();
    await expect(
      page.getByText('CRM-Feld „Land“ der Firma · Frankreich, Japan', {
        exact: true,
      }),
    ).toBeVisible();
    expect(
      (await versions()).find(({ revision }) => revision === 2),
    ).toMatchObject({
      active: false,
      definition: { sourceSettings: { companyCountries: countries } },
    });
    const receipt = (index: number, identity: typeof beta.identity) =>
      readOfficeCost(db, {
        ...identity,
        runId: editorChangeModelRunId(
          sent[index].subject,
          countrySelectionIntent,
          countries,
        ),
        operationId: sent[index].subject.operationId,
      });
    expect(await receipt(0, alpha.identity)).toBeUndefined();
    expect(await receipt(1, beta.identity)).toMatchObject({
      status: 'settled',
      maximum: '4300',
      charged: '7',
    });
    expect(calls).toEqual([beta.id]);
    expect(unexpected).toEqual([]);
    expect(attemptedNetwork).toEqual([]);
  } finally {
    for (const dispose of unregister.reverse()) dispose();
    try {
      await app?.close();
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
});
