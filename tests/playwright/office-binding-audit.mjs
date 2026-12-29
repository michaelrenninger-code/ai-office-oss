import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  expect(origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(6500);
  const dev = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  const tab = (i) => page.locator('.tabs7 [data-f7=tab]').nth(i).click();
  const run = page.getByText('Entwurf prüfen', { exact: true }),
    proof = page.getByText('Entwurfsprüfung', { exact: true });
  const audit = async () => {
    await tab(3);
    await expect(proof).toHaveCount(0);
    const request = page.waitForResponse((r) =>
      r.url().endsWith('/officeFlows/audit'),
    );
    await run.click();
    const res = await request;
    expect(res.status()).toBe(200);
    await expect(proof).toBeVisible();
    return {
      input: res.request().postDataJSON(),
      issues: (await res.json()).data.map((f) => f.code),
    };
  };
  const goal = page.locator('[data-v="outputs|O2"]');
  async function toggle() {
    const list = page
      .locator('.office-outputs > [data-office-disclosure]')
      .first();
    if ((await list.getAttribute('data-open')) === null)
      await list.locator(':scope > [data-slot=collapsible-trigger]').click();
    await goal.click();
  }
  const select = async (k, name) => {
    const field = page.locator('[data-k="' + k + '"]');
    await field.click();
    const option = name
      ? page.getByRole('option', { name, exact: true })
      : page.getByRole('option').first();
    const text = (await option.innerText()).trim();
    await option.click();
    await expect(field).toContainText(text);
    return text;
  };
  for (const [i, kind] of ['automation', 'workflow', 'chat'].entries()) {
    await page.goto(origin + '/main/settings');
    await expect(page.locator('#fBadge')).toContainText('Firma Nord');
    await dev('open').click();
    await dev('example').nth(i).click();
    await dev('plan').click();
    await reviewDraft(page);
    await dev('editor').click();
    const initial = await audit();
    expect(initial.input.kind).toBe(kind);
    if (i === 2) {
      expect(initial.input.goals).toEqual(['O1']);
      expect(initial.input.mapping).toEqual([]);
      expect(initial.issues).not.toContain('needsReview');
    }
    await tab(2);
    if ((await goal.getAttribute('aria-pressed')) === 'true') {
      await toggle();
      await expect(page.locator('#source0')).toHaveCount(0);
      const task = await audit();
      expect(task.input.goals).toEqual(['O5']);
      expect(task.input.mapping).toEqual([]);
      await tab(2);
    }
    await toggle();
    await expect(page.locator('[data-f7=save]')).toBeDisabled();
    await tab(3);
    await run.click();
    const incomplete = page.getByRole('button', {
      name: /Quellfeld, Zieltabelle/,
    });
    await expect(incomplete).toHaveCount(3);
    await incomplete.first().click();
    await expect(page.locator('#source0')).toBeFocused();
    const source = await select('mapping.0.from'),
      table = await select('target', 'Bestellpositionen'),
      field = await select('mapping.0.id', 'Wunsch');
    const report = await audit();
    expect(report.input.mapping).toMatchObject([
      { source, table, field, binding: { type: 'Datum' } },
    ]);
    expect(report.issues).toEqual(['needsReview']);
    await tab(2);
    await page.locator('#table0').click();
    await page
      .getByRole('option')
      .filter({ hasNotText: 'Bestellpositionen' })
      .first()
      .click();
    await expect(page.locator('#field0')).toContainText('Auswählen');
    await expect(page.locator('[data-f7=save]')).toBeDisabled();
    await tab(3);
    await expect(proof).toHaveCount(0);
    console.log('binding', kind, 'OK');
    if (i !== 1) continue;
    await tab(2);
    await toggle();
    await tab(0);
    await page
      .locator('[data-conditions]>[data-slot=collapsible-trigger]')
      .click();
    await page.locator('[data-k=filter]').fill('Projekt');
    await page.locator('[data-k=except]').fill('projekt');
    const conflict = await audit();
    expect(conflict.issues).toContain('conflictingFilter');
    await page
      .getByRole('button', { name: /Filter schließen alle Eingaben aus/ })
      .click();
    await expect(page.locator('#flow-except')).toBeFocused();
    await page.getByRole('button', { name: 'Ausnahme entfernen' }).click();
    const clean = await audit();
    expect(clean.input.sourceSettings).toMatchObject({
      filter: 'Projekt',
      except: '',
    });
    expect(clean.issues).not.toContain('conflictingFilter');
  }
}
