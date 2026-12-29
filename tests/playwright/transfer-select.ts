import { expect, type Locator } from '@playwright/test';

export async function openTransferSelect(trigger: Locator) {
  await trigger.click();
  return transferOptions(trigger);
}

export async function transferOptions(trigger: Locator) {
  await expect(trigger).toHaveAttribute('aria-controls', /\S/u);
  const controls = await trigger.getAttribute('aria-controls');
  const page = trigger.page();
  const list = page
    .getByRole('listbox')
    .and(page.locator(`[id=${JSON.stringify(controls)}]`));
  await expect(
    list.locator('xpath=ancestor-or-self::*[@data-slot="select-content"]'),
  ).toHaveAttribute('data-open', '');
  return list;
}

export async function chooseTransferOption(
  trigger: Locator,
  name: string | RegExp,
) {
  const options = await openTransferSelect(trigger);
  await options.getByRole('option', { name, exact: true }).click();
}

export async function chooseTransferValue(trigger: Locator, value: string) {
  const options = await openTransferSelect(trigger);
  await options
    .getByRole('option')
    .and(trigger.page().locator(`[data-value=${JSON.stringify(value)}]`))
    .click();
}
