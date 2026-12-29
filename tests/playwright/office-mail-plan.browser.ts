// From the app root with Node 24 and Playwright Chromium installed:
// NODE_OPTIONS="--import tsx" pnpm exec vitest run --config tests/playwright/office-mail-plan.config.ts tests/playwright/office-mail-plan.browser.ts -t "A5 browser"
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { signIn } from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { userManagementServiceToken } from '@nocobase/app-plugin-users/server';
import { chromium, expect, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { test, vi } from 'vitest';
import { crmActor } from '../../server/providers/crm/authorization.js';
import {
  DEMO_FOLDERS,
  DEMO_MAIL_NAME,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { crmToken } from '../../server/providers/crm/index.js';
import type { PlanView } from '../../server/providers/crm/plans/engine.js';
import {
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';

const subject = 'Synthetic quote request';
const originalBody = 'Could you prepare a quote for two sample units?';
const replyBody = 'Thank you. I will prepare the requested quote.';
const sender = 'buyer@mail-plan.example.test';
const replyTo = 'quotes@mail-plan.example.test';
const mailbox = 'operator@mail-plan.example.test';
const internetId = '<original@mail-plan.example.test>';
const parentId = '<earlier@mail-plan.example.test>';
const draftFolder = '__nocobase_default_drafts__';

async function bundleMailbox() {
  const bundle = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [tailwind({ optimize: false })],
    esbuild: { jsx: 'automatic', jsxDev: false },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      target: 'esnext',
      write: false,
      minify: false,
      rollupOptions: {
        input: fileURLToPath(
          new URL('./office-mail-plan-fixture.ts', import.meta.url),
        ),
        output: { inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(bundle) || !('output' in bundle))
    throw new Error('Expected one mailbox fixture bundle');
  const script = bundle.output.find(
    (file) => file.type === 'chunk' && file.isEntry,
  );
  const css = bundle.output.find(
    (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
  );
  if (script?.type !== 'chunk' || css?.type !== 'asset')
    throw new Error('Missing mailbox fixture assets');
  return { script: script.code, css: String(css.source) };
}

async function setupMailbox(
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  studio = false,
) {
  const { container } = app.application;
  const credentials = { email: mailbox, password: randomUUID() };
  await container.resolve(userManagementServiceToken).create({
    ...credentials,
    name: 'Synthetic operator',
    roleScopes: { app: ['member', 'crm-sales-representative'] },
  });
  const session = studio
    ? await editorSession(app)
    : await signIn(app, credentials);
  const crm = container.resolve(crmToken);
  if (!studio)
    await crm.save(crmActor(crm.authz, session.user), 'leads', {
      name: 'Synthetic buyer',
      email: replyTo,
    });

  const mail = container.resolve(mailServiceToken);
  const actor = { actorId: session.user.id };
  const account = await mail.connectAccount(actor, {
    provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
    address: mailbox,
    username: mailbox,
    password: DEMO_MAIL_SECRET,
    initialSyncReceivedAfter: new Date().toISOString(),
    syncFolderIds: null,
  });
  const messageId = randomUUID();
  const now = new Date().toISOString();
  const query = app.database.query();
  await query
    .insertInto('mailMessages')
    .values({
      id: messageId,
      accountId: account.id,
      providerMessageId: 'original-mail-plan',
      internetMessageId: internetId,
      sender: JSON.stringify({ address: sender }),
      replyTo: JSON.stringify([{ address: replyTo }]),
      recipients: JSON.stringify({
        to: [{ address: mailbox }],
        cc: [],
        bcc: [],
      }),
      subject,
      text: originalBody,
      references: JSON.stringify([parentId]),
      attachments: '[]',
      receivedAt: now,
      sortAt: now,
      createdAt: now,
      updatedAt: now,
      contentStatus: 'complete',
      read: true,
      draft: false,
    })
    .execute();
  await query
    .insertInto('mailMessageFolders')
    .values({
      accountId: account.id,
      messageId,
      providerFolderId: DEMO_FOLDERS.inbox,
    })
    .execute();
  if (
    !(await mail.listFolders(actor, account.id)).some(
      (folder) => folder.providerFolderId === DEMO_FOLDERS.inbox,
    )
  ) {
    await query
      .insertInto('mailFolders')
      .values({
        id: randomUUID(),
        accountId: account.id,
        providerFolderId: DEMO_FOLDERS.inbox,
        type: 'inbox',
        name: 'Inbox',
        kind: 'folder',
      })
      .execute();
  }
  const messages = async (folderId: string) =>
    (
      await mail.listMessages(actor, {
        accountIds: [account.id],
        folderIds: [folderId],
        limit: 20,
      })
    ).items;
  expect(await messages('__nocobase_default_inbox__')).toEqual([
    expect.objectContaining({ id: messageId }),
  ]);
  return { account, actor, mail, messageId, session, messages, credentials };
}

type Fixture = Awaited<ReturnType<typeof setupMailbox>>;

async function serveMailbox(
  page: Page,
  app: Awaited<ReturnType<typeof startEditorTestApp>>,
  assets: Awaited<ReturnType<typeof bundleMailbox>>,
  session: Fixture['session'],
  studio = false,
) {
  const api = app.publicBasePath + '/api';
  const posts: {
    path: string;
    status: number;
    body: unknown;
    data: unknown;
  }[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(7_500);
  await page.routeWebSocket('**/*', (socket) => socket.close());
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort('blockedbyclient');
    if (url.pathname === '/mail')
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root" data-api="${api}"></div><script type="module" src="/fixture.js"></script></html>`,
      });
    if (url.pathname === '/fixture.css')
      return route.fulfill({ contentType: 'text/css', body: assets.css });
    if (url.pathname === '/fixture.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: assets.script,
      });
    if (!url.pathname.startsWith(api + '/'))
      return route.abort('blockedbyclient');
    const path = url.pathname.slice(api.length);
    const method = request.method();
    const planPost =
      method === 'POST' &&
      /^\/plans\/(mailDraftPreview|mailDraft|[^/]+\/execute)$/u.test(path);
    const studioPost =
      studio &&
      method === 'POST' &&
      (path === '/systemSettings/officeFlows' ||
        (path === '/workspace/profileDesk' &&
          request.postDataJSON().action === 'catalog'));
    if (!planPost && !studioPost && method !== 'GET') {
      errors.push(method + ' ' + path);
      return route.abort('blockedbyclient');
    }
    const headers = new Headers(await request.allHeaders());
    headers.set('origin', origin);
    headers.set('cookie', session.cookie);
    const response = await app.fetch(
      new Request(url, {
        method,
        headers,
        body: request.postData() ?? undefined,
      }),
    );
    if (planPost || studioPost)
      posts.push({
        path,
        status: response.status,
        body: request.postDataJSON(),
        data: await response.clone().json(),
      });
    return route.fulfill({
      status: response.status,
      contentType: response.headers.get('content-type') ?? undefined,
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  return { posts, errors };
}

test('A5 browser · confirms and reopens a source-bound personal reply draft', async () => {
  const assets = await bundleMailbox();
  const app = await startEditorTestApp();
  try {
    const fixture = await setupMailbox(app);
    const send = vi
      .spyOn(fixture.mail, 'sendMessage')
      .mockRejectedValue(
        new Error('Unexpected send in the isolated mailbox fixture'),
      );
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block',
      });
      const page = await context.newPage();
      const { posts, errors } = await serveMailbox(
        page,
        app,
        assets,
        fixture.session,
      );
      const dialog = page.getByRole('dialog', { name: 'Plan a reply draft' });
      const confirm = dialog.getByRole('button', { name: /Carry out/ });
      const openOriginal = async (mailPage: Page) => {
        await mailPage
          .getByRole('button', { name: new RegExp(subject) })
          .click();
        await expect(
          mailPage.getByText(originalBody, { exact: true }),
        ).toBeVisible();
        await mailPage
          .getByRole('button', { name: 'Plan a reply draft' })
          .click();
      };

      await page.goto(origin + '/mail');
      try {
        await openOriginal(page);
      } catch (error) {
        throw new Error(
          'Mailbox snapshot: ' +
            (await page.locator('body').innerText()).slice(0, 900) +
            '; browser errors: ' +
            errors.join(', '),
          { cause: error },
        );
      }
      await expect(
        page.getByRole('button', {
          name: 'Design support',
          includeHidden: true,
        }),
      ).toHaveCount(0);
      await expect(dialog).toContainText('Original message · ' + subject);
      await expect(dialog).toContainText(replyTo);
      await expect(
        dialog.getByRole('textbox', { name: 'Subject' }),
      ).toHaveValue('Re: ' + subject);
      await expect(
        dialog.getByRole('button', { name: 'Prepare plan card' }),
      ).toBeDisabled();
      await dialog
        .getByRole('textbox', { name: 'Message text' })
        .fill(replyBody);
      const rotatedAddress = 'rotated@mail-plan.example.test';
      const identities = await fixture.mail.listIdentities(
        fixture.actor,
        fixture.account.id,
      );
      expect(identities).toHaveLength(1);
      const identity = identities[0];
      await app.database
        .query()
        .updateTable('mailIdentities')
        .set({ address: rotatedAddress })
        .where('id', '=', identity.id)
        .execute();
      const rejected = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/plans/mailDraft'),
      );
      const prepare = dialog.getByRole('button', { name: 'Prepare plan card' });
      await prepare.click();
      expect((await rejected).status()).toBe(409);
      await expect(dialog.getByRole('alert')).toHaveText(
        'The original message or sender changed. Check both again.',
      );
      await expect(prepare).toBeDisabled();
      expect(await fixture.messages(draftFolder)).toEqual([]);
      await dialog
        .getByRole('button', { name: 'Check original and sender' })
        .press('Enter');
      const from = dialog.getByRole('combobox', { name: 'From' });
      await expect(from).toBeFocused();
      await expect(from).toHaveAttribute('data-placeholder', '');
      await expect(from.getByText('Select a sending identity')).toBeVisible();
      await expect(prepare).toBeDisabled();
      await expect(
        dialog.getByRole('textbox', { name: 'Message text' }),
      ).toHaveValue(replyBody);
      await from.press('Enter');
      await page.getByRole('option', { name: rotatedAddress }).click();

      const creation = page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith('/plans/mailDraft'),
      );
      await prepare.click();
      const created = await creation;
      expect(created.status(), await created.text()).toBe(201);
      await expect(confirm).toBeVisible();
      await expect(dialog).toContainText(rotatedAddress);
      await expect(dialog).toContainText(replyTo);
      await expect(dialog).toContainText(replyBody);
      expect(await fixture.messages(draftFolder)).toEqual([]);
      expect(posts).toMatchObject([
        {
          path: '/plans/mailDraftPreview',
          status: 200,
          body: {
            kind: 'reply',
            accountId: fixture.account.id,
            messageId: fixture.messageId,
          },
        },
        {
          path: '/plans/mailDraft',
          status: 409,
          body: { identityId: identity.id, from: mailbox },
        },
        {
          path: '/plans/mailDraftPreview',
          status: 200,
          data: {
            data: {
              identities: [{ id: identity.id, address: rotatedAddress }],
            },
          },
        },
        {
          path: '/plans/mailDraft',
          status: 201,
          body: { identityId: identity.id, from: rotatedAddress },
          data: { data: { status: 'pending', steps: [{ op: 'mail.draft' }] } },
        },
      ]);
      const pending = (posts[3].data as { data: PlanView }).data;

      await confirm.click();
      await expect(dialog).toContainText('Draft saved');
      const path = '/plans/' + pending.id;
      const response = await fixture.session.fetch(path);
      expect(response.status).toBe(200);
      const { data: saved } = (await response.json()) as { data: PlanView };
      expect(saved).toMatchObject({
        id: pending.id,
        status: 'executed',
        proposerUserId: fixture.session.user.id,
        deciderUserId: fixture.session.user.id,
        steps: [
          {
            op: 'mail.draft',
            status: 'done',
            result: { draftId: expect.any(String) },
          },
        ],
      });
      const draftId = String(saved.steps[0].result?.draftId);
      expect(await fixture.messages(draftFolder)).toEqual([
        expect.objectContaining({ id: draftId }),
      ]);
      expect(
        await fixture.mail.getMessage(
          fixture.actor,
          fixture.account.id,
          draftId,
        ),
      ).toMatchObject({
        draft: true,
        draftSource: { replyToMessageId: fixture.messageId },
        inReplyTo: internetId,
        references: [parentId, internetId],
        subject: 'Re: ' + subject,
        from: { address: rotatedAddress },
        to: [{ address: replyTo }],
        text: replyBody,
      });

      // Read the same decision from the original in a new authenticated browser context.
      const reopened = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block',
      });
      const reopenedPage = await reopened.newPage();
      const newSession = await signIn(app, fixture.credentials);
      const readback = await serveMailbox(
        reopenedPage,
        app,
        assets,
        newSession,
      );
      await reopenedPage.goto(origin + '/mail');
      await openOriginal(reopenedPage);
      const reopenedDialog = reopenedPage.getByRole('dialog', {
        name: 'Plan a reply draft',
      });
      await reopenedDialog
        .getByRole('button', { name: 'Open last plan' })
        .click();
      await expect(reopenedDialog).toContainText('Draft saved');
      await expect(reopenedDialog).toContainText(replyBody);
      await expect(
        reopenedDialog.getByRole('button', { name: /Carry out/ }),
      ).toHaveCount(0);
      expect(readback.posts).toMatchObject([
        {
          path: '/plans/mailDraftPreview',
          status: 200,
          data: { data: { lastPlan: { id: pending.id, status: 'executed' } } },
        },
      ]);
      await reopenedPage.setViewportSize({ width: 390, height: 844 });
      await reopenedDialog
        .getByRole('button', { name: 'Close', exact: true })
        .click();
      await expect(
        reopenedPage.getByRole('button', { name: 'Plan a reply draft' }),
      ).toBeFocused();
      await expect(
        reopenedPage.getByText(originalBody, { exact: true }),
      ).toBeVisible();
      await reopenedPage.setViewportSize({ width: 1440, height: 900 });
      await reopenedPage.getByRole('button', { name: /^Drafts/ }).click();
      await reopenedPage
        .getByRole('button', { name: /Re: Synthetic quote request/ })
        .click();
      await expect(
        reopenedPage
          .locator('[data-slot=mail-conversation-pane]')
          .getByText(replyBody, { exact: true }),
      ).toBeVisible();

      expect(posts.map(({ path, status }) => [path, status])).toEqual([
        ['/plans/mailDraftPreview', 200],
        ['/plans/mailDraft', 409],
        ['/plans/mailDraftPreview', 200],
        ['/plans/mailDraft', 201],
        [path + '/execute', 200],
      ]);
      expect(readback.posts).toHaveLength(1);
      expect(await fixture.messages(draftFolder)).toEqual([
        expect.objectContaining({ id: draftId }),
      ]);
      expect(await fixture.messages('__nocobase_default_sent__')).toEqual([]);
      expect(await fixture.mail.listSubmissions(fixture.actor)).toEqual([]);
      expect(send.mock.calls).toEqual([]);
      expect(
        await fixture.mail.getMessage(
          fixture.actor,
          fixture.account.id,
          fixture.messageId,
        ),
      ).toMatchObject({
        id: fixture.messageId,
        draft: false,
        text: originalBody,
        subject,
      });
      expect([...errors, ...readback.errors]).toEqual([]);
    } finally {
      for (const context of browser.contexts()) {
        for (const page of context.pages())
          await page.unrouteAll({ behavior: 'ignoreErrors' });
      }
      await browser.close();
      send.mockRestore();
    }
  } finally {
    await app.close();
  }
});

