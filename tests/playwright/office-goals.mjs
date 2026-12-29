import { reviewDraft } from './helpers/office-review.mjs';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  const dev = (k) => page.locator('[data-r9-control="Dev12.' + k + '"]');
  await dev('open').click();
  await dev('example').nth(1).click();
  await dev('plan').click();
  await reviewDraft(page);
  await dev('editor').click();
  const tabs = page.locator('.tabs7 [data-f7="tab"]');
  await tabs.nth(2).click();
  const source = page.locator('#source0');
  const first = await source.innerText();
  await page.getByText('Zuordnung ergänzen', { exact: true }).click();
  await expect(page.locator('#source1')).toBeVisible();
  for (const key of ['source', 'table', 'field']) {
    await page.locator('#' + key + '1').click();
    const option = page.getByRole('option').first();
    const label = await option.innerText();
    await option.click();
    await expect(page.locator('#' + key + '1')).toContainText(label);
  }
  await page.getByText('Letzte entfernen', { exact: true }).click();
  await expect(page.locator('#source1')).toHaveCount(0);
  await expect(source).toHaveText(first, { useInnerText: true });
  await tabs.nth(3).click();
  const waiting = page.waitForResponse((r) =>
    r.url().endsWith('/officeFlows/audit'),
  );
  await page.getByRole('button', { name: 'Entwurf prüfen' }).click();
  const response = await waiting;
  const input = response.request().postDataJSON();
  expect(input.mapping).toHaveLength(1);
  for (const kind of ['automation', 'workflow', 'chat']) {
    for (let mask = 1; mask < 64; mask++) {
      const goals = ['O1', 'O2', 'O3', 'O4', 'O5', 'O6'].filter(
        (_, i) => mask & (1 << i),
      );
      const data = {
        ...input,
        kind,
        steps:
          kind === 'automation'
            ? input.steps.map((s) =>
                s.type === 'Agent'
                  ? { ...s, type: 'Regel', agent: '', pdf: false }
                  : s,
              )
            : input.steps,
        start: kind === 'chat' ? 'dialog' : 'manual',
        event: '',
        goals,
        mapping: mask & 2 ? input.mapping : [],
      };
      const run = await page.request.post(response.url(), {
        headers: { Origin: origin },
        data,
      });
      expect(run.status()).toBe(200);
      expect((await run.json()).data.map((f) => f.code).sort()).toEqual([
        ...(mask & 32 ? ['invalidAgent', 'missingRecipient'] : []),
        ...(mask & 2 ? ['needsReview'] : []),
      ]);
    }
    console.log('AUDIT', kind, '63 combinations');
  }
}
