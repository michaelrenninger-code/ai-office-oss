import { expect, type Locator } from '@playwright/test';

// Exercise the actual scroll boundary, including the space reserved for focus.
export async function assertReviewLayout(dialog: Locator) {
  const result = await dialog.evaluate((root) => {
    const header = root.querySelector<HTMLElement>(
      ':scope > .office-single-header',
    )!;
    const body = root.querySelector<HTMLElement>(
      ':scope > .office-single-body',
    )!;
    const actions = root.querySelector<HTMLElement>(
      ':scope > .office-single-actions',
    )!;
    const before = body.scrollTop;
    body.scrollTop = 0;
    const head = header.getBoundingClientRect(),
      main = body.getBoundingClientRect(),
      foot = actions.getBoundingClientRect();
    const first = body.firstElementChild!.getBoundingClientRect().top;
    const outer = body.querySelector(
      '.office-review-switch[aria-expanded=true]',
    );
    const inside = body.querySelector('.office-result-detail > section');
    const gap =
      inside && outer
        ? inside.getBoundingClientRect().top -
          outer.getBoundingClientRect().bottom
        : null;
    body.scrollTop = body.scrollHeight;
    const last = body.lastElementChild!.getBoundingClientRect().bottom;
    const stable =
      header.getBoundingClientRect().bottom === head.bottom &&
      actions.getBoundingClientRect().top === foot.top;
    body.scrollTop = before;
    return {
      stable,
      gutter: outer ? foot.top - main.bottom : null,
      top: first - main.top,
      bottom: main.bottom - last,
      gap,
      overlap: Math.max(head.bottom - main.top, main.bottom - foot.top),
      overflow: Math.max(
        ...[header, body, actions].map((r) => r.scrollWidth - r.clientWidth),
      ),
    };
  });
  if (result.gutter !== null) expect(result.gutter).toBeGreaterThanOrEqual(12);
  expect(result.stable).toBe(true);
  expect(result.overlap).toBeLessThanOrEqual(1);
  expect(result.overflow).toBeLessThanOrEqual(1);
  expect(result.top).toBeGreaterThanOrEqual(12);
  expect(result.bottom).toBeGreaterThanOrEqual(12);
  if (result.gap !== null) expect(result.gap).toBeGreaterThanOrEqual(12);
}
