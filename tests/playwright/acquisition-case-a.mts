import { randomUUID } from 'node:crypto';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { chromium, expect } from '@playwright/test';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import type { ImportPreview } from '../../server/providers/crm/acquisition.js';
import type { CompanySummary } from '../../server/providers/crm/acquisition-model.js';
import { fixture } from '../logic/acquisition-fixture.js';

// Start this isolated browser case with a clean environment and Node 24.
if (process.env.ACQUISITION_CASE_A_FIXTURE !== '1')
  throw Error('Run with a clean environment and ACQUISITION_CASE_A_FIXTURE=1');

Object.assign(process.env, {
  APP_SAMPLE_DATA: 'false',
  NOCOBASE_DEMO_MODE: 'false',
  OFFICE_ACQUISITION_IMPORT: '0',
  OFFICE_SAMPLE_ROUND: '0',
  NOCOBASE_DEV_ISOLATED: 'true',
});

const origin = 'http://localhost';
async function data<T>(response: Response, status = 200): Promise<T> {
  const payload = await response.json();
  expect(response.status, payload.error?.message).toBe(status);
  return payload.data;
}

function send(
  session: TestSession,
  path: string,
  value: unknown,
  method = 'POST',
) {
  return session.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(value),
  });
}

const { openSurface, serveSurface } =
  await import('./acquisition-areas-browser.mjs');
const testApp = await createTestApp({
  createServer: createStandaloneServer,
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'synthetic-case-a-acquisition-secret',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
  },
});

