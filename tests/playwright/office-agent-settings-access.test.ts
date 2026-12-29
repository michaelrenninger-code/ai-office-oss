import {
  chooseTransferValue,
  chooseTransferOption,
  openTransferSelect,
} from './transfer-select.js';
import {
  inspectRenderedSurface,
  observeTransition,
} from './office-layout-probe.js';
import { inspectTextContrast } from './office-text-contrast.js';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  data,
  editorSession,
  mutate,
  origin,
  startEditorTestApp,
} from './office-editor-lifecycle-api.js';

import { buildOffice, mountOffice } from './office-shell-transport.js';
const targets = [
  {
    path: '/settings/models',
    api: '/agents/services',
    title: 'Model services',
  },
  { path: '/settings/skills', api: '/agents/skills', title: 'Skills' },
  { path: '/me/agent', api: '/agents/chatPreferences', title: 'Agent' },
] as const;

test('E02-17/18/20 Office links reach native settings with their own permissions', async ({
  browser,
}) => {
  const app = await startEditorTestApp();
  try {
    const admin = await editorSession(app);
    const credentials = {
      email: 'office-agent-settings-reader@example.test',
      password: 'synthetic-office-settings-password',
    };
    const created = await mutate(admin, '/users', {
      ...credentials,
      name: 'Synthetische Leserin',
      roleScopes: { app: [] },
    });
    expect(created.status, await created.text()).toBe(201);
    const reader = await editorSession(app, credentials);
    await data(await mutate(admin, targets[2].api, { effort: 'low' }, 'PATCH'));
    await data(
      await mutate(reader, targets[2].api, { effort: 'high' }, 'PATCH'),
    );
    const surface = await buildOffice(app);

    async function openOffice(page: Page) {
      await page.goto(origin + surface.base + 'settings');
      await page.locator('[data-r9-control="tile"][data-area="1"]').click();
      await page.getByRole('button', { name: 'AI & models verwalten' }).click();
      return page.getByRole('dialog');
    }

    async function openNative(
      page: Page,
      dialog: ReturnType<Page['getByRole']>,
      target: (typeof targets)[number],
      reads: Map<string, number>,
    ) {
      await dialog
        .locator('a[href="' + surface.base + target.path.slice(1) + '"]')
        .click();
      await expect(page).toHaveURL(
        origin + surface.base + target.path.slice(1),
      );
      await expect
        .poll(() => reads.get(surface.base + 'api' + target.api))
        .toBe(200);
      await expect(
        page.getByRole('heading', { name: target.title, exact: true }),
      ).toBeVisible();
    }

    const adminContext = await browser.newContext();
    const readerContext = await browser.newContext();
    try {
      const allowed = await adminContext.newPage();
      const limited = await readerContext.newPage();
      const allowedRequests = await mountOffice(allowed, app, surface, admin);
      const limitedRequests = await mountOffice(limited, app, surface, reader);
      for (const target of targets) {
        const office = await openOffice(allowed);
        await openNative(allowed, office, target, allowedRequests.reads);
      }
      await expect(
        allowed
          .getByTestId('profile-effort-select')
          .locator('[data-slot="select-value"]'),
      ).toHaveText('Low');

      const limitedOffice = await openOffice(limited);
      for (const target of targets.slice(0, 2)) {
        await expect(
          limitedOffice.locator(
            'a[href="' + surface.base + target.path.slice(1) + '"]',
          ),
        ).toHaveCount(0);
        expect((await reader.fetch(target.api)).status).toBe(403);
      }
      await openNative(
        limited,
        limitedOffice,
        targets[2],
        limitedRequests.reads,
      );
      await expect(
        limited
          .getByTestId('profile-effort-select')
          .locator('[data-slot="select-value"]'),
      ).toHaveText('High');
      for (const target of targets.slice(0, 2)) {
        await limited.goto(origin + surface.base + target.path.slice(1));
        await expect(
          limited.getByRole('heading', {
            name: /Zugriff verweigert|Zugriff nicht erlaubt|Access denied/i,
          }),
        ).toBeVisible();
        await expect(
          limited.getByRole('heading', { name: target.title, exact: true }),
        ).toHaveCount(0);
      }

      const anonymousPreference = await app.fetch(
        new Request(origin + surface.base + 'api' + targets[2].api),
      );
      expect(anonymousPreference.status).toBe(401);
      expect([
        ...allowedRequests.unexpected,
        ...limitedRequests.unexpected,
      ]).toEqual([]);
    } finally {
      await Promise.all([adminContext.close(), readerContext.close()]);
    }
  } finally {
    await app.close();
  }
});

