import { expect } from '@playwright/test';
export default async function ({ page }) {
  const { origin } = new URL(page.url());
  if (origin !== 'http://127.0.0.1:13914')
    throw Error('Local R14 fixture required');
  for (const area of [1, 2, 4, 5, 7, 8]) {
    await page.goto(origin + '/main/settings?area=' + area + '&topic=1');
    const rows = page.locator('#bodybox .reveal');
    await expect(rows.first()).toBeVisible();
    const ids = await rows.evaluateAll((items) =>
      items.map((e) => e.dataset.id),
    );
    const test = ids.find((id) => /Test$|\|keyState$/.test(id));
    if (!test) throw Error(ids.join(','));
    const row = (id) => page.locator('.reveal[data-id="' + id + '"]');
    const panel = page.locator('#expanded');
    for (const id of ids.filter((v) => v !== test)) {
      await row(test).click();
      await panel.locator('[data-control-id="probe"]').click();
      await expect(panel.getByRole('status')).toContainText('Lokale Probe');
      await row(id).click();
      const key = id.split('|')[1];
      const picks = panel.locator('[data-control-id="pick.' + key + '"]');
      const input = panel.locator('[data-control-id="value.' + key + '"]');
      if (await picks.count()) {
        const target = picks.first();
        const choice =
          (await target.getAttribute('aria-pressed')) === 'true'
            ? picks.last()
            : target;
        const before = await choice.getAttribute('aria-pressed');
        await choice.click();
        await expect(choice).toHaveAttribute(
          'aria-pressed',
          before === 'true' ? 'false' : 'true',
        );
      } else {
        const val =
          key === 'threshold'
            ? '13'
            : key === 'email'
              ? 'test13@example.org'
              : key.startsWith('quiet')
                ? '13:25'
                : 'Prüfung 13';
        await input.fill(val);
        await expect(input).toHaveValue(val);
      }
      await expect(row(test)).toContainText('Noch nicht geprüft');
      console.log(
        'INVALIDATED',
        area,
        ((await picks.count()) ? 'pick.' : 'value.') + key,
      );
    }
  }
}
