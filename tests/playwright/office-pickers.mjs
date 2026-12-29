import {
  chooseTransferValue,
  chooseTransferOption,
} from './transfer-select.ts';
import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  page.setDefaultTimeout(4500);
  const c = (k, id) =>
    page.locator(
      '[data-control-id="' +
        k +
        '"]' +
        (id === undefined ? '' : '[data-id="' + id + '"]'),
    );
  const lib = page.locator('[data-library]');
  const draft = page.locator('[data-table-draft]');
  const load = async () => {
    await page.goto(origin + '/main/settings');
    await expect(
      page.locator('[aria-label="Fachprofil wechseln"]'),
    ).toContainText('Firma Nord');
  };
  const group = async (i, example = false) => {
    await load();
    await page.locator('.home[data-area="0"]').click();
    await page.locator('[data-r9-control="existing"]').nth(i).click();
    await page
      .locator('[data-f7="' + (example ? 'template' : 'legacy') + '"]')
      .click();
  };
  const stage = (t) =>
    lib.locator('[data-control-id="step"]').filter({ hasText: t }).click();
  const show = (k) => lib.locator('[data-field-key="' + k + '"]').click();
  const verify = async (k, fn) => {
    await lib.locator('[data-recipe-check]').click();
    await expect(lib.locator('[data-recipe-result]')).toBeVisible();
    await fn();
    await expect(lib.locator('[data-recipe-result]')).toHaveCount(0);
    console.log('PICKER', k);
  };
  const leave = async () => {
    await lib.locator('[data-control-id="back"]').click();
    await lib.getByRole('button', { name: 'Verwerfen', exact: true }).click();
  };
  await group(0);
  await c('newGroup', 5).click();
  await stage('Auslöser');
  await show('date');
  await chooseTransferOption(c('monthSelect'), 'Januar');
  await c('year').fill('2027');
  await verify('monthBack', () => c('monthBack').click());
  await expect(c('year')).toHaveValue('2026');
  await verify('monthNext', () => c('monthNext').click());
  await expect(c('year')).toHaveValue('2027');
  await verify('monthSelect', () =>
    chooseTransferOption(c('monthSelect'), 'Februar'),
  );
  await verify('year', () => c('year').fill('2028'));
  await verify('day', () => c('day', '2028-02-29').click());
  await expect(c('value.date')).toHaveValue('2028-02-29');
  await verify('quickDay', () => c('quickDay').first().click());
  await expect(c('value.date')).not.toHaveValue('2028-02-29');
  await show('time');
  await verify('clock', () => c('clock').filter({ hasText: '12:00' }).click());
  await expect(c('value.time')).toHaveValue('12:00');
  await lib.locator('.office-fine [data-slot=collapsible-trigger]').click();
  await verify('wheel', () => c('wheel', '0|00').click());
  await verify('minute', () => c('minute', '-5').click());
  await expect(c('value.time')).toHaveValue('23:55');
  await leave();
  await c('newGroup', 0).click();
  await c('create', 'file').click();
  await stage('Aktion');
  await show('pattern');
  await verify('pattern', () => c('pattern', '{datei}').click());
  await verify('token', () => c('token', '{datum}').click());
  await expect(c('value.pattern')).toHaveValue('{datei}{datum}');
  await verify('move', () => c('move').click());
  await expect(lib.locator('[data-preview-path]')).toContainText(
    '2027-01-11Angebot-4711.pdf',
  );
  await lib.getByText('Bausteine verschieben oder entfernen').click();
  await verify('shift', () => c('shift').first().click());
  await expect(c('value.pattern')).toHaveValue('{datei}{datum}');
  await verify('dropToken', () => c('dropToken').first().click());
  await expect(c('value.pattern')).toHaveValue('{datum}');
  await verify('undoPattern', () => c('undoPattern').click());
  await expect(c('value.pattern')).toHaveValue('{datei}{datum}');
  await leave();
  await group(1, true);
  await stage('KI-Experte');
  await show('prompt');
  const prompt = c('value.prompt');
  const original = await prompt.inputValue();
  await prompt.selectText();
  await verify('insert', () => c('insert', '**').click());
  await expect(prompt).toHaveValue('**' + original + '**');
  await verify('resetPrompt', () => c('resetPrompt').click());
  await expect(prompt).toHaveValue(original);
  await load();
  await page.locator('.home[data-area="6"]').click();
  await page.locator('[data-r9-control="orient9.1"]').click();
  await c('addColumn').first().click();
  await c('value.fieldName').fill('Kontakttermin');
  await chooseTransferValue(c('pick.fieldType'), 'Datum und Uhrzeit');
  const cell = draft.locator('[data-date-cell="initial"]');
  await cell.locator('[data-slot=collapsible-trigger]').click();
  const turn = async (k, id) => {
    await draft.locator('[data-schema-check]').click();
    await expect(draft.locator('[data-schema-probe]')).toHaveCount(1);
    await cell
      .locator(
        '[data-control-id="' + k + '"]' + (id ? '[data-id="' + id + '"]' : ''),
      )
      .click();
    await expect(draft.locator('[data-schema-probe]')).toHaveCount(0);
    console.log('PICKER', k);
  };
  await cell.locator('input[type=date]').fill('2027-01-28');
  await turn('cellMonth', '1');
  await turn('cellDay', '2027-02-28');
  await cell.locator('.office-fine [data-slot=collapsible-trigger]').click();
  await turn('cellHour', '15');
  await turn('cellMinute', '23');
  await expect(c('value.initial')).toHaveValue('2027-02-28T15:23');
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await cell.scrollIntoViewIfNeeded();
    await page.waitForTimeout(140);
    await page.screenshot({ path: 'storage/cell-i01-' + width + '.png' });
    expect(
      await cell.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThan(3);
  }
  await turn('clearCell');
  await expect(c('value.initial')).toHaveValue('');
}
