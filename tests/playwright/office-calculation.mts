import { assertReviewLayout } from './office-review-layout.mjs';
import { chromium, expect } from '@playwright/test';
import { startCoding06Activated } from '../logic/helpers/coding06-activated.js';
import {
  changedInputs,
  practiceCases,
} from '../logic/helpers/coding06-cases.js';
import { calculationText } from '../../client/locales/office-calculation.js';
import { businessReviewText } from '../../client/locales/office-business-review.js';
import { evidenceText } from '../../client/locales/office-evidence-input.js';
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
      viewport: { width: 1280, height: 850 },
    });
    page.setDefaultTimeout(7500);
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
    const posted: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes('/officeFlows/'))
        posted.push(r.url().split('/').at(-1)!);
    });
    const text = calculationText('de-DE'),
      copy = businessReviewText('de-DE'),
      input = evidenceText('de-DE');
    const dialog = page.getByRole('dialog', { name: text('start') });
    const button = (name: string) =>
      dialog.getByRole('button', { name, exact: true });
    const search = page.getByRole('searchbox', { name: text('search') });
    const fits = async () =>
      expect(
        await dialog
          .locator('.office-single-body')
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    await page.route('**/api/systemSettings/officeFlows', (route) =>
      route.fulfill({ json: { data: [] } }),
    );
    await page.goto(origin + surface.base);
    const setup = page.getByRole('link', { name: text('setup') });
    await expect(setup).toBeVisible();
    await expect(setup).toHaveAttribute('href', /\/ablaeufe$/u);
    await expect(page.locator('[data-calculate]')).toHaveCount(0);
    await page.unroute('**/api/systemSettings/officeFlows');
    await page.reload();
    await page
      .getByRole('button', { name: new RegExp(text('title') + ' · 9') })
      .click();
    await search.fill('missing-flow');
    await expect(page.getByText(text('empty'))).toBeVisible();
    await search.press('Escape');
    await expect(search).toHaveValue('');
    expect(business).toHaveLength(9);
    for (const [index, { id, flowId, version }] of business.entries()) {
      const sample = practiceCases[id],
        change = changedInputs[id];
      const width = [320, 375, 390, 1280][index % 4];
      await page.setViewportSize({ width, height: 800 });
      await search.fill(version.definition.name);
      const start = page.locator('[data-calculate="' + flowId + '"]:visible');
      await start.focus();
      await start.press('Enter');
      await expect(dialog).toContainText(version.definition.name);
      await fits();
      const run = async (source: object, branch: string) => {
        await button(input.label('pasteJson')).click();
        await dialog
          .getByRole('textbox', { name: input.label('pasteJson') })
          .fill(JSON.stringify(source));
        await button(input.label('editFields')).click();
        if (id === 'np-visit-change' && branch === sample.branch) {
          const calendar = dialog
            .getByRole('button', {
              name: new RegExp(input.label('chooseDate')),
            })
            .first();
          const day = dialog
            .getByRole('textbox', { name: input.field('day'), exact: true })
            .first();
          const originalDay = await day.inputValue();
          await calendar.click();
          const selected = page
            .locator('[data-slot=calendar] [aria-selected=true] button')
            .first();
          await expect(selected).toBeVisible();
          await selected.click({ timeout: 3000 });
          await expect(calendar).toBeFocused();
          // Selecting the current date clears it. Restore the original
          // explicitly and exercise a keyboard date edit in the same form.
          await day.fill(originalDay);
          await expect(day).toHaveValue(originalDay);
        }
        await fits();
        await button(copy.label('previewAction')).click();
        await fits();
        await expect(button(text('evaluate'))).toBeVisible();
        const [response] = await Promise.all([
          page.waitForResponse((r) =>
            r.url().endsWith('/officeFlows/calculate'),
          ),
          button(text('evaluate')).click(),
        ]);
        expect(response.status()).toBe(200);
        expect((await response.json()).data.review.branch).toBe(branch);
        await expect(dialog).toContainText(copy.branch(branch));
        await fits();
        const details = button(text('evidenceDetails'));
        await expect(details).toHaveAttribute('aria-expanded', 'false');
        await details.press('Enter');
        await expect(button(text('summary'))).toHaveAttribute(
          'aria-expanded',
          'true',
        );
        await fits();
        if (branch === sample.branch) {
          const groups = dialog.locator('.office-outcome-group');
          const triggers = groups.locator(
            ':scope > button[data-slot=collapsible-trigger]',
          );
          const count = await triggers.count();
          for (let index = 0; index < count; index++) {
            const item = triggers.nth(index);
            if ((await item.getAttribute('aria-expanded')) === 'false')
              await item.click();
            await expect(item).toHaveAttribute('aria-expanded', 'true');
          }
          await button(text('summary')).focus();
          for (const viewport of [390, 1440, 320]) {
            await page.setViewportSize({ width: viewport, height: 860 });
            await fits();
            await expect(
              dialog.locator('.office-outcome-context'),
            ).toBeVisible();
            await assertReviewLayout(dialog);
            const overflow = await dialog
              .locator(
                '.office-outcome-layout, .office-outcome-group, .office-outcome-group li',
              )
              .evaluateAll((nodes) =>
                nodes.some((node) => node.scrollWidth > node.clientWidth + 1),
              );
            expect(overflow).toBe(false);
            if (count) {
              const side = await dialog
                .locator('.office-outcome-context')
                .boundingBox();
              const first = await groups.first().boundingBox();
              const comparison = await dialog
                .locator('[data-comparison=true]')
                .count();
              if (viewport === 1440 && comparison) {
                expect(first!.y).toBeGreaterThanOrEqual(
                  side!.y + side!.height - 1,
                );
                expect(first!.width).toBeGreaterThan(850);
              } else
                expect(first!.x >= side!.x + side!.width - 1).toBe(
                  viewport === 1440,
                );
              if (id === 'np-calloff') {
                for (const field of [
                  'ordered',
                  'received',
                  'openQuantity',
                  'unbilled',
                  'invoiceStatus',
                  'invoiceDueDate',
                ]) {
                  const offsets = await groups
                    .first()
                    .locator('[data-review-field="' + field + '"]')
                    .evaluateAll((items) =>
                      items.map((item) => item.getBoundingClientRect().x),
                    );
                  expect(offsets.length).toBe(3);
                  expect(
                    Math.max(...offsets) - Math.min(...offsets),
                  ).toBeLessThan(1);
                }
              }
            }
            if (process.env.OFFICE_PROOF === '1')
              await dialog.screenshot({
                path:
                  'node_modules/.tmp/originals/.original-detail-' +
                  id +
                  '-' +
                  viewport +
                  '.png',
              });
          }
          await page.setViewportSize({ width, height: 800 });
        }
        await page.keyboard.press('Escape');
        await expect(details).toBeFocused();
        await expect(details).toHaveAttribute('aria-expanded', 'false');
        if (process.env.OFFICE_PROOF === '1')
          await dialog.screenshot({
            path:
              'node_modules/.tmp/originals/.original-manual-' +
              id +
              '-' +
              branch +
              '.png',
          });
      };
      await run(sample.source, sample.branch);
      await button(copy.label('edit')).click();
      await run({ ...sample.source, ...change.patch }, change.branch);
      await button(text('compare')).click();
      await expect(dialog).toContainText(copy.branch(sample.branch));
      await fits();
      await button(text('restore')).click();
      await button(input.label('pasteJson')).click();
      expect(
        JSON.parse(
          await dialog
            .getByRole('textbox', { name: input.label('pasteJson') })
            .inputValue(),
        ),
      ).toEqual(sample.source);
      await page.keyboard.press('Escape');
      await button(text('keep')).click();
      await button(text('close')).click();
      await button(text('leave')).click();
      await expect(start).toBeFocused();
      await expect(search).toHaveValue(version.definition.name);
      console.info('PASS', id, width);
    }
    const desk = 'ablaeufe?profile=' + encodeURIComponent(profileId);
    for (const [place, route, view] of [
      ['companies', 'companies', '9'],
      ['mail', 'mail', '5'],
      ['calendar', 'tasks?view=calendar', '12'],
      ['documents', desk, '18'],
      ['calloffs', desk, '17'],
    ]) {
      await page.goto(origin + surface.base + route);
      const trigger = page
        .locator('[data-workplace="' + place + '"]:visible')
        .first();
      await trigger.click();
      for (const v of business.filter(
        (item) => item.version.definition.sourceSettings!.akView === view,
      )) {
        await expect(
          page.locator('[data-calculate="' + v.flowId + '"]:visible'),
        ).toBeVisible();
      }
      await page.locator('[data-calculate]:visible').first().click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      console.info('PASS', place);
    }
    expect(posted).toEqual(Array(18).fill('calculate'));
    // A changed scope must remove the current result and the comparison.
    await page.goto(origin + surface.base);
    await page
      .getByRole('button', { name: new RegExp(text('title') + ' · 9') })
      .click();
    const last = business[0];
    await search.fill(last.version.definition.name);
    await page
      .locator('[data-calculate="' + last.flowId + '"]:visible')
      .click();
    await button(input.label('pasteJson')).click();
    const original = JSON.stringify(practiceCases[last.id].source);
    await dialog
      .getByRole('textbox', { name: input.label('pasteJson') })
      .fill(original);
    await button(copy.label('previewAction')).click();
    await page.route(
      '**/api/systemSettings/officeFlows/calculate',
      (route) => route.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await button(text('evaluate')).click();
    await expect(dialog.getByRole('alert')).toHaveText(text('retry'));
    await button(text('evaluate')).click();
    await expect(dialog).toContainText(
      copy.branch(practiceCases[last.id].branch),
    );
    await page.evaluate(
      (id) =>
        window.dispatchEvent(
          new CustomEvent('office-r14-access-change', { detail: id }),
        ),
      profileId,
    );
    await expect(dialog).toContainText(copy.label('accessChanged'));
    await expect(dialog).not.toContainText(
      copy.branch(practiceCases[last.id].branch),
    );
    await expect(button(copy.label('edit'))).toHaveCount(0);
    console.info('PASS retry and withdrawal');
    expect(errors).toEqual([]);
    expect(unexpected).toEqual([]);
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
