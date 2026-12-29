import { readFile } from 'node:fs/promises';
import { build } from 'vite';
import { chromium, expect, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
declare global {
  interface Window {
    mailFixture: {
      setSession(update: {
        user?: string | undefined;
        permission?: 'allowed' | 'pending' | 'denied';
        secondAccountVisible?: boolean;
        renewed?: boolean;
        historyProbe?: boolean;
        aliasRotated?: boolean;
        aliasLookupFails?: boolean;
        recordNavigation?: boolean;
        crmOriginalAvailable?: boolean;
        crmContactAddress?: string;
      }): void;
      hold(key: string): void;
      release(key: string): void;
      started(key: string): boolean;
      attachmentCalls(): string[][];
      uploadCalls(): string[];
      lastComposerRequest(): unknown;
    };
  }
}

const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'mail-fixture',
      enforce: 'pre',
      resolveId(id, importer) {
        const fixture =
          process.cwd() + '/tests/playwright/mail-reading-stubs.js';
        if (importer?.includes('/client/pages/crm-mail/')) {
          if (
            id === '@nocobase/app-plugin-mail/client' ||
            id === '@nocobase/app-plugin-mail/client/components'
          )
            return process.cwd() + '/tests/playwright/mail-reading-plugin.ts';
          if (id === '../crm-detail.js') return fixture;
          if (
            [
              '#components/crm/directory-data',
              '#components/crm/mail-review',
              '#components/crm/mail-inventory',
              '#components/crm/mail-transfer',
              '#components/crm/company-mark',
              '../settings/acquisition-timeline.js',
              '../../layouts/components/workspace-toolbar.js',
              '../../components/crm/api.js',
              '../../components/crm/mail.js',
              '../../components/crm/record-mail-labels.js',
            ].includes(id)
          )
            return fixture;
        }
        if (
          importer?.endsWith(
            '/client/components/crm/linked-record-drawer.tsx',
          ) &&
          id === '../../pages/crm-detail.js'
        )
          return fixture;
        if (importer?.endsWith('/client/routing/client-route.tsx')) {
          if (
            [
              '@nocobase/app-client',
              '@nocobase/app-plugin-authorization/client',
              '@nocobase/i18n/client',
              '#components/route-child-page',
              '#components/route-overlay',
            ].includes(id)
          )
            return fixture;
        }
        if (!importer?.includes('app-plugin-mail')) return;
        if (
          [
            '../runtime.js',
            '../extensions.js',
            './use-mail-invalidations.js',
            '../components/mail-workspace-composer.js',
            '../components/page-header.js',
            '@nocobase/i18n/client',
          ].includes(id)
        )
          return fixture;
      },
      transform(code, id) {
        if (id.endsWith('/client/features/mail-workspace.tsx'))
          return code
            .replace('  useRealtimeRefresh,', '')
            .replace(
              'import { PageContainer }',
              "import {useRealtimeRefresh} from '../runtime.js';\nimport { PageContainer }",
            );
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/mail-reading-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const assets = output.output;
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
const errors: string[] = [];
type CrmMailOrigin = {
  pathname: string;
  search: string;
  hash: string;
  accountId: string;
  messageId: string;
};

async function fixturePage(options?: {
  crmMailOrigin?: CrmMailOrigin;
  nativeProvider?: boolean;
  recordNavigation?: boolean;
  holdCrmOriginal?: boolean;
  touch?: boolean;
}) {
  const page = await browser.newPage({
    viewport: { width: 1370, height: 840 },
    hasTouch: options?.touch ?? false,
  });
  page.setDefaultTimeout(2500);
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log('ui:', e.stack);
  });
  await page.route('**/*', (route) =>
    route.request().url() === 'http://localhost/'
      ? route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><script type="application/json" id="nocobase-runtime-config">{"version":1,"config":{"app":{"basePath":"/"}}}</script><div id="root"></div>',
        })
      : route.abort(),
  );
  await page.goto('http://localhost/');
  if (options)
    await page.evaluate(
      ({
        crmMailOrigin,
        nativeProvider,
        recordNavigation,
        holdCrmOriginal,
      }) => {
        if (crmMailOrigin)
          document.body.dataset.crmMailOrigin = JSON.stringify(crmMailOrigin);
        if (nativeProvider) document.body.dataset.nativeMailProvider = 'true';
        if (holdCrmOriginal) document.body.dataset.holdCrmOriginal = 'true';
        if (recordNavigation)
          document.body.dataset.mailRecordNavigation = 'true';
      },
      options,
    );
  for (const file of assets) {
    if (file.type === 'asset' && file.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(file.source) });
    if (file.type === 'chunk')
      await page.addScriptTag({ content: file.code, type: 'module' });
  }
  return page;
}

