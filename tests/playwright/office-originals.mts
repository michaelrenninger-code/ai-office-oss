import {
  proof,
  desktopBrowser,
  desktopNavigation,
  desktopCapture,
} from './office-visual-proof.js';
import { assertReviewLayout } from './office-review-layout.mjs';
import { chromium, expect as playwrightExpect } from '@playwright/test';
import { startCoding06Activated } from '../logic/helpers/coding06-activated.js';
import {
  assignedInbox,
  originalTables,
  projectTables,
  bindOriginalCompany,
} from '../logic/helpers/coding06-originals.js';
import { originalScenarios } from '../logic/helpers/coding06-original-scenarios.js';
import { calculationText } from '../../client/locales/office-calculation.js';
import { businessReviewText } from '../../client/locales/office-business-review.js';
import { officeOriginalText } from '../../client/locales/office-original.js';
import { origin } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';
// A full local application build can run concurrently with the other fixtures.
const expect = playwrightExpect.configure({ timeout: 30000 });
const outputDirectory = 'node_modules/.tmp/office-desktop/dialogs';
const fixture = await startCoding06Activated(false);
try {
  const { app, session, business } = fixture;
  const crm = await bindOriginalCompany(fixture);
  const add = await assignedInbox(fixture, crm);
  await add('Kontakt', 'Bitte kontaktieren Sie mich nicht mehr.');
  const table = await originalTables(fixture, crm);
  await projectTables(table);
  const samples = originalScenarios({ fixture, crm, table, add });
  await add('Zeichnung Nord', 'Zeichnungsnummer: Z42\nZeichnungsindex: C');
  const { claim } = await samples.potential();
  await claim('part-class', 'Verbindungselemente', 'company', 'A');
  await samples.campaign();
  await samples.calloff();
  await samples.tour();
  const { certificate } = await samples.batch();
  await certificate('Z4', 'v1', 'C3');
  await samples.price();
  const surface = await buildOffice(app, 'de-DE');
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    for (const lang of ['de-DE', 'en-US', 'zh-CN']) {
      const page = await browser.newPage({
        ...desktopBrowser,
        locale: lang,
        viewport: { width: 1440, height: 900 },
      });
      page.setDefaultTimeout(30000);
      const { unexpected } = await mountOffice(
        page,
        app,
        {
          ...surface,
          html: surface.html.replace(
            '"defaultLocale":"de-DE"',
            '"defaultLocale":"' + lang + '"',
          ),
        },
        session,
        [],
        false,
        true,
      );
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const text = calculationText(lang),
        copy = businessReviewText(lang),
        original = officeOriginalText(lang);
      await desktopNavigation(page, origin + surface.base);
      await page
        .getByRole('button', { name: new RegExp(text('title') + ' · 9') })
        .click();
      const search = page.getByRole('searchbox', { name: text('search') });
      const dialog = page.getByRole('dialog', { name: text('start') });
      const click = (name: string) =>
        dialog.getByRole('button', { name, exact: true }).click();
      for (const [id, initialWidth, branch, label] of [
        [
          'demometal-employer',
          1440,
          'employer-change-unconfirmed',
          /Nora Testperson/u,
        ],
        ['demometal-follow-up', 390, 'follow-up-stopped', /Nora Testperson/u],
        ['demometal-project', 390, 'project-question', /Zeichnung Nord/u],
        ['demometal-potenzial', 1440, 'potential-supported', /Nora Testperson/u],
        ['akquise-ruecklauf', 390, 'review', /Re: Erstkontakt/u],
        ['np-calloff', 390, 'open', /Abrufe/u],
        ['np-visit-change', 1440, 'conflict', /Touren/u],
        ['np-batch', 390, 'match', /L121/u],
        ['np-antwort', 390, 'compared', /Preisbezug/u],
      ] as const) {
        const width = initialWidth;
        const capture = async (label: string) => {
          if (process.env.OFFICE_PROOF !== '1' || lang !== 'de-DE') return;
          const previous = page.viewportSize()!;
          for (const viewport of [320, 390, 1440]) {
            await page.setViewportSize({ width: viewport, height: 820 });
            await proof(page, 'ORIGINAL', id + '-' + label);
          }
          await page.setViewportSize(previous);
        };
        const flow = business.find((v) => v.id === id)!;
        await page.setViewportSize({ width, height: 820 });
        await search.fill(flow.name);
        const start = page.locator(
          '[data-calculate="' + flow.flowId + '"]:visible',
        );
        await start.press('Enter');
        await click(original('find'));
        const item = dialog
          .getByRole('button', {
            name: label,
            pressed: false,
          })
          .and(dialog.locator('[aria-pressed]'));
        await expect(item).toBeVisible();
        await expect(
          dialog.getByRole('button', {
            name: copy.label('previewAction'),
            exact: true,
          }),
        ).toHaveCount(0);
        await capture('Auswahl');
        await item.click();
        await capture('Markiert');
        await click(copy.label('previewAction'));
        await capture('Vorschau');
        const [response] = await Promise.all([
          page.waitForResponse((r) =>
            r.url().endsWith('/officeFlows/calculate'),
          ),
          click(text('evaluate')),
        ]);
        expect(response.request().postDataJSON()).not.toHaveProperty('source');
        expect((await response.json()).data.review.branch).toBe(branch);
        await expect(dialog).toContainText(copy.branch(branch));
        await expect(
          dialog.getByRole('button', { name: original('back'), exact: true }),
        ).toBeEnabled();
        expect(
          await dialog
            .locator('.office-single-body')
            .evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        for (const screenWidth of [320, 1440, 390]) {
          await page.setViewportSize({ width: screenWidth, height: 820 });
          await assertReviewLayout(dialog);
          if (lang === 'de-DE') await proof(page, 'ORIGINAL', id + '-Ergebnis');
          const pane = dialog.locator('.office-single-body');
          const overflow = await pane.evaluate((el) => ({
            x: el.scrollWidth - el.clientWidth,
            y: el.scrollHeight - el.clientHeight,
          }));
          expect(overflow.x).toBeLessThanOrEqual(1);
          expect(
            overflow.y,
            id + ' ' + lang + ' ' + screenWidth,
          ).toBeLessThanOrEqual(1);
          if (lang === 'de-DE' && (await desktopCapture(page)))
            await dialog.screenshot({
              path:
                outputDirectory +
                '/.original-overview-' +
                id +
                '-' +
                screenWidth +
                '.png',
            });
          await expect(
            dialog.getByRole('button', { name: text('evidenceDetails') }),
          ).toBeInViewport({ ratio: 0.99 });
        }
        await page.setViewportSize({ width, height: 820 });
        if (id === 'np-calloff') {
          await expect(dialog).toContainText('10 t');
          await expect(dialog).toContainText('18 t');
        }
        if (await desktopCapture(page))
          await page.screenshot({
            path:
              outputDirectory +
              '/.original-' +
              id +
              '-' +
              lang +
              '-' +
              width +
              '.png',
          });
        await expect(
          dialog.getByRole('button', { name: text('evidenceDetails') }),
        ).toHaveAttribute('aria-expanded', 'false');
        await expect(dialog).not.toContainText(
          /Synthetische Katalogprüfung|[a-f0-9]{8}-[a-f0-9]{4}-/u,
        );
        if (lang === 'de-DE' && process.env.OFFICE_PROOF === '1') {
          await click(text('evidenceDetails'));
          await expect(
            dialog.getByRole('button', { name: text('summary'), exact: true }),
          ).toBeVisible();
          await capture('Details');
          const toggles = dialog.locator(
            '[data-review-group] > button[data-slot=collapsible-trigger]:visible',
          );
          for (const toggle of await toggles.all()) {
            const key = await toggle.evaluate(
              (el) => el.parentElement?.dataset.reviewGroup,
            );
            if (!key) continue;
            const closed =
              (await toggle.getAttribute('aria-expanded')) === 'false';
            if (closed) await toggle.click();
            await toggle.evaluate((el) =>
              el.scrollIntoView({ block: 'start' }),
            );
            await capture('Gruppe-' + key);
            if (closed) await toggle.click();
          }
          await click(text('summary'));
        }
        if (lang === 'de-DE' && (id === 'np-calloff' || id === 'np-batch')) {
          await click(text('evidenceDetails'));
          const group = dialog.locator(
            id === 'np-calloff'
              ? '[data-review-group=positionDocuments]'
              : '[data-review-group=matches]',
          );
          const trigger = group
            .locator('button[data-slot=collapsible-trigger]')
            .first();
          if ((await trigger.getAttribute('aria-expanded')) === 'false')
            await trigger.click();
          const open = group
            .getByRole('button', {
              name: new RegExp(
                original(
                  id === 'np-calloff'
                    ? 'openDocumentExcerpt'
                    : 'viewCertificate',
                ),
                'u',
              ),
            })
            .first();
          await open.press('Enter');
          const nested = page.getByRole('dialog', {
            name: original(
              id === 'np-calloff' ? 'documentExcerpt' : 'certificateExcerpt',
            ),
            exact: true,
          });
          await expect(nested).toBeVisible();
          for (const w of [320, 390, 1440]) {
            await page.setViewportSize({ width: w, height: 820 });
            await expect(
              nested.getByRole('button', { name: original('backCalculation') }),
            ).toBeInViewport();
            await assertReviewLayout(nested);
            await proof(page, 'ORIGINAL', id + '-Fundstellen');
            const reading = nested.locator('.office-single-body');
            await expect(reading).toHaveCSS('box-shadow', 'none');
            await reading.focus();
            await expect(reading).toBeFocused();
            await expect(reading).toHaveCSS('outline-style', 'none');
            await expect(reading).toHaveCSS('box-shadow', 'none');
            for (const edge of ['top', 'right', 'bottom', 'left'])
              await expect(reading).toHaveCSS(
                'border-' + edge + '-width',
                '0px',
              );
            expect(
              await reading.evaluate((node) => {
                const style = getComputedStyle(node);
                return (
                  style.getPropertyValue('--ring').trim() !==
                  style.getPropertyValue('--primary').trim()
                );
              }),
            ).toBe(true);
            const overflows = await nested
              .locator('.office-single-body,[data-slot=table-container]')
              .evaluateAll((nodes) =>
                nodes.some((n) => n.scrollWidth > n.clientWidth + 1),
              );
            expect(overflows).toBe(false);
            if (await desktopCapture(page))
              await nested.screenshot({
                path:
                  outputDirectory +
                  '/.original-evidence-' +
                  id +
                  '-' +
                  w +
                  '.png',
              });
            const provenance = nested.getByRole('button', {
              name: original('details'),
              exact: true,
            });
            await proof(page, 'ORIGINAL', id + '-Beleg');
            await provenance.press('Enter');
            await expect(provenance).toHaveAttribute('aria-expanded', 'true');
            await assertReviewLayout(nested);
            await proof(page, 'ORIGINAL', id + '-Fundstellen');
            await expect(reading).toHaveCSS('box-shadow', 'none');
            await provenance.press('Escape');
            await expect(provenance).toHaveAttribute('aria-expanded', 'false');
            await expect(provenance).toBeFocused();
            await reading.evaluate((e) => {
              e.scrollTop = 0;
            });
          }
          await nested
            .getByRole('button', { name: original('backCalculation') })
            .click();
          await expect(open).toBeFocused();
          await click(text('summary'));
          await page.setViewportSize({ width, height: 820 });
        }
        if (lang !== 'de-DE') {
          await click(text('evidenceDetails'));
          await click(text('germanReason'));
          await expect(dialog.locator('p[lang=de]')).toBeVisible();
          await click(text('germanReason'));
          await click(text('summary'));
        }
        if (id === 'np-antwort') {
          await click(original('replyView'));
          await expect(dialog).toContainText(original('replyQuestion'));
          await capture('Antwort');
          await expect(dialog).not.toContainText(
            /438|432|EUR|quote-721|three-trucks/u,
          );
          await click(original('backPrice'));
          await expect(
            dialog.getByRole('button', { name: original('replyView') }),
          ).toBeFocused();
        }
        await click(original('back'));
        await expect(
          dialog.getByRole('button', { name: label, pressed: true }),
        ).toBeFocused();
        await click(text('close'));
        await click(text('leave'));
        await expect(start).toBeFocused();
        await expect(search).toHaveValue(flow.name);
        console.info('PASS', id, lang, width);
      }
      expect(errors).toEqual([]);
      expect(unexpected).toEqual([]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
