import {
  desktopBrowser,
  desktopNavigation,
  desktopCapture,
} from './office-visual-proof.js';
import { mkdir } from 'node:fs/promises';
import {
  chromium,
  expect as playwrightExpect,
  type Locator,
  type Page,
} from '@playwright/test';
import { calculationText } from '../../client/locales/office-calculation.js';
import { businessReviewText } from '../../client/locales/office-business-review.js';
import { evidenceText } from '../../client/locales/office-evidence-input.js';
import { officeOriginalText } from '../../client/locales/office-original.js';
import { startCoding06Activated } from '../logic/helpers/coding06-activated.js';
import {
  changedInputs,
  practiceCases,
} from '../logic/helpers/coding06-cases.js';
import {
  assignedInbox,
  bindOriginalCompany,
  originalTables,
  projectTables,
} from '../logic/helpers/coding06-originals.js';
import { origin } from './office-editor-lifecycle-api.js';
import { buildOffice, mountOffice } from './office-shell-transport.js';

const expect = playwrightExpect.configure({ timeout: 15_000 });

const language = 'de-DE';
const text = calculationText(language);
const originals = officeOriginalText(language);
const review = businessReviewText(language);
const input = evidenceText(language);
const directory = 'node_modules/.tmp/office-desktop/comparison';

async function capture(page: Page, name: string) {
  if (!(await desktopCapture(page))) return;
  await mkdir(directory, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: `${directory}/${name}.png`,
    animations: 'disabled',
    caret: 'hide',
  });
}

async function fits(dialog: Locator) {
  const layout = await dialog.evaluate((root) => ({
    overflow: Math.max(
      ...[...root.querySelectorAll<HTMLElement>(':scope > div')].map(
        (panel) => panel.scrollWidth - panel.clientWidth,
      ),
    ),
    top: root.getBoundingClientRect().top,
    bottom: root.getBoundingClientRect().bottom - innerHeight,
  }));
  expect(layout.overflow).toBeLessThanOrEqual(1);
  expect(layout.top).toBeGreaterThanOrEqual(0);
  expect(layout.bottom).toBeLessThanOrEqual(1);
}

