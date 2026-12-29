import assert from 'node:assert/strict';
export default async function ({ page }) {
  page.setDefaultTimeout(8000);
  const list = page.locator('[data-slot=mail-list-pane]');
  const rows = list.locator('section .divide-y > button');
  const panel = page.locator('.office-mail-filters');
  const filter = page.locator('.office-filter-toggle');
  const run = async (action, key) => {
    const response = page.waitForResponse(
      (r) =>
        r.status() === 200 &&
        r.url().includes('/mail/messages?') &&
        (!key || r.url().includes(key)),
    );
    await action();
    await (await response).finished();
    await list.locator('section[aria-busy=false]').waitFor();
    await rows.first().waitFor();
  };
  const names = () =>
    rows.evaluateAll((items) =>
      items.map(
        (r) => r.querySelector('div:first-child span[title]')?.innerText,
      ),
    );
  await rows.first().waitFor();
  await run(
    () =>
      page
        .locator('[data-slot=mail-navigation-pane]')
        .getByRole('button', { name: /Ungelesen/ })
        .click(),
    'unread',
  );
  await filter.click();
  await run(() => panel.getByText('Suche leeren', { exact: true }).click());
  await panel.getByText('Ergebnisse anzeigen').click();
  await run(
    () =>
      page.getByRole('combobox', { name: 'Sortierung' }).selectOption('sender'),
    'pageSize=100',
  );
  const first = await names();
  await run(() => list.locator('nav button').last().click(), 'pageSize=100');
  const second = await names();
  const all = first.concat(second);
  assert.deepEqual(
    all,
    [...all].sort(
      new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
        .compare,
    ),
  );
  await run(() => list.locator('nav button').first().click(), 'pageSize=100');
  assert.deepEqual(await names(), first);
  console.log('Page 1 + 2, then back', first.length, second.length);
  await filter.click();
  await run(
    () => panel.getByLabel('Absender', { exact: true }).fill('Brian'),
    'pageSize=100',
  );
  await run(
    () => panel.getByLabel('Betreff', { exact: true }).fill('edition'),
    'pageSize=100',
  );
  assert.equal(await rows.count(), 1);
  await run(
    () => panel.getByLabel('Anhänge').selectOption('no'),
    'pageSize=100',
  );
  console.log(
    'Combined sender, subject, attachment and order',
    await rows.count(),
  );
}