test('B7-U opens the guided workspace in the application shell', async ({
  page,
}, info) => {
  const app = await startEditorTestApp();
  try {
    const { randomUUID } = await import('node:crypto');
    const { databaseManagerToken } = await import('@nocobase/db');
    const session = await editorSession(app);
    const surface = await buildOffice(app, 'de-DE');
    const { unexpected } = await mountOffice(page, app, surface, session);
    const scope = randomUUID().replaceAll('-', '').repeat(2);
    await app.application.container
      .resolve(databaseManagerToken)
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'nord' + scope.slice(0, 6),
        label: 'Handelsvertretung',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();
    const { id: profileId } = await data<{ id: string }>(
      await mutate(session, '/workspace/profileDesk', {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Vertrieb Nord',
          icon: 'sales',
          color: 'copper',
          labels: [],
          companies: [],
          contacts: [],
          accounts: [],
          domains: [],
          excluded: [],
          draft: false,
        },
      }),
    );

    const { userPreferencesServiceToken } =
      await import('@nocobase/app-plugin-users/server');
    await app.application.container
      .resolve(userPreferencesServiceToken)
      .set(session.user.id, 'office.r14.' + profileId + '.5.0', {
        'Rolle der Testperson': 'Team',
        'Aktionen je Profil': 'Tabelle lesen, Mailtext, Anhänge, Freigeben',
      });
    const inactive = await data<{ id: string }>(
      await mutate(session, '/workspace/profileDesk', {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Archiv Ost',
          icon: 'neutral',
          color: 'copper',
          labels: [],
          companies: [],
          contacts: [],
          accounts: [],
          domains: [],
          excluded: [],
          draft: true,
        },
      }),
    );
    const directory = await data<{ profileId: string; inactive?: boolean }[]>(
      await session.fetch('/systemSettings/officeDirectory'),
    );
    expect(
      directory.find((row) => row.profileId === inactive.id)?.inactive,
    ).toBe(true);
    const writes: string[] = [];
    const monitor = (request: import('@playwright/test').Request) => {
      if (request.method() === 'GET') return;
      const path = new URL(request.url()).pathname;
      if (
        path.endsWith('/workspace/profileDesk') &&
        request.postDataJSON()?.action === 'catalog'
      )
        return;
      if (path.endsWith('/i18n/locale')) return;
      writes.push(path);
    };
    page.on('request', monitor);
    page.on('pageerror', (error) =>
      console.error('Application boot', error.message),
    );
    await page.goto(origin + surface.base + 'settings');
    await page
      .getByRole('link', { name: 'Wirksame Einstellungen' })
      .click({ timeout: 30000 });
    const profileSelect = page.getByRole('combobox', {
      name: 'Arbeitsprofil',
      exact: true,
    });
    await expect(profileSelect).toBeVisible();
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await chooseTransferValue(profileSelect, '');
      await observeTransition(
        page,
        info,
        'control-' + width,
        [
          '[data-slot=app-content] h1',
          '[data-slot=app-content] select',
          '[data-slot=app-content] input[type=search]',
        ],
        async () => {
          await chooseTransferValue(profileSelect, profileId);
          await expect(
            page.getByRole('heading', { name: /Vertrieb Nord/ }),
          ).toBeVisible();
        },
      );
      await inspectRenderedSurface(page, info, 'control-roles-' + width);
      await page.screenshot({
        path: info.outputPath('control-' + width + '.png'),
      });
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    page.off('request', monitor);
    expect(writes).toEqual([]);
    await page.goto(origin + surface.base + 'ablaeufe?profile=' + inactive.id);
    await expect(
      page.getByRole('button', { name: /Archiv Ost/ }),
    ).toBeDisabled();
    await expect(page.locator('.launch')).toHaveCount(0);
    await inspectRenderedSurface(page, info, 'choice-roles');
    await page.screenshot({ path: info.outputPath('choice.png') });
    await page.goto(origin + surface.base + 'arbeitsprofile');
    const link = page.locator('a[href$="/ablaeufe"]').first();
    await expect(link).toBeVisible();
    const presets = page.getByRole('region', { name: 'Profilvorlagen' });
    await expect(presets.getByRole('button')).toHaveCount(6);
    await inspectRenderedSurface(page, info, 'profile-roles');
    await page.screenshot({ path: info.outputPath('profile.png') });
    await presets.scrollIntoViewIfNeeded();
    await inspectRenderedSurface(page, info, 'presets-roles');
    await page.screenshot({ path: info.outputPath('presets.png') });
    await link.focus();
    await page.keyboard.press('Enter');
    const choice = page.getByRole('button', { name: /Vertrieb Nord/ });
    await choice.click();
    await expect(page).toHaveURL(
      origin + surface.base + 'ablaeufe?profile=' + profileId,
    );
    const cards = page.locator('.launch');
    await expect(cards).toHaveCount(3);
    await inspectRenderedSurface(page, info, 'start-roles');
    await page.screenshot({ path: info.outputPath('start.png') });
    expect(
      await cards.last().evaluate((el) => el.getBoundingClientRect().right),
    ).toBeLessThanOrEqual(1280);
    for (const [i, width] of [1280, 390, 320].entries()) {
      await page.setViewportSize({ width, height: 844 });
      if (i === 1) {
        await page.setViewportSize({ width: 1280, height: 630 });
        const overview = cards.nth(i).locator('[data-control-id=existing]');
        await expect(overview).toContainText('14 Vorlagen');
        await overview.click();
        const open = page
          .locator('.saved-workspace article')
          .filter({ hasText: 'Zielkunden nach Beleglage priorisieren' })
          .getByRole('button', { name: 'Mit Agent gestalten' });
        await open.click();
        const back = page.locator('.cap7 [data-f7=back]');
        await expect(page.locator('#guide-search')).toBeInViewport({
          ratio: 1,
        });
        await expect(
          page.locator('.conversation-replies button').first(),
        ).toBeInViewport({ ratio: 1 });
        await inspectRenderedSurface(page, info, 'compact-roles');
        await page.screenshot({ path: info.outputPath('compact.png') });
        await back.click();
        await expect(open).toBeVisible();
        await open.click();
        await page
          .locator('#guide-search')
          .fill('Prüfe die Quelle. → Vergleiche die Belegnummer.');
        await back.click();
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Abbrechen' })
          .click();
        await expect(page.locator('#guide-search')).toHaveValue(/Belegnummer/);
        await page.locator('#guide-search').press('Enter');
        await expect(page.getByLabel('Eigenen Ablauf beschreiben')).toHaveValue(
          /Vergleiche die Belegnummer/,
        );
        await page
          .getByRole('button', { name: 'Ablauf zusammenstellen' })
          .click();
        await expect(page.locator('.plan-tracker')).toBeVisible();
        await back.click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
        await inspectRenderedSurface(page, info, 'leave-roles');
        await page.screenshot({ path: info.outputPath('leave.png') });
        await page.keyboard.press('Escape');
        await expect(page.locator('.plan-tracker')).toBeVisible();
        await back.click();
        await page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Verwerfen' })
          .click();
        await expect(open).toBeVisible();
        await page.getByRole('button', { name: 'Zurück zur Auswahl' }).click();
        await page.setViewportSize({ width, height: 844 });
      }
      await cards
        .nth(i)
        .getByRole('button', { name: /Übersicht.*eigene.*Vorlagen/ })
        .click();
      const saved = page.locator('.saved-workspace');
      await expect(
        saved.getByRole('heading', {
          name: ['Automatisierungen', 'Workflows mit Agenten', 'Fachchats'][i],
          level: 1,
        }),
      ).toBeVisible();
      await expect(cards).toHaveCount(0);
      if (!i) {
        const nav = saved.getByRole('navigation', { name: 'Aufgabenart' });
        const topic = nav.getByRole('button', { name: /Kunden & Vertrieb/ });
        await topic.focus();
        await page.keyboard.press('Enter');
        await expect(saved.locator('article')).toHaveCount(2);
        await nav.getByRole('button', { name: /Alle Aufgaben/ }).click();
        const design = saved.locator('article [data-design]').first();
        await design.hover({ position: { x: 12, y: 14 } });
        await expect
          .poll(() =>
            design.evaluate((e) => getComputedStyle(e).backgroundImage),
          )
          .toContain('radial-gradient');
        const x = await design.evaluate((e) =>
          e.style.getPropertyValue('--mx'),
        );
        await design.hover({ position: { x: 65, y: 16 } });
        expect(
          await design.evaluate((e) => e.style.getPropertyValue('--mx')),
        ).not.toBe(x);
      }
      await page.screenshot({
        path: info.outputPath('tasks-' + width + '.png'),
      });
      await chooseTransferValue(
        saved.getByRole('combobox', { name: 'Anwendungsbereich' }),
        'Demopoly',
      );
      const entry = !i
        ? saved.locator('article').filter({ hasText: 'Bestellbelege zuordnen' })
        : saved.locator('article').first();
      await entry.getByRole('button', { name: 'Auftrag ansehen' }).click();
      await expect(entry).toContainText('Benötigte Quelle');
      expect(
        await saved.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath('library-' + width + '.png'),
      });
      if (!i) {
        await entry
          .getByRole('button', { name: 'Mit Agent gestalten' })
          .click();
        const panel = page.locator('.guide-conversation');
        await panel
          .getByRole('button', { name: /Vorlage mit Agent gestalten/ })
          .click();
        await expect(
          panel.getByLabel('Eigenen Ablauf beschreiben'),
        ).toHaveValue(/Bestellnummer/);
        await page.screenshot({ path: info.outputPath('template.png') });
        await panel
          .getByRole('button', { name: 'Ablauf zusammenstellen' })
          .click();
        await panel.getByRole('button', { name: 'Vorschlag prüfen' }).click();
        await panel
          .getByRole('button', { name: 'In den Entwurf übernehmen' })
          .click();
        await panel
          .getByRole('button', { name: 'Entwurf hier prüfen' })
          .click();
        await panel
          .getByRole('button', { name: 'Geprüften Entwurf speichern' })
          .click();
        await expect(
          saved.getByRole('heading', {
            name: 'Bestellbelege zuordnen',
            exact: true,
          }),
        ).toBeVisible();
        const toggle = saved.getByRole('switch', { name: /Bestellbelege/ });
        await expect(toggle).not.toBeChecked();
        await page.screenshot({ path: info.outputPath('saved.png') });
        await saved
          .getByRole('button', { name: 'Bestellbelege zuordnen', exact: true })
          .click();
        await saved
          .getByRole('button', { name: 'Testen', exact: true })
          .click();
        const trial = saved.locator('.trial-detail-body');
        await expect(trial).toBeVisible();
        await trial.locator('.trial-section').first().scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath('trial.png') });
        await saved
          .getByRole('button', { name: 'Testen', exact: true })
          .click();
        await saved
          .getByRole('button', { name: 'Bestellbelege zuordnen', exact: true })
          .click();
        await toggle.click();
        const activation = saved.locator('.state-review');
        await expect(
          activation.getByText('Testbetrieb vorbereiten'),
        ).toBeVisible();
        await expect(
          activation.getByText(/Nur manuell gestartete Tests/),
        ).toBeVisible();
        await expect(activation.locator('[data-confirm-state]')).toBeDisabled();
        await activation.getByRole('button', { name: 'Abbrechen' }).click();
        await expect(activation).toHaveCount(0);
        await saved
          .getByRole('button', { name: 'Bestellbelege zuordnen', exact: true })
          .click();
        await expect(saved.locator('.saved-path li')).toHaveCount(3);
        const brief = saved.getByRole('button', {
          name: 'Gesamten Auftrag lesen',
        });
        await brief.click();
        await expect(saved.locator('.saved-brief p')).toContainText(
          'Bestellnummer',
        );
        await brief.click();
        await toggle.click();
        for (const size of [320, 1280]) {
          await page.setViewportSize({ width: size, height: 844 });
          await activation.scrollIntoViewIfNeeded();
          await expect(activation).toBeVisible();
          expect(
            await activation.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await page.screenshot({
            path: info.outputPath('prepare-' + size + '.png'),
          });
        }
        await expect(toggle).not.toBeChecked();
        await saved.locator('[data-review-revision]').click();
        const confirm = saved.locator('[data-confirm-state]');
        await expect(confirm).toBeEnabled();
        await expect(activation.getByText('Prüfung bestanden')).toBeVisible();
        await page.screenshot({ path: info.outputPath('confirmed.png') });
        await confirm.click();
        await expect(toggle).toBeChecked();
        await saved
          .getByRole('button', { name: /Im Test aktiv.*1/, exact: true })
          .click();
        await expect(saved.getByText('Im Test aktiv · V1')).toBeVisible();
        await expect(
          saved.getByRole('button', { name: /Im Test aktiv.*1/ }),
        ).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({
          path: info.outputPath('active.png'),
          animations: 'disabled',
        });
        await toggle.click();
        await expect(
          activation.getByText('Testbetrieb pausieren?'),
        ).toBeVisible();
        await page.screenshot({ path: info.outputPath('pause.png') });
        await confirm.click();
        await expect(toggle).toHaveCount(0);
        await saved.getByRole('button', { name: /^Alle\s*\d/ }).click();
        await expect(toggle).not.toBeChecked();
      }
      await saved.getByRole('button', { name: 'Zurück zur Auswahl' }).click();
    }
    for (const [i, width] of [1280, 390, 320].entries()) {
      await page.setViewportSize({ width, height: 844 });
      const create = cards
        .nth(i)
        .getByRole('button', { name: 'Mit Agent gestalten' });
      await create.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.guide-name input')).toBeVisible();
      await expect(page.locator('.guide-thread')).toContainText(
        'Vertrieb Nord',
      );
      await page.screenshot({
        path: info.outputPath('dialog-' + width + '.png'),
      });
      expect(
        await page
          .locator('.guide-thread')
          .evaluate((el) => el.getBoundingClientRect().top),
      ).toBeLessThan(260);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.locator('.cap7 [data-f7=back]').click();
      await expect(cards).toHaveCount(3);
    }
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(origin + surface.base + 'arbeitsprofile');
    const button = (name: RegExp) => page.getByRole('button', { name }).first();
    await expect(button(/^Vertrieb Nord/)).toBeVisible();
    await button(/^Profil anlegen$/).click();
    await button(/^Mit Agent gestalten$/).click();
    await expect(
      page.getByText('Wie soll dein Profil heißen und aussehen?'),
    ).toBeVisible();
    await page.getByLabel(/^Profilname/).fill('Messeplanung');
    await chooseTransferValue(page.getByLabel(/^Mandat/), scope);
    await page.screenshot({ path: info.outputPath('profile-agent.png') });
    await button(/^Antwort übernehmen und weiter$/).click();
    await expect(
      page.getByText('Welche Arten und Rollen brauchst du?'),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('profile-types.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    const reply = page.getByRole('region', { name: 'Agentendialog' });
    await reply.scrollIntoViewIfNeeded();
    await expect(reply).toBeVisible();
    await page.screenshot({ path: info.outputPath('profile-types-390.png') });
    await reply.getByLabel('Eigene Antwort').fill('Ausstellungsort');
    await reply.getByRole('button', { name: 'Senden', exact: true }).click();
    await expect(reply.getByRole('status')).toContainText('Ausstellungsort');
    await page.setViewportSize({ width: 1280, height: 844 });
    const points = page.locator('.profile-decisions button');
    await expect(points).toHaveCount(12);
    for (let point = 0; point < 12; point++) {
      await points.nth(point).click();
      await expect(points.nth(point)).toHaveAttribute('aria-current', 'true');
      await expect(reply).toBeVisible();
      if (point === 8) {
        const settings = page.locator('.profile-show-fields');
        await expect(page.locator('.profile-native-fields')).toBeHidden();
        await settings.click();
        await expect(page.locator('.profile-native-fields')).toBeVisible();
        await settings.click();
      }
      await page.screenshot({
        path: info.outputPath('decision-' + point + '.png'),
      });
    }
    await button(/^Zum Formular$/).click();
    await button(/^Gestaltung$/).click();
    await expect(page.getByLabel(/^Profilname/)).toHaveValue('Messeplanung');
    await expect(page.getByLabel(/^Mandat/)).toHaveValue(scope);
    await page.screenshot({ path: info.outputPath('profile-form.png') });
    const fullName = 'M'.repeat(140);
    await page.getByLabel(/^Profilname/).fill(fullName + '!');
    await expect(page.getByLabel(/^Profilname/)).toHaveValue(fullName);
    await button(/^Vorschau$/).click();
    await expect(
      page.getByText('Mandat und Zuordnungen geprüft. Noch nicht gespeichert.'),
    ).toBeVisible();
    await expect(button(/^Profil speichern$/)).toBeEnabled();
    await page.screenshot({ path: info.outputPath('verified.png') });
    await button(/^Gestaltung$/).click();
    await page.getByLabel(/^Profilname/).fill('Messeplanung II');
    await page.route('**/workspace/profileDesk', (route) =>
      route.request().postDataJSON().action === 'draftPreview'
        ? route.fulfill({ status: 403, json: {} })
        : route.fallback(),
    );
    await button(/^Vorschau$/).click();
    await expect(
      page.getByText(/Prüfung fehlgeschlagen.*Mandat/),
    ).toBeVisible();
    await expect(button(/^Profil speichern$/)).toBeDisabled();
    await page.screenshot({ path: info.outputPath('blocked.png') });
    expect(unexpected).toEqual([]);
  } finally {
    await app.close();
  }
});
for (const custom of [true, false])
  test(
    custom
      ? 'B10-U creates a new process from a description and persists reviewed routes'
      : 'B9-U builds and stores read-only review chains in the application shell',
    async ({ page }, info) => {
      const app = await startEditorTestApp();
      try {
        const { randomUUID } = await import('node:crypto');
        const { databaseManagerToken } = await import('@nocobase/db');
        const session = await editorSession(app);
        const surface = await buildOffice(app, 'de-DE');
        const { unexpected } = await mountOffice(page, app, surface, session);
        const scope = randomUUID().replaceAll('-', '').repeat(2);
        await app.application.container
          .resolve(databaseManagerToken)
          .query()
          .insertInto('officeAcqMandates')
          .values({
            id: scope,
            slug: 'nord' + scope.slice(0, 6),
            label: 'Handelsvertretung',
            ownerId: session.user.id,
            programIndustries: '[]',
          })
          .execute();
        const { id: profileId } = await data<{ id: string }>(
          await mutate(session, '/workspace/profileDesk', {
            action: 'save',
            profile: {
              id: '',
              revision: 0,
              scope,
              name: 'Vertrieb Nord',
              icon: 'sales',
              color: 'copper',
              labels: [],
              companies: [],
              contacts: [],
              accounts: [],
              domains: [],
              excluded: [],
              draft: false,
            },
          }),
        );

        test.setTimeout(180000);
        const { userPreferencesServiceToken } =
          await import('@nocobase/app-plugin-users/server');
        const prefs = app.application.container.resolve(
          userPreferencesServiceToken,
        );
        await prefs.set(session.user.id, 'office.r14.' + profileId + '.5.0', {
          'Rolle der Testperson': 'Team',
          'Aktionen je Profil': 'Tabelle lesen, Mailtext, Anhänge',
        });
        const agents = ['Belege lesen', 'Sachverhalt prüfen', 'Bericht prüfen'];
        for (const [i, name] of agents.entries()) {
          await data(
            await mutate(session, '/systemSettings/officeAgents', {
              action: 'save',
              profileId,
              slot: 'aaaaaaaaaaa' + i,
              expectedUserId: session.user.id,
              expected: null,
              value: {
                Name: name,
                Aufgabe: 'Prüfen',
                Anweisung: 'Nur bereitgestellte Werte verwenden.',
                Modell: 'Lokal',
                Skills: i ? 'Abgleich' : 'Extraktion',
                Aktionen: 'lesen',
              },
            }),
          );
        }
        const panel = page.locator('.guide-conversation');
        const labels = custom
          ? ['Museum · Leihgaben', 'Ausleihfrist', 'Archivfragen']
          : [
              'Antworten auf Mailings',
              'Firmendaten abgleichen',
              'Bestellung und Lieferstand',
              'Preisrunde und Angebot',
              'Lieferung und Rechnung',
              'Besuche und Termine',
              'Messe und Besuchsbericht',
              'Kundenkorrespondenz',
              'Tagesüberblick und Freigaben',
            ];
        for (const [i, label] of labels.entries()) {
          await page.setViewportSize({
            width: custom
              ? [390, 1280, 320][i]
              : [1280, 768, 390, 320, 1024, 390, 1280, 768, 320][i],
            height: 820,
          });
          await page.goto(
            origin + surface.base + 'ablaeufe?profile=' + profileId,
          );
          const launch = page
            .locator('.launch')
            .nth(custom ? [1, 0, 2][i] : 1)
            .getByRole('button', { name: 'Mit Agent gestalten' });
          await launch.focus({ timeout: 10000 });
          await launch.evaluate((el) =>
            el.scrollIntoView({ block: 'center', behavior: 'instant' }),
          );
          await page.screenshot({
            path: info.outputPath('start-' + i + '.png'),
          });
          if (custom) {
            await expect(
              page.getByRole('button', { name: 'Manuell einrichten' }),
            ).toHaveCount(0);
            await launch.hover();
            await page.screenshot({
              path: info.outputPath('hover-' + i + '.png'),
            });
          }
          await launch.click({ timeout: 5000 });
          await panel.locator('.guide-name input').fill(label);
          await panel.getByRole('button', { name: 'Namen übernehmen' }).click();
          if (custom) {
            await page
              .getByRole('button', { name: 'Manuell', exact: true })
              .click();
            const field = page.getByRole('textbox', { name: 'Bezeichnung' });
            await expect(field).toHaveValue(label);
            await field.fill(label + ' II');
            await field.fill(label);
            await page
              .getByRole('button', { name: 'Mit Agent gestalten', exact: true })
              .click();
          }
          await panel
            .getByRole('button', { name: /Prüfkette entwerfen/ })
            .click({ timeout: 5000 });
          const commands: string[] = [];
          if (custom) {
            const description = panel.getByLabel('Eigenen Ablauf beschreiben');
            if (!i) {
              const help = panel.getByRole('button', {
                name: 'So beschreibst du die Schritte',
              });
              await help.click();
              await expect(
                panel.getByText(/Ergänze unter einem Agentenauftrag/),
              ).toBeVisible();
              await help.click();
            }
            const build = panel.getByRole('button', {
              name: 'Ablauf zusammenstellen',
            });
            if (!i) {
              await description.fill(
                'Lies die Inventarnummer.\nKein Treffer: Prüfe den Eingang.',
              );
              await build.click();
              await expect(panel.getByRole('alert')).toContainText('drei');
            }
            await description.fill(
              [
                'Lies Inventarnummer und Anzahl der Treffer aus dem Leihschein.\nArbeitsweise: Werte aus dem Original übernehmen.\nAusgabehinweis: Trenne Ort und Kennung.\nKategorien: Leihgabe, Rückgabe\nPflichtfelder: Inventarnummer,Ort\nKein Treffer: Prüfe die fehlende Signatur.\nEin Treffer: Vergleiche die Laufzeit.\nMehrere Treffer: Prüfe den Standort.\nZeige das Ergebnis mit Beleg.',
                'Prüfe die Ausleihfrist.\nWarte 2 Tage auf eine Antwort.\nZeige den Friststand.',
                'Lies den Archivbeleg. → Vergleiche den Bestand.',
              ][i],
            );
            await build.click();
            await expect(page.locator('.plan-tracker')).toBeVisible();
            if (i !== 1) {
              const question = panel.locator('.assignment-question');
              await expect(question).toBeInViewport({ ratio: 0.95 });
              await page.screenshot({
                path: info.outputPath('assign-' + i + '.png'),
              });
              await question
                .getByRole('button')
                .filter({ hasText: agents[2] })
                .first()
                .click();
              await expect(page.locator('.developer-log')).toContainText(
                agents[2],
              );
            }
            await panel
              .getByRole('button', { name: /Schritte anpassen/ })
              .click();
            const choices = panel.getByRole('combobox', { name: 'Fachagent' });
            await expect(choices).toHaveCount([5, 0, 2][i], { timeout: 5000 });
            const tracker = page.locator('.plan-tracker');
            await expect(tracker).toBeVisible();
            await expect(
              page.locator('.guide-timeline .guide-audit'),
            ).toHaveCount(0);
            await expect(
              page.locator('.guide-timeline .desk-row').last(),
            ).toBeDisabled();
            if (i !== 1) {
              await expect(choices.nth(1)).toHaveAttribute(
                'data-value',
                /agent:/,
              );
              await chooseTransferValue(choices.nth(1), '');
              await tracker.locator('button[data-ready=false]').first().click();
              await expect(choices.nth(1)).toBeFocused();
              await expect(choices.first()).toHaveAttribute(
                'data-value',
                'agent:aaaaaaaaaaa0',
              );
              await expect(
                panel.getByRole('button', { name: 'Vorschlag prüfen' }),
              ).toBeDisabled();
              for (let j = 1; j < (await choices.count()); j++)
                await chooseTransferOption(choices.nth(j), agents[1 + (j % 2)]);
            }
            if (i === 1) {
              const days = panel.getByLabel('Tage bis zur Fortsetzung');
              await days.fill('3651');
              await expect(
                tracker.getByText('Wartezeit korrigieren'),
              ).toBeVisible();
              await expect(
                panel.getByText('Bitte 1 bis 3650 ganze Tage angeben.'),
              ).toBeVisible();
              await expect(
                panel.getByRole('button', { name: 'Vorschlag prüfen' }),
              ).toBeDisabled();
              await days.fill('2');
              await page.screenshot({ path: info.outputPath('plan.png') });
            }
            if (!i) {
              const rules = panel.getByLabel('Erlaubte Kategorien').first();
              await expect(rules).toHaveValue('Leihgabe,Rückgabe');
              await rules.fill('Leihgabe,leihgabe');
              await expect(
                tracker.getByText('Ergebnisvorgaben prüfen'),
              ).toBeVisible();
              await expect(
                panel.getByRole('button', { name: 'Vorschlag prüfen' }),
              ).toBeDisabled();
              await tracker.locator('button[data-ready=false]').first().click();
              await expect(rules).toBeFocused();
              await rules.fill('Leihgabe, Rückgabe');
              await expect(tracker.locator('[data-ready=false]')).toHaveCount(
                0,
              );
              await panel
                .getByLabel('Pflichtfelder mit Originalbeleg')
                .first()
                .fill('Inventarnummer,Ort');
            }
            await page.screenshot({
              path: info.outputPath('custom-' + i + '.png'),
            });
            await panel
              .getByRole('button', { name: 'Vorschlag prüfen' })
              .click({ timeout: 5000 });
          } else {
            await panel
              .getByRole('button', { name: label })
              .click({ timeout: 5000 });
            for (const [j, agent] of agents.entries()) {
              const instruction = panel.getByLabel('Prüfauftrag');
              if (!j)
                await instruction.fill(
                  (await instruction.inputValue()) + ' Nenne die Beleg-ID.',
                );
              commands.push(await instruction.inputValue());
              await panel
                .getByRole('button', { name: 'Auswahl laden' })
                .click();
              await chooseTransferOption(
                panel.getByRole('combobox', { name: 'Fachagent' }),
                agent,
              );
              expect(
                await panel
                  .getByRole('combobox', { name: 'Fachagent' })
                  .evaluate((el) => el.clientWidth),
              ).toBeGreaterThan(180);
              if (j === 1)
                await page.screenshot({
                  path: info.outputPath('chain-' + i + '.png'),
                });
              expect(
                await page.evaluate(() => document.documentElement.scrollWidth),
              ).toBeLessThanOrEqual(page.viewportSize()!.width);
              await panel
                .getByRole('button', {
                  name: j === 2 ? 'Vorschlag prüfen' : 'Nächster Auftrag',
                })
                .click();
            }
          }
          const apply = panel.getByRole('button', {
            name: 'In den Entwurf übernehmen',
          });
          await expect(apply).toBeEnabled();
          await page.screenshot({
            path: info.outputPath('diff-' + i + '.png'),
          });
          await apply.click();
          await expect(apply).toHaveCount(0);
          if (custom) {
            if (!i) {
              const timeline = page.locator('.office-path');
              await timeline
                .locator('.office-path-open')
                .nth(1)
                .click({ timeout: 5000 });
              await timeline
                .getByRole('button', { name: /Mehrere Treffer/ })
                .click({ timeout: 5000 });
              await expect(
                timeline.locator('.office-path-open').nth(4),
              ).toHaveAttribute('aria-expanded', 'true');
              await page.screenshot({ path: info.outputPath('branch.png') });
            }
            await page
              .getByRole('button', { name: 'Entwurf hier prüfen' })
              .click({ timeout: 5000 });
            const save = page.getByRole('button', {
              name: 'Geprüften Entwurf speichern',
            });
            await expect(save).toBeEnabled();
            await expect(
              page.locator(
                '.guide-timeline li[data-ready=true] > button.desk-row',
              ),
            ).toHaveCount(4);
            await expect(
              page.locator('.guide-timeline').getByText('Zum Speichern'),
            ).toBeVisible();
            await page.screenshot({
              path: info.outputPath('checked-' + i + '.png'),
            });
            await save.click();
          } else {
            await page
              .getByRole('button', { name: 'Manuell', exact: true })
              .first()
              .click({ timeout: 5000 });
            await page
              .getByRole('button', { name: 'Entwurf speichern', exact: true })
              .first()
              .click({ timeout: 5000 });
          }
          const versions = async () =>
            await data<
              import('../../client/pages/settings/office-draft.js').Version[]
            >(await session.fetch('/systemSettings/officeFlows'));
          await expect
            .poll(
              async () =>
                (await versions()).filter((v) => v.definition.name === label)
                  .length,
            )
            .toBe(1);
          const saved = (await versions()).find(
            (v) => v.definition.name === label,
          )!;
          if (custom) {
            const rows = saved.definition.steps!;
            expect(saved).toMatchObject({
              revision: 1,
              active: false,
              definition: {
                profileId,
                kind: ['workflow', 'automation', 'chat'][i],
                start: i === 2 ? 'dialog' : 'manual',
              },
            });
            if (!i) {
              expect(rows).toHaveLength(7);
              await page
                .locator('.saved-workspace')
                .getByRole('button', { name: label, exact: true })
                .click();
              await page
                .locator('.saved-workspace')
                .getByRole('button', { name: 'Testen', exact: true })
                .click();
              const walk = page
                .locator('[data-trial="' + saved.flowId + '"]')
                .first();
              await expect(
                walk.getByRole('button', { name: /Ablauf durchspielen/ }),
              ).toHaveAttribute('aria-expanded', 'true');
              await walk
                .getByRole('button', { name: 'Weiter zum Folgeschritt' })
                .click({ timeout: 5000 });
              await walk
                .getByRole('button', { name: 'Mehrere Treffer' })
                .click({ timeout: 5000 });
              await expect(walk.getByRole('status')).toContainText(
                'Prüfe den Standort',
              );
              await expect(walk.getByRole('status')).not.toContainText(
                'Vergleiche die Laufzeit',
              );
              await walk
                .getByRole('button', { name: 'Einen Schritt zurück' })
                .click();
              await walk
                .getByRole('button', { name: 'Ein Treffer', exact: true })
                .click();
              await expect(walk.getByRole('status')).toContainText(
                'Vergleiche die Laufzeit',
              );
              await expect(walk.getByRole('status')).not.toContainText(
                'Prüfe den Standort',
              );
              await page.screenshot({ path: info.outputPath('walk.png') });
              expect(rows[0].resultRules).toEqual({
                categories: ['Leihgabe', 'Rückgabe'],
                fields: ['Inventarnummer', 'Ort'],
              });
              expect(rows[1].routes).toEqual({
                no: rows[2].id,
                yes: rows[3].id,
                many: rows[4].id,
              });
              for (const row of rows.slice(2, 5))
                expect(row.routes).toEqual({ next: rows[5].id });
            } else if (i === 1) {
              expect(rows[1]).toMatchObject({ type: 'Warten', days: 2 });
              expect(rows.some((r) => r.type === 'Agent')).toBe(false);
            } else
              expect(rows.map((r) => r.type)).toEqual([
                'Agent',
                'Agent',
                'Zielaktion',
              ]);
            continue;
          }
          expect(saved).toMatchObject({
            revision: 1,
            active: false,
            definition: {
              kind: 'workflow',
              profileId,
              goals: ['O1'],
              start: 'manual',
            },
          });
          expect(saved.definition.steps).toHaveLength(4);
          for (const [k, agent] of agents.entries())
            expect(saved.definition.steps?.[k]).toMatchObject({
              agent,
              agentSlot: 'aaaaaaaaaaa' + k,
              instruction: commands[k],
              action: 'Lesen',
              scope: [k ? 'Wert' : 'Beleg'],
              skills: [k ? 'Abgleich' : 'Extraktion'],
            });
        }
        if (custom) {
          const versions = async () =>
            await data<
              import('../../client/pages/settings/office-draft.js').Version[]
            >(await session.fetch('/systemSettings/officeFlows'));
          const before = await versions();
          const saved = before.filter(
            (v) =>
              v.definition.profileId === profileId &&
              labels.includes(v.definition.name),
          );
          expect(saved).toHaveLength(3);
          const checked: unknown[] = [];
          // Keep the entire control journey read-only, including all filters and returns.
          await page.route('**/api/**', (route) => {
            const request = route.request();
            const path = new URL(request.url()).pathname;
            if (
              request.method() === 'GET' ||
              (request.method() === 'PUT' && path.endsWith('/i18n/locale'))
            )
              return route.fallback();
            if (request.method() === 'POST') {
              const body = request.postDataJSON();
              if (
                path.endsWith('/workspace/profileDesk') &&
                body.action === 'catalog'
              )
                return route.fallback();
              if (
                path.endsWith('/officeFlows/proposal/develop') &&
                body.controlProfileRevision === 1
              ) {
                checked.push(body);
                return route.fallback();
              }
            }
            unexpected.push(request.method() + ' ' + path);
            return route.abort();
          });
          for (const width of [1280, 320]) {
            await page.setViewportSize({ width, height: 844 });
            await page.goto(origin + surface.base + 'settings');
            await page
              .getByRole('link', { name: 'Wirksame Einstellungen' })
              .click();
            const host = page.locator('[data-office-control]');
            await chooseTransferValue(
              host.getByRole('combobox', { name: 'Arbeitsprofil' }),
              profileId,
            );
            const details = host.getByRole('button', { name: 'Profildetails' });
            await details.press('Enter');
            await expect(
              host.getByText('Keine sichtbare Vorlagenherkunft.'),
            ).toBeVisible();
            await details.press('Space');
            await expect(details).toBeFocused();
            const search = host.getByRole('searchbox');
            if (width === 320)
              await host
                .getByRole('button', { name: 'Filter', exact: true })
                .press('Enter');
            const filter = host.getByRole('combobox', {
              name: 'Art',
              exact: true,
            });
            const rows = host.locator('[data-flow-control]');
            await expect(rows).toHaveCount(3);
            await search.fill('No matching flow');
            await expect(rows).toHaveCount(0);
            for (const version of saved) {
              const { definition: d } = version;
              await chooseTransferValue(filter, d.kind);
              await search.fill(d.name);
              await expect(rows).toHaveCount(1);
              const row = rows.getByRole('button', {
                name: new RegExp(d.name),
              });
              await row.press('Enter');
              const report = rows.locator('[data-revision-comparison]');
              await expect(report).toContainText(
                'Für diesen Ablauf ist keine Fassung freigegeben.',
              );
              await expect(rows).toContainText('Gespeicherte Fassung · V1');
              await expect(rows).toContainText('Nicht freigegeben');
              await expect(rows).toContainText(d.instructions);
              for (const [index, step] of (d.steps ?? []).entries()) {
                await expect(rows).toContainText('Schritt ' + (index + 1));
                if (step.instruction)
                  await expect(rows).toContainText(step.instruction);
                for (const target of Object.values(step.routes ?? {})) {
                  const position = d.steps!.findIndex((s) => s.id === target);
                  expect(position).toBeGreaterThanOrEqual(0);
                  await expect(rows).not.toContainText(target!);
                }
              }
              await expect(
                rows.locator('dt').filter({ hasText: /^Fachagent$/ }),
              ).toHaveCount(d.kind === 'automation' ? 0 : 1);
              expect(checked.at(-1)).toEqual({
                flowId: version.flowId,
                expectedRevision: version.revision,
                definition: d,
                controlProfileRevision: 1,
              });
              await report.scrollIntoViewIfNeeded();
              await inspectRenderedSurface(
                page,
                info,
                'control-' + width + '-' + d.kind,
              );
              expect(
                await host.evaluate((el) => el.scrollWidth - el.clientWidth),
              ).toBeLessThanOrEqual(1);
              await page.screenshot({
                path: info.outputPath(
                  'control-' + width + '-' + d.kind + '.png',
                ),
              });
              await row.press('Space');
              await expect(row).toBeFocused();
              await expect(report).toHaveCount(0);
            }
            await host
              .getByRole('link', { name: 'Zurück zu den Einstellungen' })
              .click();
            await expect(
              page.getByRole('link', {
                name: 'Wirksame Einstellungen',
              }),
            ).toBeVisible();
            expect(unexpected).toEqual([]);
          }
          expect(checked).toHaveLength(6);
          expect(await versions()).toEqual(before);
        }
        expect(unexpected).toEqual([]);
      } finally {
        await app.close();
      }
    },
  );

