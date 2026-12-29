import { expect } from '@playwright/test';
export default async function ({ page }) {
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:14914');
  page.setDefaultTimeout(4500);
  await page.locator('.home[data-area="0"]').click();
  await page.locator('[data-r9-control=existing]').nth(1).click();
  await page.locator('[data-f7=template]').click();
  const l = page.locator('[data-library]'),
    c = (k) => l.locator('[data-control-id="' + k + '"]'),
    field = (k) => l.locator('[data-field-key="' + k + '"]'),
    dialog = l.locator('dialog[open]').last();
  await c('step').filter({ hasText: 'KI-Experte' }).click();
  await field('prompt').click();
  const prompt = c('value.prompt'),
    before = await prompt.inputValue();
  await c('dictate').click();
  await expect(prompt).toBeFocused();
  await expect(l).toContainText('Tastaturdiktat');
  await prompt.fill('Musterlieferdatum prüfen');
  for (const key of ['tryPrompt', 'promptPreview']) {
    await c(key).click();
    await expect(dialog).toContainText('Musterlieferdatum prüfen');
    await dialog.getByText('Schließen').click();
  }
  await c('compareVersion').first().click();
  await expect(dialog).toContainText('Musterlieferdatum prüfen');
  await expect(dialog).toContainText(before);
  await c('takeVersion').click();
  await expect(prompt).toHaveValue(before);
  await field('knowledgeText').click();
  const buffer = c('value.knowledgeText');
  await buffer.fill('Puffer');
  const source = l.locator('[data-source]'),
    text = l.getByLabel('Text der Quelle'),
    name = l.getByLabel('Name der Quelle'),
    probe = l.locator('[data-recipe-check]'),
    result = l.locator('[data-recipe-result]');
  await probe.click();
  await expect(result).toBeVisible();
  await c('sourceNew').click();
  await expect(c('file')).toBeDisabled();
  await c('addText').click();
  await expect(dialog.getByRole('alert')).toContainText('64 KB');
  await name.fill('Nord');
  await text.fill('ö'.repeat(32769));
  await c('addText').click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await text.fill('Frist Dienstag');
  await c('sourceRead').click();
  await expect(text).toHaveCount(0);
  await c('sourcePreview').click();
  await expect(dialog).toContainText('Zugriff entzogen');
  await expect(dialog).not.toContainText('Dienstag');
  await dialog.getByText('Schließen').click();
  await c('sourceRead').click();
  await c('sourcePreview').click();
  await expect(dialog).toContainText('Frist Dienstag');
  await dialog.getByText('Schließen').click();
  await c('addText').click();
  await expect(result).toHaveCount(0);
  await expect(source).toContainText('Version 1');
  await c('replace').click();
  await text.fill('Frist Freitag');
  await dialog.getByText('Schließen').click();
  await c('resolveDraft').filter({ hasText: 'Verwerfen' }).click();
  await expect(source).toContainText('Version 1');
  await c('replace').click();
  await expect(text).toHaveValue('Frist Dienstag');
  await text.fill('Frist Freitag');
  await dialog.getByText('Schließen').click();
  await c('resolveDraft').filter({ hasText: 'Übernehmen' }).click();
  await expect(source).toContainText('Version 2');
  await probe.click();
  await c('knowledgeAccess').click();
  await expect(result).toHaveCount(0);
  await expect(buffer).toHaveValue('');
  await expect(c('replace')).toHaveCount(0);
  await expect(source).toContainText('Gesperrt');
  await c('existingSource').click();
  await expect(source).toHaveCount(2);
  await c('existingSource').click();
  await expect(source).toHaveCount(2);
  await expect(l.getByRole('alert')).toContainText('Eindeutiger Name');
  await c('remove').first().click();
  await expect(source).toHaveCount(1);
  await expect(source).toContainText('Lieferregeln');
}
