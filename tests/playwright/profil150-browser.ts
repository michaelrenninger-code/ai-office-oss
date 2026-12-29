import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { chromium, expect, type Page } from '@playwright/test';
import { buildOffice } from './office-shell-transport.js';

export const widths = [320, 390, 1440];
const defaultOutput = join(
  'node_modules',
  '.tmp',
  process.env.OFFICE_SUBVIEWS === '1' ? 'k160' : 'profil150',
);

export async function profileSurface(
  app: Parameters<typeof buildOffice>[0],
  output = defaultOutput,
) {
  await mkdir(output, { recursive: true });
  const bundle = join(output, 'shell.bundle');
  // Reuse only within a run of browser evidence against the same client source.
  if (process.env.PROFIL150_REUSE_BUNDLE === '1')
    return deserialize(await readFile(bundle)) as Awaited<
      ReturnType<typeof buildOffice>
    >;
  const surface = await buildOffice(app, 'de-DE');
  const staged = `${bundle}.${process.pid}`;
  await writeFile(staged, serialize(surface));
  await rename(staged, bundle);
  return surface;
}

export const launchProfileBrowser = () =>
  chromium.launch({ executablePath: process.env.C_ACCESS_CHROMIUM });

export async function captureProfile(
  page: Page,
  width: number,
  state: string,
  output = defaultOutput,
) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect
    .poll(() => page.locator('html').evaluate((element) => element.scrollWidth))
    .toBeLessThanOrEqual(width);
  await page.screenshot({
    path: join(output, `${state}-${width}.png`),
    animations: 'disabled',
  });
}