test('U02 gallery in the application shell', async ({ browser }, info) => {
  test.setTimeout(360_000);
  const app = await startEditorTestApp();
  try {
    const { randomUUID } = await import('node:crypto');
    const { databaseManagerToken } = await import('@nocobase/db');
    const session = await editorSession(app);
    const surface = await buildOffice(app, 'de-DE');

    const scope = randomUUID().replaceAll('-', '').repeat(2);
    await app.application.container
      .resolve(databaseManagerToken)
      .query()
      .insertInto('officeAcqMandates')
      .values({
        id: scope,
        slug: 'nord' + scope.slice(0, 6),
        label: 'Handelsvertretung',
        ownerId: session.user.id,
        programIndustries: '[]',
      })
      .execute();

    let savedId = '';
    for (const state of ['empty', 'local', 'full']) {
      const filled = state === 'full';
      if (state === 'local') {
        await data(
          await mutate(session, '/systemSettings/officeDirectory', {
            action: 'new',
            name: 'Synthetische Einstellungen',
            kind: 0,
            private: true,
            blank: true,
          }),
        );
      }
      if (filled) {
        savedId = (
          await data<{ id: string }>(
            await mutate(session, '/workspace/profileDesk', {
              action: 'save',
              profile: {
                id: '',
                revision: 0,
                scope,
                name: 'Vertrieb Nord',
                icon: 'sales',
                color: 'copper',
                labels: [],
                companies: [],
                contacts: [],
                accounts: [],
                domains: [],
                excluded: [],
                draft: false,
              },
            }),
          )
        ).id;
      }
      if (process.env.OFFICE_UI_RECHECK === 'draft') continue;
      for (const width of [1280, 320, 390, 768]) {
        const page = await browser.newPage({
          viewport: { width, height: 844 },
          hasTouch: width < 1024,
          reducedMotion: 'reduce',
        });
        try {
          const { unexpected } = await mountOffice(
            page,
            app,
            surface,
            session,
            state === 'local' && width === 1280
              ? ['localProfile', 'save']
              : ['localProfile'],
            state === 'local' && width === 1280,
          );
          await page.goto(origin + surface.base + 'arbeitsprofile');
          const gallery = page.getByRole('button', {
            name: 'Profile',
            exact: true,
          });
          await expect(gallery).toBeVisible();
          if (state === 'empty' && [1280, 320].includes(width)) {
            const open = page.getByRole('button', { name: 'Kontomenü öffnen' });
            if (width === 320) await open.tap();
            else await open.press('Enter');
            const appearance = page.getByRole('menuitem', {
              name: /Darstellung/,
            });
            if (width === 320) await appearance.tap();
            else await appearance.press('ArrowRight');
            for (const [name, value] of [
              ['Schiefer / Blau', 'slate'],
              ['Graphit / Stein', 'graphite'],
              ['Sand / Terrakotta', 'sand'],
            ]) {
              const option = page.getByRole('menuitemradio', { name });
              if (width === 320) await option.tap();
              else await option.click();
              await expect(page.locator('html')).toHaveAttribute(
                'data-ai-office-color',
                value,
              );
            }
            await page.keyboard.press('Escape');
            await page.keyboard.press('Escape');
          }
          const name = 'gallery-' + width + '-' + state;
          if (state !== 'empty')
            await expect(
              page.getByRole('button', { name: /Synthetische Einstellungen/ }),
            ).toBeVisible();
          if (filled)
            await expect(
              page.getByRole('button', { name: /Vertrieb Nord/ }).first(),
            ).toBeVisible();
          if (state !== 'empty') {
            const local = page.getByRole('button', {
              name: /Synthetische Einstellungen/,
            });
            const illustration = await local
              .locator('.desk-art svg')
              .boundingBox();
            const label = await local.locator('.desk-name').boundingBox();
            expect(illustration!.y + illustration!.height).toBeLessThanOrEqual(
              label!.y,
            );
          }
          const parent = page
            .locator('nav[data-slot="breadcrumb"]')
            .getByRole('link', { name: /Arbeitsprofile/ });
          if (state !== 'empty') {
            const local = page.getByRole('button', {
              name: /Synthetische Einstellungen/,
            });
            await expect(local).not.toContainText('Bearbeiten');
            await expect(local.locator('.desk-tile')).toHaveAttribute(
              'data-compact',
              'false',
            );
            if (width === 1280) {
              await local.hover();
              await expect
                .poll(() =>
                  local
                    .locator('.desk-tile')
                    .evaluate((e) => e.style.getPropertyValue('--mx')),
                )
                .toMatch(/px$/);
            }
            if (width < 1024) await local.tap();
            else await local.press('Enter');
            const input = page.getByRole('textbox', {
              name: 'Profilname',
              exact: true,
            });
            await expect(input).toHaveValue(/^Synthetische Einstellungen/);
            await expect(
              page.getByText('Profil bearbeiten', { exact: true }).last(),
            ).toBeVisible();
            await expect(
              page.locator('.desk-sheet .profile-station'),
            ).toHaveCount(5);
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
            ).toBeLessThanOrEqual(width);
            if (state === 'local' && width === 1280) {
              await expect(
                page.getByRole('button', { name: 'Zum Formular' }),
              ).toBeVisible();
              await page
                .getByRole('button', { name: /Vorhandene Tabellen/ })
                .click();
              await expect(
                page.getByText('Bestellungen', { exact: true }),
              ).toBeVisible();
              const privacy = page.getByRole('switch', {
                name: 'Privates Profil',
              });
              await expect(privacy).toBeChecked();
              await privacy.click();
              await input.fill('Synthetische Einstellungen Neu');
              await chooseTransferValue(
                page.getByLabel(/Mandat \/ geschützte Akte/),
                scope,
              );
              await page
                .getByRole('button', { name: 'Vorschau', exact: true })
                .click();

              await page
                .getByRole('button', { name: 'Profil speichern', exact: true })
                .click();
              await expect(
                page.getByText('Profil gespeichert.', { exact: true }),
              ).toBeVisible();
              await page.reload();
              await expect(input).toHaveValue('Synthetische Einstellungen Neu');
              await expect(privacy).not.toBeChecked();
              await expect(
                page.getByRole('region', { name: 'Bestehendes Profil ändern' }),
              ).toBeVisible();
            }
            if (width < 1024) await parent.tap();
            else await parent.press('Enter');
            await expect(gallery).toBeVisible();
          }
          if (filled) {
            await page
              .getByRole('button', { name: /Vertrieb Nord/ })
              .first()
              .click();
            await expect(parent).toBeVisible();
            await parent.click();
            await expect(gallery).toBeVisible();
          }
          await inspectRenderedSurface(page, info, name);
          await page.screenshot({ path: info.outputPath(name + '.png') });
          const create = page.getByRole('button', {
            name: 'Profil anlegen',
            exact: true,
          });
          const toggle = page.getByRole('button', { name: 'Profilschritte' });
          const tip = page.locator('.desk-intro');
          const line = await gallery.boundingBox();
          const tile = await page.locator('.desk-tile').first().boundingBox();
          console.log(name, line, tile);
          expect(line!.y).toBeLessThan(200);
          expect(tile!.y).toBeLessThan(500);
          await expect(create).toHaveCount(1);
          await expect(create).toBeInViewport({ ratio: 1 });
          await expect(tip).toHaveCount(0);
          await expect(
            page.getByText(
              'Keine Profile mit zugeordnetem Datenbereich verfügbar.',
            ),
          ).toHaveCount(0);
          const fit = async () =>
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
            ).toBeLessThanOrEqual(width);
          await fit();
          await observeTransition(
            page,
            info,
            name + '-steps',
            ['.desk-primary'],
            async () => {
              if (width < 1024) await toggle.tap();
              else await toggle.press('Enter');
              await expect(toggle).toHaveAttribute('aria-expanded', 'true');
              await expect(tip.locator('button')).toHaveCount(5);
              await expect(create).toHaveCount(1);
              await fit();
              await toggle.press('Space');
              await expect(toggle).toBeFocused();
              await expect(tip).toHaveCount(0);
            },
          );
          expect(
            Math.abs((await gallery.boundingBox())!.y - line!.y),
          ).toBeLessThanOrEqual(1);
          await page
            .getByRole('button', {
              name: 'Zugeordnete Nachrichten und Verlauf',
              exact: true,
            })
            .press('Enter');
          await expect(toggle).toHaveCount(0);
          await gallery.press('Enter');
          await expect(toggle).toBeVisible();
          if (width < 1024) await create.tap();
          else await create.press('Enter');
          await expect(
            page.getByRole('button', { name: 'Leer beginnen' }),
          ).toBeVisible();
          await page
            .getByRole('button', { name: 'Zurück', exact: true })
            .last()
            .press('Enter');
          await expect(create).toBeFocused();
          await fit();
          await toggle.press('Enter');
          const kinds = tip.getByRole('button', {
            name: 'Arten und Bezeichnungen',
          });
          if (width < 1024) await kinds.tap();
          else await kinds.press('Enter');
          if (filled) {
            await expect(
              page.locator('button[aria-current="step"]'),
            ).toHaveText('Arten und Bezeichnungen');
          } else {
            await expect(kinds).toHaveAttribute('aria-pressed', 'true');
            await expect(tip.getByRole('status')).toContainText(
              'Profil oder Vorlage',
            );
          }
          await fit();
          expect(unexpected).toEqual([]);
        } finally {
          await page.close();
        }
      }
    }
    await data(
      await mutate(session, '/workspace/profileDesk', {
        action: 'save',
        profile: {
          id: '',
          revision: 0,
          scope,
          name: 'Werkstatt im Aufbau',
          icon: 'industry',
          color: 'clay',
          labels: [],
          companies: [],
          contacts: [],
          accounts: [],
          domains: [],
          excluded: [],
          draft: true,
        },
      }),
    );
    for (const width of [1280, 320]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: width === 320,
        reducedMotion: 'reduce',
      });
      try {
        const { unexpected } = await mountOffice(page, app, surface, session);
        await page.goto(origin + surface.base + 'arbeitsprofile');
        await expect(
          page
            .getByRole('region', { name: 'In Entwicklung' })
            .getByRole('button', { name: /Werkstatt im Aufbau/ }),
        ).toBeVisible();
        if (width === 320)
          await page
            .getByRole('button', { name: 'Navigation öffnen', exact: true })
            .tap();
        const picker = page.getByRole('combobox', {
          name: 'Profil für Arbeit und Gestaltung',
        });
        const profiles = (await openTransferSelect(picker)).getByRole('option');
        await expect(
          profiles.filter({ hasText: 'Werkstatt im Aufbau' }),
        ).toHaveCount(0);
        const local = profiles.filter({
          hasText: 'Synthetische Einstellungen Neu',
        });
        const localId = await local.getAttribute('data-value');
        expect(localId).toBeTruthy();
        await local.click();
        await expect(
          page.getByRole('link', { name: /Profil bearbeiten ·/ }).first(),
        ).toHaveAttribute(
          'href',
          surface.base + 'arbeitsprofile?local=' + localId,
        );
        await chooseTransferValue(picker, savedId);
        const work = page
          .getByRole('link', { name: /Arbeit im Profil ·/ })
          .first();
        const design = page
          .getByRole('link', { name: /Abläufe für dieses Profil ·/ })
          .first();
        await expect(design).toHaveAttribute(
          'href',
          surface.base + 'ablaeufe?profile=' + savedId,
        );
        await expect(work).toHaveAttribute('target', '_blank');
        const href = await work.getAttribute('href');
        expect(href).toBe(
          surface.base + 'arbeitsprofile?work=' + savedId + '&revision=1',
        );
        const reads: string[] = [];
        page.on('request', (req) => {
          if (
            req.method() !== 'POST' ||
            !req.url().endsWith('/workspace/profileDesk')
          )
            return;
          const body = req.postDataJSON();
          if (body.action === 'profileModules')
            reads.push(
              [body.profileId, body.profileRevision, body.module].join(':'),
            );
        });
        await page.goto(origin + href);
        const section = page.getByRole('combobox', {
          name: 'Bereich',
          exact: true,
        });
        await expect(
          page.getByRole('heading', { name: 'Vertrieb Nord', exact: true }),
        ).toBeVisible();
        await expect(section).toContainText('Aufgaben');
        await expect(section).toHaveAttribute('aria-haspopup', 'listbox');
        await expect.poll(() => reads.at(-1)).toBe(savedId + ':1:tasks');
        await section.click();
        await page
          .getByRole('option', { name: 'CRM-Kalender', exact: true })
          .click();
        await expect.poll(() => reads.at(-1)).toBe(savedId + ':1:calendar');
        await page.screenshot({
          path: info.outputPath('profile-work-' + width + '.png'),
        });
        await inspectRenderedSurface(page, info, 'profile-work-' + width);
        const count = reads.length;
        await page.goto(origin + href!.replace('revision=1', 'revision=2'));
        await expect(
          page.getByRole('alert').filter({ hasText: /nicht bestätigt/ }),
        ).toBeVisible();
        await expect(section).toHaveCount(0);
        expect(reads.length).toBe(count);
        const parent = page.locator('[data-slot=breadcrumb] a:visible');
        await expect(parent).toHaveAttribute(
          'href',
          surface.base + 'arbeitsprofile',
        );
        await expect(parent).toContainText('Alle Profile');
        if (width === 320) await parent.tap();
        else await parent.press('Enter');
        await expect(
          page.getByRole('button', { name: 'Profile', exact: true }),
        ).toBeVisible();
        if (width === 320)
          await page
            .getByRole('button', { name: 'Navigation öffnen', exact: true })
            .tap();
        await expect(picker).toHaveAttribute('data-value', savedId);
        const closeNavigation = async () => {
          if (width === 320) {
            await page.keyboard.press('Escape');
            await expect(picker).toBeHidden();
          }
        };
        await closeNavigation();
        for (const name of ['Profil anlegen', 'Leer beginnen']) {
          const control = page.getByRole('button', { name, exact: true });
          if (width === 320) await control.tap();
          else await control.press('Enter');
        }
        const draft = page.getByRole('textbox', {
          name: 'Profilname',
          exact: true,
        });
        await draft.fill('Synthetic open draft');
        if (width === 320)
          await page
            .getByRole('button', { name: 'Navigation öffnen', exact: true })
            .tap();
        await chooseTransferValue(picker, '');
        await expect(work).toHaveCount(0);
        await expect(design).toHaveCount(0);
        await chooseTransferValue(picker, savedId);
        await expect(
          page
            .getByText(/Offene Entwürfe bleiben im bisherigen Profil/)
            .first(),
        ).toBeVisible();
        await expect(work).toHaveAttribute('href', href!);
        await closeNavigation();
        await expect(draft).toHaveValue('Synthetic open draft');
        expect(unexpected).toEqual([]);
      } finally {
        await page.close();
      }
    }
    const credentials = {
      email: 'gallery-reader@example.test',
      password: 'synthetic-gallery-reader-password',
    };
    const created = await mutate(session, '/users', {
      ...credentials,
      name: 'Gallery reader',
      roleScopes: { app: [] },
    });
    expect(created.status).toBe(201);
    const limited = await editorSession(app, credentials);
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    try {
      const { reads, unexpected } = await mountOffice(
        page,
        app,
        surface,
        limited,
      );
      await page.goto(origin + surface.base + 'arbeitsprofile');
      await expect(
        page
          .getByRole('heading', {
            name: /Zugriff verweigert|Zugriff nicht erlaubt|Access denied|Meine Arbeitsprofile/i,
          })
          .first(),
      ).toBeAttached();
      await expect(page.getByText('Synthetische Einstellungen')).toHaveCount(0);
      await expect(page.getByText('Vertrieb Nord')).toHaveCount(0);
      expect(
        [...reads.keys()].some((path) =>
          path.endsWith('/systemSettings/officeDirectory'),
        ),
      ).toBe(false);
      expect(unexpected).toEqual([]);
    } finally {
      await page.close();
    }
  } finally {
    await app.close();
  }
});