const fixture = await startCoding06Activated(false);
try {
  const { app, session, business } = fixture;
  const crm = await bindOriginalCompany(fixture);
  const addMail = await assignedInbox(fixture, crm);
  const records = await originalTables(fixture, crm);
  const { drawings, projects } = await projectTables(records);
  const drawingId = await drawings.add({
    'drawing.number': 'Z42',
    'drawing.revision': 'C',
  });
  for (let index = 1; index <= 10; index++) {
    await addMail(
      `Zeichnung Nord ${index}`,
      'Zeichnungsnummer: Z42\nZeichnungsindex: C',
    );
    await projects.add({
      'project.number': `Projekt-${index}`,
      'project.date': '2025-06-04',
      'project.drawing': drawingId,
      'project.status': 'open',
      'project.openQuantity': '10',
    });
  }
  const surface = await buildOffice(app, language);
  const browser = await chromium.launch({
    executablePath: process.env.C_ACCESS_CHROMIUM,
  });
  try {
    for (const id of ['demometal-project', 'np-calloff'] as const) {
      const width = 1440,
        height = 620;
      const page = await browser.newPage({
        ...desktopBrowser,
        locale: language,
        viewport: { width, height },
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
      page.setDefaultTimeout(15_000);
      const workflow = business.find((entry) => entry.id === id)!;
      const dialog = page.getByRole('dialog', { name: text('start') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const activate = (loc: Locator) => loc.press('Enter');
      await desktopNavigation(page, origin + surface.base);
      await activate(
        page.getByRole('button', { name: new RegExp(text('title') + ' · 9') }),
      );
      await page
        .getByRole('searchbox', { name: text('search') })
        .fill(workflow.name);
      await activate(
        page.locator(`[data-calculate="${workflow.flowId}"]:visible`),
      );
      await expect(dialog).toBeVisible();
      await fits(dialog);

      if (id === 'demometal-project') {
        const draft = JSON.stringify(practiceCases[id].source);
        await activate(button(input.label('pasteJson')));
        await dialog
          .getByRole('textbox', { name: input.label('pasteJson') })
          .fill(draft);
        const allow = Promise.withResolvers<void>();
        let reads = 0;
        await page.route('**/officeFlows/originals', async (route) => {
          reads++;
          await allow.promise;
          await route.fallback();
        });
        const find = button(originals('find'));
        await activate(find);
        await expect.poll(() => reads).toBe(1);
        await expect(find).toBeDisabled();
        await page.keyboard.press('Enter');
        expect(reads).toBe(1);
        allow.resolve();
        const chooser = dialog.getByRole('region', {
          name: originals('choose'),
        });

        await expect(
          chooser.getByRole('textbox', {
            name: originals('filterOriginals'),
          }),
        ).toBeFocused();
        await expect(
          chooser.getByRole('textbox', { name: originals('filterOriginals') }),
        ).toBeVisible();
        await fits(dialog);
        await capture(page, `DEMOMETAL-Auswahl-${width}x${height}`);
        const firstDetail = chooser
          .getByRole('button', { name: new RegExp(`^${originals('details')}`) })
          .first();
        await activate(firstDetail);
        await page.keyboard.press('Escape');
        await expect(firstDetail).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('Escape');
        await expect(find).toBeFocused();
        await expect(
          dialog.getByRole('textbox', { name: input.label('pasteJson') }),
        ).toHaveValue(draft);
        await activate(find);
        const filter = chooser.getByRole('textbox', {
          name: originals('filterOriginals'),
        });
        await filter.fill('Zeichnung Nord 10');
        const exactOriginal = chooser.getByRole('button', {
          name: `${originals('select')} · Zeichnung Nord 10`,
          exact: true,
        });
        await activate(exactOriginal);
        await activate(button(review.label('previewAction')));
        await activate(button(text('previewFields')));
        await activate(button('Vergleichsvorgänge · 10'));
        await activate(button('Einträge 9–10'));
        const last = dialog.getByRole('button', {
          name: /^Eintrag 10 · Projekt-/u,
        });
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        await capture(page, `DEMOMETAL-Beleggruppe-${width}x${height}`);
        await page.setViewportSize({ width: 320, height: 480 });
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        await expect(button(text('evaluate'))).toBeInViewport();
        await fits(dialog);
        await capture(page, 'DEMOMETAL-Beleggruppe-320x480');
        await activate(button(originals('back')));
        await expect(
          chooser.getByRole('button', {
            pressed: true,
            name: `${originals('select')} · Zeichnung Nord 10`,
          }),
        ).toBeFocused();
      } else {
        const base = practiceCases[id];
        const variant = changedInputs[id];
        const calculate = async (value: object, branch: string) => {
          await activate(button(input.label('pasteJson')));
          await dialog
            .getByRole('textbox', { name: input.label('pasteJson') })
            .fill(JSON.stringify(value));
          await activate(button(review.label('previewAction')));
          await activate(button(text('evaluate')));
          await expect(dialog).toContainText(review.branch(branch));
        };
        await calculate(base.source, base.branch);
        const edit = button(review.label('edit'));
        const before = (await edit.boundingBox())!;
        await activate(button(text('evidenceDetails')));
        await expect(button(text('summary'))).toHaveAttribute(
          'aria-expanded',
          'true',
        );
        const after = (await edit.boundingBox())!;
        expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
        await fits(dialog);
        await capture(page, 'Abruf-Belege-1440x620');
        await activate(edit);
        await calculate({ ...base.source, ...variant.patch }, variant.branch);
        await activate(button(text('compare')));
        const prior = dialog.getByRole('region', { name: text('previous') });
        const current = dialog.getByRole('region', { name: text('current') });
        await expect(prior).toContainText(review.branch(base.branch));
        await expect(current).toContainText(review.branch(variant.branch));
        await fits(dialog);
        await capture(page, 'Abruf-Vergleich-1440x620');
        await page.setViewportSize({ width: 390, height: 540 });
        await fits(dialog);
        await expect(button(text('restore'))).toBeInViewport();
        await capture(page, 'Abruf-Vergleich-390x540');
        await prior
          .getByRole('heading', { name: text('previous') })
          .scrollIntoViewIfNeeded();
        await expect(button(text('restore'))).toBeInViewport();
        await capture(page, 'Abruf-Vergleich-frueher-390x540');
        await page.keyboard.press('Escape');
        await expect(button(text('compare'))).toBeFocused();
        await activate(button(text('compare')));
        await activate(button(text('restore')));
        await activate(button(input.label('pasteJson')));
        expect(
          JSON.parse(
            await dialog
              .getByRole('textbox', { name: input.label('pasteJson') })
              .inputValue(),
          ),
        ).toEqual(base.source);
      }
      expect(unexpected).toEqual([]);
      await page.close();
      console.log(`${id}: ${width}×${height} Desktop-Tastatur bestanden`);
    }
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
