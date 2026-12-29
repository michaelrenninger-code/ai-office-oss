import assert from 'node:assert/strict';
export default async function ({ page }) {
  page.setDefaultTimeout(9500);
  const list = page.locator('[data-slot=mail-list-pane]');
  const rows = list.locator('section .divide-y > button');
  const sort = page.getByRole('combobox', { name: 'Sortierung' });
  const filter = page.locator('.office-filter-toggle');
  const panel = page.locator('.office-mail-filters');

  await rows.first().waitFor();
  const snapshot = () =>
    rows.evaluateAll((items) =>
      items.map((r) => [
        r.querySelector('div:first-child span[title]')?.innerText,
        r.querySelector('time')?.innerText,
      ]),
    );
  const initial = await snapshot();
  console.log('before', initial.length, initial.slice(0, 2), initial.at(-1));
  const changed = async (value) => {
    const done = page.waitForResponse(
      (r) =>
        r.url().includes('/mail/messages?') &&
        r.status() === 200 &&
        new URL(r.url()).searchParams.get('pageSize') ===
          (value ? '100' : '50'),
    );
    await sort.selectOption(value);
    await done;
    await list.locator('section[aria-busy=false]').waitFor();
    await rows.first().waitFor();
    return snapshot();
  };
  const oldest = await changed('oldest');
  console.log('oldest', oldest.slice(0, 2), oldest.at(-1));
  assert.notDeepEqual(initial, oldest);
  assert.equal(oldest[0][1], initial.at(-1)[1]);
  const collator = new Intl.Collator(undefined, {
    sensitivity: 'base',
    numeric: true,
  });
  for (const key of ['sender', 'senderDesc']) {
    const result = await changed(key);
    const names = result.map((r) => r[0]);
    assert.ok(names[0]);
    assert.deepEqual(
      names,
      [...names].sort(
        (a, b) => (key === 'sender' ? 1 : -1) * collator.compare(a, b),
      ),
    );
    console.log(key, names[0], names.at(-1));
  }
  assert.deepEqual(await changed(''), initial);
  const before = await list.boundingBox();
  await filter.click();
  await panel.waitFor();
  assert.deepEqual(await list.boundingBox(), before);
  console.log('unchanged', before);
}
