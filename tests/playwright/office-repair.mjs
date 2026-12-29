import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local test environment required');
  await page.goto(origin + '/main/settings');
  await expect(
    page.locator('[aria-label="Fachprofil wechseln"]'),
  ).toContainText('Firma Nord');
  const audit = async (problem) => {
    await page.locator('[data-r9-control="Audit10.open"]').click();
    const panel = page.locator('[data-repair]');
    await panel.locator(':scope > [data-slot=collapsible-trigger]').click();
    await panel.locator('textarea').fill(problem);
    await panel.getByText('Korrektur vorschlagen').click();
    return panel;
  };
  const panel = await audit('Kann ich das Diktat behalten?');
  await expect(panel).toContainText('Vorschlag · Ja');
  await panel.getByText('In Entwurf übernehmen').click();
  const input = page.locator('[data-r9-control="F7.field.dictation"]');
  await expect(input).toBeChecked();
  await page.reload();
  await expect(input).not.toBeChecked();
  await page.locator('.r14-exit, #path [data-control-id="root"]').click();
  await page.locator('[data-area="2"]').click();
  const naming = page.locator('[data-r9-control="F7.field.naming"]');
  const folder = page.locator('[data-r9-control="F7.field.folder"]');
  await folder.fill('');
  await naming.fill('Original');
  await audit('Versionen werden in der Ablage überschrieben.');
  await expect(panel.locator('[data-fix]')).toHaveCount(2);
  await panel
    .locator('[data-fix="Name je Version"]')
    .getByText('In Entwurf übernehmen')
    .click();
  await expect(naming).toHaveValue('{id}_{version}');
  await expect(folder).toHaveValue('');
  await page.reload();
  await expect(folder).not.toHaveValue('');
}
