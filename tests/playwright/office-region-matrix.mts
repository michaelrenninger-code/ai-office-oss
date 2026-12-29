import {
  proof,
  desktopBrowser,
  desktopNavigation,
  desktopCapture,
} from './office-visual-proof.js';
import { chromium, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  editorSession,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
const extended = process.env.OFFICE_REGION_EXTENDED === '1';
const directory = 'node_modules/.tmp/office-desktop/regions';
await mkdir(directory, { recursive: true });
const app = await startEditorTestApp();
try {
  const admin = await editorSession(app);
  const shell = await buildOffice(app, 'de-DE', true);
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  const entries = [
    'login',
    'forgot-password',
    'reset-password',
    'invite/synthetic-expired',
    'demo-sign-in',
  ];
  const pages = [
    '',
    'settings',
    'arbeitsprofile',
    'ablaeufe',
    'me/preferences',
    'me/mail',
    'me/api-keys/create',
    'settings/api-keys/members',
    'settings/api-keys/rules',
    'settings/authentication/passkey',
    'settings/authentication/sso',
    'settings/authentication/two-factor',
    'settings/capabilities',
    'settings/default-access/create',
    'settings/default-access?create=1',
    'settings/foundation',
    'settings/mail',
    'settings/skills/new',
    'settings/usage',
    'whatsapp/connection/numbers/new',
    'settings?view=control',
    ...Array.from({ length: 9 }, (_, i) => 'settings?area=' + i),
    ...Array.from(
      { length: 8 },
      (_, i) => 'settings?area=' + (i + 1) + '&topic=1',
    ),
    'me/security',
    'me/agent',
    'me/notifications',
    'me/api-keys',
    'settings/general',
    'settings/users',
    'settings/users/create',
    'settings/roles',
    'settings/roles/create',
    'settings/approval-flow',
    'settings/authentication',
    'settings/database-explorer',
    'settings/file-storage',
    'settings/skills',
    'settings/models',
    'settings/plugins',
    'settings/notifications',
    'settings/automation/schedules',
    'settings/api-keys',
    'settings/api-keys/create',
    'settings/default-access',
    'settings/restriction-rules',
    'settings/sharing-rules',
    'settings/permission-check',
    'crm/companies',
    'crm/decisions',
    'guidance',
    'agent-chat',
    'agents',
    'whatsapp',
    'whatsapp/connection',
    'inbox',
    'noch-zuordnen',
    'companies',
    'contacts',
    'leads',
    'opportunities',
    'tasks',
    'reports',
    'approvals',
    'kaltakquise',
    'mail',
    'mail/accounts',
    'device',
  ];
  const errors: string[] = [];
  const results: object[] = [];
  try {
    for (const lang of process.env.OFFICE_REGION_LANGS?.split(',') ?? [
      'de-DE',
      'en-US',
      'zh-CN',
    ]) {
      const surface = {
        ...shell,
        html: shell.html.replace(
          '"defaultLocale":"de-DE"',
          '"defaultLocale":"' + lang + '"',
        ),
      };
      const paths = process.env.OFFICE_REGION_PATHS?.split(',') ?? [
        ...entries,
        ...pages,
      ];
      for (let offset = 0; offset < paths.length; offset += 6) {
        const page = await browser.newPage({
          locale: lang,
          viewport: { width: 1440, height: 900 },
          reducedMotion: 'reduce',
          ...desktopBrowser,
        });
        const { unexpected } = await mountOffice(page, app, surface, admin);
        // Render the task list as already paused in this isolated installation.
        // Opening the agents page otherwise tries to reconcile enabled tasks.
        await page.route(
          origin + surface.base + 'api/scheduler/schedules?*',
          async (route) => {
            const request = route.request();
            if (request.method() !== 'GET') return route.fallback();
            const response = await app.fetch(
              new Request(request.url(), { headers: { cookie: admin.cookie } }),
            );
            const list = (await response.json()) as {
              data: { key: string; enabled: boolean }[];
            };
            for (const row of list.data)
              if (row.key.startsWith('crm.')) row.enabled = false;
            return route.fulfill({ status: response.status, json: list });
          },
        );
        for (const path of paths.slice(offset, offset + 6)) {
          const id = lang + '-' + (path || 'start').replace(/[/?=&]/g, '-');
          let current = page;
          const guest = entries.includes(path);
          if (guest)
            current = await browser.newPage({
              locale: lang,
              viewport: { width: 1440, height: 900 },
              reducedMotion: 'reduce',
              ...desktopBrowser,
            });
          const events = guest
            ? (await mountOffice(current, app, surface)).unexpected
            : unexpected;
          if (path === 'invite/synthetic-expired') {
            await current.route(
              origin + surface.base + 'api/users/invitations/lookup',
              async (route) => {
                const request = route.request();
                if (
                  request.method() !== 'POST' ||
                  request.postDataJSON().token !== 'synthetic-expired'
                )
                  return route.fallback();
                const response = await app.fetch(
                  new Request(request.url(), {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin },
                    body: request.postData(),
                  }),
                );
                return route.fulfill({
                  status: response.status,
                  json: await response.json(),
                });
              },
            );
          }
          try {
            await current.setViewportSize({ width: 1440, height: 900 });
            await desktopNavigation(current, origin + surface.base, path);
            await current.waitForLoadState('networkidle', { timeout: 20000 });
            if (path === 'settings/default-access?create=1')
              await expect(
                current.locator('[data-slot=data-rule-editor]'),
              ).toBeVisible();
            const redirects: Record<string, string> = {
              'crm/companies': 'companies',
              'crm/decisions': 'inbox',
              guidance: 'agents/guidance',
            };
            if (redirects[path])
              expect(new URL(current.url()).pathname).toBe(
                surface.base + redirects[path],
              );
            for (const width of extended
              ? [1440, 1024, 390, 375, 320]
              : [1440, 390, 320]) {
              await current.setViewportSize({
                width,
                height: width === 1440 ? 900 : 820,
              });
              await current.evaluate(async () => {
                await document.fonts.ready;
                await new Promise<void>((r) =>
                  requestAnimationFrame(() => requestAnimationFrame(() => r())),
                );
              });
              if (path === 'me/api-keys/create') {
                const choice = current
                  .locator('button[role=radio][aria-checked=true]')
                  .first();
                await expect(choice).toBeVisible();
                const neutral = await choice.evaluate((el) => {
                  const dot = el.querySelector('span[aria-hidden]');
                  return (
                    !!dot &&
                    getComputedStyle(el).borderTopColor !==
                      getComputedStyle(dot).borderTopColor
                  );
                });
                expect(neutral).toBe(true);
              }
              const check = await current.evaluate(() => {
                const root = document.documentElement;
                const frames = [
                  ...document.querySelectorAll<HTMLElement>(
                    '[role=dialog],[role=alertdialog],[data-office-region=heading],[data-slot=route-overlay-body]',
                  ),
                ].filter((e) => e.getClientRects().length);
                const clips = frames
                  .filter((e) => e.scrollWidth - e.clientWidth > 1)
                  .map(
                    (e) =>
                      e.dataset.slot ?? e.getAttribute('role') ?? e.tagName,
                  );
                const overlap = frames.some((e) => {
                  const h = e
                    .querySelector(':scope > [data-slot=route-overlay-header]')
                    ?.getBoundingClientRect();
                  const b = e
                    .querySelector(':scope > [data-slot=route-overlay-body]')
                    ?.getBoundingClientRect();
                  const f = e
                    .querySelector(':scope > [data-slot=route-overlay-footer]')
                    ?.getBoundingClientRect();
                  return !!(
                    b &&
                    ((h && h.bottom > b.top + 1) || (f && b.bottom > f.top + 1))
                  );
                });
                const widgets = Array.from(
                  document.querySelectorAll<HTMLElement>(
                    '.r-trail a,.r-related a,#orient9 .top9 > b,#orient9 .top9 > button,#orient9 .seg9 nav button,[data-slot=dialog-close],[data-slot=sheet-close]',
                  ),
                ).filter((e) => e.getClientRects().length);
                const collisions = widgets.some((widget) => {
                  const peer = widget.matches(
                    '[data-slot=dialog-close],[data-slot=sheet-close]',
                  )
                    ? widget.parentElement?.querySelector(
                        '[data-slot=dialog-title],[data-slot=sheet-title]',
                      )
                    : widget.nextElementSibling;
                  if (!peer || !peer.getClientRects().length) return false;
                  const a = widget.getBoundingClientRect(),
                    b = peer.getBoundingClientRect();
                  return (
                    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
                  );
                });
                // Reset styles must not let a switch absorb a neighbouring click.
                for (const control of document.querySelectorAll<HTMLElement>(
                  '.office-surface [data-slot=switch],.office-surface [data-slot=checkbox],.office-surface [data-slot=radio-group-item]',
                )) {
                  if (
                    control.getClientRects().length &&
                    getComputedStyle(control).position === 'static' &&
                    getComputedStyle(control, '::after').position === 'absolute'
                  )
                    clips.push('unbounded touch target');
                }
                const active = document.querySelector(
                  '.r-related a[aria-current]',
                );
                if (
                  active &&
                  active.parentElement &&
                  active.getClientRects().length
                ) {
                  const link = active.getBoundingClientRect();
                  const nav = active.parentElement.getBoundingClientRect();
                  if (link.left < nav.left - 1 || link.right > nav.right + 1)
                    clips.push('active navigation');
                }
                const marker = getComputedStyle(root)
                  .getPropertyValue('--office-region-gap')
                  .trim();
                return {
                  path: location.pathname,
                  visible: document.body.innerText.trim().length > 0,
                  overflow: root.scrollWidth - innerWidth,
                  clips,
                  overlap: overlap || collisions,
                  marker,
                  frames: frames.length,
                };
              });
              results.push({ id, surface: 'desktop', width, ...check });
              if (
                !check.visible ||
                check.overflow > 1 ||
                check.clips.length ||
                check.overlap ||
                !check.marker
              )
                errors.push(JSON.stringify({ id, width, ...check }));
              if (lang === 'de-DE' && (await desktopCapture(current)))
                await current.screenshot({
                  path: directory + '/' + id + '-' + width + '.png',
                });
              const help = current.locator(
                '[data-office-context-help]:visible',
              );
              if (
                lang === 'de-DE' &&
                (await help.count()) &&
                !(await current
                  .locator(
                    '[aria-modal=true]:visible,[role=dialog]:visible,[role=alertdialog]:visible',
                  )
                  .count())
              ) {
                await help.click();
                const panel = current
                  .locator('[data-slot=popover-content]:visible')
                  .last();
                await expect(panel).toBeVisible({ timeout: 2000 });
                const bounds = await panel.boundingBox();
                if (
                  !bounds ||
                  bounds.x < -1 ||
                  bounds.x + bounds.width > width + 1
                )
                  errors.push(id + ' help ' + width);
                await proof(
                  current,
                  path.startsWith('me/') ? 'ACCOUNT' : 'ADMIN',
                  'Hilfe-' + path,
                );
                await current.keyboard.press('Escape');
                await expect(panel).toBeHidden();
              }
            }
            console.log('VIEW', id, errors.length);
          } catch (e) {
            errors.push(id + ' ' + String(e).slice(0, 200));
          } finally {
            if (guest) await current.close();
          }
          for (const event of events.splice(0)) {
            const detail = id + ' ' + event.slice(0, 150);
            console.error(detail);
            errors.push(detail);
          }
        }
        await page.close();
      }
    }
  } finally {
    await browser.close();
    await writeFile(
      directory +
        (process.env.OFFICE_REGION_PATHS ? '/sample.json' : '/matrix.json'),
      JSON.stringify({ results, errors }, null, 2),
    );
  }
  console.log('MEASUREMENTS', results.length);
  expect(errors).toEqual([]);
} finally {
  await app.close();
}
