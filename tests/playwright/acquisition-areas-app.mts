import { randomUUID } from 'node:crypto';
import {
  chromium,
  expect,
  type Browser,
  type Page,
  type Route,
} from '@playwright/test';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
  type TestSession,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { fixture } from '../logic/acquisition-fixture.js';
import {
  openSurface,
  origin,
  serveSurface,
} from './acquisition-areas-browser.mjs';

// The launcher strips inherited database and integration configuration.
if (process.env.ACQUISITION_AREAS_FIXTURE !== '1')
  throw Error('Use tests/playwright/acquisition-areas-run.mts');

Object.assign(process.env, {
  NOCOBASE_DEV_ISOLATED: 'true',
  APP_SAMPLE_DATA: 'false',
  NOCOBASE_DEMO_MODE: 'false',
  OFFICE_SAMPLE_ROUND: '0',
  OFFICE_ACQUISITION_IMPORT: '0',
});
for (const name of [
  'AI_OFFICE_RAILWAY_CLEAR_SAMPLES',
  'OFFICE_GMAIL_CLIENT_SECRET',
  'OFFICE_GMAIL_CLIENT_ID',
])
  delete process.env[name];

const app = await createTestApp({
  createServer: createStandaloneServer,
  connections: ['main'],
  env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'acquisition-areas-synthetic-auth-secret',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
  },
});
let browser: Browser | undefined;
const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS).catch(
  async (error: unknown) => {
    await app.close();
    throw error;
  },
);
const alpha = {
  id: 'a'.repeat(64),
  slug: 'areas-alpha',
  label: 'Mandat Alpha',
};
const beta = { id: 'b'.repeat(64), slug: 'areas-beta', label: 'Mandat Beta' };
const sales = 'crm-sales-manager';
const role = (level: 'read' | 'import', id: string) =>
  'office-acq-' + level + '-' + id;

async function send(
  session: TestSession,
  path: string,
  value: unknown,
  method = 'POST',
) {
  return session.fetch(path, {
    method,
    headers: {
      Origin: origin,
      'content-type': 'application/json',
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(value),
  });
}

async function data<T>(response: Response, status = 200): Promise<T> {
  const json = await response.text();
  expect(response.status, json).toBe(status);
  return JSON.parse(json).data;
}

async function person(name: string, roles: string[]) {
  const credentials = {
    email: name + '@example.test',
    password: 'synthetic-browser-123',
  };
  await data(
    await send(admin, '/users', {
      ...credentials,
      name,
      roleScopes: { app: roles },
    }),
    201,
  );
  return signIn(app, credentials);
}

const summary = (slug: string) => '/workspace/acquisition?mandate=' + slug;
const timeline = (slug: string) =>
  '/workspace/acquisition?timeline=1&mandate=' + slug;
const importPath = '/workspace/acquisition/import';
async function populate(
  session: TestSession,
  mandate: typeof alpha,
  marker: string,
) {
  const bundle = fixture(marker);
  bundle.mandate = mandate.slug;
  bundle.label = mandate.label;
  bundle.events![0].title = marker + ' original message';
  const review = await data<{ token: string }>(
    await send(session, importPath, { action: 'preview', bundle }),
  );
  await data(
    await send(session, importPath, {
      action: 'commit',
      bundle,
      confirmation: review.token,
    }),
  );
  const records = await data<{ rows: { id: string; name: string }[] }>(
    await session.fetch(summary(mandate.slug)),
  );
  expect(records.rows).toHaveLength(2);
  const company = records.rows.find((row) => row.name === 'Firm ' + marker);
  if (!company) throw Error('Fixture company not found');
  const deal = await data<{ id: string }>(
    await send(session, '/opportunities', {
      name: marker + ' opportunity',
      companyId: company.id,
      stage: 'contact',
    }),
    201,
  );
  await data(
    await send(session, '/opportunities', {
      name: marker + ' proposal',
      companyId: company.id,
      stage: 'proposal',
    }),
    201,
  );
  expect(
    (await data<unknown[]>(await session.fetch(timeline(mandate.slug)))).length,
  ).toBeGreaterThan(0);
  return { company, deal, bundle };
}

const allowedReads = new Set([
  '/api/workspace/accessRevision',
  '/api/workspace/acquisition',
  '/api/workspace/acquisition/projects',
  '/api/authorization/permissions',
  '/api/workspace',
]);
type Intercept = (
  route: Route,
  response: Response,
  url: URL,
) => Promise<boolean>;
async function surface(
  browser: Browser,
  session: TestSession,
  width: number,
  intercept?: Intercept,
) {
  const page = await browser.newPage({ viewport: { width, height: 860 } });
  page.setDefaultTimeout(7500);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', async (route) => {
    if (await serveSurface(route)) return;
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const raw = request.postData();
    const sampleRead =
      method === 'POST' &&
      url.pathname === '/api/systemSettings/officeEvidence' &&
      raw &&
      JSON.parse(raw).action === 'winterRound' &&
      JSON.parse(raw).command?.type === 'read';
    if (!(method === 'GET' && allowedReads.has(url.pathname)) && !sampleRead) {
      await route.abort();
      return;
    }
    const headers = new Headers(await request.allHeaders());
    headers.set('Cookie', session.cookie);
    if (method === 'POST') headers.set('Origin', origin);
    const response = await app.fetch(
      new Request(
        origin +
          app.publicBasePath.replace(/\/$/, '') +
          url.pathname +
          url.search,
        { method, headers, body: raw ?? undefined },
      ),
    );
    if (await intercept?.(route, response, url)) return;
    await respond(route, response);
  });
  await openSurface(page, session.user.id);
  return { page, errors };
}

