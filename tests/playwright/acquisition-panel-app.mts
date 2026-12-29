import { openTransferSelect } from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { chromium, expect, type Route } from '@playwright/test';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import type { Bundle } from '../../server/providers/crm/acquisition-model.js';
import { scaleBundle } from '../logic/acquisition-scale-fixture.js';
import { open, origin, shell } from './acquisition-panel-browser.mjs';

// Run from the application root with NODE_OPTIONS='--import tsx'.
// The browser route forwards to the in-process application, with no network server.
process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';
const testApp = await createTestApp({
  createServer: createStandaloneServer,
  connections: ['main'],
  env: { ...process.env, NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});
try {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  type User = typeof admin;
  const path = '/workspace/acquisition/import';
  const view = '/workspace/acquisition?mandate=synthetic';
  const mandateId = 'c'.repeat(64),
    foreignId = 'd'.repeat(64);
  const input = scaleBundle();
  const q = testApp.connection.query;
  for (const [id, slug] of [
    [mandateId, input.mandate],
    [foreignId, 'foreign'],
  ]) {
    await q
      .insertInto('officeAcqMandates')
      .values({
        id,
        slug,
        ownerId: admin.user.id,
        label: slug,
        programIndustries: JSON.stringify(input.programIndustries),
      })
      .execute();
  }
  const key = () => Date.now() + '.' + randomUUID();
  const send = (
    user: User,
    url: string,
    json: unknown,
    method = 'POST',
    operation = key(),
  ) =>
    user.fetch(url, {
      method,
      headers: {
        'content-type': 'application/json',
        Origin: origin,
        'Idempotency-Key': operation,
      },
      body: JSON.stringify(json),
    });
  async function data<T>(response: Response, status = 200): Promise<T> {
    if (response.status !== status)
      expect(response.status, await response.text()).toBe(status);
    return (await response.json()).data;
  }
  const manager = 'crm-sales-manager';
  const importRole = 'office-acq-import-' + mandateId;
  const readRole = 'office-acq-read-' + mandateId;
  async function operator(name: string, role: string) {
    const credentials = {
      email: name + '@example.test',
      password: 'synthetic-browser-123',
    };
    await data(
      await send(admin, '/users', {
        ...credentials,
        name,
        roleScopes: { app: [manager, role] },
      }),
      201,
    );
    return signIn(testApp, credentials);
  }
  const importer = await operator('browser-operator', importRole);
  const reader = await operator('browser-reader', readRole);
  const outsider = await operator(
    'browser-outsider',
    'office-acq-import-' + foreignId,
  );
  async function assign(role: string) {
    await data(
      await send(
        admin,
        '/users/' + importer.user.id,
        {
          roleScopes: { app: [manager, role] },
        },
        'PATCH',
      ),
    );
  }
  type Identified = { id: string };
  const expectedFormer = await data<Identified>(
    await send(importer, '/companies', {
      name: input.companies[0].name,
      website: 'https://chosen.example.invalid',
    }),
    201,
  );
  const namesake = await data<Identified>(
    await send(importer, '/companies', {
      name: input.companies[0].name,
      website: 'https://other.example.invalid',
    }),
    201,
  );
  await data(
    await send(importer, '/contacts', {
      name: 'Contact in the namesake',
      companyId: namesake.id,
    }),
    201,
  );

  const competing = structuredClone(input);
  competing.mandate = 'foreign';
  competing.companies = competing.companies.slice(0, 2);
  for (const company of competing.companies) company.name += ' foreign';
  competing.events = competing.events!.slice(0, 1);
  const preview = await data<{ token: string }>(
    await send(outsider, path, {
      action: 'preview',
      bundle: competing,
    }),
  );
  await data(
    await send(outsider, path, {
      action: 'commit',
      bundle: competing,
      confirmation: preview.token,
    }),
  );
  expect((await outsider.fetch(view)).status).toBe(403);
  expect(
    (await send(reader, path, { action: 'preview', bundle: input })).status,
  ).toBe(403);

  const original = structuredClone(input);
  original.companies.push({
    ...original.companies[0],
    externalId: 'excluded-duplicate',
    contacts: [],
    facts: [],
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 900 },
    });
    page.setDefaultTimeout(12000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    type Attempt = {
      key: string;
      body: string;
      status: number;
      replayed: string | null;
    };
    const commits: Attempt[] = [];
    const approvals: { rows: number; ms: number; bytes: number }[] = [];
    const writes: number[] = [];
    let loseResponse = false;
    let activeUser = importer;
    const openAs = (user: User) => {
      activeUser = user;
      return open(page, user.user.id);
    };
    await page.route('**/*', async (route: Route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && url.pathname === '/')
        return route.fulfill(shell);
      if (url.origin !== origin || url.pathname !== '/preview-test')
        return route.abort();
      const raw = route.request().postData()!;
      const body = JSON.parse(raw);
      const operation = route.request().headers()['idempotency-key'] ?? key();
      const start = performance.now();
      const response = await send(activeUser, path, body, 'POST', operation);
      const ms = performance.now() - start;
      if (body.action === 'commit') {
        commits.push({
          key: operation,
          body: raw,
          status: response.status,
          replayed: response.headers.get('Idempotency-Replayed'),
        });
        if (response.ok && !response.headers.get('Idempotency-Replayed'))
          writes.push(ms);
        if (response.ok && loseResponse) {
          loseResponse = false;
          // The real server already committed. Drop only the browser's response.
          await response.arrayBuffer();
          return route.abort();
        }
      } else if (response.ok) {
        approvals.push({
          rows: body.bundle.companies.length,
          ms,
          bytes: Buffer.byteLength(raw),
        });
      }
      return route.fulfill({
        status: response.status,
        contentType: 'application/json',
        body: await response.text(),
      });
    });
    const button = (name: RegExp) => page.getByRole('button', { name });
    const confirm = button(/^Geprüfte Übernahme bestätigen/);
    const retry = button(/^Ursprüngliche Übernahme/);
    const receipt = page.getByText('Übernahme abgeschlossen.');
    const unknown = page.getByText(/^Ergebnis unbekannt/);
    const forbidden = page.getByText(/keine Berechtigung/);
    const allPreviewCounts = page.getByText(/^Firmen \d+ · Kontakte/);
    const previewCounts = page.getByText(
      /^Firmen 815 · Kontakte 698 · Nachweise 6584/,
    );
    const upload = (value: Bundle) =>
      page.locator('input[type=file]').setInputFiles({
        name: 'synthetic-v15.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(value)),
      });

    await openAs(importer);
    await upload(original);
    await button(/^Nur offene oder gesperrte Zeilen/).click();
    const [target] = await page.getByRole('combobox').all();
    const candidates = await openTransferSelect(target);
    await expect(
      candidates.getByRole('option').filter({ hasText: namesake.id }),
    ).toHaveCount(1);
    await candidates
      .locator('[data-value=' + JSON.stringify(expectedFormer.id) + ']')
      .click();
    await page.getByRole('checkbox').nth(1).click();
    await button(/^Auswahl neu prüfen/).click();
    await expect(previewCounts).toBeVisible();
    await expect(confirm).toBeEnabled();

    // The original grant ID is reused by native Users. Only the server
    // can tell that the authorization backing this preview has changed.
    await assign(readRole);
    await assign(importRole);
    await confirm.click();
    await expect(page.getByText(/^Die Vorschau ist veraltet/)).toBeVisible();
    expect(commits.map(({ status }) => status)).toEqual([409]);
    await expect(previewCounts).toBeVisible();
    await expect(confirm).toBeEnabled();
    await expect(unknown).toHaveCount(0);
    expect(
      await q
        .selectFrom('officeAcqMembers')
        .select('id')
        .where('mandateId', '=', mandateId)
        .execute(),
    ).toEqual([]);

    // A definitive permission refusal must hide the server preview while
    // retaining this tab's reviewed selection for a new preview.
    await assign(readRole);
    await confirm.click();
    await expect(forbidden).toBeVisible();
    await expect(allPreviewCounts).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    expect(commits.map(({ status }) => status)).toEqual([409, 403]);
    await button(/^Hide import for access refresh$/).click();
    await assign(importRole);
    await button(/^Open import$/).click();
    await expect(allPreviewCounts).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    await button(/^Vorhandenes Paket erneut prüfen/).click();
    await expect(previewCounts).toBeVisible();
    await expect(confirm).toBeEnabled();
    expect(commits).toHaveLength(2);

    loseResponse = true;
    await confirm.click();
    await expect(unknown).toBeVisible({ timeout: 30000 });
    await expect.poll(() => commits[2]?.status, { timeout: 60000 }).toBe(200);
    const originalCommit = JSON.parse(commits[2].body).bundle as Bundle;
    expect(originalCommit.companies).toHaveLength(815);
    expect(originalCommit.companies[0].companyId).toBe(expectedFormer.id);
    expect(
      originalCommit.companies.some(
        (company) => company.externalId === 'excluded-duplicate',
      ),
    ).toBe(false);
    for (const previous of commits.slice(0, 2)) {
      expect(JSON.parse(previous.body).bundle).toEqual(originalCommit);
      expect(JSON.parse(previous.body).confirmation).not.toBe(
        JSON.parse(commits[2].body).confirmation,
      );
    }
    expect(new Set(commits.map((attempt) => attempt.key)).size).toBe(3);

    // Keep the tab's browser storage and switch the authenticated account.
    // The foreign mandate holder can neither recover this receipt nor see
    // any reviewed data from the original account in the panel.
    await openAs(outsider);
    await expect(unknown).toHaveCount(0);
    await upload(original);
    await expect(forbidden).toBeVisible();
    await expect(allPreviewCounts).toHaveCount(0);
    await expect(
      page.getByText(expectedFormer.id, { exact: false }),
    ).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    await expect(receipt).toHaveCount(0);
    expect(commits).toHaveLength(3);

    // Reopen with the raw input, which does not include either review decision.
    await openAs(importer);
    await expect(unknown).toBeVisible();
    await upload(original);
    await assign(readRole);
    await retry.click();
    await expect(forbidden).toBeVisible();
    await expect(unknown).toBeVisible();
    await assign(importRole);
    await retry.click();
    await expect(receipt).toBeVisible();
    for (const attempt of commits.slice(3, 5)) {
      expect(attempt.body).toBe(commits[2].body);
      expect(attempt.key).toBe(commits[2].key);
    }
    expect(
      commits.slice(2, 5).map((attempt) => [attempt.status, attempt.replayed]),
    ).toEqual([
      [200, null],
      [403, null],
      [200, 'true'],
    ]);
    expect(writes).toHaveLength(1);

    type Summary = Identified & { name: string; contacts: Identified[] };
    const rows = async () =>
      (await data<{ rows: Summary[] }>(await reader.fetch(view))).rows;
    const before = await rows();
    const former = before.find((row) => row.id === expectedFormer.id)!;
    const current = before.find(
      (row) => row.name === input.companies[698].name,
    )!;
    const contactId = former.contacts[0].id;
    const timeline = view + '&timeline=1&contactId=' + contactId;
    const formerTimeline = await data<unknown[]>(await reader.fetch(timeline));
    expect(formerTimeline.length).toBeGreaterThan(0);
    const foreign = await data<{ rows: Summary[] }>(
      await outsider.fetch('/workspace/acquisition?mandate=foreign'),
    );
    expect(foreign.rows).toHaveLength(2);
    expect(foreign.rows.map((row) => row.id)).not.toContain(former.id);
    expect(before).toHaveLength(815);

    await upload(originalCommit);
    await expect(confirm).toBeEnabled();
    await data(
      await send(
        importer,
        '/contacts/' + contactId,
        { companyId: current.id },
        'PATCH',
      ),
    );
    await confirm.click();
    await expect(page.getByText(/^Die Vorschau ist veraltet/)).toBeVisible();
    expect(commits[5].status).toBe(409);
    await expect(confirm).toHaveCount(0);

    const corrected = structuredClone(originalCommit);
    const from = corrected.companies[0],
      to = corrected.companies[698];
    to.contacts.push(...from.contacts.splice(0));
    to.facts.push(...from.facts.filter((fact) => fact.contactExternalId));
    from.facts = from.facts.filter((fact) => !fact.contactExternalId);
    const profile = from.facts.find((fact) => fact.key === 'profile-3')!;
    profile.source = 'https://example.invalid/synthetic-corrected';
    await upload(corrected);
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(receipt).toBeVisible();
    expect(commits[6].status).toBe(200);
    expect(commits[6].key).not.toBe(commits[5].key);
    expect(writes).toHaveLength(2);

    const after = await rows();
    expect(after.find((row) => row.id === current.id)?.contacts).toMatchObject([
      { id: contactId },
    ]);
    expect(after.find((row) => row.id === former.id)?.contacts).toEqual([]);
    expect(await data(await reader.fetch(timeline))).toEqual(formerTimeline);
    const detail = await data<
      {
        facts: { source: string; revision: number }[];
        history: { source: string }[];
      }[]
    >(await reader.fetch(view + '&companyId=' + former.id));
    expect(detail[0].facts).toContainEqual(
      expect.objectContaining({ source: profile.source, revision: 2 }),
    );
    expect(detail[0].history).toHaveLength(1);
    const filter = '?memberMetric=noContacts';
    const selection = await reader.fetch(
      '/companies' + filter + '&selection=1',
    );
    expect(selection.status).toBe(200);
    const selected = await selection.json();
    const ids = (records: Identified[]) => records.map((row) => row.id).sort();
    expect(selected.meta.total).toBe(117);
    expect(ids(selected.data)).toContain(former.id);
    expect(ids(selected.data)).not.toContain(current.id);
    expect(ids(selected.data)).toEqual(
      ids(after.filter((row) => row.contacts.length === 0)),
    );
    expect(
      ids(
        await data<Identified[]>(
          await reader.fetch('/companies/export' + filter),
        ),
      ),
    ).toEqual(ids(selected.data));
    expect(errors).toEqual([]);
    await expect(page.getByTestId('receipts')).toHaveText('2');

    // An unsubmitted draft in the same live document must not appear
    // under another mandate or reappear after an intentional scope switch.
    await upload(corrected);
    await expect(confirm).toBeEnabled();
    for (let change = 0; change < 2; change += 1) {
      await button(/^Switch mandate$/).click();
      await expect(allPreviewCounts).toHaveCount(0);
      await expect(confirm).toHaveCount(0);
      await expect(button(/^Eingabe prüfen/)).toBeDisabled();
    }
    expect(writes).toHaveLength(2);

    console.log(
      JSON.stringify({
        fullSizePreview: approvals
          .filter((item) => item.rows === 815)
          .map(({ ms, bytes }) => ({
            ms: Math.round(ms),
            bytes,
          })),
        firstImportMs: Math.round(writes[0]),
        correctedImportMs: Math.round(writes[1]),
        browserSuccessfulReceipts: await page
          .getByTestId('receipts')
          .textContent(),
      }),
    );
  } finally {
    await browser.close();
  }
} finally {
  await testApp.close();
}