try {
  const mobileOnly = process.argv.includes('--mobile-only');
  const page = await fixturePage(
    mobileOnly
      ? { nativeProvider: true, recordNavigation: true, touch: true }
      : undefined,
  );
  if (mobileOnly) {
    await mobileMailJourney(page);
  } else if (process.argv.includes('--crm-origin-only')) {
    await crmMailOriginChecks();
  } else if (process.argv.includes('--history-only')) {
    await historyChecks(page);
  } else {
    if (!process.argv.includes('--reply-only')) {
      await readingChecks(page);
      const aliasPage = await fixturePage();
      await aliasRotationChecks(aliasPage);
      await aliasPage.close();
      const navigationPage = await fixturePage({ recordNavigation: true });
      await recordNavigationChecks(navigationPage);
      await navigationPage.close();
      const providerPage = await fixturePage({
        nativeProvider: true,
        recordNavigation: true,
      });
      await recordNavigationChecks(providerPage, true);
      await providerPage.close();
      const mobilePage = await fixturePage({
        nativeProvider: true,
        recordNavigation: true,
        touch: true,
      });
      await mobileMailJourney(mobilePage);
      await mobilePage.close();
      await crmMailOriginChecks();
    }
    await replyChecks(page);
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}

function pendingRequests(page: Page) {
  const hold = async (key: string) => {
    await page.evaluate((key) => window.mailFixture.hold(key), key);
  };
  const waitForRequest = async (key: string) => {
    await expect
      .poll(() => page.evaluate((key) => window.mailFixture.started(key), key))
      .toBe(true);
  };
  const release = async (key: string) => {
    await page.evaluate(async (key) => {
      window.mailFixture.release(key);
      // Allow the resumed request and its render to finish before checking for stale content.
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
    }, key);
  };
  return { hold, waitForRequest, release };
}

async function recordNavigationChecks(page: Page, nativeProvider = false) {
  const rows = page.locator('[data-slot=mail-list-pane] .divide-y > button');
  const pane = page.locator('[data-slot=mail-conversation-pane]');
  const recordLinks = nativeProvider
    ? pane.locator('[data-slot=mail-message-aside]')
    : pane;
  const location = page.locator('[data-mail-location]');
  const account = page.getByRole('combobox', { name: 'Account' });
  const search = page.getByRole('searchbox', { name: 'Search mail' });
  await account.selectOption('box');
  await search.fill('synthetic search');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await pane.locator('.mail-history-summary').first().click();
  await expect(pane).toContainText('Full text Selected');
  await expect(pane).toContainText('Earlier topic');
  const original = '/mail?work=mail-fixture-workplace#inbox';
  await expect(location).toHaveAttribute('data-mail-location', original);

  for (const [name, target] of [
    ['Synthetic Trading', 'companies/2424a6cd-3fb2-4092-a455-5cc21c4ed203'],
    [
      'Synthetic Correspondent',
      'contacts/f7be31bb-1f54-4420-b6aa-16c0997f80bf',
    ],
  ] as const) {
    const link = recordLinks.getByRole('link', {
      name: new RegExp('^' + name),
    });
    await link.focus();
    await expect(link).toBeFocused();
    await link.press('Enter');
    const drawer = page.getByRole('dialog', { name });
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('data-fixture-record-tab', 'history');
    await expect(location).toHaveAttribute(
      'data-mail-location',
      new RegExp(
        '^/mail\\?work=mail-fixture-workplace&open=' +
          encodeURIComponent(target) +
          '(?:&|#|$)',
      ),
    );
    if (target.startsWith('companies/'))
      await drawer.getByRole('button', { name: 'Close CRM' }).click();
    else await page.keyboard.press('Escape');
    await expect(drawer).not.toBeVisible();
    await expect(link).toBeFocused();
    await expect(location).toHaveAttribute('data-mail-location', original);
    await expect(account).toHaveValue('box');
    await expect(search).toHaveValue('synthetic search');
    await expect(rows.first()).toHaveAttribute('aria-current', 'true');
    await expect(
      pane.getByRole('heading', { name: 'seller@example.test' }),
    ).toBeVisible();
    await expect(pane).toContainText('Full text Selected');
    await expect(pane).toContainText('Earlier topic');
    await expect(pane).not.toContainText(
      /Other sender|Private forward|Secondary inbox/,
    );
  }
  await recordLinks
    .getByRole('link', { name: 'Tasks · Synthetic Trading' })
    .click();
  const company = page.getByRole('dialog', { name: 'Synthetic Trading' });
  await expect(company).toHaveAttribute('data-fixture-record-tab', 'tasks');
  await company.getByRole('button', { name: 'Open follow-up' }).click();
  const task = page.getByRole('dialog', { name: 'Synthetic follow-up' });
  await task.getByRole('button', { name: 'Read company mail' }).click();
  await expect(company).toHaveAttribute('data-fixture-record-tab', 'mail');
  await company.getByRole('button', { name: 'Back to record' }).click();
  await task.getByRole('button', { name: 'Back to company' }).click();
  await expect(company).toHaveAttribute('data-fixture-record-tab', 'tasks');
  await page.keyboard.press('Escape');
  await expect(location).toHaveAttribute('data-mail-location', original);
  for (const name of ['Synthetic Trading', 'Synthetic Correspondent']) {
    await recordLinks
      .getByRole('link', { name: 'Attachments · ' + name })
      .click();
    const sheet = page.getByRole('dialog', { name });
    await expect(sheet).toHaveAttribute(
      'data-fixture-record-tab',
      'attachments',
    );
    await sheet.getByRole('button', { name: 'Close CRM' }).click();
    await expect(location).toHaveAttribute('data-mail-location', original);
  }
  await expect(account).toHaveValue('box');
  await expect(search).toHaveValue('synthetic search');
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(pane).toContainText('Full text Selected');
  console.log(
    'CRM company and contact return preserved the',
    nativeProvider ? 'provider mailbox context' : 'archive mailbox context',
  );
}

async function mobileMailJourney(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  const openFolders = page.getByRole('button', {
    name: 'Mailboxes and folders',
  });
  await openFolders.click();
  const accounts = page.getByRole('combobox', { name: 'Account' });
  await accounts.selectOption('box');
  await openFolders.click();
  await page
    .getByRole('dialog')
    .getByText('Archive', { exact: true })
    .first()
    .click();

  const search = page.getByRole('searchbox', { name: 'Search mail' });
  const list = page.locator('[data-slot=mail-list-pane]');
  const rows = list.locator('.divide-y > button');
  const row = rows.first();
  const pane = page.locator('[data-slot=mail-conversation-pane]');
  await expect(rows).toHaveCount(4);
  await search.fill('synthetic search');
  await expect(rows).toHaveCount(1);
  await expect(list.getByRole('heading', { name: 'Archive' })).toBeVisible();
  await row.click();
  await expect(pane).toContainText('Earlier topic');
  await pane.locator('.mail-history-summary').last().click();
  await expect(pane).toContainText('Full text Earlier topic');

  const manage = page.locator('[data-mail-accounts-trigger]');
  await manage.tap();
  await expect(
    page.getByRole('heading', { name: 'Fixture account management' }),
  ).toBeVisible();
  await expect(pane).not.toBeVisible();
  const backAccounts = page.getByRole('button', { name: 'Back', exact: true });
  await expect(backAccounts).toBeFocused();
  await backAccounts.press('Enter');
  await expect(manage).toBeFocused();
  await expect(pane).toContainText('Full text Earlier topic');
  await expect(search).toHaveValue('synthetic search');
  await expect(list.getByText('Archive', { exact: true })).toBeAttached();

  const taskLink = pane
    .getByRole('link', { name: 'Tasks · Synthetic Trading' })
    .last();
  await taskLink.tap();
  const companyTasks = page.getByRole('dialog', { name: 'Synthetic Trading' });
  await expect(companyTasks).toHaveAttribute(
    'data-fixture-record-tab',
    'tasks',
  );
  await companyTasks.getByRole('button', { name: 'Open follow-up' }).click();
  const followUp = page.getByRole('dialog', { name: 'Synthetic follow-up' });
  await followUp.getByRole('button', { name: 'Back to company' }).click();
  await expect(companyTasks).toHaveAttribute(
    'data-fixture-record-tab',
    'tasks',
  );
  await companyTasks.getByRole('button', { name: 'Close CRM' }).click();
  await expect(taskLink).toBeFocused();
  await expect(pane).toContainText('Full text Earlier topic');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    pane.getByRole('button', { name: /Download terms.txt/i }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('terms.txt');
  expect(
    await page.evaluate(() => window.mailFixture.attachmentCalls()),
  ).toEqual([['box', '2', 'terms']]);

  const shortcut = pane
    .getByRole('link', { name: 'Attachments · Synthetic Trading' })
    .last();
  await shortcut.click();
  const drawer = page.getByRole('dialog', { name: 'Synthetic Trading' });
  await expect(drawer).toHaveAttribute(
    'data-fixture-record-tab',
    'attachments',
  );
  await drawer.getByRole('button', { name: 'Close CRM' }).click();
  await expect(shortcut).toBeFocused();
  await expect(pane).toContainText('Full text Earlier topic');
  await shortcut.click();
  await expect(drawer).toBeVisible();
  await page.evaluate(() =>
    window.mailFixture.setSession({ recordNavigation: false }),
  );
  await expect(drawer).not.toBeVisible();
  await expect(shortcut).toHaveCount(0);
  await expect(pane).toContainText('Full text Earlier topic');
  await pane.getByRole('button', { name: 'Back to message list' }).click();
  await expect(row).toBeVisible();
  await expect(search).toHaveValue('synthetic search');
  await expect(list.getByRole('heading', { name: 'Archive' })).toBeVisible();
  await openFolders.click();
  await expect(accounts).toHaveValue('box');
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  console.log(
    'Mobile account, folder, search, attachment and CRM return passed',
  );
}

async function crmMailOriginChecks() {
  const origin = {
    pathname: '/companies/2424a6cd-3fb2-4092-a455-5cc21c4ed203/mail',
    search: '?scope=mine',
    hash: '#mail',
    accountId: 'box',
    messageId: '2',
  };
  const page = await fixturePage({ crmMailOrigin: origin });
  try {
    const back = page.getByRole('button', { name: 'Back to CRM record' });
    await expect(back).toBeVisible();
    const article = page.getByRole('article');
    await expect(article).toHaveCount(1);
    await expect(article).toContainText('Full text Earlier topic');
    await expect(page.getByText('Full text Other sender')).toHaveCount(0);
    await back.click();
    const location = page.locator('[data-mail-location]');
    await expect(location).toHaveAttribute(
      'data-mail-location',
      origin.pathname + origin.search + origin.hash,
    );
    const returnState = await location.getAttribute('data-mail-location-state');
    expect(JSON.parse(returnState ?? 'null')).toEqual({
      crmMailReturn: {
        accountId: origin.accountId,
        messageId: origin.messageId,
      },
    });
  } finally {
    await page.close();
  }
  const withdrawn = await fixturePage({
    crmMailOrigin: origin,
    holdCrmOriginal: true,
  });
  try {
    await withdrawn.setViewportSize({ width: 320, height: 740 });
    const pending = pendingRequests(withdrawn);
    await pending.waitForRequest('detail:box:2');
    await withdrawn.evaluate(() =>
      window.mailFixture.setSession({ crmOriginalAvailable: false }),
    );
    await pending.release('detail:box:2');
    await expect(withdrawn.getByRole('alert')).toBeVisible();
    await expect(withdrawn.getByRole('article')).toHaveCount(0);
    await expect(
      withdrawn.getByRole('button', { name: 'Back to CRM record' }),
    ).toHaveCount(0);
  } finally {
    await withdrawn.close();
  }
  const changedContact = await fixturePage({
    crmMailOrigin: {
      ...origin,
      pathname: '/contacts/f7be31bb-1f54-4420-b6aa-16c0997f80bf/mail',
    },
    holdCrmOriginal: true,
  });
  try {
    await changedContact.setViewportSize({ width: 320, height: 740 });
    const pending = pendingRequests(changedContact);
    await pending.waitForRequest('detail:box:2');
    await changedContact.evaluate(() =>
      window.mailFixture.setSession({
        crmContactAddress: 'renamed@example.test',
      }),
    );
    await pending.release('detail:box:2');
    await expect(changedContact.getByRole('alert')).toBeVisible();
    await expect(changedContact.getByRole('article')).toHaveCount(0);
    await expect(
      changedContact.getByRole('button', { name: 'Back to CRM record' }),
    ).toBeVisible();
  } finally {
    await changedContact.close();
  }
  console.log('CRM mail origin restored the record and message reference');
}

async function aliasRotationChecks(page: Page) {
  const rows = page.locator('[data-slot=mail-list-pane] .divide-y > button');
  const pane = page.locator('[data-slot=mail-conversation-pane]');
  const openOriginal = () => rows.filter({ hasText: 'Selected' }).click();
  const manage = page.locator('[data-mail-accounts-trigger]');
  const changeAlias = async (
    aliasRotated: boolean,
    aliasLookupFails = false,
  ) => {
    await manage.click();
    await page.evaluate((update) => window.mailFixture.setSession(update), {
      aliasRotated,
      aliasLookupFails,
    });
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(manage).toBeFocused();
  };

  await openOriginal();
  await expect(pane).toContainText('Our reply');
  await expect(pane).not.toContainText(
    /Addressed to someone else|Copied to someone else|Foreign sender in Sent/,
  );
  await changeAlias(true);
  await openOriginal();
  await expect(pane.locator('article')).toHaveCount(1);
  await expect(pane).toContainText('Full text Selected');
  await expect(pane).not.toContainText('Our reply');
  await changeAlias(false, true);
  await openOriginal();
  await expect(pane.locator('article')).toHaveCount(1);
  await changeAlias(false);
  await openOriginal();
  await expect(pane).toContainText('Our reply');
  console.log(
    'Alias scope rotation, provider folder, and identity lookup recovery passed',
  );
}

async function readingChecks(page: Page) {
  const rows = page.locator('[data-slot=mail-list-pane] .divide-y > button');
  const pane = page.locator('[data-slot=mail-conversation-pane]');
  await expect(rows).toHaveCount(4);
  await rows.first().click();
  await expect(pane).toContainText('Earlier topic');
  await expect(pane).toContainText('Our reply');
  await expect(pane).not.toContainText(/Other sender|Private forward/);
  await expect(pane.locator('article')).toHaveCount(3);
  const history = pane.locator('.mail-history-summary');
  await expect(history).toHaveCount(3);
  await expect(history.first()).toContainText('Selected');
  await expect(history.nth(1)).toContainText('Our reply');
  await expect(history.nth(1)).toContainText('Me');
  await expect(pane).not.toContainText('Preview Draft');
  await history.last().click();
  await expect(pane).toContainText('Full text Earlier topic');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    pane.getByRole('button', { name: /Download terms.txt/i }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('terms.txt');
  expect(await readFile(await download.path(), 'utf8')).toBe(
    'synthetic attachment',
  );
  expect(
    await page.evaluate(() => window.mailFixture.attachmentCalls()),
  ).toEqual([['box', '2', 'terms']]);
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await pane.getByRole('button', { name: 'This conversation' }).click();
  await expect(pane.locator('article')).toHaveCount(2);
  await expect(pane).not.toContainText('Earlier topic');
  await pane.getByRole('button', { name: 'All topics' }).click();
  await expect(pane.locator('article')).toHaveCount(3);
  await pane
    .locator('article')
    .last()
    .locator('button[aria-expanded=true]')
    .first()
    .click();
  await expect(history).toHaveCount(3);
  await page.mouse.move(0, 0);
  await page.addStyleTag({ content: '* { transition: none !important }' });
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<table style="position:fixed;left:-600px"><thead data-slot="table-header"><tr><th>Title</th></tr></thead><tbody data-slot="table-body"><tr data-slot="table-row"><td>One</td></tr><tr data-slot="table-row"><td>Two</td></tr><tr data-slot="table-row" data-state="selected"><td>Three</td></tr></tbody></table>',
    );
  });
  for (const density of ['default', 'compact']) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      density,
    );
    const colors = await page.evaluate(() => {
      return [
        '[data-slot=table-header]',
        'tbody tr:nth-child(2)',
        'tbody tr:nth-child(3)',
        '[data-slot=mail-list-pane] [aria-current=true]',
        '[data-slot=mail-list-pane] [data-read=true]',
        '[data-slot=mail-workspace]',
        '[data-slot=mail-navigation-pane] aside',
        '[data-slot=mail-list-pane] > div:first-child',
        '[data-slot=mail-conversation-pane] > section > header',
        '.office-mail-tools',
      ].map(
        (selector) =>
          getComputedStyle(document.querySelector(selector)!).backgroundColor,
      );
    });
    expect(colors[2]).toBe(colors[3]);
    expect(new Set(colors.slice(0, 3)).size).toBe(3);
    expect(new Set(colors.slice(4)).size).toBe(1);
    expect(colors[0]).toBe(colors[5]);
    expect(colors[4]).not.toBe(colors[3]);
    await rows.nth(1).click();
    await page.mouse.move(0, 0);
    await expect(pane).toContainText('Private forward');
    await expect(pane).not.toContainText('Earlier topic');
    const unread = await rows
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(colors).not.toContain(unread);
    await rows.first().click();
    await page.mouse.move(0, 0);
    await expect(pane).toContainText('Earlier topic');
    console.log(density, 'contrast passed');
  }
  if (process.env.MAIL_VIEW)
    await page.screenshot({ path: process.env.MAIL_VIEW });
  await pane.getByText('More messages with this person').click();
  await expect(history).toHaveCount(3);
  await pane.getByText('Retry loading history').click();
  await expect(history).toHaveCount(4);
  await expect(history.last()).toContainText('Older purchase');
  await expect(pane).not.toContainText('Other mailbox');
  const { hold, waitForRequest, release } = pendingRequests(page);
  await rows.nth(1).click();
  await rows.first().click();
  await hold('history:seller@example.test');
  await pane.getByText('More messages with this person').click();
  await waitForRequest('history:seller@example.test');
  await rows.nth(2).click();
  await expect(pane).toContainText('Full text Single');
  await release('history:seller@example.test');
  await expect(pane).not.toContainText(
    /Older purchase|Earlier topic|terms.txt/,
  );
  await rows.first().click();
  await expect(pane).toContainText('Earlier topic');

  const splitWidth = (await pane.boundingBox())!.width;
  await rows.first().dblclick();
  await expect(pane.locator('article')).toHaveCount(1);
  await expect(rows.first()).not.toBeVisible();
  await expect(pane).not.toContainText('Earlier topic');
  expect((await pane.boundingBox())!.width).toBeGreaterThan(splitWidth + 200);
  await page.keyboard.press('Escape');
  await expect(rows.first()).toBeVisible();
  await rows.nth(2).click();
  await expect(pane.locator('article')).toHaveCount(1);
  await expect(pane).toContainText('Full text Single');
  await pane
    .getByRole('button', { name: 'Open message in full width' })
    .click();
  await expect(rows.first()).not.toBeVisible();
  await pane.getByRole('button', { name: 'Back to history' }).click();
  await expect(rows.first()).toBeVisible();
  const y = (await rows.first().boundingBox())!.y;
  await rows.last().click();
  await expect(page.locator('[data-slot=mail-request-error]')).toBeVisible();
  expect((await rows.first().boundingBox())!.y).toBe(y);
  await page.locator('[data-slot=mail-request-error] button').last().click();
  const nav = page.locator('[data-slot=mail-navigation-pane]');

  await hold('detail:box:1');
  await rows.nth(2).click();
  await waitForRequest('detail:box:1');
  await nav.getByText('Drafts', { exact: true }).click();
  await expect(rows.first()).toContainText('Draft');
  await release('detail:box:1');
  await expect(pane).not.toContainText('Full text Single');
  await rows.first().click();
  await expect(pane).toContainText('Full text Draft');
  await expect(pane.getByRole('button', { name: 'All topics' })).toHaveCount(0);

  for (const folder of [
    'Sent',
    'Drafts',
    'Archive',
    'Spam',
    'Trash',
    'Unread',
    'Starred',
  ]) {
    await nav.getByText(folder, { exact: true }).first().click();
    await expect(rows.first()).toBeVisible();
    if (folder === 'Drafts') await expect(rows.first()).toContainText('Draft');
    if (folder === 'Sent')
      await expect(rows.first()).toContainText('Our reply');
    await rows.first().dblclick();
    await expect(pane.locator('article')).toHaveCount(1);
    await expect(rows.first()).not.toBeVisible();
    if (folder === 'Drafts')
      await expect(pane).toContainText('Full text Draft');
    if (folder === 'Sent')
      await expect(pane).toContainText('Full text Our reply');
    await pane.locator('button').first().click();
    await expect(rows.first()).toBeVisible();
    console.log(folder, 'passed');
  }
  const samples = await page.evaluate(() => {
    const root = document.documentElement;
    const settings = [
      'office-settings',
      'r-personal',
      'office-surface',
      'section',
    ].map((name) => {
      const el = document.createElement('div');
      el.className = name;
      if (name === 'section') el.dataset.officeSection = 'test';
      el.style.position = 'fixed';
      el.style.left = '-2000px';
      el.innerHTML = '<input/>';
      document.body.append(el);
      const aligned =
        getComputedStyle(el).getPropertyValue('--paper').trim() ===
          getComputedStyle(root)
            .getPropertyValue('--ai-office-surface-tile')
            .trim() &&
        getComputedStyle(el).getPropertyValue('--active').trim() ===
          getComputedStyle(root)
            .getPropertyValue('--ai-office-surface-selected')
            .trim() &&
        getComputedStyle(el.firstElementChild!).backgroundColor ===
          'rgb(255, 253, 249)';
      el.remove();
      return aligned;
    });
    root.classList.add('dark');
    root.dataset.aiOfficeColor = 'sand';
    root.dataset.aiOfficeColorMode = 'dark';
    const dark = getComputedStyle(root).getPropertyValue('--background').trim();
    root.dataset.aiOfficeColorMode = 'black';
    const black = getComputedStyle(root)
      .getPropertyValue('--background')
      .trim();
    delete root.dataset.aiOfficeColorMode;
    delete root.dataset.aiOfficeColor;
    root.classList.remove('dark');
    return { settings, dark, black };
  });
  expect(samples).toEqual({
    settings: [true, true, true, true],
    dark: '#241c17',
    black: '#101010',
  });
  await nav.getByText('Inbox', { exact: true }).first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  await rows.first().click();
  await expect(history).toHaveCount(3);
  await history.last().click();
  await expect(pane).toContainText('Full text Earlier topic');
  expect(
    await pane.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  console.log('Mobile and palette passed');
  await page.setViewportSize({ width: 1370, height: 840 });

  // A permission recheck conceals the mailbox. A denial removes it from the route.
  await page.evaluate(() =>
    window.mailFixture.setSession({ permission: 'pending' }),
  );
  await expect(pane).not.toBeVisible();
  await page.evaluate(() =>
    window.mailFixture.setSession({ permission: 'allowed' }),
  );
  await expect(rows.first()).toContainText('Selected');
  await rows.first().click();
  await expect(pane).toContainText('Earlier topic');
  await page.evaluate(() =>
    window.mailFixture.setSession({
      permission: 'denied',
      secondAccountVisible: true,
    }),
  );
  await expect(
    page.getByRole('heading', { name: 'Access denied' }),
  ).toBeVisible();
  await expect(pane).toHaveCount(0);
  await page.evaluate(() =>
    window.mailFixture.setSession({ permission: 'allowed' }),
  );
  await expect(rows.first()).toContainText('Selected');
  await expect(pane).not.toContainText('Full text Earlier topic');

  const accountSelect = nav.getByRole('combobox', { name: 'Account' });
  await accountSelect.selectOption('box');
  await expect(rows.first()).toContainText('Selected');
  await hold('thread:box:mixed');
  await rows.first().click();
  await waitForRequest('thread:box:mixed');
  await accountSelect.selectOption('secondary');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Secondary inbox');
  await release('thread:box:mixed');
  await expect(pane).not.toContainText(
    /Full text Selected|Full text Our reply/,
  );
  await rows.first().click();
  await expect(pane).toContainText('Full text Secondary inbox');
  await expect(pane).not.toContainText('Earlier topic');

  // Change the identity while permission stays granted and the new mailbox is still loading.
  await hold('accounts:different-user');
  await page.evaluate(() =>
    window.mailFixture.setSession({ user: 'different-user' }),
  );
  await expect(page.getByText('Full text Secondary inbox')).toHaveCount(0);
  await waitForRequest('accounts:different-user');
  await expect(rows).toHaveCount(0);
  await release('accounts:different-user');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Second session inbox');
  await rows.first().click();
  await expect(pane).toContainText('Full text Second session inbox');
  await page.evaluate(() => window.mailFixture.setSession({ user: undefined }));
  await expect(rows).toHaveCount(0);
  await expect(pane).toHaveCount(0);
}

