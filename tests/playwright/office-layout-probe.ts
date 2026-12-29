import { expect, type Page, type TestInfo } from '@playwright/test';

// Measure stable anchors, not the content intentionally replaced by the action.
// Include frames during pending requests and after fonts/layout have settled.
export async function observeTransition(
  page: Page,
  info: TestInfo,
  name: string,
  selectors: string[],
  action: () => Promise<void>,
) {
  await page.evaluate(async (selectors) => {
    await document.fonts.ready;
    const frames: { time: number; focus: string; rects: number[][] }[] = [];
    const start = performance.now();
    let id = 0;
    function sample() {
      const rects = selectors.map((selector) => {
        const node = document.querySelector(selector);
        if (!node) return [];
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height, node.scrollTop, node.scrollLeft];
      });
      const focus =
        document.activeElement?.getAttribute('data-slot') ||
        document.activeElement?.tagName ||
        '';
      const last = frames.at(-1);
      if (
        !last ||
        last.focus !== focus ||
        JSON.stringify(rects) !== JSON.stringify(last.rects)
      )
        frames.push({ time: performance.now() - start, focus, rects });
      id = requestAnimationFrame(sample);
    }
    sample();
    Object.assign(window, {
      finishObservation: () => {
        cancelAnimationFrame(id);
        return frames;
      },
    });
  }, selectors);
  await action();
  const frames = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    return (
      window as Window &
        typeof globalThis & {
          finishObservation: () => {
            time: number;
            focus: string;
            rects: number[][];
          }[];
        }
    ).finishObservation();
  });
  await info.attach(name, {
    body: JSON.stringify({ name, selectors, frames }),
    contentType: 'application/json',
  });
  for (const frame of frames) {
    for (const [index, box] of frame.rects.entries()) {
      expect(box, selectors[index]).toHaveLength(6);
      for (const [i, value] of box.entries())
        expect(
          Math.abs(value - frames[0].rects[index][i]),
          selectors[index] + ' ' + name,
        ).toBeLessThanOrEqual(1);
    }
  }
}

// Capture only presentation data. Never copy user text, values or record IDs
// into the report, including form contents and ARIA labels.
export async function inspectRenderedSurface(
  page: Page,
  info: TestInfo,
  name: string,
) {
  const inventory = await page.evaluate(async () => {
    await document.fonts.ready;
    const rules = [
      ['navigation', 'nav,[data-slot=sidebar]'],
      ['drawer', '[data-slot=sheet-content]'],
      ['dialog', '[role=dialog],[role=alertdialog]'],
      ['popover', '[role=menu],[role=listbox],[role=tooltip]'],
      ['heading', 'header,h1,h2,h3'],
      ['toolbar', '[role=toolbar],[role=tablist]'],
      ['control', 'a,button,[role=button],[role=tab],[role=checkbox]'],
      ['field', 'input,select,textarea,[role=combobox]'],
      ['card', 'article,[data-slot=card]'],
      ['panel', 'aside,section,table,form'],
      ['page', 'main,[data-slot=app-content]'],
    ];
    const selector = ['[data-office-cluster]', ...rules.map(([, s]) => s)].join(
      ',',
    );
    return [...document.querySelectorAll<HTMLElement>(selector)]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const style = getComputedStyle(el);
        const id =
          el.dataset.officeCluster || rules.find(([, s]) => el.matches(s))?.[0];
        return {
          id,
          slot: el.dataset.slot || el.tagName,
          role: el.getAttribute('role'),
          state: el.dataset.state,
          disabled: el.matches(':disabled,[aria-disabled=true]'),
          focus: el.matches(':focus-visible'),
          background: style.backgroundColor,
          foreground: style.color,
          token: id
            ? style.getPropertyValue('--ai-office-surface-' + id).trim()
            : '',
        };
      });
  });
  await info.attach(name, {
    contentType: 'application/json',
    body: JSON.stringify(inventory),
  });
  expect(inventory.length).toBeGreaterThan(0);
  expect(inventory.filter((row) => !row.id || !row.token)).toEqual([]);
  return inventory;
}