test('U12 agents and appearance in the application shell', async ({
  browser,
}, info) => {
  test.setTimeout(360000);
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const surface = await buildOffice(app, 'de-DE');
    for (const width of [1280, 320, 390, 768]) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: width < 1024,
        reducedMotion: 'reduce',
      });
      try {
        const { unexpected } = await mountOffice(page, app, surface, session);
        // The existing schedule reconciler runs on visits. Never allow its writes in this UI test.
        await page.route('**/api/scheduler/schedules/*/disable', (route) =>
          route.abort(),
        );
        for (const path of ['agents', 'me/preferences']) {
          await page.goto(origin + surface.base + path);
          const agent = path === 'agents';
          const name = (agent ? 'agents' : 'personal') + '-' + width;
          const first = page
            .locator(agent ? '.ai-office-agent-card' : '[role=radio]')
            .first();
          await expect(first).toBeVisible({ timeout: 15000 });
          await page.evaluate(async () => {
            await document.fonts.ready;
          });
          await page.screenshot({ path: info.outputPath(name + '.png') });
          console.log(name, await first.boundingBox());
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
          if (agent) {
            const help = page.getByRole('button', { name: 'Hilfe zu Agenten' });
            const hint = page.locator('[data-slot=alert-description]').first();
            const models = page.locator(
              '[data-slot=alert] a[href$="/settings/models"]',
            );
            await expect(models).toBeVisible();
            const heading = page.locator('[data-slot=alert-title]').first();
            expect(
              Math.abs(
                (await heading.boundingBox())!.x -
                  (await hint.boundingBox())!.x,
              ),
            ).toBeLessThanOrEqual(1);
            const action = (await models.boundingBox())!;
            const content = (await hint.locator('..').boundingBox())!;
            expect(
              action.y >= content.y + content.height - 1 ||
                action.x >= content.x + content.width - 1,
            ).toBe(true);
            await expect(
              page.locator('a[href$="/agents/guidance"]').first(),
            ).toBeVisible();
            if (width < 1024) await help.tap();
            else await help.press('Enter');
            await expect(
              page.getByText(/Stellen Sie einem Agenten eine Frage/),
            ).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(help).toBeFocused();
          } else {
            const active = page.locator('.r-related [aria-current=page]');
            await expect(active).toBeInViewport({ ratio: 0.99 });
            await expect(page.locator('.r-related a').first()).toBeInViewport({
              ratio: 0.99,
            });
            await expect(
              page.getByRole('heading', { name: 'Präferenzen', level: 1 }),
            ).toHaveCount(1);
            await expect(
              page.getByText(
                'Sprache und Design gelten für Sie in diesem Browser.',
              ),
            ).toBeVisible();
            await active.focus();
            await page.keyboard.press('Shift+Tab');
            await expect(page.locator('.r-related a').first()).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(active).toBeFocused();
            if (width === 1280 || width === 320) {
              const example = page.getByRole('textbox', {
                name: 'Beispieleingabe',
              });
              await example.fill('Lokaler Entwurf');
              const choose = async (id: string) => {
                const labels: Record<string, string> = {
                  sand: 'Sand / Terrakotta',
                  slate: 'Schiefer / Blau',
                  graphite: 'Graphit / Stein',
                  conservative: 'Konservativ',
                  professional: 'Professionell',
                  creative: 'Kreativ',
                  compact: 'Kompakt',
                  default: 'Großzügig',
                  black: 'Schwarz',
                };
                const radio = page
                  .locator('[data-slot=field]')
                  .filter({ has: page.getByText(labels[id], { exact: true }) })
                  .getByRole('radio');
                if (width === 320) await radio.tap();
                else await radio.click();
                await expect(radio).toHaveAttribute('aria-checked', 'true');
              };
              const open = page.getByRole('button', {
                name: 'Beispiel öffnen',
              });
              const dialog = page.getByRole('dialog', {
                name: 'Beispieldialog',
              });
              for (const color of width === 320
                ? ['slate']
                : ['sand', 'slate', 'graphite']) {
                await choose(color);
                for (const form of width === 320
                  ? ['creative']
                  : ['conservative', 'professional', 'creative']) {
                  await choose(form);
                  for (const density of ['compact', 'default']) {
                    await choose(density);
                    await expect(example).toHaveValue('Lokaler Entwurf');
                    if (width === 320) await open.tap();
                    else await open.press('Enter');
                    await expect(dialog).toContainText('Lokaler Entwurf');
                    await expect(dialog).toBeInViewport({ ratio: 0.99 });
                    const photo = [color, form, density].join('-');
                    await inspectRenderedSurface(
                      page,
                      info,
                      photo + '-' + width,
                    );
                    await page.screenshot({
                      path: info.outputPath(
                        'appearance-' + width,
                        photo + '.png',
                      ),
                    });
                    await page.keyboard.press('Escape');
                    await expect(dialog).toHaveCount(0);
                    if (width === 1280) await expect(open).toBeFocused();
                  }
                }
              }
              await choose('black');
              await page.reload();
              await expect(page.locator('html')).toHaveAttribute(
                'data-ai-office-color-mode',
                'black',
              );
              await expect(page.locator('html')).toHaveAttribute(
                'data-ai-office-color',
                width === 320 ? 'slate' : 'graphite',
              );
              await expect(page.locator('html')).toHaveAttribute(
                'data-ai-office-form',
                'creative',
              );
              await expect(page.locator('html')).toHaveAttribute(
                'data-theme',
                'default',
              );
            }
          }
          expect(unexpected).toEqual([]);
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await app.close();
  }
});

