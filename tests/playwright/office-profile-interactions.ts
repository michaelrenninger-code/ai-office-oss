import { expect, type Page } from '@playwright/test';

export async function checkChoice(page: Page, width: number) {
  const card = page.getByRole('button', { name: /Planung 0/ });
  const inactive = page.getByRole('button', { name: /Planung 1/ });
  const tile = card.locator('.desk-tile');
  await expect(tile.locator('.desk-mark svg')).toBeVisible();
  await expect(inactive).toBeDisabled();
  await expect(
    page.getByRole('button', { name: /Planung 2/ }),
  ).not.toContainText('Nord');
  if (width >= 1024) {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const before = await tile.boundingBox();
    await tile.hover({ position: { x: 40, y: 25 } });
    await expect
      .poll(() => tile.evaluate((el) => getComputedStyle(el).backgroundImage))
      .toContain('radial-gradient');
    await expect
      .poll(() =>
        tile.evaluate((el) =>
          parseFloat(getComputedStyle(el).getPropertyValue('--mx')),
        ),
      )
      .toBeCloseTo(40, 0);
    const after = await tile.boundingBox();
    expect(after!.width).toBe(before!.width);
    expect(after!.height).toBe(before!.height);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect
      .poll(() => card.evaluate((el) => getComputedStyle(el).transform))
      .toBe('none');
    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await expect(card).toBeFocused();
    await page.keyboard.press('Enter');
  } else await card.tap();
  await expect(page.locator('body')).toHaveAttribute('data-choice', 'target-0');
}

export async function checkDrag(page: Page, width: number) {
  const handle = page.locator('.desk-grip').first();
  const active = page.locator('[data-dragging=true]');
  const review = page.locator('[data-inbox-review]');
  const mobile = width < 1024;
  const session = await page.context().newCDPSession(page);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    x?: number,
    y?: number,
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: y!, id: 1 }],
    });
  const row = page.locator('.desk-item').first();
  await row.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Muster im Dezember');
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await handle.scrollIntoViewIfNeeded();
  for (const cancel of [true, false]) {
    const box = await handle.boundingBox();
    const x = box!.x + 15,
      y = box!.y + 15;
    if (mobile) {
      await touch('touchStart', x, y);
      await touch('touchMove', x + 45, y + 25);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 45, y + 25, { steps: 5 });
    }
    await expect(active).toBeVisible();
    await expect(page.locator('svg.desk-link path')).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(
        new PointerEvent('pointercancel', { pointerId: 999 }),
      ),
    );
    await expect(active).toBeVisible();
    const dest = page.locator('[data-inbox-drop="target-0"]');
    await dest.scrollIntoViewIfNeeded();
    const rect = await dest.boundingBox();
    const dx = rect!.x + 45,
      dy = rect!.y + rect!.height / 2;
    if (mobile) await touch('touchMove', dx, dy);
    else await page.mouse.move(dx, dy, { steps: 9 });
    await expect(dest).toHaveAttribute('data-drag-active', 'true');
    if (mobile) await touch(cancel ? 'touchCancel' : 'touchEnd');
    else {
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
    }
    await expect(active).toHaveCount(0);
    await expect(page.locator('svg.desk-link')).toHaveCount(0);
    if (cancel) await expect(review).toHaveCount(0);
  }
  await expect(review).toContainText('Planung 0');
  await expect(page.getByText('Welche Kontaktart passt?')).toBeVisible();
  await expect(page.getByText('Welche Firmenart passt?')).toHaveCount(0);
  await page.getByRole('button', { name: 'Einkauf', exact: true }).click();
  await expect(page.getByText('Welche Firmenart passt?')).toBeVisible();
  await page.getByRole('button', { name: 'Lieferant', exact: true }).click();
  await expect(page.locator('input[value="Studio Test"]')).toBeVisible();
  await expect(page.locator('input[value="+49 12345"]')).toBeVisible();
  await expect(page.locator('input[value="Lea"]')).toBeVisible();
  await page.getByRole('button', { name: /Nur Mail zuordnen/ }).click();
  await page.getByRole('button', { name: /Zuordnung prüfen/ }).click();
  await expect(
    page.getByRole('button', { name: /^Mail zuordnen$/ }),
  ).toBeVisible();
  await session.detach();
}
