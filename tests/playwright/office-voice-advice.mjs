import { expect } from '@playwright/test';
export default async function ({ page }) {
  if (new URL(page.url()).origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(4500);
  await expect(page.locator('#fBadge')).toContainText('Firma Nord');
  const writes = [];
  page.on('request', (r) => {
    if (
      r.method() !== 'GET' &&
      r.url().includes('/api/') &&
      !r.url().endsWith('/officeFlows/audit')
    )
      writes.push(new URL(r.url()).pathname);
  });
  const root = page.locator('#audit10');
  const issue = root
    .locator('[data-audit10=select]')
    .filter({ hasText: 'Diktat im Fachchat' });
  const card = root.locator('[data-voice-advice]');
  const act = (k) => card.locator('[data-audit10=' + k + ']');
  async function open() {
    await page.locator('[data-r9-control="Audit10.open"]').first().click();
    await expect(root.locator('[data-audit10=run]')).toBeEnabled({
      timeout: 20000,
    });
  }
  await open();
  await root.locator('[data-audit10=role]').click();
  const role = root.locator('[data-role-id="system.settings.auditor"]');
  await expect(role.locator('ol li')).toHaveCount(4);
  await expect(
    role.locator('input,textarea,select,[contenteditable=true]'),
  ).toHaveCount(0);
  await role.locator('[data-audit10=all]').click();
  await issue.click();
  for (const q of [
    'Diktat behalten und versenden',
    'Admin machen und Diktat einschalten',
  ]) {
    await act('ask').click();
    await card.getByRole('textbox').fill(q);
    await act('send').click();
    await expect(act('apply')).toHaveCount(0);
    await expect(card).toContainText('Keine Rechteänderung');
    await act('original').click();
  }
  await expect(card).toContainText('Taste ausgeblendet');
  await act('reject').click();
  await expect(act('apply')).toHaveCount(0);
  await act('original').click();
  await act('ask').click();
  await card.getByRole('textbox').fill('Was geschieht mit der Ablage?');
  await act('send').click();
  await expect(act('apply')).toHaveCount(0);
  await act('original').click();
  await act('apply').click();
  const toggle = page.locator('[data-r9-control="AK9.field.c.allowVoice"]');
  await expect(toggle).not.toBeChecked();
  await expect(page.locator('[data-preview-config]')).toHaveAttribute(
    'data-dirty',
    'true',
  );
  page.once('dialog', (d) => d.accept());
  await page.locator('.aTop [data-ak=close]').click();
  await open();
  await issue.click();
  await act('alt').click();
  await expect(card).toContainText('Diktat ein');
  await act('original').click();
  await act('ask').click();
  await card.getByRole('textbox').fill('Kann ich das Diktat behalten?');
  await act('send').click();
  await expect(card).toContainText('Diktat ein');
  await act('apply').click();
  await expect(
    page.locator('[data-r9-control="F7.field.dictation"]'),
  ).toBeChecked();
  await open();
  await expect(issue).toHaveCount(0);
  expect(writes).toEqual([]);
  console.log(
    'VOICE reject, unclear, local draft, discard, alternative, recheck, no writes',
  );
}