async function historyChecks(page: Page) {
  const { hold, waitForRequest, release } = pendingRequests(page);
  const rows = page.locator('[data-slot=mail-list-pane] .divide-y > button');
  const pane = page.locator('[data-slot=mail-conversation-pane]');
  const search = page.getByRole('searchbox', { name: 'Search mail' });
  await page.evaluate(() =>
    window.mailFixture.setSession({ historyProbe: true }),
  );
  await search.fill('synthetic search');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(pane).toContainText('Earlier topic');
  await expect(pane).not.toContainText(/Other sender|Private forward/);

  await hold('history:seller@example.test');
  await pane.getByText('More messages with this person').click();
  await waitForRequest('history:seller@example.test');
  await hold('search:page-two');
  await page.getByRole('button', { name: 'Next page' }).click();
  await waitForRequest('search:page-two');

  // Keep the first session's two reads pending during an independent login
  // with the same user and mailbox.
  const secondSession = await fixturePage();
  await secondSession.evaluate(() =>
    window.mailFixture.setSession({ renewed: true }),
  );
  const secondRow = secondSession
    .locator('[data-slot=mail-list-pane] .divide-y > button')
    .first();
  const secondPane = secondSession.locator(
    '[data-slot=mail-conversation-pane]',
  );
  await expect(secondRow).toContainText('Renewed session');
  await secondRow.click();
  await expect(secondPane).toContainText('Renewed session body');

  await page.evaluate(() =>
    window.mailFixture.setSession({ permission: 'denied' }),
  );
  await expect(
    page.getByRole('heading', { name: 'Access denied' }),
  ).toBeVisible();
  await expect(pane).toHaveCount(0);
  // Same user, same mailbox, fresh session. Release the old responses only
  // after the new reading surface is mounted.
  await page.evaluate(() =>
    window.mailFixture.setSession({ permission: 'allowed', renewed: true }),
  );
  await expect(rows.first()).toContainText('Renewed session');
  await rows.first().click();
  await expect(pane).toContainText('Renewed session body');
  await release('history:seller@example.test');
  await release('search:page-two');
  await expect(rows).toHaveCount(1);
  await expect(pane).not.toContainText(/Selected|Older purchase|Earlier topic/);
  await expect(pane.locator('article')).toHaveCount(1);
  await rows.first().dblclick();
  await expect(rows.first()).not.toBeVisible();
  await expect(pane.locator('article')).toHaveCount(1);
  await expect(pane).toContainText('Renewed session body');
  await expect(secondPane).toContainText('Renewed session body');
  await expect(secondPane).not.toContainText(
    /Selected|Older purchase|Earlier topic/,
  );
  await secondSession.close();
  console.log('R17 search and history scope passed');
}

