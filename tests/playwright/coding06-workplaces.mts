import { assertReviewLayout } from './office-review-layout.mjs';
import { calculationText } from '../../client/locales/office-calculation.js';
import { evidenceText } from '../../client/locales/office-evidence-input.js';
import { chromium, expect } from '@playwright/test';
import { startCoding06Activated } from '../logic/helpers/coding06-activated.js';
import {
  changedInputs,
  practiceCases,
} from '../logic/helpers/coding06-cases.js';
import { businessReviewText } from '../../client/locales/office-business-review.js';
import { origin } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

const fixture = await startCoding06Activated();
try {
  const { app, session, business, profileId } = fixture;
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    const page = await browser.newPage({
      locale: 'de-DE',
      viewport: { width: 1440, height: 900 },
    });
    const { unexpected } = await mountOffice(
      page,
      app,
      surface,
      session,
      [],
      false,
      true,
    );
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const text = businessReviewText('de-DE');
    const desk = 'ablaeufe?profile=' + encodeURIComponent(profileId);
    const routes: Record<string, [string, string]> = {
      '5': ['mail', 'mail'],
      '9': ['companies', 'companies'],
      '12': ['tasks?view=calendar', 'calendar'],
      '17': [desk, 'calloffs'],
      '18': [desk, 'documents'],
    };
    expect(business).toHaveLength(9);
    const problems: string[] = [];
    for (const { id, flowId, version } of business) {
      const [route, place] = routes[version.definition.sourceSettings!.akView];
      const example = practiceCases[id];
      try {
        const open = async (history = false) => {
          await page.goto(origin + surface.base + route);
          const trigger = page
            .locator('[data-workplace="' + place + '"]:visible')
            .first();
          await trigger.click({ timeout: 7500 });
          await page
            .locator(
              '[data-' +
                (history ? 'history-for' : 'run') +
                '="' +
                flowId +
                '"]',
            )
            .click();
          return page.getByRole('dialog').last();
        };
        const dialog = await open();
        await expect(dialog).toContainText(version.definition.name);
        await dialog
          .getByRole('button', {
            name: evidenceText('de-DE').label('pasteJson'),
            exact: true,
          })
          .click();
        await dialog
          .locator('textarea')
          .first()
          .fill(JSON.stringify(example.source));
        const button = (key: 'previewAction' | 'confirm') =>
          dialog.getByRole('button', { name: text.label(key), exact: true });
        await button('previewAction').click();
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().endsWith('/officeFlows/dispatch') &&
              r.request().method() === 'POST',
          ),
          button('confirm').click(),
        ]);
        expect(response.status()).toBe(200);
        const { data } = await response.json();
        expect(data.businessReview).toMatchObject({
          branch: example.branch,
          binding: { id },
          source: JSON.stringify(example.source),
        });
        expect(JSON.parse(data.businessReview.result)).toMatchObject({
          ...example.expected,
        });
        await expect(dialog).toContainText(text.branch(example.branch));
        await page.setViewportSize({ width: 320, height: 740 });
        const reopened = await open(true);
        await expect(reopened).toContainText(text.branch(example.branch));
        const copy = calculationText('de-DE');
        await reopened
          .getByRole('button', { name: copy('evidenceDetails') })
          .click();
        await reopened.getByRole('button', { name: copy('technical') }).click();
        await expect(reopened).toContainText(data.businessReview.references[0]);
        await assertReviewLayout(reopened);
        const evidence = evidenceText('de-DE');
        const sourceDetails = reopened.getByRole('button', {
          name: evidence.label('sourceDetails'),
        });
        await sourceDetails.click();
        await expect(sourceDetails).toHaveAttribute('aria-expanded', 'true');
        await reopened
          .getByRole('button', { name: evidence.label('reuseSource') })
          .click();
        await expect(dialog).toContainText(evidence.label('reused'));
        await dialog
          .getByRole('button', { name: evidence.label('pasteJson') })
          .click();
        const excerpt = dialog.locator('textarea').first();
        expect(JSON.parse(await excerpt.inputValue())).toEqual(example.source);
        const change = changedInputs[id];
        const changed = JSON.stringify({ ...example.source, ...change.patch });
        await excerpt.fill(changed);
        await dialog
          .getByRole('button', { name: evidence.label('editFields') })
          .click();
        await button('previewAction').click();
        const [second] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().endsWith('/officeFlows/dispatch') &&
              r.request().method() === 'POST',
          ),
          button('confirm').click(),
        ]);
        expect(second.status()).toBe(200);
        const { data: again } = await second.json();
        expect(again.businessReview.branch).toBe(change.branch);
        expect(JSON.parse(again.businessReview.result)).toMatchObject(
          change.expected,
        );
        expect(again.businessReview.digest).not.toBe(
          data.businessReview.digest,
        );
        await expect(dialog).toContainText(text.branch(change.branch));
        await page.setViewportSize({ width: 1440, height: 900 });
        const finalHistory = await open(true);
        const summaries = finalHistory.getByRole('button', {
          name: copy('evidenceDetails'),
        });
        await expect(summaries).toHaveCount(2);
        await summaries.first().click();
        await summaries.first().click();
        await expect(
          finalHistory.getByRole('button', {
            name: evidence.label('reuseSource'),
          }),
        ).toHaveCount(2);
        console.info('PASS', id, place);
      } catch (e) {
        await page.setViewportSize({ width: 1440, height: 900 });
        problems.push(id);
        console.error(
          'ISSUE',
          id,
          String(e).slice(0, 1600),
          (await page.locator('body').innerText()).slice(0, 320),
          errors.slice(-2),
        );
      }
    }
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 820 });
      await page.goto(
        origin + surface.base + 'tasks?view=calendar&month=2026-10',
      );
      const day = page.locator('button[aria-label^="2026-10-19"]:visible');
      await day.click();
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      await expect(page).toHaveURL(/[?&]day=2026-10-19(&|$)/);
      await page.reload();
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      await page.locator('[data-workplace="calendar"]:visible').first().click();
      await expect(page.locator('[data-run]:visible').first()).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(day).toHaveAttribute('aria-pressed', 'true');
      console.info('PASS calendar return', width);
    }
    expect(errors).toEqual([]);
    expect(unexpected).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
