import { chooseTransferValue, openTransferSelect } from './transfer-select.ts';
import { createHash } from 'node:crypto';
import { comparePair } from './office-pixels.mjs';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
// Use a fresh, signed-in, local Chrome context and the verified R14 test package.
// Read the supplied HTML directly from disk. Its script stays outside the application.
export default async function ({
  page: active,
  referenceDirectory = process.env.R,
  scenes = process.env.R14_SCENES?.split(','),
  dark = process.env.R14_DARK === '1',
  dir = process.env.R14_MEASURE ?? 'storage/measure/',
}) {
  const context = active.context();
  const origin = new URL(active.url()).origin;
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Requires local R14 test instance');
  const measure = fs.readFileSync(referenceDirectory + '/messung14.js', 'utf8');
  const sizes = process.env.R14_SIZES
    ? JSON.parse(process.env.R14_SIZES)
    : [
        [1280, 680],
        [320, 640],
        [390, 844],
        [768, 950],
        [1024, 680],
        [1200, 599],
        [1280, 720],
        [1440, 840],
      ];
  const labels = [
    'Abläufe',
    'KI & Modelle',
    'Verbindungen',
    'Mein Profil',
    'Mitteilungen',
    'Team & Rechte',
    'CRM & Daten',
    'Regeln & Freigaben',
    'System & Sicherheit',
  ];
  const seconds = [
    '',
    'Zugänge & Modelle',
    'Dienste & Zugriff',
    'Darstellung & Sprache',
    'Kanäle & Ruhezeiten',
    'Personen & Rollen',
    'Datenarten & Felder',
    'Einzelne Regeln',
    'Schutz & Sitzungen',
  ];
  fs.mkdirSync(dir, { recursive: true });
  const reports = [];
  const html =
    referenceDirectory + '/E01-R14_AI_OFFICE_Einstellungen_Entwurf.html';
  const signature = createHash('sha256')
    .update(fs.readFileSync(html))
    .update(measure)
    .update(fs.readFileSync(new URL(import.meta.url)))
    .update(
      JSON.stringify({
        dark,
        scenes,
        sizes,
        chrome: context.browser()?.version(),
        platform: process.platform,
      }),
    )
    .digest('hex');
  const manifest = dir + '/reference-' + signature + '.json';
  const cached =
    fs.existsSync(manifest) &&
    JSON.parse(fs.readFileSync(manifest, 'utf8')).every(
      ([path, hash]) =>
        fs.existsSync(path) &&
        createHash('sha256').update(fs.readFileSync(path)).digest('hex') ===
          hash,
    );
  const originals = [];
  for (const kind of cached ? ['live'] : ['ref', 'live']) {
    const page = await context.newPage();
    page.setDefaultTimeout(4500);
    const ref = kind === 'ref';
    if (ref) await page.route(/^https?:/, (r) => r.abort());
    else if (dark)
      await page.addInitScript(() =>
        localStorage.setItem('nocobase:main:theme:color-scheme', 'dark'),
      );
    // The local operator has run histories and extra trial drafts. Select the
    // three shipped Firma Nord examples for this fixture without modifying storage.
    if (
      !ref &&
      scenes?.length &&
      scenes.every((k) => k.startsWith('profiles') || k.startsWith('agent-'))
    ) {
      const fixtureIds = new Set([
        'c192eb87-930f-5ba6-8658-7af24b4227f9',
        '030f0262-01c8-5c81-bfe5-36c36968c14d',
        'f2d3980b-61b8-5cef-ac8e-5e1820048c47',
      ]);
      await page.route(
        origin + '/main/api/systemSettings/officeFlows',
        async (route) => {
          if (route.request().method() !== 'GET') return route.abort();
          const response = await route.fetch();
          const { data } = await response.json();
          const selected = data.filter(
            (v) => fixtureIds.has(v.flowId) && v.revision === 1,
          );
          if (selected.length !== 3)
            throw Error('Missing Firma Nord sample drafts');
          await route.fulfill({ json: { data: selected } });
        },
      );
    }
    const home = async () => {
      await page.setViewportSize({ width: 1280, height: 680 });
      if (
        !ref &&
        !(await page.locator('.office-surface .home').count()) &&
        (await page
          .locator('.r14-exit, #path [data-control-id="root"]')
          .count())
      ) {
        await page.locator('.r14-exit, #path [data-control-id="root"]').click();
        return;
      }
      await page.goto(
        ref
          ? pathToFileURL(
              referenceDirectory +
                '/E01-R14_AI_OFFICE_Einstellungen_Entwurf.html',
            ).href
          : origin + '/main/settings',
      );
      if (ref && dark && !(await page.locator('body.dark').count())) {
        await page.locator('[data-control-id=tile][data-id="3"]').click();
        await page
          .getByRole('button', { name: /Darstellung & Sprache/ })
          .first()
          .click();
        await page
          .locator('[data-control-id=fold]')
          .filter({ hasText: 'Darstellung' })
          .first()
          .click();
        await page
          .locator('[data-control-id="pick.theme"][data-id="Dunkel"]')
          .click();
        await page
          .getByRole('button', { name: 'Übernehmen', exact: true })
          .click();
        await page.reload();
      }
      if (dark)
        await page
          .locator(ref ? 'body.dark' : '.office-surface.dark')
          .first()
          .waitFor();
      await page.addScriptTag({ content: measure });
      if (!ref)
        await page
          .locator('#fBadge')
          .filter({ hasText: 'Firma Nord' })
          .waitFor({ timeout: 20000 });
      await page
        .locator(
          ref ? 'button:has-text("Verbindungen")' : '.office-surface .home',
        )
        .first()
        .waitFor();
    };
    const snap = async (label) => {
      if (scenes && !scenes.includes(label)) return;
      await page.mouse.move(1, 1);
      await page.waitForTimeout(180);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await page.evaluate(async () => {
          await globalThis.document.fonts.ready;
          await new Promise((r) =>
            globalThis.requestAnimationFrame(() =>
              globalThis.requestAnimationFrame(r),
            ),
          );
        });
        await page.waitForTimeout(180);
        if (label.endsWith('-hover'))
          await page
            .locator('#dev12 .ddClose, #dev12 [data-dev=close]')
            .first()
            .hover();
        if (label.endsWith('-focus')) {
          await page.locator('#wish12').focus();
          await page.keyboard.press('Tab');
          await page.locator('[data-dev=voice]:focus').waitFor();
        }
        await page.waitForTimeout(220);
        const data = await page.evaluate(() =>
          globalThis.measureR14(globalThis.document),
        );
        const name =
          dir + '/' + kind + '-' + label + '-' + width + 'x' + height;
        fs.writeFileSync(name + '.json', JSON.stringify(data));
        await page.screenshot({ path: name + '.png', animations: 'disabled' });
        if (ref)
          for (const path of [name + '.json', name + '.png'])
            originals.push([
              path,
              createHash('sha256').update(fs.readFileSync(path)).digest('hex'),
            ]);
        if (!ref)
          reports.push(
            await comparePair(
              page,
              dir,
              label + '-' + width + 'x' + height,
              referenceDirectory,
            ),
          );
        if (!ref) {
          const bad = await page.evaluate(() =>
            Array.from(
              globalThis.document.querySelectorAll(
                '.office-surface,#main,#sheet7,.home,.launch,.band13,.top9,.bottom7,.reveal',
              ),
            )
              .filter((e) => e.scrollWidth - e.clientWidth > 2)
              .map((e) => [e.className, e.scrollWidth - e.clientWidth]),
          );
          if (bad.length) console.log(label, width, bad);
        }
      }
      await page.setViewportSize({ width: 1280, height: 680 });
    };
    await home();
    await snap('home');
    if (scenes?.some((k) => k.startsWith('agent-'))) {
      if (ref)
        await page
          .getByRole('button', { name: /KI & Modelle/ })
          .last()
          .click();
      else await page.locator('[data-area="1"]').click();
      await page
        .locator('#f7 [data-f7=agent]')
        .filter({ hasText: 'Auftragsprüfung' })
        .first()
        .click();
      await page.locator('#f7 [data-k=prompt]').first().waitFor();
      await snap('agent-edit');
      const editor = page.locator('#f7');
      if (scenes.includes('agent-model')) {
        const summary = editor.locator(
          '[data-field8=model] [data-slot=collapsible-trigger]',
        );
        await summary.click();
        await snap('agent-model');
        await summary.click();
      }
      if (scenes.includes('agent-preview')) {
        await page.setViewportSize({ width: 390, height: 844 });
        await editor.locator('[data-f7=peek]').click();
        await snap('agent-preview');
        await page.setViewportSize({ width: 390, height: 844 });
        await editor.locator('[data-f7=peek]').click();
        await snap('agent-return');
      }
      await home();
    }
    if (scenes?.some((k) => k.startsWith('profiles'))) {
      await page.locator('#fBadge').click();
      const f = page.locator('#f7');
      await f.locator('[data-f7=profileNew]').waitFor();
      await snap('profiles');
      for (const op of ['profileNew', 'cloneProfile', 'profileEdit', 'mail']) {
        const label = 'profiles-' + op;
        if (!scenes.includes(label)) continue;
        await f
          .locator('[data-f7=' + op + ']')
          .first()
          .click();
        await snap(label);
        await f.locator('[data-f7=back]').first().click();
      }
      await home();
    }
    if (scenes?.some((k) => k.startsWith('dev'))) {
      await page.locator('.startDev12').first().click();
      await page.locator('#wish12').waitFor();
      await snap('dev');
      await snap('dev-focus');
      await snap('dev-hover');
      if (scenes.includes('dev-error')) {
        await page.locator('[data-dev=plan]').click();
        await page.locator('#dev12 .ddAlert').waitFor();
        await snap('dev-error');
      }
      if (
        scenes.some((k) =>
          ['dev-voice', 'dev-demo', 'dev-leave', 'dev-resume'].includes(k),
        )
      ) {
        const dev = (v) => page.locator('#dev12 [data-dev=' + v + ']').first();
        await dev('voice').click();
        await snap('dev-voice');
        await dev('demo').click();
        await snap('dev-demo');
        await dev('close').click();
        await snap('dev-leave');
        await dev('resume').click();
        await snap('dev-resume');
        await dev('close').click();
        await dev('cancel').click();
      } else await page.keyboard.press('Escape');
    }
    if (scenes?.some((k) => k.startsWith('view-'))) {
      await page.locator('#work9').first().click();
      const nav = page.locator('#ak9 [data-r9-control="AK9.field.s.view"]');
      for (let n = 1; n <= 20; n++)
        if (scenes.includes('view-' + n)) {
          const options = await openTransferSelect(nav);
          await options
            .getByRole('option')
            .nth(n - 1)
            .click();
          if (n === 16) await page.locator('#ak9 .floatBox12').waitFor();
          await snap('view-' + n);
          if (n === 16) await page.locator('#ak9 [data-ak=collapse12]').click();
        }
      await page.locator('#ak9 .aTop [data-ak=close]').click();
    }
    if (scenes?.some((k) => k.startsWith('config-'))) {
      await page.locator('#work9').first().click();
      await page.locator('#ak9 .aTop [data-ak=config]').click();
      const pane = page.locator(
        '#ak9 [data-bind="s.config"],#ak9 [data-r9-control="AK9.field.s.config"]',
      );
      for (let n = 1; n <= 9; n++)
        if (scenes.includes('config-' + n)) {
          await chooseTransferValue(pane, String(n));
          await snap('config-' + n);
        }
      await page.locator('#ak9 .aTop [data-ak=close]').click();
    }
    if (scenes?.some((k) => k.startsWith('work'))) {
      await page.locator('#work9').first().click();
      await page.locator('#ak9 [data-ak=mark][data-v="M-82"]').waitFor();
      await snap('work');
      await page.locator('#ak9 [data-ak=mark][data-v="M-82"]').click();
      await snap('work-mark');
      if (scenes.includes('work-more')) {
        await page.locator('#ak9 [data-ak=more]').click();
        await snap('work-more');
        await page.locator('#ak9 [data-ak=more]').click();
      }
      if (scenes.includes('work-why')) {
        const summary = page.locator(
          '#ak9 [data-fold=why] > [data-slot=collapsible-trigger]',
        );
        await summary.click();
        await snap('work-why');
        await summary.click();
      }
      await page.locator('#ak9 [data-ak=chat]').first().click();
      await page.locator('#ak9 .floatBox12').waitFor();
      await snap('work-chat');
      if (scenes.includes('work-answer')) {
        const panel = page.locator('#ak9 .bubble12');
        const act = (op) =>
          panel
            .locator('[data-ak=' + op + ']')
            .first()
            .click();
        await act('tip');
        await snap('work-tip');
        await act('ask');
        await panel.locator('.aResult').first().waitFor();
        await snap('work-answer');
        await act('proof');
        await snap('work-original');
        await act('return');
        await snap('work-return');
      }

      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
    if (scenes?.some((k) => k.startsWith('audit'))) {
      await home();
      await page.locator('header .auditTrigger10').first().click();
      await page
        .locator('#audit10 [data-audit10=run]:enabled')
        .first()
        .waitFor({ timeout: 20000 });
      await snap('audit');
      await page.locator('#audit10 [data-audit10=role]').first().click();
      await snap('audit-role');
      await page.locator('#audit10 [data-audit10=close]').first().click();
    }
    for (let i = 0; i < 9; i++) {
      if (scenes && !scenes.some((k) => k === i + 'a' || k === i + 'b'))
        continue;
      await home();
      if (ref)
        await page
          .getByRole('button', { name: new RegExp(labels[i]) })
          .last()
          .click();
      else await page.locator('[data-area="' + i + '"]').click();
      await snap(i + 'a');
      if (i && (!scenes || scenes.includes(i + 'b'))) {
        if (ref)
          await page
            .getByRole('button', { name: new RegExp(seconds[i]) })
            .first()
            .click();
        else await page.locator('.seg9 nav button').last().click();
        await snap(i + 'b');
      }
    }
    if (ref && originals.length)
      fs.writeFileSync(manifest, JSON.stringify(originals));
    await page.close();
  }
  fs.writeFileSync(dir + '/report.json', JSON.stringify(reports, null, 2));
  console.log(
    'R14',
    reports.length,
    'scenes',
    reports.filter((r) => r.percent < 0.5).length,
    'below 0.5%,',
    reports.filter((r) => !r.measurementCount).length,
    'without adapter deviations',
  );
}