async function replyChecks(page: Page) {
  const rows = page.locator('[data-slot=mail-list-pane] .divide-y > button');
  const pane = page.locator('[data-slot=mail-conversation-pane]');
  const { hold, waitForRequest, release } = pendingRequests(page);
  await page.evaluate(() =>
    window.mailFixture.setSession({ user: 'reply-owner' }),
  );
  await expect(rows.first()).toContainText('Reply attachment fixture');
  await rows.first().click();
  await expect(pane.locator('article')).toHaveCount(1);
  await pane.getByRole('button', { name: 'Forward', exact: true }).click();
  expect(
    await page.evaluate(() => window.mailFixture.lastComposerRequest()),
  ).toMatchObject({
    accountId: 'reply-account',
    value: {
      mode: 'forward',
      relatedMessageId: '6',
      forwardQuote: {
        accountId: 'reply-account',
        id: '6',
        attachments: expect.arrayContaining([
          expect.objectContaining({ id: 'reply-document' }),
        ]),
      },
    },
    attachments: [],
  });
  await page.getByRole('button', { name: 'Close fixture composer' }).click();
  await hold('attachment:reply-inline');
  await pane.getByRole('button', { name: 'Reply', exact: true }).click();
  await waitForRequest('attachment:reply-inline');
  await page.evaluate(() =>
    window.mailFixture.setSession({ user: 'different-user' }),
  );
  await expect(rows.first()).toContainText('Second session inbox');
  await release('attachment:reply-inline');
  expect(await page.evaluate(() => window.mailFixture.uploadCalls())).toEqual(
    [],
  );
  await expect(
    page.getByRole('button', { name: 'Close fixture composer' }),
  ).toHaveCount(0);
  console.log('Forward source and interrupted reply attachment passed');
}
