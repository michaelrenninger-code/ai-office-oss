// Run with Node 24 and the workspace Chromium: node --import=tsx tests/playwright/assistant-dock-settings-isolated.mts
import { chromium, expect, type BrowserContext } from '@playwright/test';
import { build } from 'vite';
import {
  people,
  question,
  responseText,
  setupSettingsAssistant,
} from './assistant-dock-settings-backend.mts';

const origin = 'http://localhost';
const settingsPath = '/settings/general?privateDraft=never-share';
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  base: '/fixture/assets/',
  esbuild: { jsx: 'automatic' },
  build: {
    target: 'esnext',
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/assistant-dock-settings-fixture.tsx',
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected one fixture bundle');
const assets = new Map(
  output.output.flatMap((asset) =>
    asset.type === 'chunk'
      ? [
          [
            '/fixture/assets/' + asset.fileName,
            { contentType: 'text/javascript', body: asset.code },
          ] as const,
        ]
      : [],
  ),
);
const entry = output.output.find(
  (asset) => asset.type === 'chunk' && asset.isEntry,
);
if (!entry) throw Error('Fixture entry is missing');

async function installCookie(context: BrowserContext, assignment: string) {
  const [pair, ...attributes] = assignment.split(';');
  const equal = pair.indexOf('=');
  if (equal < 1) return;
  const name = pair.slice(0, equal);
  if (
    attributes.some(
      (attribute) => attribute.trim().toLowerCase() === 'max-age=0',
    )
  ) {
    await context.clearCookies({ name });
    return;
  }
  await context.addCookies([
    { name, value: pair.slice(equal + 1), url: origin, httpOnly: true },
  ]);
}

const fixture = await setupSettingsAssistant();
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  });
  for (const cookie of fixture.first.cookie.split('; '))
    await installCookie(context, cookie);
  const page = await context.newPage();
  const errors: string[] = [];
  const posts: unknown[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(error);
  });
  await page.routeWebSocket('**/*', (socket) => socket.close());
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort('blockedbyclient');
    const asset = assets.get(url.pathname);
    if (asset) return route.fulfill(asset);
    if (url.pathname === '/settings/general')
      return route.fulfill({
        contentType: 'text/html',
        body: `<html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/fixture/assets/${entry.fileName}"></script></html>`,
      });
    if (!url.pathname.startsWith('/api/'))
      return route.abort('blockedbyclient');
    const method = request.method();
    if (method === 'POST' && url.pathname === '/api/agents/conversations')
      posts.push(request.postDataJSON());
    const headers = await request.allHeaders();
    const response = await fixture.app.fetch(
      new Request(
        origin +
          fixture.app.publicBasePath.replace(/\/$/u, '') +
          url.pathname +
          url.search,
        {
          method,
          headers,
          body: request.postData() ?? undefined,
        },
      ),
    );
    for (const cookie of response.headers.getSetCookie())
      await installCookie(context, cookie);
    return route.fulfill({
      status: response.status,
      contentType: response.headers.get('content-type') ?? undefined,
      body: await response.text(),
    });
  });

  const launch = page.getByRole('button', { name: 'Ask AI about this page' });
  const input = page.getByRole('textbox', { name: 'Ask AI about this page' });
  const send = page.getByRole('button', { name: 'Send', exact: true });
  const open = async () => {
    await page.goto(origin + settingsPath, { waitUntil: 'domcontentloaded' });
    await expect(launch).toBeVisible({ timeout: 15_000 });
    await launch.click();
  };
  await open();
  await expect(page.getByText('No AI model is set up yet')).toBeVisible();
  await expect(input).toHaveCount(0);
  expect(posts).toEqual([]);
  expect(await fixture.conversations(fixture.first.user.id)).toEqual([]);
  console.log('Missing native model: no submission or conversation.');

  const model = await fixture.offerModel();
  await open();
  await input.fill(question);
  await send.click();
  await expect
    .poll(
      async () => (await fixture.conversations(fixture.first.user.id)).length,
    )
    .toBe(1);
  const [conversation] = await fixture.conversations(fixture.first.user.id);
  await expect(page.getByLabel('Open conversation')).toHaveText(
    conversation.id,
  );
  const protectedSource = 'crm-settings-general';
  expect(conversation.source).toBe(protectedSource);
  expect(posts[0]).toMatchObject({
    source: protectedSource,
    config: { scope: ['crm'] },
    selectedModel: { modelService: model.name, model: 'local-settings-model' },
  });
  const savedConfig = await fixture.first.fetch(
    '/agents/conversations/' + conversation.id + '/config',
  );
  expect(savedConfig.status, await savedConfig.clone().text()).toBe(200);
  expect((await savedConfig.json()).data).toMatchObject({
    scope: ['crm'],
    selectedModel: { modelService: model.name, model: 'local-settings-model' },
  });
  await expect
    .poll(async () =>
      JSON.stringify(
        (
          await fixture.agents.conversations.messages(
            fixture.first.user.id,
            conversation.id,
            {},
          )
        ).items,
      ),
    )
    .toContain(responseText);
  expect(JSON.stringify(fixture.calls)).toContain('/settings/general');
  expect(JSON.stringify(fixture.calls)).not.toContain('never-share');
  expect(fixture.calls).toHaveLength(1);
  console.log(
    'Native conversation, CRM scope, page context and in-process test reply verified.',
  );

  await page.getByRole('button', { name: 'Close conversation' }).click();
  await page.getByLabel('Fixture email').fill(people.second.email);
  await page.getByLabel('Fixture password').fill(people.second.password);
  await launch.click();
  await input.fill('Draft belonging only to the first operator');
  await page
    .getByRole('button', { name: 'Switch fixture account' })
    .evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByLabel('Live identity')).toHaveText(
    fixture.second.user.id,
    { timeout: 15_000 },
  );
  await expect(input).toHaveCount(0);
  await launch.click();
  await expect(input).toHaveValue('');
  expect(await fixture.conversations(fixture.second.user.id)).toEqual([]);
  expect(posts).toHaveLength(1);
  console.log(
    'Same-tab account switch discarded the old draft without a handoff.',
  );

  await input.fill('Draft written while a model was still offered');
  await fixture.agents.models.services.update(model.name, { enabled: false });
  const workspace = await fixture.second
    .fetch('/workspace')
    .then((r) => r.json());
  expect(workspace.data.assistantModels).toEqual([]);
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByRole('alert')).toHaveText('No AI model is set up yet');
  expect(posts).toHaveLength(1);
  expect(await fixture.conversations(fixture.second.user.id)).toEqual([]);
  await fixture.agents.models.services.update(model.name, { enabled: true });
  await open();
  console.log('Model disabled after opening: no native conversation request.');

  const conversationPath = '/agents/conversations';
  const post = (session: typeof fixture.second, path: string, body: unknown) =>
    session.fetch(path, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const settingsRequest = {
    source: protectedSource,
    agentId: 'online',
    config: { scope: ['crm'] },
    selectedModel: { modelService: model.name, model: 'local-settings-model' },
  };
  const rejectedScope = await post(fixture.second, conversationPath, {
    ...settingsRequest,
    config: {},
  });
  expect(rejectedScope.status, await rejectedScope.clone().text()).toBe(400);
  expect((await rejectedScope.json()).error.reason).toBe(
    'SETTINGS_CHAT_SCOPE_REQUIRED',
  );
  const prepared = await post(
    fixture.second,
    conversationPath,
    settingsRequest,
  );
  expect(prepared.status, await prepared.clone().text()).toBe(201);
  const preparedId = (await prepared.json()).data.id as string;
  const protectedPath = conversationPath + '/' + preparedId;
  const args = {
    message: {
      role: 'user',
      id: 'settings-evidence',
      parts: [{ type: 'text', text: question }],
    },
    context: { route: '/me/preferences', items: [] },
  };
  const deferred = await post(fixture.second, protectedPath + '/queue', args);
  expect(deferred.status, await deferred.clone().text()).toBe(400);
  expect((await deferred.json()).error.reason).toBe(
    'SETTINGS_CHAT_IMMEDIATE_ONLY',
  );
  const foreign = await post(
    fixture.second,
    conversationPath + '/' + conversation.id + '/messages',
    args,
  );
  expect(foreign.status, await foreign.clone().text()).toBe(404);
  const formerSession = await post(
    fixture.first,
    conversationPath + '/' + conversation.id + '/messages',
    args,
  );
  expect(formerSession.status, await formerSession.clone().text()).toBe(401);

  await input.fill('Draft written while the settings role was still present');
  await fixture.setSettingsAccess(fixture.second.user.id, false);
  // Realtime is disconnected. The old shell state still shows an enabled Send.
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByRole('alert')).toHaveText(
    'You do not have permission for this action.',
  );
  expect(posts).toHaveLength(1);
  const createAfterRevocation = await post(
    fixture.second,
    conversationPath,
    settingsRequest,
  );
  expect(
    createAfterRevocation.status,
    await createAfterRevocation.clone().text(),
  ).toBe(403);
  expect((await createAfterRevocation.json()).error.reason).toBe(
    'SETTINGS_CHAT_PAGE_FORBIDDEN',
  );
  for (const action of [
    'messages',
    'resend',
    'approval',
    'finalize',
    'queue',
  ]) {
    const response = await post(
      fixture.second,
      protectedPath + '/' + action,
      args,
    );
    expect(response.status, await response.clone().text()).toBe(403);
    expect((await response.json()).error.reason).toBe(
      'SETTINGS_CHAT_PAGE_FORBIDDEN',
    );
  }
  expect(
    (await fixture.conversations(fixture.second.user.id)).map(({ id }) => id),
  ).toEqual([preparedId]);
  expect(
    (
      await fixture.agents.conversations.messages(
        fixture.second.user.id,
        preparedId,
        {},
      )
    ).items,
  ).toEqual([]);
  expect(fixture.calls).toHaveLength(1);

  const crm = await post(fixture.second, conversationPath, {
    ...settingsRequest,
    source: 'crm',
  });
  expect(crm.status, await crm.clone().text()).toBe(201);
  const ordinaryId = (await crm.json()).data.id as string;
  const crmMessage = await post(
    fixture.second,
    conversationPath + '/' + ordinaryId + '/messages',
    {
      ...args,
      context: { route: '/settings/general', items: [] },
    },
  );
  expect(crmMessage.status, await crmMessage.clone().text()).toBe(200);
  await crmMessage.text();
  expect(fixture.calls).toHaveLength(2);
  expect(errors).toEqual([]);
  console.log(
    'Native admission blocked revoked settings creation and send, and preserved ordinary CRM chat.',
  );
} finally {
  await browser.close();
  await fixture.close();
}