try {
  const { connection } = testApp;
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const mandateId = 'a'.repeat(64);
  const source = fixture('case-a');
  source.companies[1].industry = 'Verbindungstechnik';
  const original = source.events![0];
  original.title = 'Historischer Eingang vor Arbeitgeberwechsel';
  original.labels = ['INTEREST'];

  await connection.query
    .insertInto('officeAcqMandates')
    .values({
      id: mandateId,
      slug: source.mandate,
      ownerId: admin.user.id,
      label: source.label,
      programIndustries: JSON.stringify(source.programIndustries),
    })
    .execute();
  const credentials = {
    email: 'case-a-operator@example.test',
    password: 'synthetic-case-a-password',
  };
  await data(
    await send(admin, '/users', {
      ...credentials,
      name: 'Case A operator',
      roleScopes: {
        app: ['crm-sales-manager', 'office-acq-import-' + mandateId],
      },
    }),
    201,
  );
  const operator = await signIn(testApp, credentials);
  const importPath = '/workspace/acquisition/import';
  const viewPath = '/workspace/acquisition?mandate=' + source.mandate;
  const seed = await data<ImportPreview>(
    await send(operator, importPath, {
      action: 'preview',
      bundle: source,
    }),
  );
  expect(seed.conflicts).toEqual([]);
  await data(
    await send(operator, importPath, {
      action: 'commit',
      bundle: source,
      confirmation: seed.token,
    }),
  );
  const rows = (
    await data<{ rows: CompanySummary[] }>(await operator.fetch(viewPath))
  ).rows;
  const former = rows.find((row) => row.name === source.companies[0].name)!;
  const current = rows.find((row) => row.name === source.companies[1].name)!;
  const contactId = former.contacts[0].id;
  await data(
    await send(
      operator,
      '/companies/' + current.id,
      { name: former.name },
      'PATCH',
    ),
  );
  await data(
    await send(
      operator,
      '/contacts/' + contactId,
      { companyId: current.id },
      'PATCH',
    ),
  );

  const corrected = structuredClone(source);
  const [oldRow, newRow] = corrected.companies;
  newRow.name = oldRow.name;
  newRow.contacts = oldRow.contacts.splice(0);
  oldRow.facts[0].detail = 'Revised synthetic source evidence';
  const browser = await chromium.launch();
  const browserErrors: string[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 860 },
    });
    page.setDefaultTimeout(7500);
    page.on('pageerror', (error) => browserErrors.push(error.message));
    const allowedReads = new Set([
      '/api/workspace/accessRevision',
      '/api/workspace/acquisition',
      '/api/authorization/permissions',
      '/api/workspace',
    ]);
    await page.route('**/*', async (route) => {
      if (await serveSurface(route)) return;
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (
        !(method === 'GET' && allowedReads.has(url.pathname)) &&
        !(method === 'POST' && url.pathname === '/api' + importPath)
      ) {
        await route.abort();
        return;
      }
      const headers = new Headers(await request.allHeaders());
      headers.set('Cookie', operator.cookie);
      if (method === 'POST') headers.set('Origin', origin);
      const response = await testApp.fetch(
        new Request(
          origin +
            testApp.publicBasePath.replace(/\/$/, '') +
            url.pathname +
            url.search,
          {
            method,
            headers,
            body: request.postData() ?? undefined,
          },
        ),
      );
      await route.fulfill({
        status: response.status,
        contentType: 'application/json',
        body: await response.text(),
      });
    });

    await openSurface(page, operator.user.id);
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    const button = (name: string) =>
      page.getByRole('button', { name, exact: true });
    await tab('Fachbereiche').press('Enter');
    await button('Datenimport').press('Enter');
    await page.locator('input[type=file]').setInputFiles({
      name: 'case-a-correction.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(corrected)),
    });
    const confirm = button('Geprüfte Übernahme bestätigen');
    await expect(confirm).toBeEnabled();
    await confirm.press('Enter');
    await expect(page.getByText('Übernahme abgeschlossen.')).toBeVisible();

    const aliases = await connection.query
      .selectFrom('officeAcqMembers')
      .select(['externalId', 'companyId'])
      .where('mandateId', '=', mandateId)
      .orderBy('externalId')
      .execute();
    expect(aliases).toEqual([
      { externalId: newRow.externalId, companyId: current.id },
      { externalId: oldRow.externalId, companyId: former.id },
    ]);

    const count = page.locator('[data-ai-office-workspace-count]');
    const companies = page.locator('.desk-firms tbody a[href^="/companies/"]');
    await tab('Überblick').press('Enter');
    await expect(count).toHaveText('2 Firmen');
    await expect(button('Kontakte (Personen) 1')).toBeVisible();
    await expect(button('Ohne aktuelle Kontakte 1').first()).toBeVisible();

    await tab('Auswertung').press('Enter');
    const interest = button('Interesse 1');
    await interest.press('Enter');
    const evidence = page
      .getByRole('heading', { name: 'Interesse · konkrete Belege' })
      .locator('..')
      .locator('..');
    await expect(
      evidence.getByRole('link', { name: former.name }),
    ).toHaveAttribute('href', '/companies/' + former.id);
    await expect(
      evidence.getByRole('link', { name: 'Person case-a' }),
    ).toHaveAttribute('href', '/contacts/' + contactId);
    await expect(
      evidence.getByRole('heading', { name: original.title }),
    ).toBeVisible();

    await button('Branchen').press('Enter');
    await button('Verbindungstechnik 1').press('Enter');
    await expect(count).toHaveText('1 Firmen');
    await expect(companies).toHaveCount(1);
    await expect(companies).toHaveAttribute('href', '/companies/' + current.id);
    await tab('Kontakte').press('Enter');
    await expect(page.locator('.desk-contacts tbody')).toContainText(
      'Person case-a',
    );
    await expect(
      page.locator('.desk-contacts tbody a[href^="/companies/"]'),
    ).toHaveAttribute('href', '/companies/' + current.id);
    await tab('Verlauf').press('Enter');
    await expect(
      page.getByText('Keine Ereignisse für diese Auswahl.'),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: original.title }),
    ).toHaveCount(0);
    await tab('Auswertung').press('Enter');
    await expect(button('Interesse 0')).toBeVisible();

    await button('Verbindungstechnik').press('Enter');
    await button('Branchen').press('Enter');
    await button('Hydraulik 1').press('Enter');
    await expect(companies).toHaveCount(1);
    await expect(companies).toHaveAttribute('href', '/companies/' + former.id);
    await tab('Verlauf').press('Enter');
    await expect(
      page.getByRole('heading', { name: original.title }),
    ).toBeVisible();
  } catch (error) {
    if (browserErrors.length)
      throw new Error(browserErrors[0], { cause: error });
    throw error;
  } finally {
    await browser.close();
  }
  console.log('A-IMPORT-REPORTS passed');
} finally {
  await testApp.close();
}