test('Q1.6.178 opens a scoped Studio draft above the original and never writes to Mail', async () => {
  const assets = await bundleMailbox();
  const app = await startEditorTestApp();
  try {
    const fixture = await setupMailbox(app, true);
    const { session, account, messageId, mail, actor } = fixture;
    const scope = '7'.repeat(64);
    const desk = '/workspace/profileDesk';
    const db = app.database.query();
    await db
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        ownerId: session.user.id,
        slug: 'mail-studio',
        label: 'Synthetic service',
        programIndustries: '[]',
      })
      .execute();
    const create = await mutate(session, desk, {
      action: 'save',
      profile: {
        id: '',
        name: 'Synthetic service',
        scope,
        revision: 0,
        icon: '',
        color: '',
        labels: [],
        companies: [],
        contacts: [],
        accounts: [account.id],
        domains: [],
        excluded: [],
        draft: false,
      },
    });
    expect(create.status, await create.clone().text()).toBe(200);
    const profile = (await create.json()).data;
    const original = await mail.getMessage(actor, account.id, messageId);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 840 },
        hasTouch: true,
        serviceWorkers: 'block',
      });
      const { errors, posts } = await serveMailbox(
        page,
        app,
        assets,
        session,
        true,
      );
      await page.goto(origin + '/mail');
      await page.getByRole('button', { name: new RegExp(subject) }).click();
      const body = page.getByText(originalBody, { exact: true });
      await expect(body).toBeVisible();
      const trigger = page.getByRole('button', { name: 'Design support' });
      await trigger.press('Enter');
      const dialog = page.getByRole('dialog', {
        name: 'Studio · Mail support',
      });
      const task = dialog.getByRole('textbox', { name: 'Instructions' });
      await expect(task).toBeVisible();
      await expect(dialog.getByRole('combobox')).toHaveAttribute(
        'data-value',
        profile.id,
      );
      await task.fill('Only collect outstanding questions.');
      await page.keyboard.press('Escape');
      await dialog.getByRole('button', { name: 'Keep editing' }).click();
      await expect(task).toHaveValue('Only collect outstanding questions.');
      await dialog.getByRole('button', { name: 'Back to message' }).click();
      await dialog.getByRole('button', { name: 'Discard changes' }).click();
      await expect(trigger).toBeFocused();
      await expect(body).toBeVisible();
      expect(
        posts.filter((p) => p.path === '/systemSettings/officeFlows'),
      ).toHaveLength(0);
      await page.setViewportSize({ width: 390, height: 844 });
      await trigger.tap();
      await task.fill('Suggest an answer. Include open questions.');
      await dialog.getByRole('button', { name: 'Save Studio draft' }).tap();
      await expect(dialog).toContainText('Saved in Studio · inactive');
      await dialog.getByRole('button', { name: 'Back to message' }).tap();
      await expect(body).toBeVisible();
      await trigger.tap();
      await expect(dialog).toContainText('Studio draft available');
      await expect(dialog).toContainText(
        'Suggest an answer. Include open questions.',
      );
      await expect(
        dialog.getByRole('button', { name: 'Save Studio draft' }),
      ).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(body).toBeVisible();
      await expect(trigger).toBeFocused();
      const saves = posts.filter(
        (p) => p.path === '/systemSettings/officeFlows',
      );
      expect(saves).toHaveLength(1);
      expect(saves[0].body).toMatchObject({
        expectedRevision: 0,
        definition: {
          profileId: profile.id,
          start: 'manual',
          kind: 'workflow',
          goals: ['O1'],
          sourceSettings: { akView: '5', parts: [], readTables: [] },
        },
      });
      for (const value of [
        originalBody,
        subject,
        sender,
        replyTo,
        messageId,
        account.id,
      ])
        expect(JSON.stringify(saves[0].body)).not.toContain(value);
      expect(await mail.getMessage(actor, account.id, messageId)).toEqual(
        original,
      );
      expect(await fixture.messages(draftFolder)).toEqual([]);
      expect(await fixture.messages('__nocobase_default_sent__')).toEqual([]);
      expect(await mail.listSubmissions(actor)).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      for (const context of browser.contexts()) {
        for (const page of context.pages())
          await page.unrouteAll({ behavior: 'ignoreErrors' });
      }
      await browser.close();
    }
  } finally {
    await app.close();
  }
});