async function respond(route: Route, response: Response) {
  const body = await response.text();
  await route.fulfill({
    status: response.status,
    contentType: 'application/json',
    body,
  });
}

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true });
async function selectTab(page: Page, name: string) {
  // Exercise the real keyboard handler and expose controls scrolled out of view.
  const button = tab(page, name);
  await button.scrollIntoViewIfNeeded();
  await button.press('Enter');
  await expect(button).toHaveAttribute('aria-selected', 'true');
}
async function selectMandate(page: Page, label: string) {
  const choice = page.getByRole('combobox', { name: 'Mandat' });
  await choice.click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await expect(choice).toHaveValue(label);
}

const timelineCompany = (page: Page, marker: string) =>
  page.getByRole('region', { name: 'Chronik' }).getByRole('link', { name: 'Firm ' + marker, exact: true });

async function readAreas(page: Page, marker: string) {
  await selectTab(page, 'Überblick');
  await expect(
    page.getByRole('heading', { name: 'Recherche & Kontaktabdeckung' }),
  ).toBeVisible();
  await expect(
    page
      .locator('.acq-kpis')
      .getByRole('button', { name: 'Unternehmen 2', exact: true }),
  ).toBeVisible();
  await selectTab(page, 'Verlauf');
  await expect(timelineCompany(page, marker)).toBeVisible();
  await expect(page.getByText(marker + ' original message', { exact: true })).toHaveCount(0);
  await selectTab(page, 'Auswertung');
  await expect(
    page.getByRole('heading', { name: 'Persönliche Rückmeldungen' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Branchen', exact: true })
    .press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Bestandsqualität' }),
  ).toBeVisible();
  await selectTab(page, 'Potenzialanalyse');
  await expect(
    page.getByText('Konkrete Bauteilgruppen', { exact: true }).first(),
  ).toBeVisible();
  await selectTab(page, 'Unternehmen');
  await expect(
    page.getByRole('link', { name: 'Firm ' + marker, exact: true }),
  ).toBeVisible();
  await selectTab(page, 'Kontakte');
  await expect(
    page.getByRole('link', { name: 'Person ' + marker, exact: true }),
  ).toBeVisible();
  await selectTab(page, 'Vertriebspipeline');
  await expect(
    page.getByRole('link', { name: new RegExp(marker + ' opportunity') }),
  ).toBeVisible();
  const open = page.locator('.acq-panel .desk-open-insights');
  const focus = page.locator(
    '.acq-panel .desk-insight-action button[aria-label="Zurück zur Auswahl"]',
  );
  const search = page.getByLabel('Unternehmen, Kontakt oder Quelllabel suchen');
  const reset = page.getByRole('button', { name: 'Zurücksetzen', exact: true });
  const proposal = page.getByRole('link', {
    name: new RegExp(marker + ' proposal'),
  });
  async function selectFocus() {
    await expect(proposal).toBeVisible();
    await open.press('Enter');
    await page.locator('[data-reason="workAssess"]').press('Enter');
    await expect(focus).toBeVisible();
    await expect(proposal).toHaveCount(0);
  }
  await selectFocus();
  await search.fill(marker);
  await expect(reset).toHaveCount(1);
  await expect(reset).toBeInViewport();
  await expect(page.locator('.acq-tools .desk-count')).toHaveText(
    '1 Verkaufschance',
  );
  await expect(page.locator('.acq-nav')).toBeInViewport();
  expect((await page.locator('.acq-nav').boundingBox())!.width).toBeGreaterThan(
    180,
  );
  const focusBox = (await focus.boundingBox())!;
  const linkBox = (await page
    .locator('.acq-panel a[href="/opportunities"]')
    .boundingBox())!;
  expect(
    linkBox.y >= focusBox.y + focusBox.height - 1 ||
      linkBox.x >= focusBox.x + focusBox.width - 1,
  ).toBe(true);
  await reset.press('Enter');
  await expect(search).toHaveValue('');
  await expect(focus).toHaveCount(0);
  await expect(proposal).toBeVisible();
  await selectFocus();
  await page.locator('.desk-filter-trigger').press('Enter');
  const metric = page.getByRole('combobox', { name: 'Arbeitsliste' });
  await metric.click();
  await page
    .getByRole('option', { name: 'Konkrete Bauteilgruppen', exact: true })
    .click();
  await search.fill(marker);
  await expect(reset).toHaveCount(1);
  await expect(page.getByRole('option')).toHaveCount(0);
  await reset.scrollIntoViewIfNeeded();
  await expect(reset).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page
    .locator('.desk-filterbar')
    .getByRole('button', { name: 'Zurücksetzen', exact: true })
    .press('Enter');
  await expect(open).toBeVisible();
  await expect(metric).toHaveValue('Unternehmen');
  await expect(search).toHaveValue('');
  await expect(proposal).toBeVisible();
  await expect(reset).toHaveCount(0);
  await selectFocus();
  await focus.press('Enter');
  await expect(proposal).toBeVisible();
  await page.locator('.desk-filter-trigger').press('Enter');
}

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

function holdResponse(match: (url: URL) => boolean) {
  const arrived = deferred(),
    resume = deferred(),
    finished = deferred();
  let active = false;
  let received = false;
  return {
    arm: () => {
      active = true;
    },
    async wait() {
      await expect.poll(() => received).toBe(true);
      await arrived.wait;
    },
    release: resume.release,
    finished: finished.wait,
    async intercept(route: Route, response: Response, url: URL) {
      if (!active || !match(url)) return false;
      active = false;
      expect(response.status).toBe(200);
      received = true;
      arrived.release();
      try {
        await resume.wait;
        // React Query can abort the detached old request while it is held.
        try {
          await respond(route, response);
        } catch (error) {
          if (route.request().failure()?.errorText !== 'net::ERR_ABORTED')
            throw error;
        }
      } finally {
        finished.release();
      }
      return true;
    },
  };
}

async function observeMarker(page: Page, marker: string) {
  // Record committed DOM mutations, including a briefly rendered old result.
  await page.evaluate((marker) => {
    const root = document.querySelector('.acq-workspace')!;
    const record = { seen: false };
    const observer = new MutationObserver(() => {
      record.seen ||= root.textContent?.includes(marker) ?? false;
    });
    observer.observe(root, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    Object.assign(window, { acquisitionObservation: { record, observer } });
  }, marker);
}

async function checkMarkerNeverRendered(page: Page) {
  expect(
    await page.evaluate(() => {
      const { record, observer } = Reflect.get(
        window,
        'acquisitionObservation',
      ) as {
        record: { seen: boolean };
        observer: MutationObserver;
      };
      observer.disconnect();
      return record.seen;
    }),
  ).toBe(false);
}

try {
  for (const mandate of [alpha, beta]) {
    await app.connection.query
      .insertInto('officeAcqMandates')
      .values({
        id: mandate.id,
        slug: mandate.slug,
        label: mandate.label,
        ownerId: admin.user.id,
        programIndustries: '["Verbindungstechnik"]',
      })
      .execute();
  }
  const both = [sales, role('import', alpha.id), role('import', beta.id)];
  const operator = await person('areas-operator', both);
  const reader = await person('areas-reader', [sales, role('read', alpha.id)]);
  const alphaData = await populate(operator, alpha, 'AlphaScopeFixture');
  const betaData = await populate(operator, beta, 'BetaScopeFixture');
  expect((await reader.fetch(summary(beta.slug))).status).toBe(403);
  expect((await reader.fetch(timeline(beta.slug))).status).toBe(403);
  expect(
    (
      await send(reader, importPath, {
        action: 'preview',
        bundle: alphaData.bundle,
      })
    ).status,
  ).toBe(403);

  browser = await chromium.launch();
  for (const width of [320, 768]) {
    const narrow = await surface(browser, reader, width);
    try {
      await readAreas(narrow.page, 'AlphaScopeFixture');
      expect(narrow.errors).toEqual([]);
    } finally {
      await narrow.page.close();
    }
  }
  const read = await surface(browser, reader, 390);
  await readAreas(read.page, 'AlphaScopeFixture');
  await read.page.getByRole('combobox', { name: 'Mandat' }).click();
  await expect(read.page.getByRole('option', { name: beta.label })).toHaveCount(
    0,
  );
  await read.page.keyboard.press('Escape');
  await expect(tab(read.page, 'Fachbereiche')).toHaveCount(0);
  await expect(tab(read.page, 'Test-Runde')).toHaveCount(0);
  expect(
    await read.page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(read.errors).toEqual([]);
  await read.page.close();

  const oldTimeline = holdResponse(
    (url) =>
      url.searchParams.get('mandate') === alpha.slug &&
      url.searchParams.has('timeline'),
  );
  const oldBeta = holdResponse(
    (url) =>
      url.searchParams.get('mandate') === beta.slug &&
      !url.searchParams.has('timeline'),
  );
  const adminSurface = await surface(
    browser,
    operator,
    1280,
    async (route, response, url) =>
      (await oldTimeline.intercept(route, response, url)) ||
      oldBeta.intercept(route, response, url),
  );
  const page = adminSurface.page;
  try {
    await readAreas(page, 'AlphaScopeFixture');
    await page.locator('.acq-panel .desk-open-insights').press('Enter');
    await page.locator('[data-reason="workAssess"]').press('Enter');
    await expect(
      page.getByRole('link', { name: /AlphaScopeFixture proposal/ }),
    ).toHaveCount(0);
    await selectTab(page, 'Fachbereiche');
    await expect(
      page.getByRole('button', { name: 'Manuelle CRM-Kampagnen' }),
    ).toBeVisible();
    const importButton = page.getByRole('button', {
      name: 'Datenimport',
      exact: true,
    });
    await expect(importButton).toBeVisible();
    await importButton.press('Enter');
    await expect(page.locator('textarea')).toBeVisible();
    await expect(tab(page, 'Test-Runde')).toHaveCount(0);

    oldTimeline.arm();
    await selectTab(page, 'Verlauf');
    await oldTimeline.wait();
    await selectMandate(page, beta.label);
    await selectTab(page, 'Verlauf');
    await expect(timelineCompany(page, 'BetaScopeFixture')).toBeVisible();
    await observeMarker(page, 'AlphaScopeFixture');
    oldTimeline.release();
    await oldTimeline.finished;
    await expect(timelineCompany(page, 'AlphaScopeFixture')).toHaveCount(0);
    await checkMarkerNeverRendered(page);

    await selectTab(page, 'Vertriebspipeline');
    await expect(
      page.getByRole('link', { name: /BetaScopeFixture proposal/ }),
    ).toBeVisible();
    await selectTab(page, 'Unternehmen');
    const betaCompany = page.getByRole('link', {
      name: 'Firm BetaScopeFixture',
      exact: true,
    });
    await expect(betaCompany).toHaveAttribute(
      'href',
      '/companies/' + betaData.company.id,
    );

    oldBeta.arm();
    await page
      .getByRole('button', { name: 'Aktualisieren', exact: true })
      .press('Enter');
    await oldBeta.wait();

    // Revoke on the real Users API while an old page still has Beta results.
    await data(
      await send(
        admin,
        '/users/' + operator.user.id,
        {
          roleScopes: { app: [sales, role('import', alpha.id)] },
        },
        'PATCH',
      ),
    );
    expect((await operator.fetch(summary(beta.slug))).status).toBe(403);
    expect((await operator.fetch(timeline(beta.slug))).status).toBe(403);
    await observeMarker(page, 'Person BetaScopeFixture');
    await tab(page, 'Kontakte').press('Enter');
    oldBeta.release();
    await oldBeta.finished;
    await expect(page.getByRole('combobox', { name: 'Mandat' })).toHaveValue(
      alpha.label,
    );
    await expect(
      page.getByText('Person BetaScopeFixture', { exact: true }),
    ).toHaveCount(0);
    await checkMarkerNeverRendered(page);
    await selectTab(page, 'Unternehmen');
    await page
      .getByRole('link', { name: 'Firm AlphaScopeFixture', exact: true })
      .click();
    await expect(
      page.getByRole('heading', { name: 'CRM-Ziel ' + alphaData.company.id }),
    ).toBeVisible();
    await data(
      await send(
        admin,
        '/users/' + operator.user.id,
        {
          roleScopes: { app: [sales, role('read', alpha.id)] },
        },
        'PATCH',
      ),
    );
    expect((await operator.fetch(summary(alpha.slug))).status).toBe(200);
    expect(
      (
        await send(operator, importPath, {
          action: 'preview',
          bundle: alphaData.bundle,
        })
      ).status,
    ).toBe(403);
    await page.goBack();
    await expect(page.getByRole('combobox', { name: 'Mandat' })).toHaveValue(
      alpha.label,
    );
    await expect(tab(page, 'Fachbereiche')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Manuelle CRM-Kampagnen' }),
    ).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Mandat' })).toHaveValue(
      alpha.label,
    );
    await expect(
      page.getByText('Firm BetaScopeFixture', { exact: true }),
    ).toHaveCount(0);
    expect(adminSurface.errors).toEqual([]);
  } finally {
    oldTimeline.release();
    oldBeta.release();
    await page.close();
  }

  // This route is explicitly a synthetic product mode, with an independent
  // administrator guard. Switch only the disposable process's runtime flags.
  process.env.APP_SAMPLE_DATA = 'true';
  const sample = await surface(browser, admin, 390);
  await expect(
    sample.page.getByRole('combobox', { name: 'Mandat' }),
  ).toBeVisible();
  await expect(tab(sample.page, 'Test-Runde')).toHaveCount(0);
  process.env.OFFICE_SAMPLE_ROUND = '1';
  await sample.page.reload();
  await selectTab(sample.page, 'Test-Runde');
  await expect(sample.page.getByTestId('sales-desk')).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(
    sample.page.getByText(/DEMOMETAL · Testdaten · Kein Versand/),
  ).toBeVisible();
  await expect(
    sample.page.getByText(/Daten konnten nicht geladen werden/),
  ).toHaveCount(0);
  await expect(
    sample.page.getByRole('tab', { name: 'Fachbereiche' }),
  ).toHaveCount(0);
  expect(
    (
      await send(reader, '/systemSettings/officeEvidence', {
        action: 'winterRound',
        command: { type: 'read' },
      })
    ).status,
  ).toBe(403);
  expect((await reader.fetch('/workspace/acquisition')).status).toBe(403);
  const denied = await surface(browser, reader, 390);
  await expect(denied.page.getByRole('alert')).toContainText(
    'Daten konnten nicht geladen werden',
  );
  await expect(tab(denied.page, 'Test-Runde')).toHaveCount(0);
  expect(denied.errors).toEqual([]);
  expect(sample.errors).toEqual([]);
  await denied.page.close();
  await sample.page.close();
  console.log(
    'AK-09 browser: seven populated read areas, operator register, guarded sample round, and mandate races passed',
  );
} finally {
  await browser?.close();
  await app.close();
}