test('U07 U12 registered surfaces in the application shell', async ({
  browser,
}, info) => {
  test.setTimeout(900000);
  const app = await startEditorTestApp();
  try {
    const admin = await editorSession(app);
    const credentials = {
      email: 'ui-matrix@example.test',
      password: 'synthetic-ui-matrix-password',
    };
    const created = await mutate(admin, '/users', {
      ...credentials,
      name: 'UI Matrix',
      roleScopes: { app: [] },
    });
    expect(created.status).toBe(201);
    const reader = await editorSession(app, credentials);
    const surface = await buildOffice(app, 'de-DE', true);
    const settings =
      'users users/create roles roles/create default-access default-access/create sharing-rules restriction-rules permission-check authentication authentication/passkey authentication/sso authentication/two-factor api-keys api-keys/create api-keys/members api-keys/rules notifications database-explorer file-storage automation/schedules plugins approval-flow models skills skills/new usage general'
        .split(' ')
        .map((item) => 'settings/' + item);
    const routes = [
      '',
      'me',
      ...'settings me/security me/preferences me/agent me/api-keys me/api-keys/create me/notifications leads opportunities companies contacts tasks approvals reports noch-zuordnen inbox agents agents/assistant agents/signals agents/leads agents/companies agents/tasks agents/opportunities agents/forms agents/approvals agents/guidance agent-chat arbeitsprofile ablaeufe kaltakquise whatsapp whatsapp/connection whatsapp/connection/numbers/new crm/companies crm/decisions guidance settings/crm settings/foundation settings/capabilities'.split(
        ' ',
      ),
      ...settings,
    ];
    const redirects: Record<string, string> = {
      me: 'me/security',
      'agents/signals': 'agents/companies',
      'crm/companies': 'companies',
      'crm/decisions': 'inbox',
      guidance: 'agents/guidance',
      'settings/crm': 'settings/general',
      'settings/foundation': 'settings/plugins',
      'settings/capabilities': 'settings/plugins',
      'settings/roles': 'settings/roles/root/edit',
    };
    const catalog: { path: string; name: string; source: string }[] = [];
    const views: object[] = [];
    const visited = new Set<string>();
    for (const [role, session] of [
      ['admin', admin],
      ['reader', reader],
    ] as const) {
      const paths =
        role === 'admin'
          ? [...routes]
          : [
              'settings/users',
              'settings/roles',
              'settings/api-keys',
              'settings/database-explorer',
              'settings/authentication',
              'settings/models',
              'me/preferences',
              'me/security',
              'arbeitsprofile',
              'ablaeufe',
              'companies',
              'agents',
            ];
      if (process.env.OFFICE_UI_RECHECK === 'agent-contrast') {
        paths.splice(
          0,
          paths.length,
          ...(role === 'admin' ? ['agents', 'agents/assistant'] : []),
        );
      }
      if (process.env.OFFICE_UI_RECHECK === 'gradients') {
        const affected = paths.filter((path) =>
          role === 'reader'
            ? path.startsWith('me/')
            : /^(?:$|arbeitsprofile$|agents(?:$|\/)|me(?:$|\/)|settings(?:$|\/))/.test(
                path,
              ) &&
              ![
                'agents/guidance',
                'settings/default-access',
                'settings/default-access/create',
                'settings/restriction-rules',
                'settings/sharing-rules',
                'settings/permission-check',
              ].includes(path),
        );
        paths.splice(0, paths.length, ...affected);
      }
      if (process.env.OFFICE_UI_RECHECK === 'modules') {
        if (role === 'reader') {
          paths.splice(0, paths.length, 'me/preferences');
        }
        const affected = new Set([
          'settings/default-access',
          'settings/file-storage',
          'settings/permission-check',
          'settings/sharing-rules',
          'settings/restriction-rules',
          'settings/default-access/create',
          'settings/database-explorer',
          'settings/roles',
          'settings/roles/create',
          'settings/automation/schedules',
          'settings/api-keys/members',
          'settings/api-keys/create',
          'settings/api-keys/rules',
          'me',
          'me/api-keys/create',
          'me/preferences',
          'me/security',
        ]);
        if (role === 'admin')
          paths.splice(
            0,
            paths.length,
            ...paths.filter((path) => affected.has(path)),
          );
      }
      // Keep navigation and its own content together on each width. Recycle
      // contexts between groups so Chromium can release older document trees.
      for (let offset = 0; offset < paths.length; offset += 8) {
        const page = await browser.newPage({
          viewport: { width: 1280, height: 844 },
          hasTouch: true,
          reducedMotion: 'reduce',
        });
        try {
          const { unexpected } = await mountOffice(page, app, surface, session);
          await page.route('**/api/scheduler/schedules/*/disable', (route) =>
            route.abort(),
          );
          for (const path of paths.slice(offset, offset + 8)) {
            const name = (path || 'home').replaceAll('/', '-');
            await page.setViewportSize({ width: 1280, height: 844 });
            await page.goto(origin + surface.base + path);
            await page.waitForLoadState('networkidle', { timeout: 30000 });
            if (!catalog.length) {
              catalog.push(
                ...(await page.evaluate(
                  () =>
                    Reflect.get(window, 'officeRouteCensus') as typeof catalog,
                )),
              );
              expect(
                catalog.some((item) => item.path === '/arbeitsprofile'),
              ).toBe(true);
              await info.attach('registered-routes', {
                contentType: 'application/json',
                body: JSON.stringify(catalog),
              });
            }
            const destination =
              role === 'admin' ? (redirects[path] ?? path) : path;
            const denied = role === 'reader' && !path.startsWith('me/');
            const actual = new URL(page.url()).pathname;
            if (path === 'settings/default-access/create') {
              // The plugin opens the wide editor as a sheet on the parent route.
              expect([
                surface.base + destination,
                surface.base + 'settings/default-access',
              ]).toContain(actual);
              await expect(
                page.getByRole('dialog', { name: 'New default scope' }),
              ).toBeVisible();
            } else expect.soft(actual, path).toBe(surface.base + destination);
            expect
              .soft(
                await page
                  .getByText('Zugriff verweigert', { exact: true })
                  .count(),
                role + ' ' + path,
              )
              .toBe(denied ? 1 : 0);
            for (const width of [1280, 320]) {
              if (width === 320)
                await page.setViewportSize({ width, height: 844 });
              await page.evaluate(async () => {
                await document.fonts.ready;
                await new Promise<void>((resolve) =>
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve()),
                  ),
                );
              });
              const metrics = await page.evaluate(() => {
                const root = document.documentElement;
                const current = document.querySelector(
                  '.r-related [aria-current]',
                );
                const nav = current?.parentElement?.getBoundingClientRect();
                const link = current?.getBoundingClientRect();
                const ask = document
                  .querySelector('[data-office-settings-question]')
                  ?.getBoundingClientRect();
                const scroll = document
                  .querySelector('[data-office-settings-question]')
                  ?.previousElementSibling?.getBoundingClientRect();
                return {
                  overflow: root.scrollWidth - innerWidth,
                  clipped:
                    nav && link
                      ? Math.max(
                          0,
                          nav.left - link.left,
                          link.right - nav.right,
                        )
                      : 0,
                  overlap:
                    ask && scroll ? Math.max(0, scroll.bottom - ask.top) : 0,
                  active: !!current,
                  dialogs: document.querySelectorAll(
                    '[role=dialog],[role=alertdialog]',
                  ).length,
                };
              });
              const id = role + '-' + width + '-' + name;
              expect.soft(metrics.overflow, id).toBeLessThanOrEqual(1);
              expect.soft(metrics.clipped, id).toBeLessThanOrEqual(1);
              if (width === 320)
                expect.soft(metrics.overlap, id).toBeLessThanOrEqual(1);
              if (
                !denied &&
                [
                  'settings/roles',
                  'settings/database-explorer',
                  'settings/api-keys/members',
                  'me/preferences',
                ].includes(path)
              )
                expect.soft(metrics.active, id).toBe(true);
              const contrast = await inspectTextContrast(page);
              if (contrast.skippedGradients)
                console.log(
                  'UNRESOLVED',
                  id,
                  JSON.stringify(contrast.unresolvedGradients),
                );
              if (contrast.failures.length)
                console.log('CONTRAST', id, JSON.stringify(contrast.failures));
              expect.soft(contrast.failures, id).toEqual([]);
              const records = await inspectRenderedSurface(page, info, id);
              visited.add('/' + path);
              views.push({
                role,
                width,
                path,
                destination: actual,
                denied,
                ...metrics,
                contrast,
                clusters: [...new Set(records.map((row) => row.id))],
              });
              await page.screenshot({
                path: info.outputPath(role + '-' + width, name + '.png'),
              });
            }
            console.log('VIEW', role, name, unexpected);
            expect.soft(unexpected.splice(0), role + ' ' + path).toEqual([]);
          }
        } finally {
          await page.close();
        }
      }
    }
    const outstanding = catalog.filter((item) => !visited.has(item.path));
    console.log(
      'REMAINING',
      JSON.stringify(outstanding.map((item) => item.path)),
    );
    await writeFile(
      info.outputPath('matrix.json'),
      JSON.stringify({ catalog, views, outstanding }, null, 2),
    );
  } finally {
    await app.close();
  }
});

