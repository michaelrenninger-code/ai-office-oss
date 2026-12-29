import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Only the isolated, explicitly selected test fixtures can record a proof.
export async function proofFor(
  page,
  path,
  { flowId, profileId, revision, sequence },
) {
  const { origin } = new URL(page.url());
  expect(['http://127.0.0.1:13914', 'http://127.0.0.1:14914']).toContain(
    origin,
  );
  expect(path).toBe(origin + '/main/api/systemSettings/officeFlows');
  const subject = { flowId, profileId, revision, sequence };
  const response = await page.request.post(path + '/checkRevision', {
    data: subject,
    headers: {
      Origin: origin,
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
    },
  });
  expect(response.status()).toBe(200);
  const { data } = await response.json();
  expect(data).toMatchObject({ ...subject, passed: true });
  expect(data.proofId).toMatch(/^[a-f0-9-]{36}$/u);
  return data.proofId;
}
export async function checkSavedRevision(container) {
  const activate = container.locator('[data-confirm-state]');
  await expect(activate).toBeDisabled();
  await container.locator('[data-review-revision]').click();
  await expect(activate).toBeEnabled();
}
export async function reviewDraft(page, accept = true) {
  const panel = page.locator('[data-release=Entwickler]');
  await expect(panel).toBeVisible();
  const pending = panel.locator('.kr-actions .kr-primary');
  for (let i = 0; await pending.count(); i++) {
    if (i >= 128) throw Error('Guided review did not finish');
    await pending.first().click();
  }
  const review = panel.locator('[data-final-release=Entwickler]');
  await expect(review).toHaveAttribute('data-reviewed', 'false');
  await review.click();
  if (!accept) return;
  await expect(review).toHaveAttribute('data-reviewed', 'true');
  await review.click();
}
