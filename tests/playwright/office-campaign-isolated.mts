import {
  chooseTransferValue,
  chooseTransferOption,
} from './transfer-select.js';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import path from 'node:path';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { defineStandaloneServer } from '@nocobase/app-server/node';
import {
  resolveAppRuntime,
  startApplicationInScope,
} from '@nocobase/app-server/runtime';
import { defineApiRoutes } from '@nocobase/app-server/router';
import { createTestApp, type TestApp } from '@nocobase/app-testing/server';
import { chromium, expect, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { Hono } from 'hono';
import { build } from 'vite';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { crmErrorHandler, type CrmEnv } from '../../server/routes/context.js';
import { registerCampaignRoutes } from '../../server/routes/office-campaign.js';
import { createApp } from '../../server/app.js';
import appRuntime from '../../server/runtime.js';

const rootDir = path.resolve(import.meta.dirname, '../..');
const bundle = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [tailwind()],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    target: 'esnext',
    write: false,
    minify: false,
    rollupOptions: {
      input: path.join(rootDir, 'tests/playwright/office-campaign-fixture.tsx'),
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(bundle) || !('output' in bundle))
  throw new Error('Expected one browser bundle');
const script = bundle.output.find((file) => file.type === 'chunk');
const style = bundle.output.find(
  (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
);
if (!script || !style)
  throw new Error('Expected campaign browser and CSS assets');

const fixture = defineStandaloneServer({
  rootDir,
  appRuntime,
  async createServer(scope) {
    const runtime = await resolveAppRuntime(appRuntime, scope);
    const app = createApp(runtime);
    app.addRoutes(
      defineApiRoutes((instance) => {
        const router = new Hono<CrmEnv>();
        router.onError(crmErrorHandler);
        registerCampaignRoutes(instance, router);
        return router;
      }),
    );
    return startApplicationInScope(scope, app);
  },
});

let sandbox: TestApp | undefined;
const listener = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', origin);
    const api = sandbox?.publicBasePath + '/api';
    if (url.pathname === '/campaign-fixture.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(script.code);
      return;
    }
    if (url.pathname === '/campaign-fixture.css') {
      res.setHeader('content-type', 'text/css');
      res.end(style.source);
      return;
    }
    if (url.pathname === '/campaign') {
      res.setHeader('content-type', 'text/html');
      res.end(
        '<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/campaign-fixture.css"><div id="root" data-api="' +
          api +
          '"></div><script type="module" src="/campaign-fixture.js"></script></html>',
      );
      return;
    }
    if (!sandbox || !url.pathname.startsWith(api + '/')) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const headers = new Headers();
    for (const [name, values] of Object.entries(req.headers)) {
      if (typeof values === 'string') headers.set(name, values);
      else for (const value of values ?? []) headers.append(name, value);
    }
    const response = await sandbox.fetch(
      new Request(url, {
        method: req.method,
        headers,
        ...(chunks.length && { body: Buffer.concat(chunks) }),
      }),
    );
    res.statusCode = response.status;
    response.headers.forEach((value, name) => {
      if (name !== 'set-cookie') res.setHeader(name, value);
    });
    if (response.headers.getSetCookie().length)
      res.setHeader('set-cookie', response.headers.getSetCookie());
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.statusCode = 500;
    res.end('Isolated fixture request failed.');
  }
});
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const origin = 'http://127.0.0.1:' + (listener.address() as AddressInfo).port;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  sandbox = await createTestApp({
    createServer: fixture.create,
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: {
        APP_SAMPLE_DATA: 'false',
        OFFICE_ACQUISITION_IMPORT: '0',
        OFFICE_SAMPLE_ROUND: '0',
        AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
      },
    },
    config: {
      app: { publicOrigin: origin },
      auth: {
        secret: 'isolated-campaign-secret-at-least-32-characters',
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
  const api = origin + sandbox.publicBasePath + '/api';
  const query = sandbox.connection.query;
  const admin = await signIn(sandbox, DEFAULT_ADMIN_CREDENTIALS);
  const credentials = {
    email: 'isolated-campaign@example.test',
    password: 'synthetic-isolated-campaign-password',
  };
  const mutation = () => ({
    'Content-Type': 'application/json',
    'Idempotency-Key': Date.now() + '.' + randomUUID(),
    Origin: origin,
  });
  const creation = await admin.fetch('/users', {
    method: 'POST',
    headers: mutation(),
    body: JSON.stringify({
      ...credentials,
      name: 'Isolated campaign operator',
      roleScopes: { app: ['crm-sales-representative'] },
    }),
  });
  expect(creation.status).toBe(201);
  const actorId = String(
    (
      await query
        .selectFrom('user')
        .select('id')
        .where('email', '=', credentials.email)
        .executeTakeFirstOrThrow()
    ).id,
  );
  const crm = sandbox.application.container.resolve(crmToken);
  const actor = crmActor(crm.authz, { id: actorId });
  const mailService = sandbox.application.container.resolve(mailServiceToken);
  let externalAttempts = 0;
  const blockedMail = async () => {
    externalAttempts++;
    throw new Error('Unexpected provider action');
  };
  mailService.sendMessage = blockedMail;
  mailService.saveDraft = blockedMail;

  const day = 86_400_000;
  const historical = new Date(Date.now() - 4 * day).toISOString();
  const recent = new Date(Date.now() - 60_000).toISOString();
  async function mailbox(address: string) {
    const id = randomUUID();
    await query
      .insertInto('mailAccounts')
      .values({
        id,
        userId: actorId,
        providerType: 'synthetic',
        providerName: 'synthetic',
        credentialReference: 'fixture-no-credential',
        address,
        scopes: '[]',
        status: 'active',
        createdAt: historical,
        updatedAt: historical,
      })
      .execute();
    return { id, address };
  }
  const main = await mailbox('synthetic-main@example.test');
  const secondBox = await mailbox('synthetic-secondary@example.test');
  async function mail(
    mailbox: Awaited<ReturnType<typeof mailbox>>,
    recipient: string,
    subject: string,
    sentAt: string,
    replyTo?: string,
  ) {
    const id = randomUUID();
    const to = replyTo ? mailbox.address : recipient;
    await query
      .insertInto('mailMessages')
      .values({
        id,
        accountId: mailbox.id,
        providerMessageId: id,
        internetMessageId: '<' + id + '@example.test>',
        providerConversationId: replyTo ?? id,
        inReplyTo: replyTo ? '<' + replyTo + '@example.test>' : null,
        references: JSON.stringify(
          replyTo ? ['<' + replyTo + '@example.test>'] : [],
        ),
        sender: JSON.stringify({
          address: replyTo ? recipient : mailbox.address,
        }),
        recipients: JSON.stringify({ to: [{ address: to }], cc: [], bcc: [] }),
        replyTo: '[]',
        attachments: '[]',
        subject,
        sortAt: sentAt,
        receivedAt: replyTo ? sentAt : null,
        sentAt: replyTo ? null : sentAt,
        createdAt: replyTo ? recent : historical,
        updatedAt: replyTo ? recent : historical,
      })
      .execute();
    await query
      .insertInto('mailMessageParticipants')
      .values({
        messageId: id,
        accountId: mailbox.id,
        role: 'to',
        address: to,
        domain: 'example.test',
      })
      .execute();
    return id;
  }
  const company = await crm.save(actor, 'companies', {
    name: 'Synthetic campaign company',
  });
  async function contact(name: string, email: string, box = main) {
    const person = await crm.save(actor, 'contacts', {
      companyId: company.id,
      name,
      email,
      employed: true,
    });
    const original = await mail(box, email, 'Original ' + name, historical);
    return { person, original, email, box };
  }
  const sharedAddress = 'synthetic-shared@example.test';
  const first = await contact('Campaign Recipient A', sharedAddress);
  const duplicate = await contact(
    'Campaign Recipient B',
    sharedAddress,
    secondBox,
  );
  const late = await contact(
    'Campaign Late Reply',
    'synthetic-late@example.test',
  );
  const revoke = await contact(
    'Campaign Revocation',
    'synthetic-role@example.test',
  );

  browser = await chromium.launch({
    ...(process.env.OFFICE_CAMPAIGN_CHROMIUM && {
      executablePath: process.env.OFFICE_CAMPAIGN_CHROMIUM,
    }),
  });
  const pages = [];
  const pageErrors: string[] = [];
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 860 },
  ]) {
    const context = await browser.newContext({ viewport });
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const login = await page.request.post(api + '/auth/sign-in/email', {
      data: credentials,
      headers: { Origin: origin },
    });
    expect(login.ok()).toBe(true);
    await page.goto(origin + '/campaign');
    await expect(
      page.getByRole('heading', { name: 'Manuelle CRM-Kampagnen' }),
    ).toBeVisible();
    await expect(page.getByLabel('Kampagnenname')).toBeVisible();
    pages.push(page);
  }
  const [a, b] = pages;
  const sessions = await Promise.all(
    pages.map(
      async (page) =>
        (await (await page.request.get(api + '/auth/get-session')).json())
          .session.id,
    ),
  );
  expect(new Set(sessions).size).toBe(2);

  const button = (page: Page, name: string) =>
    page.getByRole('button', { name, exact: true });
  const search = (page: Page) =>
    page.getByLabel('CRM-Kontakt suchen', { exact: true });
  async function save(page: Page, title: string, target: typeof first) {
    await page.getByLabel('Kampagnenname').fill(title);
    await search(page).fill(target.person.name);
    await button(page, 'Suchen').click();
    await chooseTransferValue(
      page
        .locator('[data-slot=card]')
        .filter({
          has: page.getByText('Zielauswahl speichern', { exact: true }),
        })
        .getByLabel('CRM-Kontakt', { exact: true }),
      target.person.id,
    );
    await button(page, 'Originalnachrichten laden').click();
    await chooseTransferValue(
      page.getByLabel('Ursprüngliche Nachricht'),
      target.original,
    );
    await button(page, 'In Auswahl übernehmen').click();
    await button(page, 'Kampagne speichern').click();
    await expect(page.getByText('Kampagne gespeichert.')).toBeVisible();
    await button(page, 'Fortsetzung prüfen').click();
    await expect(
      page.getByText('Die Fortsetzung kann bestätigt werden.'),
    ).toBeVisible();
  }
  await save(a, 'Runde A', first);
  await save(b, 'Runde B', duplicate);
  await Promise.all(
    pages.map((page) => button(page, 'Fortsetzung bestätigen').click()),
  );
  const recorded = /Fortsetzung quittiert/;
  const delayed = /Termin oder Kontaktabstand noch nicht erreicht/;
  for (const page of pages)
    await expect(
      page.getByText(new RegExp(recorded.source + '|' + delayed.source)),
    ).toBeVisible();
  const winner = (await a.getByText(recorded).count()) ? a : b;
  const winnerTitle = winner === a ? 'Runde A' : 'Runde B';
  const winnerTarget = winner === a ? first : duplicate;
  const winnerId = (await winner.getByText(/^Kampagnen-ID/).textContent())
    ?.split(' · ')
    .at(-1);
  expect(winnerId).toMatch(/^[a-f0-9-]{36}$/u);
  await expect((winner === a ? b : a).getByText(delayed)).toBeVisible();
  const receipt = (await winner.getByText(recorded).textContent())?.match(
    /[a-f0-9]{64}/u,
  )?.[0];
  expect(receipt).toBeTruthy();

  await button(winner, 'Kampagne sperren').click();
  await button(winner, 'Kampagnensperre bestätigen').click();
  await expect(
    winner.getByRole('status').filter({ hasText: 'Kampagne gesperrt.' }),
  ).toBeVisible();
  for (const page of pages) {
    await page.reload();
    await button(page, 'Kampagnen laden').click();
    await chooseTransferOption(
      page.getByLabel('Gespeicherte Kampagne', { exact: true }),
      winnerTitle,
    );
    await button(page, 'Quittung lesen').click();
    await expect(page.getByText(recorded)).toContainText(receipt!);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
  }

  await save(a, 'Runde Eingang', late);
  // Insert after the browser displayed its ready decision. This exact reply
  // has an older provider timestamp but reached local storage just now.
  const inbound = await mail(
    main,
    late.email,
    'Late synchronized opt-out',
    new Date(Date.now() - 5 * day).toISOString(),
    late.original,
  );
  await button(a, 'Fortsetzung bestätigen').click();
  await expect(
    a.getByText('Eine Rückmeldung muss geprüft werden.'),
  ).toBeVisible();
  await chooseTransferValue(
    a.getByLabel('Passende Rückmeldung im Postfach'),
    inbound,
  );
  await chooseTransferValue(a.getByLabel('Rückmeldung einordnen'), 'optOut');
  await button(a, 'Rückmeldung verbindlich erfassen').click();
  await expect(a.getByText('Rückmeldung gespeichert.')).toBeVisible();
  await button(a, 'Fortsetzung prüfen').click();
  await expect(
    a.getByText('Kontaktwiderspruch', { exact: true }),
  ).toBeVisible();

  await save(b, 'Runde Rollenprüfung', revoke);
  const removal = await admin.fetch('/users/' + actorId, {
    method: 'PATCH',
    headers: mutation(),
    body: JSON.stringify({ roleScopes: { app: [] } }),
  });
  expect(removal.status).toBe(200);
  const refused = b.waitForResponse(
    (response) =>
      response.url().endsWith('/officeCampaigns/workspace') &&
      response.request().postDataJSON()?.action?.type === 'handoff',
  );
  await button(b, 'Fortsetzung bestätigen').click();
  expect((await refused).status()).toBe(403);
  await expect(b.getByRole('alert')).toHaveText(
    'Für diese Auswahl fehlt der Zugriff.',
  );
  await expect(b.getByRole('button', { name: 'Quittung lesen' })).toHaveCount(
    0,
  );
  const readAfterRevocation = await a.request.post(
    api + '/officeCampaigns/workspace',
    {
      headers: { Origin: origin },
      data: {
        type: 'target',
        id: winnerId,
        contactId: winnerTarget.person.id,
        action: { type: 'receipt' },
      },
    },
  );
  expect(readAfterRevocation.status()).toBe(403);

  expect(
    await query
      .selectFrom('officeEditorLedger')
      .select('kind')
      .where('kind', '=', 'handoff')
      .execute(),
  ).toHaveLength(1);
  expect(
    await query.selectFrom('mailSubmissions').select('id').execute(),
  ).toEqual([]);
  expect(externalAttempts).toBe(0);
  expect(pageErrors).toEqual([]);
  console.log(
    'Isolated Chromium: one receipt across two sessions, reload, campaign stop, recipient gap, late opt-out and role revocation.',
  );
} finally {
  await browser?.close();
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  await sandbox?.close();
}
