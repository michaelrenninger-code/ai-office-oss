import type { Page, Route } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
import { build } from 'vite';

export const origin = 'http://localhost';
const built = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [tailwind()],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/acquisition-areas-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(built) || !('output' in built))
  throw Error('Expected single build');

const types: Record<string, string> = {
  css: 'text/css',
  js: 'application/javascript',
  png: 'image/png',
  wasm: 'application/wasm',
};
const assets = new Map(
  built.output.map((file) => [
    '/fixture/' + file.fileName,
    {
      body: file.type !== 'asset' ? file.code
          : typeof file.source === 'string' ? file.source : Buffer.from(file.source),
      contentType:
        types[file.fileName.split('.').at(-1) ?? ''] ??
        'application/octet-stream',
    },
  ]),
);
const tags = built.output
  .map((file) => {
    const url = '/fixture/' + file.fileName;
    if (file.type === 'asset' && file.fileName.endsWith('.css'))
      return `<link rel="stylesheet" href="${url}">`;
    if (file.type === 'chunk' && file.isEntry)
      return `<script type="module" src="${url}"></script>`;
    return '';
  })
  .join('');

export async function serveSurface(route: Route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin) {
    await route.abort();
    return true;
  }
  const asset = assets.get(url.pathname);
  if (asset) {
    await route.fulfill(asset);
    return true;
  }
  if (route.request().isNavigationRequest()) {
    await route.fulfill({
      contentType: 'text/html',
      body:
        '<!doctype html><meta name="viewport" content="width=device-width">' +
        tags +
        '<script id="nocobase-runtime-config" type="application/json">{"version":1,"config":{"app":{"basePath":"/"}}}</script>' +
        '<div id="root"></div>',
    });
    return true;
  }
  return false;
}

export async function openSurface(page: Page, userId: string) {
  await page.goto(origin + '/kaltakquise?user=' + encodeURIComponent(userId));
}