test('U06 U11 U12 populated record tabs and role boundaries in the application shell', async ({
  browser,
}, info) => {
  test.setTimeout(360000);
  const app = await startEditorTestApp();
  try {
    const admin = await editorSession(app);
    async function member(role: string) {
      const credentials = {
        email: role + '@example.test',
        password: 'synthetic-record-password',
      };
      const created = await mutate(admin, '/users', {
        ...credentials,
        name: 'Synthetic ' + role,
        roleScopes: { app: [role] },
      });
      expect(created.status, await created.text()).toBe(201);
      return editorSession(app, credentials);
    }
    const owner = await member('crm-sales-representative');
    const manager = await member('crm-sales-manager');
    const create = async (entity: string, fields: Record<string, string>) => {
      const response = await mutate(owner, '/' + entity, {
        name: 'Synthetic ' + entity,
        ...fields,
      });
      const body = await response.text();
      expect(response.status, body).toBe(201);
      const id = JSON.parse(body).data.id as string;
      expect(id).toBeTruthy();
      return id;
    };
    const companies = await create('companies', {});
    const contacts = await create('contacts', {
      companyId: companies,
      gender: 'unknown',
    });
    const leads = await create('leads', { source: 'website' });
    const opportunities = await create('opportunities', {
      companyId: companies,
      stage: 'qualification',
    });
    const tasks = await create('tasks', {
      companyId: companies,
      dueAt: '2026-09-01T09:00:00.000Z',
    });
    const approvals = await create('approvals', {
      opportunityId: opportunities,
      topic: 'discount',
      description: 'Synthetic',
      approverId: manager.user.id,
    });
    const surface = await buildOffice(app, 'de-DE');
    const page = await browser.newPage({
      viewport: { width: 1280, height: 844 },
      hasTouch: true,
      reducedMotion: 'reduce',
    });
    try {
      const { unexpected } = await mountOffice(page, app, surface, owner);
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 844 });
        for (const [entity, id] of Object.entries({
          companies,
          contacts,
          leads,
          opportunities,
          tasks,
          approvals,
        })) {
          const url = origin + surface.base + entity + '/' + id;
          await page.goto(url);
          await page.waitForLoadState('networkidle');
          const title = page
            .getByRole('heading')
            .filter({ hasText: 'Synthetic ' + entity })
            .first();
          await expect(title).toBeVisible({ timeout: 15000 });
          const strip = page.locator('.desk-tabs [role=tablist]').first();
          await expect(strip).toBeVisible();
          const tabs = strip.getByRole('tab');
          const count = await tabs.count();
          const slugs = new Set<string>();
          for (let i = 0; i < count; i++) {
            const tab = tabs.nth(i);
            // Mail interiors and provider-specific WhatsApp threads have separate owners.
            if (/Mail|WhatsApp/i.test(await tab.innerText())) continue;
            await observeTransition(
              page,
              info,
              entity + '-tab-' + width + '-' + i,
              ['.crm-page-main > header'],
              async () => {
                if (width === 320) await tab.tap();
                else await tab.press('Enter');
                await expect(tab).toHaveAttribute('aria-selected', 'true');
              },
            );
            const slug = new URL(page.url()).pathname.split('/').pop()!;
            expect(slug).not.toBe(id);
            slugs.add(slug);
            await expect(tab).toHaveAttribute('aria-selected', 'true');
            const name = entity + '-' + slug.toLowerCase();
            await inspectRenderedSurface(page, info, name + '-' + width);
            await page.screenshot({
              path: info.outputPath('records-' + width, name + '.png'),
            });
            expect
              .soft(
                await page.evaluate(
                  () => document.documentElement.scrollWidth - innerWidth,
                ),
                name,
              )
              .toBeLessThanOrEqual(1);
          }
          console.log('RECORD', width, entity, [...slugs], unexpected);
          expect(slugs.has('history')).toBe(true);
          await page.goBack();
          await expect(title).toBeVisible();
          await page.goForward();
          await expect(title).toBeVisible();
          const trail = page.locator('header [data-slot=breadcrumb]');
          await expect(trail.locator('[aria-current=page]')).toContainText(
            'Synthetic ' + entity,
          );
          const parent = trail.locator('a:visible');
          await expect(parent).toHaveAttribute('href', surface.base + entity);
          if (width === 320) await parent.tap();
          else await parent.press('Enter');
          await expect(page).toHaveURL(origin + surface.base + entity);
          expect.soft(unexpected.splice(0), entity).toEqual([]);
        }
      }
    } finally {
      await page.close();
    }
  } finally {
    await app.close();
  }
});

