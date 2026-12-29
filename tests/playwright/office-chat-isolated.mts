import { mkdir } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';

const entry = '/office-chat-harness.js';
const bundle = await build({
  configFile: false,
  envFile: false,
  root: process.cwd(),
  publicDir: false,
  logLevel: 'error',
  plugins: [
    tailwind({ optimize: false }),
    {
      name: 'isolated-chat',
      resolveId(id) {
        if (id === entry) return entry;
      },
      load(id) {
        if (id === entry)
          return `
      import {createElement} from 'react';
      import {createRoot} from 'react-dom/client';
      import '/client/styles.css';
      import Chat from '/client/office-chat/index.tsx';
      import {createChatApi} from '/client/office-chat/transport.ts';
      createRoot(document.getElementById('root')).render(createElement(Chat,{language:'de',logout:()=>{},api:createChatApi('/api')}));
    `;
      },
    },
  ],
  esbuild: { jsx: 'automatic', jsxDev: false },
  build: {
    write: false,
    target: 'esnext',
    minify: false,
    cssCodeSplit: false,
    rollupOptions: { input: entry },
  },
});
if (Array.isArray(bundle) || !('output' in bundle))
  throw Error('Missing chat bundle');
const script = bundle.output.find(
  (file) => file.type === 'chunk' && file.isEntry,
);
const styles = bundle.output.find((file) => file.fileName.endsWith('.css'));
if (script?.type !== 'chunk' || styles?.type !== 'asset')
  throw Error('Missing chat assets');
