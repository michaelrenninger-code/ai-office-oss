import type { Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

// B01.11: a small desktop window still exercises the desktop layout.
// Neither its width nor a capture flag can grant access to a desktop target.
export const desktopBrowser = {
  isMobile: false,
  hasTouch: false,
  serviceWorkers: 'block',
} as const;
const desktops = new WeakMap<Page, string>();
export async function desktopNavigation(page: Page, base: string, path = '') {
  desktops.delete(page);
  const marker = base + 'api/officeSurface';
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.url() === marker && r.request().method() === 'GET',
    ),
    page.goto(base + path),
  ]);
  if (!response.ok() || (await response.json()).data?.surface !== 'desktop')
    throw new Error('Desktop proof required for this fixture.');
  desktops.set(page, marker);
}
export async function desktopCapture(page: Page) {
  const marker = desktops.get(page);
  if (process.env.OFFICE_PROOF !== '1' || !marker) return false;
  const verified = await page.evaluate(async (url) => {
    const response = await fetch(url, {
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
    });
    return response.ok && (await response.json()).data?.surface === 'desktop';
  }, marker);
  if (!verified) {
    desktops.delete(page);
    throw new Error('Desktop proof lost before capture.');
  }
  return true;
}

// Only call this from isolated fixtures after the state's own assertions.
export async function proof(page: Page, area: string, state: string) {
  if (!(await desktopCapture(page))) return;
  const width = page.viewportSize()?.width;
  if (!width || ![320, 390, 1440].includes(width)) return;
  const directory = 'node_modules/.tmp/office-desktop/visual';
  await mkdir(directory, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Allow resized dialogs and their composited backdrop to paint together.
    await new Promise<void>((ready) =>
      requestAnimationFrame(() => requestAnimationFrame(() => ready())),
    );
  });
  const name = state.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  await page.screenshot({
    path: directory + '/' + area + '_' + name + '-' + width + '.png',
    animations: 'disabled',
    caret: 'hide',
  });
}