test('U09 shell families inherit cross-tab appearance preferences', async ({
  browser,
}, info) => {
  test.setTimeout(360000);
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const surface = await buildOffice(app, 'de-DE');
    const context = await browser.newContext({
      viewport: { width: 1280, height: 844 },
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    try {
      const { unexpected } = await mountOffice(page, app, surface, session);
      await page.route('**/api/scheduler/schedules/*/disable', (route) =>
        route.abort(),
      );
      // A second document of the test origin fires native storage events.
      // No app loads in it. The page under test runs the real provider.
      const sender = await page.context().newPage();
      await sender.route('**/*', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><title>Local fixture</title>',
        }),
      );
      await sender.goto(origin + '/appearance-fixture');
      const key =
        'nocobase:' +
        encodeURIComponent(surface.base.replace(/^\/+|\/+$/gu, '') || '/') +
        ':theme:appearance:user:' +
        encodeURIComponent(session.user.id);
      for (const path of [
        'me/preferences',
        'settings',
        'settings/users/create',
        'settings/roles/create',
        'settings/default-access/create',
        'settings/authentication',
        'settings/api-keys/create',
        'settings/notifications',
        'settings/file-storage',
        'settings/database-explorer',
        'settings/automation/schedules',
        'settings/models',
        'settings/plugins',
        'arbeitsprofile',
        'ablaeufe',
        'inbox',
        'companies',
        'tasks',
        'opportunities',
        'reports',
        'whatsapp',
        'kaltakquise',
        'agent-chat',
        '',
      ]) {
        await page.goto(origin + surface.base + path);
        await page.waitForLoadState('networkidle', { timeout: 30000 });
        const expectedUrl = page.url();
        const dialogCount = await page.getByRole('dialog').count();
        const destination = (path || 'home').replaceAll('/', '-');
        if (path === 'me/preferences') {
          await sender.evaluate(
            (key) =>
              localStorage.setItem(
                key,
                JSON.stringify({
                  color: 'sand',
                  form: 'professional',
                  preset: 'compact',
                  mode: 'system',
                }),
              ),
            key,
          );
          for (const colorScheme of ['dark', 'light'] as const) {
            await page.emulateMedia({ colorScheme });
            await expect(page.locator('html')).toHaveAttribute(
              'data-ai-office-color-mode',
              colorScheme,
            );
          }
        }
        const modes =
          process.env.OFFICE_UI_RECHECK === 'night'
            ? ['dark', 'black']
            : ['light', 'dark', 'black'];
        for (const mode of modes) {
          const values = [];
          const name = destination + '-' + mode;
          for (const color of ['sand', 'slate', 'graphite'])
            for (const form of ['conservative', 'professional', 'creative'])
              for (const preset of ['compact', 'default']) {
                await sender.evaluate(
                  ({ key, color, form, preset, mode }) =>
                    localStorage.setItem(
                      key,
                      JSON.stringify({ color, form, preset, mode }),
                    ),
                  { key, color, form, preset, mode },
                );
                await page.waitForFunction(
                  ({ color, form, preset, mode }) => {
                    const d = document.documentElement.dataset;
                    return (
                      d.aiOfficeColorMode === mode &&
                      d.aiOfficeColor === color &&
                      d.aiOfficeForm === form &&
                      d.theme === preset
                    );
                  },
                  { color, form, preset, mode },
                  { timeout: 4000 },
                );
                const sample = await page.evaluate(() => {
                  const root = document.documentElement;
                  const style = getComputedStyle(root);
                  const control = document.querySelector<HTMLElement>(
                    '.r-related [aria-current], [data-slot="app-content"] [data-slot="button"], [role=dialog] button',
                  );
                  const layer =
                    document.querySelector('[role=dialog]') ||
                    document.querySelector('[data-slot=app-content]');
                  if (!layer) throw Error('Missing application surface');
                  const surface = getComputedStyle(layer);
                  return {
                    primary: surface.getPropertyValue('--primary'),
                    radius: style.getPropertyValue('--radius'),
                    shape: control
                      ? getComputedStyle(control).borderRadius
                      : null,
                    overflow: root.scrollWidth - innerWidth,
                    dialogs: document.querySelectorAll('[role=dialog]').length,
                  };
                });
                expect.soft(sample.overflow, name).toBeLessThanOrEqual(1);
                expect.soft(sample.dialogs, name).toBe(dialogCount);
                expect(page.url()).toBe(expectedUrl);
                values.push({ color, form, preset, ...sample });
              }
          expect.soft(new Set(values.map((v) => v.primary)).size, name).toBe(3);
          expect.soft(new Set(values.map((v) => v.radius)).size, name).toBe(3);
          if (path === 'me/preferences')
            expect
              .soft(new Set(values.map((v) => v.shape)).size, name)
              .toBeGreaterThanOrEqual(3);
          await info.attach(name + '-families', {
            contentType: 'application/json',
            body: JSON.stringify(values),
          });
          console.log('FAMILY', name, values.length, unexpected);
          expect.soft(unexpected.splice(0), name).toEqual([]);
        }
      }
    } finally {
      await context.close();
    }
  } finally {
    await app.close();
  }
});