const base = 'https://chat.invalid';
const path = 'node_modules/.tmp/chat180';
const shots = process.env.OFFICE_PROOF === '1';
if (shots) await mkdir(path, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
try {
  const page = await browser.newPage({
    locale: 'de-DE',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const unexpected: string[] = [];
  const chats = [
    {
      id: '1',
      kind: 'general',
      name: 'Hauptchat',
      profile: 'Nord',
      textAttachment: true,
    },
    {
      id: '2',
      kind: 'specialist',
      name: 'Liefertermine',
      profile: 'Nord',
      textAttachment: true,
    },
  ];
  let populated = true;
  const longName =
    'Liefertermine und voraussichtliche Anlieferung für ' +
    'Wiederbeschaffung und Ersatzteillogistik im Außenlager Nord';
  const dialogue = [
    'Was ist bei der Bestellung vom Dienstag noch offen?',
    'Du hast 22 Tonnen bestellt. Laut deiner Nachricht sind gestern 12 Tonnen eingetroffen.',
    'Wie viel fehlt also noch?',
    'Es fehlen noch 10 Tonnen. Für die erste Lieferung fehlt außerdem die Rechnung.',
    'Wann haben wir die nächste Lieferung vereinbart?',
    'Der Lieferant hat Montagvormittag vorgeschlagen. Eine Bestätigung der Uhrzeit steht noch aus.',
    'Formuliere mir eine kurze Rückfrage dazu.',
    'Können Sie uns bitte die Anlieferung der restlichen 10 Tonnen am Montag bestätigen? Ein ungefähres Zeitfenster hilft uns bei der Planung.',
    'Bitte etwas persönlicher, an Frau Becker.',
    'Guten Morgen Frau Becker,\n\nkönnen Sie mir schon sagen, wann die restlichen 10 Tonnen am Montag bei uns eintreffen? Dann kann ich das Team im Lager informieren.\n\nVielen Dank und herzliche Grüße',
  ];
  const visit = [
    'Frau Winkler hat für Donnerstag zugesagt. Wie viel Zeit soll ich einplanen?',
    'Für ein erstes technisches Gespräch würde ich 45 Minuten vorsehen. Plane weitere 15 Minuten für die Musterbesichtigung ein.',
    'Wie bereite ich das Gespräch am Donnerstag vor?',
    'Für den Besuch bei Frau Winkler fehlen noch die Zeichnung und eine aktuelle Mengenangabe.',
    'Welche Zeichnung soll ich anfordern?',
    'Die Anfrage vom Montag nennt Z42. Lass dir auch den aktuellen Änderungsstand bestätigen.',
    'Welche Fragen sollte ich beim Termin stellen?',
    'Beginne mit dem geplanten Einsatz. Kläre danach, welche Stückzahl für die erste Serie vorgesehen ist und wann die Muster benötigt werden.',
    'Bitte als kurze Gesprächsnotiz.',
    'Besuch am Donnerstag\n\n1. Einsatzbereich und Anforderungen klären.\n2. Zeichnung Z42 mit aktuellem Stand anfordern.\n3. Mustertermin und Stückzahl für die erste Serie vereinbaren.',
  ];
  const notes = Array.from(
    { length: 36 },
    (_, index) =>
      'Position ' +
      (index + 1) +
      ' · ' +
      ['Winkel', 'Träger', 'Flansch', 'Fassung'][index % 4] +
      ' · ' +
      (index + 2) +
      ' Stück, Zeichnungsstand ' +
      ['A', 'B', 'C'][index % 3],
  ).join('\n');
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const reply = (data: unknown) => route.fulfill({ json: { data } });
    if (url.origin === base) {
      if (url.pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/chat.css"><div id="root"></div><script type="module" src="/chat.js"></script>',
        });
      if (url.pathname === '/chat.js')
        return route.fulfill({
          body: script.code,
          contentType: 'text/javascript',
        });
      if (url.pathname === '/chat.css')
        return route.fulfill({
          body: String(styles.source),
          contentType: 'text/css',
        });
      if (url.pathname === '/api/officeChat')
        return reply({ chats: populated ? chats : [] });
      if (url.pathname === '/api/officeChat/message')
        return route.fulfill({ status: 503, json: {} });
      if (url.pathname === '/api/officeChat/history')
        return reply({
          messages: (route.request().postData()?.includes('"id":"1"')
            ? visit
            : dialogue
          ).map((text, i) => ({
            id: String(i),
            role: i % 2 ? 'assistant' : 'user',
            text,
          })),
        });
    }
    unexpected.push(url.pathname);
    return route.abort();
  });
  await page.goto(base);
  const field = page.getByRole('textbox');
  const log = page.getByRole('log');
  const area = page.locator('.office-talk-scroll');
  const fits = async () => {
    await expect(field).toBeInViewport({ ratio: 0.98 });
    await expect(page.getByRole('button', { name: 'Senden' })).toBeInViewport({
      ratio: 0.98,
    });
    await expect(log).toBeVisible();
    expect(
      await area.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
  };
  await fits();
  await area.evaluate((el) => {
    el.scrollTop = 370;
    el.dispatchEvent(new Event('scroll'));
  });
  await page.getByRole('button', { name: 'Zurück zu den Gesprächen' }).tap();
  await page.getByRole('button', { name: 'Liefertermine Nord' }).tap();
  await fits();
  await page.getByRole('button', { name: 'Zurück zu den Gesprächen' }).tap();
  await page.getByRole('button', { name: 'Hauptchat Nord' }).tap();
  await expect
    .poll(() => area.evaluate((el) => el.scrollTop))
    .toBeCloseTo(370, 0);
  await area.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.dispatchEvent(new Event('scroll'));
  });
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [844, 390],
    [768, 1024],
    [1024, 768],
    [1366, 1024],
    [390, 360],
  ]) {
    await page.setViewportSize({ width, height });
    await field.focus();
    await fits();
    await expect
      .poll(() =>
        area.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight),
      )
      .toBeLessThanOrEqual(2);
    if (shots)
      await page.screenshot({
        animations: 'disabled',
        path: path + '/chat-' + width + 'x' + height + '.png',
      });
    console.log('PASS', width, height);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  for (const name of ['Hauptchat', 'Liefertermine']) {
    await field.press('Escape');
    await expect(page.locator('[aria-pressed=true]')).toBeFocused();
    await page.getByRole('button', { name: name + ' Nord' }).press('Enter');
    await expect(
      page.getByRole('heading', { name, exact: true }),
    ).toBeFocused();
    const role = name === 'Hauptchat' ? 'main' : 'specialist';
    const matrix = [
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
    ];
    const capture = async (state: string) => {
      for (const [width, height] of matrix) {
        await page.setViewportSize({ width, height });
        for (const dark of [false, true]) {
          await page.evaluate(
            (value) => document.documentElement.classList.toggle('dark', value),
            dark,
          );
          await fits();
          const id =
            role + '-' + state + '-' + width + '-' + (dark ? 'dark' : 'light');
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve()),
                ),
              ),
          );
          const footer = page.locator('.office-talk-thread footer');
          const scroll = (await area.boundingBox())!;
          const compose = (await footer.boundingBox())!;
          expect(compose.y - scroll.y - scroll.height).toBeGreaterThanOrEqual(
            -1,
          );
          expect(
            await footer.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          if (state === 'file') {
            await expect(
              page.getByRole('button', { name: 'Text beifügen' }),
            ).toBeInViewport({ ratio: 0.98 });
            await expect(
              page.getByRole('button', { name: 'Text entfernen' }),
            ).toBeInViewport({ ratio: 0.98 });
          }
          if (shots)
            await page.screenshot({
              path: path + '/' + id + '.png',
              animations: 'disabled',
            });
          console.log('PASS matrix', id);
        }
      }
      await page.evaluate(() =>
        document.documentElement.classList.remove('dark'),
      );
      await page.setViewportSize({ width: 320, height: 568 });
    };
    await capture('dialog');
    await field.fill('Welche Positionen fehlen?');
    await page.locator('input[type=file]').setInputFiles({
      name: 'Teileliste_Musterfertigung_Werk-Nord_Zeichnungsstand_Abgleich_Lieferpositionen_Quartal-2.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(notes),
    });
    const preview = page.getByRole('region', { name: 'Inhalt der Textdatei' });
    await expect(preview).toBeFocused();
    await capture('file');
    await preview.press('End');
    await fits();
    await page.keyboard.press('Tab');
    const confirm = page.getByRole('button', { name: 'Text beifügen' });
    await expect(confirm).toBeFocused();
    if (shots)
      await page.screenshot({
        animations: 'disabled',
        path: path + '/' + name + '-Anhang.png',
      });
    await confirm.press('Enter');
    await expect(field).toBeFocused();
    await page.getByRole('button', { name: 'Text entfernen' }).press('Enter');
    await expect(field).toBeFocused();
    await field.fill('');
    console.log('PASS keyboard and file review', name);
  }
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await fits();
  await page.setViewportSize({ width: 390, height: 844 });
  await fits();
  if (shots)
    await page.screenshot({ path: path + '/zoom.png', animations: 'disabled' });
  await expect
    .poll(() => field.evaluate((el) => el.clientWidth))
    .toBeGreaterThan(290);
  console.log('PASS text zoom 200%');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', {
      value: 364,
      configurable: true,
    });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect
    .poll(() => field.evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThan(364);
  await field.fill('Kannst du die Mengen prüfen?');
  if (shots)
    await page.screenshot({
      path: path + '/keyboard.png',
      animations: 'disabled',
      clip: { x: 0, y: 0, width: 390, height: 364 },
    });
  console.log('PASS simulated keyboard');
  chats.push(
    ...[
      longName,
      'Angebote',
      'Aufträge',
      'Vertrieb',
      'Besuchsplanung',
      'Rechnungen',
      'Rückfragen',
    ].map((name, i) => ({
      id: String(3 + i),
      kind: 'specialist',
      name,
      profile:
        i === 0
          ? 'Standort West · Betriebskoordination für Warenannahme und Qualitätskontrolle'
          : 'Nord',
      textAttachment: true,
    })),
  );
  await page.reload();
  await page.setViewportSize({ width: 768, height: 1024 });
  await page
    .getByRole('textbox', { name: 'Gespräche suchen' })
    .fill('voraussichtliche');
  await page.getByRole('button', { name: /voraussichtliche/ }).click();
  const question = page.getByRole('textbox', { name: 'Nachricht schreiben' });
  await question.fill('Ist das Zeitfenster bereits bestätigt?');
  await question.press('Control+Enter');
  await expect(page.getByRole('alert')).toContainText('Entwurf');
  for (const [w, h] of [
    [768, 1024],
    [1024, 768],
    [320, 568],
    [844, 390],
  ])
    for (const dark of [false, true]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate((value) => {
        document.documentElement.classList.toggle('dark', value);
      }, dark);
      await expect(question).toBeInViewport({ ratio: 0.98 });
      await expect(
        page.getByRole('button', { name: 'Erneut versuchen' }),
      ).toBeInViewport({ ratio: 0.98 });
      expect(
        await page
          .locator('.office-talk-thread')
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      expect(
        await page
          .locator('nav')
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      if (shots)
        await page.screenshot({
          animations: 'disabled',
          path: path + '/long-' + w + '-' + (dark ? 'dark' : 'light') + '.png',
        });
      console.log('PASS long names', w, dark ? 'dark' : 'light');
    }
  populated = false;
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('kein Chat');
  await expect(page.getByRole('textbox')).toHaveCount(0);
  populated = true;
  await page.getByRole('button', { name: 'Erneut versuchen' }).click();
  await expect(question).toBeVisible();
  expect(unexpected).toEqual([]);
} finally {
  await browser.close();
}
