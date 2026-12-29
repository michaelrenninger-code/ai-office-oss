import { chromium, expect } from '@playwright/test';
import { chooseTransferValue } from './transfer-select.js';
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
import { version, targetTable } from './office-preview-action-data.js';

const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'synthetic-preview-transport',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          importer &&
          /\/(office-launch|office-trial|office-trial-history|office-calendar-target|office-calendar-reservation|office-date)\.tsx$/.test(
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
      input: 'tests/playwright/office-preview-action-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');

const browser = await chromium.launch();
const origin = 'https://office-action.invalid';
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const requests: z.infer<typeof dispatchInput>[] = [];
  const calendarReads: string[] = [];
  const history: z.infer<typeof trialEntry>[] = [];
  const definition = flowDefinition.parse(version.definition);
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
      return reply(history);
    if (url.pathname === '/systemSettings/officeFlows/calendarTarget') {
      const current = requests.at(-1)!;
      const { flowId, profileId, revision, eventId } = current;
      const body = request.postDataJSON();
      const snapshot = 'c'.repeat(64);
      expect(body.trial).toEqual({ flowId, profileId, revision, eventId });
      expect(body.target).toBe('own-crm-tasks');
      if (body.action === 'readback') expect(body.snapshot).toBe(snapshot);
      calendarReads.push(body.action);
      return reply({
        action: body.action,
        target: body.target,
        snapshot,
        checkedAt: '2026-04-10T12:00:00Z',
        slot: {
          startAt: '2026-04-10T13:00:00Z',
          endAt: '2026-04-10T13:30:00Z',
          localStart: '2026-04-10T15:00:00+02:00',
          localEnd: '2026-04-10T15:30:00+02:00',
          zone: 'Europe/Berlin',
          minutes: 30,
        },
        taskPoints: 'noneVisible',
        availability: 'unknown',
        reservation: 'blocked',
        blocker: 'nativeTaskCalendarHasNoReservationIntervals',
      });
    }
    if (url.pathname !== '/systemSettings/officeFlows/dispatch')
      return route.abort();
    const input = dispatchInput.parse(request.postDataJSON());
    const { sequence, startView, ...trial } = input;
    if (
      sequence !== version.sequence ||
      startView !== undefined ||
      input.revision !== version.revision
    )
      return route.fulfill({ status: 409 });
    requests.push(input);
    const data = evaluateTrial(
      definition,
      trialInput.parse(trial),
      new Date(Date.UTC(2026, 3, 10, 12, 0, requests.length)).toISOString(),
      undefined,
      false,
      [targetTable],
    );
    history.unshift({ ...data, eventId: input.eventId });
    return reply(data);
  });
  await page.goto(origin);
  for (const file of output.output) {
    if (file.type === 'asset' && file.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(file.source) });
    if (file.type === 'chunk')
      await page.addScriptTag({ content: file.code, type: 'module' });
  }
  await page.getByText('Ereignisprobe öffnen').click();
  await page.locator('[data-ak="event"]').click();
  const form = page.locator('[data-trial]');
  const choose = form.getByRole('combobox', { name: 'Aktionsvorschau' });
  const readback = form.getByRole('combobox', {
    name: 'Synthetische Rücklese',
  });
  expect(requests).toHaveLength(0);
  const run = async (status: string, action: string) => {
    const before = requests.length;
    await form.getByRole('button', { name: 'Test auslösen' }).click();
    await expect
      .poll(() => requests.length, { message: 'Requests for ' + action })
      .toBe(before + 1);
    await expect(form.locator('[data-result]'), action).toHaveAttribute(
      'data-result',
      status,
    );
    expect(requests.at(-1)).toMatchObject({
      trigger: 'E-Mail eingegangen',
      revision: 3,
      actionPreview: { action },
      triggerFacts: { sourceId: 'test-mailbox', version: 'test-v1' },
    });
  };
  for (const action of [
    'archive',
    'order',
    'recognize',
    'forward',
    'reserve',
    'reply',
  ]) {
    await chooseTransferValue(choose, action);
    await expect(readback).toHaveAttribute('data-value', 'missing');
    if (action === 'archive' || action === 'order')
      await form.getByLabel('Dateiname', { exact: true }).fill('Test.pdf');
    if (action === 'archive') {
      await run('blocked', action);
      await expect(form.locator('[data-result]')).toContainText(
        'Keine Rücklese',
      );
    }
    await chooseTransferValue(readback, 'matching');
    if (action === 'reserve') {
      const available = form.getByRole('combobox', {
        name: 'Verfügbarkeit im Testkalender',
      });
      await chooseTransferValue(available, 'absent');
      await run('blocked', action);
      await expect(form.locator('[data-result]')).toContainText('abwesend');
      await expect(form.getByText('Aufgabenzeitpunkte prüfen')).toHaveCount(0);
      await chooseTransferValue(available, 'available');
    }
    await run('completed', action);
    if (action === 'reserve') {
      expect(calendarReads).toEqual([]);
      await form.getByText('Aufgabenzeitpunkte prüfen').click();
      await expect(form.getByText(/Reservierung gesperrt/)).toBeVisible();
      await form.getByText('Stand erneut abgleichen').click();
      await expect.poll(() => calendarReads).toEqual(['check', 'readback']);
    }
    const shown = form.locator('[data-action-preview="' + action + '"]');
    await expect(shown).toContainText('Rücklese bestätigt');
    await expect(shown).toContainText('Ablaufrevision 3');
    await expect(shown).toContainText('Echte Zielübergabe gesperrt');
  }
  await form.getByRole('button', { name: 'Testprotokoll öffnen' }).click();
  await form
    .getByRole('button', {
      name: /Erfolgreich.*Synthetische Rücklese bestätigt/,
    })
    .first()
    .click();
  await expect(
    form.locator('[data-history] [data-action-preview="reply"]'),
  ).toContainText('Versand separat beauftragen');
  expect(
    await page
      .locator('.aWork')
      .evaluate((work) => work.scrollWidth - work.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
  console.log(
    'Six revision-bound action previews and their synthetic readback checked in Chromium.',
  );
} finally {
  await browser.close();
}