test('U07 U12 key summaries and legacy settings detail', async ({
  browser,
}, info) => {
  test.setTimeout(180000);
  const app = await startEditorTestApp();
  try {
    const session = await editorSession(app);
    const surface = await buildOffice(app, 'de-DE');
    const page = await browser.newPage({
      viewport: { width: 1280, height: 844 },
      hasTouch: true,
      reducedMotion: 'reduce',
    });
    try {
      const { unexpected } = await mountOffice(page, app, surface, session);
      const summary = {
        id: 'sample',
        name: 'Synthetic example',
        description: null,
        start: null,
        enabled: true,
        createdAt: '2026-01-01T00:00:00Z',
        expiresAt: null,
        lastUsedAt: null,
        scope: null,
        permissions: null,
      };
      const responses: Record<string, object> = {
        apiKeys: { data: [summary], meta: { mayCreate: true } },
        'apiKeys/sample': { data: summary },
        'systemApiKeys/service': {
          data: {
            ...summary,
            identityId: 'service',
            permissions: { grants: [] },
            owner: null,
            managedBy: null,
            createdById: null,
          },
        },
        'systemApiKeys/service/events': { data: [] },
      };
      await page.route(
        /\/api\/(?:apiKeys|systemApiKeys)(?:[/?]|$)/,
        async (route) => {
          const request = route.request();
          const path = new URL(request.url()).pathname.slice(
            (surface.base + 'api/').length,
          );
          if (request.method() !== 'GET') {
            unexpected.push(request.method() + ' ' + path);
            return route.abort();
          }
          if (Object.hasOwn(responses, path))
            return route.fulfill({ json: responses[path] });
          return route.fallback();
        },
      );
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(
          origin +
            surface.base +
            'settings/capabilities/example?from=sample#section',
        );
        await expect(page).toHaveURL(
          origin + surface.base + 'settings/plugins?from=sample#section',
        );
        for (const path of [
          'me/api-keys/sample',
          'settings/api-keys/service',
        ]) {
          await page.goto(origin + surface.base + path);
          await page.waitForLoadState('networkidle');
          await expect(
            page.getByRole('heading', {
              name: /^Synthetic example(?: Enabled)?$/,
            }),
          ).toBeVisible();
          const name = path.replaceAll('/', '-') + '-' + width;
          await inspectRenderedSurface(page, info, name);
          await page.screenshot({ path: info.outputPath(name + '.png') });
          expect
            .soft((await inspectTextContrast(page)).failures, name)
            .toEqual([]);
          expect
            .soft(
              await page.evaluate(
                () => document.documentElement.scrollWidth - innerWidth,
              ),
              name,
            )
            .toBeLessThanOrEqual(1);
          if (path.startsWith('me/')) {
            for (const action of ['Rotate', 'Revoke']) {
              const trigger = page
                .getByRole('button', {
                  name: action,
                  exact: true,
                })
                .last();
              if (width === 320) await trigger.tap();
              else await trigger.press('Enter');
              const dialog = page
                .locator('[role=alertdialog],[role=dialog]')
                .filter({
                  has: page.getByRole('heading', {
                    name: new RegExp(action + '.*Synthetic'),
                  }),
                })
                .last();
              await expect(dialog).toBeVisible();
              if (width === 320)
                await dialog
                  .getByRole('button', { name: /Cancel|Abbrechen/ })
                  .tap();
              else await page.keyboard.press('Escape');
              await expect(dialog).toBeHidden();
              await expect(trigger).toBeVisible();
            }
          }
          expect(unexpected).toEqual([]);
        }
      }
    } finally {
      await page.close();
    }
  } finally {
    await app.close();
  }
});
