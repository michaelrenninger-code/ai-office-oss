// Run from the application root with Node 24: node --import=tsx tests/playwright/c-access.mts
import type { Profile } from '../../client/c-contract.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, type Locator, type Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';
import { deskPath, mandate, origin, setup } from './c-access-backend.mts';
import { chooseTransferOption } from './transfer-select.js';

process.env.APP_SAMPLE_DATA = 'false';
process.env.OFFICE_ACQUISITION_IMPORT = '0';

const contactOnly = process.argv.includes('--contact-only');
const fixture = fileURLToPath(
  new URL(
    contactOnly ? './c-access-contact.tsx' : './c-access-fixture.tsx',
    import.meta.url,
  ),
);
const output = await build({
  configFile: false,
  envFile: false,
  base: '/assets/',
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'profile-access-fixture',
      enforce: 'pre',
      resolveId(id, importer) {
        const page = importer?.includes('/client/pages/');
        const desk = importer?.endsWith(
          '/client/components/crm/profile-desk.ts',
        );
        if (
          (page &&
            ['#components/crm/api', '@nocobase/i18n/client'].includes(id)) ||
          (desk &&
            (id === './api.js' ||
              (!contactOnly && id === '@nocobase/app-client')))
        )
          return contactOnly
            ? fileURLToPath(new URL('./c-access-transport.ts', import.meta.url))
            : fixture;
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    target: 'esnext',
    write: false,
    rollupOptions: { input: fixture },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected fixture bundle');
const assets = new Map(
  output.output.map((asset) => [
    '/assets/' + asset.fileName,
    asset.type === 'asset'
      ? { contentType: 'text/css', body: String(asset.source) }
      : { contentType: 'text/javascript', body: asset.code },
  ]),
);
const entry = output.output.find(
  (asset) => asset.type === 'chunk' && asset.isEntry,
);
if (!entry) throw Error('Missing fixture entry');
const styles = Array.from(assets)
  .filter(([path]) => path.endsWith('.css'))
  .map(([path]) => `<link rel="stylesheet" href="${path}">`)
  .join('');
const html = `<!doctype html><html lang="de"><meta name="viewport" content="width=device-width, initial-scale=1">${styles}<div id="root"></div><script type="module" src="/assets/${entry.fileName}"></script></html>`;

const extension = await mkdtemp(join(tmpdir(), 'office-c-zoom-'));
const backend = await setup();
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const count = (page: Page, n: number) =>
  expect(button(page, `Offen ${n}`)).toBeVisible();
const subjects = (page: Page) =>
  page
    .getByRole('list', { name: 'Noch zuordnen' })
    .getByRole('listitem')
    .locator('button[aria-pressed] > span > span:nth-child(2)')
    .allTextContents();
const row = (page: Page, subject: string) =>
  page.getByRole('button', { name: new RegExp(subject) });
const kind = (page: Page) => button(page, 'Arten und Bezeichnungen').click();
const alert = (page: Page, message: string) =>
  expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
const labelName = (page: Page) =>
  page.getByRole('textbox', { name: 'Bezeichnung', exact: true });
const profileName =
  'Planungsprofil mit sehr langer Bezeichnung für unabhängige synthetische Kundenfälle';
const revisedName = 'Umbenannte Kundenplanung';

async function useTab(page: Page, control: Locator) {
  // Start immediately before the intended control and enter it with Tab, so
  // both the browser's focus-visible algorithm and the actual CSS run.
  await control.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(control).toBeFocused();
  expect(
    await control.evaluate((element) => {
      const css = getComputedStyle(element);
      return (
        element.matches(':focus-visible') &&
        ((css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0) ||
          css.boxShadow !== 'none')
      );
    }),
  ).toBe(true);
}

async function startProfile(page: Page) {
  await page.goto(origin + '/?view=profiles');
  await page
    .locator('header')
    .getByRole('button', { name: 'Profil anlegen' })
    .click();
  await button(page, 'Leer beginnen').click();
}

async function reviewAssignment(page: Page, subject: string, name: string) {
  await row(page, subject).click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await button(page, 'Nur Mail zuordnen').click();
  await button(page, 'Zuordnung prüfen').click();
  await expect(button(page, 'Mail zuordnen')).toBeVisible();
}

try {
  await writeFile(
    join(extension, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Local QA page zoom',
      version: '1.0',
      permissions: ['tabs'],
      background: { service_worker: 'zoom.js' },
    }),
  );
  await writeFile(
    join(extension, 'zoom.js'),
    'chrome.runtime.onInstalled.addListener(() => {});',
  );
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: process.env.C_ACCESS_CHROMIUM,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
    ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width: 1200, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion:
      process.argv.includes('--layout') || process.argv.includes('--views')
        ? 'no-preference'
        : 'reduce',
  });
  const errors: string[] = [];
  const calls: { action: string; status: number }[] = [];
  checks: try {
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort('blockedbyclient');
      if (url.pathname === '/')
        return route.fulfill({ contentType: 'text/html', body: html });
      const asset = assets.get(url.pathname);
      if (asset) return route.fulfill(asset);
      if (url.pathname !== '/api' + deskPath)
        return route.abort('blockedbyclient');
      const body = request.postDataJSON() as { action: string };
      const key = request.headers()['idempotency-key'];
      const response = await backend.actor.fetch(deskPath, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify(body),
      });
      calls.push({ action: body.action, status: response.status });
      return route.fulfill({
        status: response.status,
        json: await response.json(),
      });
    });

    const primary = context.pages()[0] ?? (await context.newPage());
    const secondary = await context.newPage();
    for (const page of [primary, secondary]) {
      page.setDefaultTimeout(7500);
      page.on('pageerror', (error) => errors.push(error.message));
    }
    if (contactOnly) {
      const draft = await backend.call<Profile>('save', {
        profile: {
          id: '',
          revision: 0,
          scope: mandate,
          name: 'Privat',
          personalOnly: true,
          icon: 'private',
          color: 'sand',
          draft: true,
          accounts: backend.accounts,
          companies: [],
          contacts: [],
          domains: [],
          excluded: [],
          labels: [
            {
              id: crypto.randomUUID(),
              name: 'Privatperson',
              kind: 'contact',
              active: true,
              icon: 'user',
              color: 'sand',
              related: [],
            },
          ],
        },
      });
      const mail = await backend.addMail('Synthetische Anfrage', 0);
      expect(
        (await backend.call<{ profiles: Profile[] }>('detail', { id: mail }))
          .profiles,
      ).toEqual([]);
      const profile = await backend.call<Profile>('save', {
        profile: { ...draft, draft: false },
      });
      expect(profile.personalOnly).toBe(true);
      await primary.goto(origin + '/');
      await primary.locator('.desk-item').first().click();
      const card = primary
        .locator('[data-inbox-drop]')
        .filter({ hasText: 'Privat' })
        .first();
      await card.waitFor();
      const grip = primary.locator('.desk-grip').first();
      await grip.hover();
      await primary.mouse.down();
      const rect = await card.boundingBox();
      if (!rect) throw Error('Target not rendered');
      await primary.mouse.move(rect.x + 35, rect.y + 35, { steps: 14 });
      await expect(card).toHaveAttribute('data-drag-active', 'true');
      expect((await backend.effects()).targets).toHaveLength(0);
      await primary.mouse.up();
      await button(primary, 'Öffnen').click();
      await button(primary, 'Person aufnehmen').click();
      await expect(button(primary, 'Kontakt prüfen')).toBeDisabled();
      expect((await backend.catalog()).contacts).toHaveLength(0);
      await button(primary, 'Später').click();
      expect((await backend.history(profile)).map((r) => r.id)).toEqual([mail]);
      const personOrigin = primary
        .getByRole('dialog')
        .getByRole('button', { name: 'Person aufnehmen' });
      await expect(personOrigin).toBeFocused();
      await personOrigin.click();
      await button(primary, 'Privatperson').click();
      for (const width of [1280, 390, 375]) {
        await primary.setViewportSize({ width, height: 820 });
        await expect(button(primary, 'Kontakt prüfen')).toBeEnabled();
        expect(
          await primary.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      }
      await button(primary, 'Kontakt prüfen').click();
      await expect(primary.getByText(/Ohne Firma/)).toBeVisible();
      expect((await backend.effects()).targets).toHaveLength(1);
      await button(primary, 'Kontakt speichern').click();
      await expect
        .poll(async () => (await backend.catalog()).contacts.length)
        .toBe(1);
      await expect
        .poll(async () => (await backend.history(profile)).map((r) => r.id))
        .toEqual([mail]);
      await primary.reload();
      await count(primary, 0);
      const catalog = await backend.catalog();
      expect(catalog.companies).toHaveLength(0);
      expect(catalog.contacts).toMatchObject([
        { name: 'Testperson', companyId: '' },
      ]);
      expect(catalog.profiles[0].contacts).toEqual([catalog.contacts[0].id]);
      expect((await backend.effects()).log).toHaveLength(2);
      await button(primary, 'Zugeordnete Mails').click();
      const dialog = primary.getByRole('dialog');
      await dialog.getByRole('combobox').click();
      await primary
        .getByRole('option', { name: profile.name, exact: true })
        .click();
      await button(primary, 'Originalnachricht öffnen').click();
      await expect(
        dialog.getByText('Nur synthetischer Nachrichteninhalt'),
      ).toBeVisible();
      await dialog
        .getByRole('button', { name: 'Rückgängig', exact: true })
        .click();
      await dialog
        .getByRole('button', { name: 'Rückgängig', exact: true })
        .click();
      await expect(primary.getByText('Zuordnung zurückgenommen')).toBeVisible();
      expect(await backend.history(profile)).toHaveLength(0);
      expect((await backend.catalog()).contacts).toEqual(catalog.contacts);
      expect((await backend.list()).count).toBe(0);
      expect(errors).toEqual([]);
      console.log(
        'M07 personal inbox · contact without company, reload and original',
      );
      break checks;
    }
    if (process.argv.includes('--layout')) {
      await checkLayout(primary, secondary);
      expect(errors).toEqual([]);
      break checks;
    }
    if (process.argv.includes('--hover')) {
      await checkHover(primary, secondary);
      expect(errors).toEqual([]);
      break checks;
    }
    if (process.argv.includes('--reader')) {
      await checkReader(primary, secondary);
      expect(errors).toEqual([]);
      break checks;
    }
    if (process.argv.includes('--views')) {
      await checkViews(primary, secondary);
      expect(errors).toEqual([]);
      break checks;
    }
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker'));
    const setZoom = (value: number) =>
      worker.evaluate(
        async ({ origin, value }) => {
          const tabs = (
            globalThis as unknown as {
              chrome: {
                tabs: {
                  query(filter: object): Promise<{ id: number; url: string }[]>;
                  setZoomSettings(
                    id: number,
                    settings: { scope: 'per-tab' },
                  ): Promise<void>;
                  setZoom(id: number, factor: number): Promise<void>;
                  getZoom(id: number): Promise<number>;
                };
              };
            }
          ).chrome.tabs;
          const tab = (await tabs.query({})).find(
            (candidate) => candidate.url === origin + '/',
          );
          if (!tab) throw Error('Zoom tab is missing');
          await tabs.setZoomSettings(tab.id, { scope: 'per-tab' });
          await tabs.setZoom(tab.id, value);
          return tabs.getZoom(tab.id);
        },
        { origin, value },
      );

    const targetMail = await backend.addMail('Synthetische Anfrage', 0);
    await backend.addMail('Synthetische Rechnung', 1);
    const start = Date.now();
    await primary.goto(origin + '/');
    await count(primary, 2);
    console.log(
      `X06 Chromium initial interactive list (2 rows): ${Date.now() - start} ms`,
    );
    expect(await setZoom(2)).toBe(2);
    await expect
      .poll(() => primary.evaluate(() => [window.innerWidth, devicePixelRatio]))
      .toEqual([600, 2]);

    // P01 begins in the real assignment view and returns there after discard.
    await startProfile(primary);
    await primary
      .getByRole('textbox', { name: 'Profilname' })
      .fill('Nur temporärer Entwurf');
    await button(primary, 'Abbrechen').click();
    await alert(primary, 'Ungespeicherte Änderungen verwerfen?');
    await button(primary, 'Entwurf verwerfen').click();
    await button(primary, 'Zurück').click();
    await primary
      .locator('header')
      .getByRole('button', { name: 'Profil anlegen' })
      .waitFor();
    await primary.goto(origin + '/');
    await count(primary, 2);
    expect((await backend.catalog()).profiles).toEqual([]);
    expect(calls.filter(({ action }) => action === 'save')).toEqual([]);

    // X06/X12 examine the real controls and accessibility tree at 200% zoom.
    await startProfile(primary);
    await primary
      .getByRole('textbox', { name: 'Profilname' })
      .fill(profileName);
    await primary
      .getByRole('combobox', { name: /Mandat/ })
      .selectOption(mandate);
    await button(primary, /Symbol wählen ·/).click();
    await button(primary, 'Industrie').click();
    await button(primary, /Farbe wählen ·/).click();
    await button(primary, 'Bernstein').click();
    await kind(primary);
    await button(primary, 'Kontaktarten').click();
    await button(primary, 'Hinzufügen').click();
    await labelName(primary).fill('Einkauf');
    const section = primary.getByRole('region', {
      name: 'Bezeichnung',
      exact: true,
    });
    const colorPicker = section.getByRole('button', { name: /Farbe wählen/ });
    await useTab(primary, colorPicker);
    await primary.keyboard.press('Enter');
    const colors = section.getByRole('button', {
      name: 'Schiefer',
      exact: true,
    });
    await expect(colors).toBeVisible();
    await useTab(primary, colors);
    const tree = await section.ariaSnapshot();
    const order = [
      'textbox "Bezeichnung"',
      'button "Symbol wählen',
      'button "Farbe wählen',
      'button "Schiefer"',
      'region "Zuordnung prüfen"',
    ];
    const positions = order.map((name) => tree.indexOf(name));
    expect(positions[0]).toBeGreaterThanOrEqual(0);
    expect(
      positions.every(
        (position, index) => index === 0 || position > positions[index - 1],
      ),
    ).toBe(true);
    expect(
      await primary.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(600);
    await primary.keyboard.press('Enter');
    await expect(colors).toHaveAttribute('aria-pressed', 'true');
    for (const [type, name] of [
      ['Firmenarten', 'Hersteller'],
      ['Rollen', 'Erstkontakt'],
      ['Rollen', 'Vertretung'],
    ]) {
      await button(primary, type).click();
      await button(primary, 'Hinzufügen').click();
      await labelName(primary).fill(name);
    }
    await button(primary, 'Datenquellen').click();
    await primary
      .getByRole('checkbox', { name: /browser-0@example.test/ })
      .check();
    await button(primary, 'Vorschau').click();
    await expect(
      primary.getByText('So sieht dein Profil aus', { exact: true }),
    ).toBeVisible();
    await button(primary, 'Profil speichern').click();
    await primary
      .locator('header')
      .getByRole('button', { name: 'Profil anlegen' })
      .waitFor();
    await primary.goto(origin + '/');
    await count(primary, 2);
    const [profile] = (await backend.catalog()).profiles;
    expect(profile).toMatchObject({
      name: profileName,
      icon: 'industry',
      color: 'amber',
      revision: 1,
      labels: expect.arrayContaining([
        expect.objectContaining({
          name: 'Einkauf',
          color: 'slate',
          kind: 'contact',
        }),
        expect.objectContaining({ name: 'Hersteller', kind: 'company' }),
        expect.objectContaining({ name: 'Erstkontakt', kind: 'role' }),
        expect.objectContaining({ name: 'Vertretung', kind: 'role' }),
      ]),
    });
    const baseEffects = await backend.effects();
    await reviewAssignment(primary, 'Synthetische Anfrage', profileName);
    expect(
      await primary.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(600);

    // Independent tab edits the same saved profile while the first tab holds a preview.
    await secondary.goto(origin + '/?view=profiles&dark');
    await secondary
      .getByRole('button', { name: new RegExp(profileName) })
      .click();
    await kind(secondary);
    await button(secondary, 'Kontaktarten').click();
    await button(secondary, 'Einkauf Aktiv').click();
    await labelName(secondary).fill('Diese Änderung wird verworfen');
    await button(secondary, 'Abbrechen').click();
    await button(secondary, 'Entwurf verwerfen').click();
    expect((await backend.catalog()).profiles[0]).toEqual(profile);

    await secondary
      .getByRole('button', { name: new RegExp(profileName) })
      .click();
    await secondary
      .getByRole('textbox', { name: 'Profilname' })
      .fill(revisedName);
    await kind(secondary);
    await button(secondary, 'Rollen').click();
    await button(secondary, 'Vertretung Aktiv').click();
    await button(secondary, 'Nach oben').click();
    await button(secondary, 'Vorschau').click();
    await button(secondary, 'Profil speichern').click();
    await expect
      .poll(async () => (await backend.catalog()).profiles[0].revision)
      .toBe(2);
    const [revised] = (await backend.catalog()).profiles;
    expect(
      revised.labels.filter(({ kind }) => kind === 'role').map(({ id }) => id),
    ).toEqual(
      profile.labels
        .filter(({ kind }) => kind === 'role')
        .map(({ id }) => id)
        .reverse(),
    );
    expect(revised.id).toBe(profile.id);

    await button(primary, 'Mail zuordnen').click();
    await alert(primary, 'Der Stand hat sich geändert. Auswahl erneut prüfen.');
    await expect(button(primary, 'Mail zuordnen')).toHaveCount(0);
    expect(calls.filter(({ action }) => action === 'confirm')).toEqual([
      { action: 'confirm', status: 409 },
    ]);
    expect(await backend.effects()).toEqual(baseEffects);
    expect(
      await primary.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(600);
    console.log(
      'X06/X12 200% Chromium zoom, deep keyboard focus, accessibility-tree order, discard, stale preview 409 and no effects',
    );

    await primary.reload();
    await reviewAssignment(primary, 'Synthetische Anfrage', revisedName);
    await button(primary, 'Mail zuordnen').click();
    await count(primary, 1);
    await primary.reload();
    await count(primary, 1);
    expect((await backend.history(revised)).map(({ id }) => id)).toEqual([
      targetMail,
    ]);
    expect((await backend.effects()).log).toHaveLength(
      baseEffects.log.length + 1,
    );
    console.log(
      'P01 browser first profile discard and creation, two open until one confirmation, one history row after reload',
    );

    await secondary.goto(origin + '/?view=profiles&language=en&dark');
    await expect(
      secondary.getByRole('heading', { name: 'My work profiles' }),
    ).toBeVisible();
    await secondary
      .getByRole('textbox', { name: 'Find profiles' })
      .fill(revisedName);
    await secondary
      .getByRole('button', { name: new RegExp(revisedName) })
      .click();
    await button(secondary, 'Types and labels').click();
    await button(secondary, 'Roles').click();
    await secondary
      .getByRole('textbox', { name: 'Search labels' })
      .fill('Vertretung');
    await expect(button(secondary, 'Vertretung Active')).toBeVisible();
    await expect(button(secondary, 'Erstkontakt Active')).toHaveCount(0);
    console.log(
      'X09 saved rename and role reorder kept IDs; English reload and profile/role filters use revised display',
    );

    // P07 keeps a stable browser list while another tab sees a new arrival.
    for (let index = 0; index < 43; index++)
      await backend.addMail(`Gleichzeitige Nachricht ${index}`, index % 2);
    await primary.reload();
    await count(primary, 44);
    const initial = await backend.list();
    const first = await subjects(primary);
    expect(first).toEqual(initial.rows.map(({ subject }) => subject));
    const incoming = await backend.addMail(
      'Neu während des Blätterns',
      0,
      '2026-03-29T02:05:00.000Z',
    );
    await secondary.goto(origin + '/?view=inbox');
    await count(secondary, 45);
    await expect(row(secondary, 'Neu während des Blätterns')).toBeVisible();
    await button(primary, 'Weitere Nachrichten laden').click();
    await count(primary, 45);
    const tail = await backend.list({ cursor: initial.cursor });
    expect(await subjects(primary)).toEqual(
      [...initial.rows, ...tail.rows].map(({ subject }) => subject),
    );
    expect(
      new Set([...initial.rows, ...tail.rows].map(({ id }) => id)).size,
    ).toBe(44);
    await button(primary, 'Abgleich aktualisieren').click();
    await expect(row(primary, 'Neu während des Blätterns')).toBeVisible();
    expect((await backend.list()).rows[0].id).toBe(incoming);
    await chooseTransferOption(
      primary.getByRole('combobox', { name: 'Postfach', exact: true }),
      'browser-1@example.test',
    );
    await expect(row(primary, 'Neu während des Blätterns')).toHaveCount(0);
    await count(primary, 45);
    await expect(row(secondary, 'Neu während des Blätterns')).toBeVisible();
    console.log(
      'P07 two tabs, 44 unique same-timestamp rows, arrival between pages, explicit refresh and account filter preserve global count',
    );
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
} finally {
  await backend.close();
  await rm(extension, { recursive: true, force: true });
}

async function checkViews(inbox: Page, profiles: Page) {
  const capture = async (page: Page, name: string) => {
    const scenes = page.locator('.office-scene');
    await expect(scenes.first()).toBeVisible();
    expect(
      await scenes.evaluateAll((nodes) =>
        nodes.every((el) => el.clientWidth >= 80 && el.clientHeight >= 38),
      ),
    ).toBe(true);

    if (process.env.C_VIEWS_DIR)
      await page.screenshot({
        path: join(process.env.C_VIEWS_DIR, name + '.png'),
      });
  };
  await profiles.goto(origin + '/?view=profiles');
  await inbox.goto(origin + '/');
  for (const [index, page] of [profiles, inbox].entries()) {
    await expect(page.locator('.office-scene')).toHaveCount(5);
    await capture(page, 'empty' + index);
  }
  {
    await inbox.getByRole('button', { name: /Kanzlei.*Motiv/ }).click();
    await expect(
      inbox.getByRole('textbox', { name: 'Profilname' }),
    ).toHaveValue('Kanzlei');
    expect((await backend.catalog()).profiles).toHaveLength(0);
  }
  for (const [icon, name] of [
    ['sales', 'Nordvertrieb'],
    ['studio', 'Kreativstudio'],
    ['private', 'Persönlich'],
    ['law', 'Recht'],
    ['camera', 'Fotoprojekte'],
  ]) {
    await backend.call('save', {
      profile: {
        id: '',
        revision: 0,
        scope: mandate,
        name,
        icon,
        color:
          (
            {
              studio: 'clay',
              private: 'sandstone',
              law: 'slate',
              camera: 'aubergine',
            } as Record<string, string>
          )[icon] ?? 'copper',
        subtitle: 'Fachbereich ' + name,
        draft: false,
        accounts: backend.accounts,
        labels: [],
        companies: [],
        contacts: [],
        domains: [],
        excluded: [],
      },
    });
    await backend.addMail('Anfrage · ' + name, 0);
  }
  await profiles.reload();
  await inbox.reload();

  await expect(inbox.locator('[data-inbox-drop]')).toHaveCount(5);
  for (const [index, page] of [profiles, inbox].entries()) {
    await expect(page.locator('.office-scene')).toHaveCount(5);
    await capture(page, 'filled' + index);

    await page.setViewportSize({ width: 390, height: 820 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.setViewportSize({ width: 1200, height: 900 });
  }

  const shot = async (page: Page, name: string) => {
    if (process.env.C_VIEWS_DIR)
      await page.screenshot({
        path: join(process.env.C_VIEWS_DIR, name + '.png'),
      });
  };
  await profiles
    .locator('header')
    .getByRole('button', { name: 'Profil anlegen' })
    .click();
  await shot(profiles, 'newWizard');
  await profiles
    .getByRole('button', { name: /Kreativstudio.*Vorlage/ })
    .click();
  await expect(profiles.locator('.desk-tile').first()).toBeVisible();
  await shot(profiles, 'transferWizard');
  await profiles.reload();
  const live = profiles.getByRole('button', { name: /^Nordvertrieb/ }).first();
  await live.hover();
  await expect
    .poll(() =>
      live
        .locator('svg.office-scene')
        .evaluate((e) => getComputedStyle(e).transform),
    )
    .not.toBe('none');
  await live.click();
  await button(profiles, 'Berge').click();
  await profiles
    .getByRole('textbox', { name: 'Kurzbeschreibung' })
    .fill('Neue Gestaltung');
  await shot(profiles, 'editWizard');
  for (const name of [
    'Arten und Bezeichnungen',
    'Datenquellen',
    'Relevanz',
    'Vorschau',
  ]) {
    await profiles.locator('nav').getByRole('button', { name }).click();
    await shot(profiles, 'step' + name.split(' ')[0]);
  }
  await button(profiles, 'Profil speichern').click();
  await expect(
    profiles
      .getByRole('button', { name: /Nordvertrieb.*Neue Gestaltung/ })
      .first(),
  ).toBeVisible();
  expect(
    (await backend.catalog()).profiles.find((p) => p.name === 'Nordvertrieb')
      ?.motif,
  ).toBe(4);
  console.log(
    'Profile design persisted, wizard and template gallery inspected',
  );
  await inbox.reload();
  const grip = inbox.locator('.desk-grip').first();
  const target = inbox
    .locator('[data-inbox-drop]')
    .filter({ hasText: 'Fotoprojekte' });
  await target.waitFor();
  await inbox.locator('.desk-item').first().dblclick();
  const pull = inbox.locator('.desk-pull');
  await pull.waitFor();
  await shot(inbox, 'readMail');
  await inbox.keyboard.press('Escape');
  await expect(pull).toBeHidden();
  await grip.hover();
  await inbox.mouse.down();
  const rect = await target.boundingBox();
  if (!rect) throw Error('Missing target');
  await inbox.mouse.move(rect.x + 35, rect.y + 35, { steps: 14 });
  await expect(target).toHaveAttribute('data-drag-active', 'true');
  await expect(inbox.locator('.desk-link path')).toBeVisible();
  await shot(inbox, 'dragMail');
  await inbox.mouse.up();
  await button(inbox, 'Nur Mail zuordnen').click();
  await shot(inbox, 'chooseRole');
  await button(inbox, 'Zuordnung prüfen').click();
  await expect(button(inbox, 'Mail zuordnen')).toBeVisible();
  await shot(inbox, 'decision');
  expect((await backend.effects()).targets).toHaveLength(0);
  console.log('Real drag through preview without assignment');
}

async function checkReader(inbox: Page, profiles: Page) {
  const shot = async (page: Page, name: string) => {
    if (process.env.C_VIEWS_DIR)
      await page.screenshot({
        path: join(process.env.C_VIEWS_DIR, name + '.png'),
      });
  };
  await backend.call('save', {
    profile: {
      id: '',
      revision: 0,
      scope: mandate,
      name: 'Studio West',
      icon: 'studio',
      color: 'clay',
      draft: false,
      accounts: backend.accounts,
      labels: ['Auftraggeber', 'Dienstleister', 'Presse'].map((name) => ({
        id: crypto.randomUUID(),
        kind: 'role',
        active: true,
        name,
        icon: 'contact',
        color: 'copper',
        related: [],
      })),
      companies: [],
      contacts: [],
      domains: [],
      excluded: [],
    },
  });
  await backend.addMail('Entwurf ansehen', 0);
  await inbox.goto(origin + '/');
  await inbox.locator('.desk-item').first().dblclick();
  const grip = inbox.locator('.desk-dialog .desk-grip');
  await grip.hover();
  await shot(inbox, 'reader');
  await inbox.mouse.down();
  await inbox.mouse.move(700, 300, { steps: 7 });
  await expect(inbox.locator('.desk-link')).toBeVisible();
  await inbox.keyboard.press('Escape');
  await inbox.mouse.up();
  await expect(grip).toBeVisible();
  await grip.hover();
  await inbox.mouse.down();
  await inbox.mouse.move(580, 420, { steps: 10 });
  const target = inbox.locator('[data-inbox-drop]').first();
  await expect(target).toBeVisible();
  await expect(inbox.locator('.desk-dialog')).toBeHidden();
  const box = await target.boundingBox();
  if (!box) throw Error('Missing target');
  await inbox.mouse.move(box.x + 50, box.y + 55, { steps: 10 });
  await inbox.mouse.up();
  await button(inbox, 'Auftraggeber').click();
  await shot(inbox, 'readRole');
  await inbox.locator('.desk-scope').click();
  await expect(inbox.locator('.desk-scope')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await shot(inbox, 'readScope');
  await button(inbox, 'Anderes Profil').click();
  await expect(target).toBeVisible();
  expect((await backend.effects()).targets).toHaveLength(0);
  await profiles.goto(origin + '/?view=profiles');
  await profiles
    .getByRole('button', { name: /Studio West.*Bearbeiten/ })
    .click();
  await button(profiles, 'Forum').click();
  await profiles
    .locator('nav')
    .getByRole('button', { name: 'Vorschau' })
    .click();
  await expect(
    profiles.getByText('Keine Änderungen.', { exact: true }),
  ).toHaveCount(0);
  await shot(profiles, 'motifDiff');
  console.log(
    'Reader drag cancellation, role choice, scope, back, motif-only change',
  );
}

async function checkHover(inbox: Page, profiles: Page) {
  const gradient = async (item: Locator, part: string) => {
    await item.hover();
    await expect
      .poll(() => item.evaluate((el) => getComputedStyle(el).backgroundImage))
      .toContain(part);
    console.log('gradient', part);
  };
  await backend.call('save', {
    profile: {
      id: '',
      revision: 0,
      scope: mandate,
      name: 'Farbstudie',
      icon: 'studio',
      color: 'clay',
      draft: false,
      accounts: backend.accounts,
      labels: [
        {
          id: crypto.randomUUID(),
          kind: 'role',
          active: true,
          name: 'Werkstatt',
          icon: 'industry',
          color: 'clay',
          related: [],
        },
      ],
      companies: [],
      contacts: [],
      domains: [],
      excluded: [],
    },
  });
  await backend.addMail('Prüfung der Verläufe', 0);
  await profiles.goto(origin + '/?view=profiles');
  await inbox.goto(origin + '/');
  await gradient(profiles.locator('.desk-primary'), '115deg');
  await profiles
    .getByRole('button', { name: /Farbstudie.*Bearbeiten/ })
    .click();
  await gradient(profiles.locator('nav button').nth(1), '115deg');
  await gradient(button(profiles, 'Weiter'), '115deg');
  await gradient(button(profiles, 'Forum'), '115deg');
  await gradient(inbox.locator('header button').first(), 'radial-gradient');
  await inbox.locator('.desk-item').first().dblclick();
  const pull = inbox.locator('.desk-pull');
  await gradient(pull, '180px 110px');
  expect(
    await pull.evaluate((el) => el.style.getPropertyValue('--mx')),
  ).toMatch(/px$/);
  await inbox.keyboard.press('Escape');
  await inbox.locator('[data-inbox-drop]').first().click();
  await gradient(button(inbox, 'Werkstatt'), '105deg');
  await button(inbox, 'Werkstatt').click();
  await gradient(button(inbox, 'Werkstatt'), '115deg');
  await gradient(inbox.locator('.desk-scope'), '105deg');
  await gradient(button(inbox, 'Zuordnung prüfen'), '115deg');
  console.log('Profile and mail gradients verified through nested controls');
}

async function checkLayout(inbox: Page, profiles: Page) {
  const only = process.env.C_LAYOUT_ONLY?.split(',');
  const misses: string[] = [];
  for (const [icon, name] of [
    ['sales', 'Nordvertrieb'],
    ['studio', 'Kreativstudio'],
    ['private', 'Persönlich'],
    ['law', 'Recht'],
    ['camera', 'Fotoprojekte'],
  ]) {
    await backend.call('save', {
      profile: {
        id: '',
        revision: 0,
        scope: mandate,
        name,
        icon,
        color: 'copper',
        draft: false,
        accounts: backend.accounts,
        labels: [],
        companies: [],
        contacts: [],
        domains: [],
        excluded: [],
      },
    });
    await backend.addMail('Kompakt · ' + name, 0);
  }
  async function measure(page: Page, name: string) {
    if (only && !only.includes(name)) return;
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(280);
    const metrics = await page.evaluate(() => {
      const parent = document.querySelector('[data-slot=app-content]')!;
      return [
        parent.scrollHeight - parent.clientHeight,
        parent.scrollWidth - parent.clientWidth,
      ];
    });
    console.log('LAYOUT', name, ...metrics);
    if (metrics.some((n) => n > 1)) misses.push(name);
    if (process.env.C_VIEWS_DIR)
      await page.screenshot({
        path: join(process.env.C_VIEWS_DIR, name + '.png'),
      });
  }
  for (const page of [profiles, inbox]) {
    await page.setViewportSize({ width: 1280, height: 752 });
    await page.goto(
      origin + (page === profiles ? '/?view=profiles&layout' : '/?layout'),
    );
    await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('#root')!;
      root.dataset.slot = 'app-content';
      root.style.cssText =
        'width:calc(100% - 220px);height:calc(100dvh - 72px);overflow:auto';
    });
  }
  const card = profiles.getByRole('button', {
    name: /Nordvertrieb.*Bearbeiten/,
  });
  await card.waitFor();
  await inbox.locator('[data-inbox-drop]').first().waitFor();
  if (only?.includes('narrow')) {
    for (const page of [profiles, inbox]) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => {
        document.querySelector<HTMLElement>('body > header')!.style.display =
          'none';
        document.querySelector<HTMLElement>('#root')!.style.cssText =
          'width:100%;';
      });
      await expect(page.locator('#root h1')).toBeVisible();
      await expect(page.locator('#root header button').first()).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
    }
    await expect(inbox.locator('#root header select')).toBeVisible();
    await expect(
      inbox.getByRole('button', { name: 'Profil anlegen' }),
    ).toHaveCount(0);
    console.log('LAYOUT narrow toolbar fallback');
    return;
  }
  if (!only) {
    await expect(
      inbox.getByRole('button', { name: 'Profil anlegen' }),
    ).toHaveCount(0);
    await expect(inbox.locator('header select')).toBeVisible();
    await expect(inbox.locator('header button')).toBeVisible();
    await expect(profiles.locator('header button')).toBeVisible();
    await expect(profiles.locator('#root header')).toHaveCount(0);
    await expect(inbox.locator('#root header')).toHaveCount(0);
  }
  if (only?.includes('panels')) {
    for (const label of [
      'Teamzuständigkeit',
      'Arbeit im Profil',
      'Zugeordnete Nachrichten und Verlauf',
      'Profile',
    ]) {
      const tab = profiles.getByRole('button', { name: label, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
      if (label === 'Profile') await expect(card).toBeVisible();
      else
        await expect(
          profiles.locator('[data-slot=card-title]:visible').first(),
        ).toBeVisible();
    }
    console.log('LAYOUT panels navigable');
  }
  await measure(profiles, 'catalog');
  await measure(inbox, 'inbox');
  if (!only || only.includes('glow')) {
    const paint = () =>
      card
        .locator('.desk-tile')
        .evaluate((e) => getComputedStyle(e).backgroundImage);
    const resting = await paint();
    await card.hover({ position: { x: 50, y: 45 } });
    await measure(profiles, 'glow');
    const hovered = await paint();
    if (hovered === resting) misses.push('tile-fill');
    console.log('LAYOUT paint', resting, hovered);
  }
  await card.click();
  await measure(profiles, 'design');
  for (const [label, name] of [
    ['Datenquellen', 'sources'],
    ['Relevanz', 'relevance'],
  ]) {
    await profiles.locator('nav').getByRole('button', { name: label }).click();
    await measure(profiles, name);
  }
  await button(profiles, 'Abbrechen').click();
  await profiles
    .locator('header')
    .getByRole('button', { name: 'Profil anlegen' })
    .click();
  await measure(profiles, 'create');
  await profiles
    .getByRole('button', { name: /Kreativstudio.*Vorlage/ })
    .click();
  await profiles.locator('.desk-tile').first().waitFor();
  await measure(profiles, 'transfer');
  await inbox.locator('[data-inbox-drop]').first().click();
  await inbox.locator('.desk-scope').click();
  await measure(inbox, 'expanded');
  console.log('LAYOUT differences', misses.join(','));
  expect(misses).toEqual([]);
}
