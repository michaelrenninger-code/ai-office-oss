import { chromium, expect } from '@playwright/test';
import { chooseTransferOption } from './transfer-select.js';
import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { flowDefinition } from '../../server/providers/crm/office-flows.js';
import {
  evaluateTrial,
  trialInput,
  type trialEntry,
} from '../../server/providers/crm/office-trials.js';
import { dispatchInput } from '../../server/providers/crm/office-state.js';
import type { z } from 'zod';
import { versions, corrected } from './office-launch-data.js';

const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'synthetic-launch-transport',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          importer &&
          /\/(office-launch|office-trial|office-trial-history|office-calendar-target|office-date)\.tsx$/.test(
            importer,
          ) &&
          (/\/api\.js$/.test(id) || id === '#components/crm/api')
        )
          return resolve('tests/playwright/office-launch-adapters.ts');
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/office-launch-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');

const browser = await chromium.launch();
const origin = 'https://office-launch.invalid';
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const requests: z.infer<typeof dispatchInput>[] = [];
  const history = new Map<string, z.infer<typeof trialEntry>[]>();
  let responseHeld = false;
  let releaseResponse: (() => void) | undefined;
  const release = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  let revisionTwo = false;
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const reply = (data: unknown) => route.fulfill({ json: { data } });
    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="de"><body class="office-surface"><div id="root"></div></body></html>',
      });
    if (url.pathname === '/users/me/preferences') return reply({});
    if (
      url.pathname === '/systemSettings/officeFlows/trial' &&
      request.method() === 'GET'
    )
      return reply(
        history.get(
          url.searchParams.get('flowId') +
            ':' +
            url.searchParams.get('revision'),
        ) ?? [],
      );
    if (url.pathname !== '/systemSettings/officeFlows/dispatch')
      return route.abort();
    const input = dispatchInput.parse(request.postDataJSON());
    requests.push(input);
    const version = (revisionTwo ? versions.map(corrected) : versions).find(
      (v) => v.flowId === input.flowId,
    );
    if (
      !version ||
      version.revision !== input.revision ||
      version.sequence !== input.sequence ||
      (input.trigger !== version.definition.event && input.trigger !== 'manual')
    )
      return route.fulfill({ status: 409 });
    const key = input.flowId + ':' + input.revision;
    const at = new Date(
      Date.UTC(2026, 9, 25, 12, 0, requests.length),
    ).toISOString();
    const data = evaluateTrial(
      flowDefinition.parse(version.definition),
      trialInput.parse({
        flowId: input.flowId,
        profileId: input.profileId,
        revision: input.revision,
        eventId: input.eventId,
        trigger: input.trigger,
        source: input.source,
        facts: input.facts,
        eventFacts: input.eventFacts,
        triggerFacts: input.triggerFacts,
        modelReply: input.modelReply,
      }),
      at,
    );
    history.set(key, [
      { ...data, eventId: input.eventId },
      ...(history.get(key) ?? []),
    ]);
    if (input.source === 'Verzögerte Probe') {
      responseHeld = true;
      await release;
    }
    return reply(data);
  });
  await page.goto(origin);
  for (const file of output.output) {
    if (file.type === 'asset' && file.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(file.source) });
    if (file.type === 'chunk')
      await page.addScriptTag({ content: file.code, type: 'module' });
  }
  const launch = page.locator('.aTools');
  const form = launch.locator('[data-trial]');
  await launch.getByText('Ereignisprobe öffnen').click();
  const pick = launch.getByLabel('Ereignis', { exact: true });
  const open = async (event: string) => {
    const before = requests.length;
    await chooseTransferOption(pick, event);
    const action = launch.locator('[data-ak="event"]');
    await expect(action).toHaveCount(1);
    await expect(action).toHaveText('Probe ' + event);
    await action.click();
    await expect(
      form.getByRole('button', { name: 'Test auslösen' }),
    ).toBeVisible();
    expect(requests).toHaveLength(before);
  };
  const run = async (status: string) => {
    const prior = requests.length;
    await form.getByRole('button', { name: 'Test auslösen' }).click();
    await expect(form.locator('[data-result]')).toHaveAttribute(
      'data-result',
      status,
    );
    expect(requests).toHaveLength(prior + 1);
    const input = requests.at(-1)!;
    expect(input.startView).toBeUndefined();
    return input;
  };
  for (const version of versions) {
    const event = version.definition.event;
    await open(event);
    if (event === 'E-Mail gesendet') {
      expect((await run('ignored')).triggerFacts).toMatchObject({
        kind: 'mail',
        direction: 'in',
      });
      await chooseTransferOption(
        form.getByLabel('Richtung der Testnachricht'),
        'Gesendet',
      );
    } else if (event === 'Datei') {
      await form
        .getByLabel('Quellkennung', { exact: true })
        .fill('fremder-ordner');
      const denied = await run('ignored');
      expect(denied.eventFacts?.fileSource).toBe('fremder-ordner');
      await form
        .getByLabel('Quellkennung', { exact: true })
        .fill('test-folder');
    } else if (event === 'Zeitplan') {
      await form
        .getByLabel('Prüfzeitpunkt mit UTC-Offset')
        .fill('2026-10-25T01:30:00Z');
      await run('ignored');
      await form
        .getByLabel('Prüfzeitpunkt mit UTC-Offset')
        .fill('2026-10-25T00:30:00Z');
    }
    const input = await run('completed');
    expect(input).toMatchObject({
      trigger: event,
      revision: 1,
      sequence: 1,
      flowId: version.flowId,
    });
    expect(input.triggerFacts).toBeDefined();
    await expect(
      form.getByText('Synthetischer Beleg', { exact: true }).last(),
    ).toBeVisible();
  }
  await form.getByRole('button', { name: 'Testprotokoll öffnen' }).click();
  await form
    .getByRole('button', { name: /Erfolgreich.*Frist erreicht/ })
    .click();
  await expect(form.locator('[data-history]')).toContainText(
    'Berechnetes Fristende',
  );
  await expect(form.locator('[data-history]')).toContainText('operator-a');
  await expect(form.locator('[data-history]')).not.toContainText('test-thread');
  await launch.getByText('Ereignisprobe öffnen').click();
  await expect(
    form.getByRole('button', { name: 'Test auslösen' }),
  ).not.toBeVisible();
  await launch.getByText('Ereignisprobe öffnen').click();
  await expect(form.locator('[data-history]')).toContainText('operator-a');

  await form.getByLabel('Musterereignis').fill('Verzögerte Probe');
  await form.getByRole('button', { name: 'Test auslösen' }).click();
  await expect.poll(() => responseHeld).toBe(true);
  revisionTwo = true;
  await page.getByText('Testfassung 2 laden').click();
  releaseResponse?.();
  await expect(form).toHaveCount(0);
  await launch.getByText('Ereignisprobe öffnen').click();
  await open('Antwort fehlt');
  await expect(form).not.toContainText('Verzögerte Probe');
  await expect(form.getByLabel('Zuständige Person (Testkennung)')).toHaveValue(
    'operator-b',
  );
  expect(await run('completed')).toMatchObject({
    revision: 2,
    sequence: 2,
    triggerFacts: { owner: 'operator-b' },
  });
  await page.getByText('Historie Fassung 1').click();
  const historical = page.getByRole('region', { name: 'Archivierte Fassung' });
  await historical
    .getByRole('button', { name: 'Testprotokoll öffnen' })
    .click();
  await expect(historical.locator('[data-history]')).toHaveAttribute(
    'data-history',
    '2',
  );
  await historical
    .getByRole('button', { name: /Erfolgreich.*Frist erreicht/ })
    .first()
    .click();
  await expect(historical.locator('[data-history]')).toContainText(
    'operator-a',
  );
  await expect(historical).not.toContainText('operator-b');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(
    await page
      .locator('.aWork')
      .evaluate((work) => work.scrollWidth - work.clientWidth),
  ).toBeLessThanOrEqual(1);

  await page.getByText('Unternehmensansicht').click();
  await expect(launch.getByText('Ereignisprobe öffnen')).toHaveCount(0);
  await launch.locator('[data-ak="start"]').click();
  await expect(launch.getByRole('status')).toContainText('Probe abgeschlossen');
  expect(requests.at(-1)).toMatchObject({
    trigger: 'manual',
    startView: 9,
    revision: 2,
  });
  expect(requests.at(-1)?.triggerFacts).toBeUndefined();
  expect(errors).toEqual([]);
  console.log(
    'Six shared launches, three corrections, late response, historical reopening and Companies start verified in Chromium.',
  );
} finally {
  await browser.close();
}
