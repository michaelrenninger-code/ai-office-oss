import assert from 'node:assert/strict';
export default async function ({ page }) {
  page.setDefaultTimeout(9000);
  if (page.url().includes('/mail')) {
    const list = page.locator('[data-slot=mail-list-pane]');
    const rows = list.locator('section .divide-y > button');
    const panel = page.locator('.office-mail-filters');
    const filter = page.locator('.office-filter-toggle');
    const waitQuery = (key) =>
      page.waitForResponse(
        (r) =>
          r.url().includes('/mail/messages?') &&
          r.status() === 200 &&
          (!key || new URL(r.url()).searchParams.has(key)),
      );
    await rows.first().waitFor();
    const observe = async (fn, key) => {
      const done = waitQuery(key);
      await fn();
      const params = new URL((await done).url()).searchParams;
      console.log([...params.keys()]);
      return params;
    };
    const nav = page.locator('[data-slot=mail-navigation-pane]');
    const unread = await observe(
      () => nav.getByRole('button', { name: /Ungelesen/ }).click(),
      'unread',
    );
    assert.equal(unread.get('unread'), 'true');
    await filter.click();
    const status = panel.getByLabel('Status');
    assert.equal(await status.inputValue(), 'unread');
    const marked = await observe(
      () => status.selectOption('starred'),
      'starred',
    );
    assert.equal(marked.get('starred'), 'true');
    assert.equal(marked.has('unread'), false);
    await observe(() =>
      panel.getByText('Suche leeren', { exact: true }).click(),
    );
    const sender = panel.getByLabel('Absender', { exact: true });
    await observe(() => sender.fill('Brian'));
    await rows.filter({ hasText: 'Brian Fisher' }).first().waitFor();
    assert.equal(await rows.count(), 1);
    await panel.getByPlaceholder('Name der Suche').fill('Test Brian');
    await panel.getByText('Suche speichern', { exact: true }).click();
    await observe(() =>
      panel.getByText('Suche leeren', { exact: true }).click(),
    );
    await observe(() => panel.getByText('Test Brian', { exact: true }).click());
    await rows.filter({ hasText: 'Brian Fisher' }).first().waitFor();
    assert.equal(await rows.count(), 1);
    await filter.click();
    assert.equal(await sender.inputValue(), 'Brian');
    await panel
      .getByRole('button', { name: /Suche löschen/ })
      .first()
      .click();
    await observe(() =>
      panel.getByText('Suche leeren', { exact: true }).click(),
    );
    const exact = panel.getByLabel(/Exakter Teilnehmer/);
    await exact.fill('teil');
    assert.equal(await exact.getAttribute('aria-invalid'), 'true');
    const part = await observe(() => exact.fill('@example.com'), 'participant');
    assert.equal(part.get('participant'), '@example.com');
    await observe(() =>
      panel.getByText('Suche leeren', { exact: true }).click(),
    );
    await panel.getByText('Ergebnisse anzeigen').click();
    await rows.first().waitFor();
  } else {
    await page
      .getByRole('button', { name: /^Ansicht/ })
      .first()
      .click();
    await page.getByPlaceholder('Name der Ansicht').fill('Test');
    const label = page.url().includes('/tasks')
      ? 'Priorität'
      : 'Letzter Kontakt';
    await page.getByText(label, { exact: true }).first().waitFor();
  }
}
