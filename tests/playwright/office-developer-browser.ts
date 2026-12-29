import { chromium, expect } from '@playwright/test';
import type { TestApp } from '@nocobase/app-testing/server';
import {
  origin,
  flows,
  type editorSession,
} from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
import { flowVersion } from '../../server/providers/crm/office-flows.js';

// Only reuse static assets within this test module. Each case still owns its
// SQLite app, authorization, HTTP handler and clean browser session.
let bundle: Awaited<ReturnType<typeof buildOffice>> | undefined;

export async function planInShell(
  app: TestApp,
  session: Awaited<ReturnType<typeof editorSession>>,
  profileId: string,
  task: {
    goal: string;
    clarification: string;
    period: string;
    name: RegExp;
    conditions: RegExp[];
  },
  revoke: () => Promise<void>,
) {
  if (bundle?.base !== app.publicBasePath.replace(/\/$/u, '') + '/')
    bundle = await buildOffice(app, 'de-DE');
  const surface = bundle;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 840 },
      hasTouch: true,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    const { unexpected } = await mountOffice(page, app, surface, session);
    const versions = async () =>
      flowVersion
        .array()
        .parse((await (await session.fetch(flows)).json()).data)
        .filter((f) => f.definition.profileId === profileId);
    const click = async (name: string) =>
      page.getByRole('button', { name, exact: true }).click();
    const input = page.locator('#guide-search');
    const answer = page.getByRole('textbox', { name: 'Deine Antwort' });
    const send = 'Mit dieser Antwort weiterplanen';
    const turn = async (button: string) => {
      const response = page.waitForResponse(
        (r) =>
          r.url().endsWith(flows + '/proposal/develop') &&
          r.request().method() === 'POST' &&
          Boolean(r.request().postDataJSON().operationId),
        { timeout: 125000 },
      );
      await click(button);
      const result = await response;
      expect(result.status()).toBe(200);
      return (await result.json()).data;
    };
    await page.goto(origin + surface.base + 'arbeitsprofile');
    await page.getByRole('link', { name: /Synthetische Prüfung/ }).click();
    await expect(page).toHaveURL(
      origin + surface.base + 'ablaeufe?profile=' + profileId,
    );
    await page
      .locator('.launch')
      .first()
      .getByRole('button', { name: 'Mit Agent gestalten' })
      .click();
    await page.locator('.guide-name input').fill('Prüfung');
    await click('Senden · Namen übernehmen');
    await input.fill(task.goal);
    await click('Auftrag mit Modell klären');
    const first = await turn('Modellanfrage bestätigen');
    expect(first.clarification?.kind, first.status + ' ' + first.reason).toBe(
      'threshold',
    );
    await expect(page.getByRole('button', { name: send })).toBeDisabled();
    const initial = task.clarification.replace(/\d+/, '777');
    expect(initial).not.toBe(task.clarification);
    await answer.fill(initial);
    expect((await turn(send)).clarification?.kind).toBe('period');
    await expect(answer).toHaveValue('');
    await answer.fill('Nur die letzten 99 Tage.');
    await click('Fachliche Antwort ändern 1');
    await expect(answer).toHaveValue(initial);
    await answer.fill(task.clarification);
    const corrected = await turn(send);
    expect(corrected.clarification).toMatchObject({
      kind: 'period',
      previous: [{ criterion: 'threshold', answer: task.clarification }],
    });
    await expect(answer).toHaveValue('');
    await page.setViewportSize({ width: 390, height: 844 });
    await answer.tap();
    await answer.fill(task.period);
    const result = await turn(send);
    expect(result.status, result.reason).toBe('preview');
    expect(result.review.preview.ok).toBe(true);
    const definition = result.review.definition;
    expect(
      definition.steps
        .map((step: { instruction: string }) => step.instruction)
        .join(' '),
    ).not.toMatch(/777|99 Tage/);
    expect(definition.name).toMatch(task.name);
    for (const condition of task.conditions)
      expect(definition.steps[0].instruction).toMatch(condition);
    expect(await versions()).toHaveLength(0);
    await click('Weiter zum nächsten Bereich');
    await click('Geprüfte Änderung in den Entwurf übernehmen');
    await click('Entwurf hier prüfen');
    expect(await versions()).toHaveLength(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(391);
    await page
      .getByRole('button', { name: 'Geprüften Entwurf speichern' })
      .tap();
    await page
      .getByRole('button', { name: 'Mit Agent bearbeiten' })
      .first()
      .waitFor();
    const saved = await versions();
    expect(saved).toHaveLength(1);
    expect(saved[0].revision).toBe(1);
    expect(saved[0].active).not.toBe(true);
    expect(saved[0].definition).toEqual(definition);
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.reload();
    await page.locator('[data-flow-entry="automation-existing"]').click();
    await expect(page.locator('.saved-workspace')).toContainText(
      definition.name,
    );
    await page
      .getByRole('button', { name: 'Mit Agent bearbeiten' })
      .first()
      .click();
    await expect(page.getByText(/Gespeicherte Fassung · V1/)).toBeVisible();
    await revoke();
    await input.fill('Ändere den Zeitraum auf sieben Tage.');
    await click('Auftrag mit Modell klären');
    const denied = await turn('Modellanfrage bestätigen');
    expect(denied.status).toBe('blocked');
    expect(denied).not.toHaveProperty('changes');
    expect(await versions()).toEqual(saved);
    expect(unexpected).toEqual([]);
  } finally {
    await browser.close();
  }
}
