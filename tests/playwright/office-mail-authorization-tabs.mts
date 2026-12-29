import { chromium, expect, type Page } from '@playwright/test';
import { build } from 'vite';
import * as returns from '../../client/pages/crm-mail/mailbox-account-return.js';

type Probe = Pick<
  typeof returns,
  | 'saveMailboxAccountReturn'
  | 'consumeMailboxAccountReturn'
  | 'mailboxAuthorizationReturn'
>;
declare global {
  interface Window {
    returnProbe: Probe;
  }
}
const output = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'local-authorization-returns',
      resolveId: (id) => (id === 'return-test' ? '\0return-test' : undefined),
      load: (id) =>
        id === '\0return-test'
          ? "import * as returns from '/client/pages/crm-mail/mailbox-account-return.ts';window.returnProbe=returns;"
          : undefined,
    },
  ],
  build: {
    write: false,
    minify: false,
    rollupOptions: { input: 'return-test' },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const bundle = output.output.find((file) => file.type === 'chunk');
if (bundle?.type !== 'chunk') throw Error('Expected test bundle');
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  const context = await browser.newContext();
  const app = 'http://localhost:42117';
  const provider = 'http://localhost:42118';
  await context.route('**/*', (route) => {
    const { origin } = new URL(route.request().url());
    return origin === app || origin === provider
      ? route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Synthetic</title>',
        })
      : route.abort();
  });
  async function load(page: Page, path: string) {
    await page.goto(app + path);
    await page.addScriptTag({ type: 'module', content: bundle!.code });
    await page.waitForFunction(() => !!window.returnProbe);
  }

  const [first, second, unrelated] = await Promise.all(
    Array.from({ length: 3 }, () => context.newPage()),
  );
  for (const [page, hash] of [
    [first, '#sent'],
    [second, '#drafts'],
  ] as const) {
    await load(page, '/mail/accounts');
    await page.evaluate(async (folder) => {
      await window.returnProbe.saveMailboxAccountReturn(
        () => 'same-test-session',
        {
          pathname: '/mail',
          search: '?q=private@example.test',
          hash: folder,
        },
      );
    }, hash);
    await page.goto(provider);
  }
  const callback =
    '/mail/accounts?mailAuthorization=success&mailAccountId=personal';
  async function returnIn(page: Page, session: string) {
    await load(page, callback);
    return page.evaluate(async (key) => {
      const probe = window.returnProbe;
      if (
        probe.mailboxAuthorizationReturn(window.location.search)?.status !==
        'success'
      )
        throw Error('Expected native return shape');
      return probe.consumeMailboxAccountReturn(key);
    }, session);
  }
  expect(await returnIn(unrelated, 'same-test-session')).toBeUndefined();
  expect(await returnIn(second, 'same-test-session')).toEqual({
    pathname: '/mail',
    search: '',
    hash: '#drafts',
  });
  expect(await returnIn(first, 'new-test-session')).toBeUndefined();
  expect(await returnIn(first, 'same-test-session')).toBeUndefined();
  expect(await returnIn(second, 'same-test-session')).toBeUndefined();
  console.log(
    'Independent synthetic authorization tabs, new session and single consumption passed',
  );
} finally {
  await browser.close();
}
