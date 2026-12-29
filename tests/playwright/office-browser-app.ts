import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import { chromium, expect, type Page } from '@playwright/test';
const mocks: Record<string, string> = {
  vitest:
    'export function onTestFinished(f){addEventListener("pagehide",f,{once:true})}',
  '@testing-library/react': `import {createRoot} from 'react-dom/client';import {createElement} from 'react';export function render(ui,{wrapper}){const root=createRoot(document.querySelector('main'));root.render(createElement(wrapper,null,ui));return {unmount:()=>root.unmount()}}`,
};
export async function inspectApp(
  input: string,
  inspect: (
    page: Page,
    width: number,
    mount: (route: string) => Promise<void>,
  ) => Promise<void>,
  widths = [320, 390, 1280, 1440],
  browserHistory: boolean | 'reload' = false,
  publicConfig?: Record<string, unknown>,
) {
  const output = await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    plugins: [
      tailwind(),
      {
        name: 'browser-render',
        enforce: 'pre',
        // The test client normally always supplies an empty public configuration.
        // Set the synthetic published flags only for fixtures requesting them.
        transform(source, id) {
          if (
            !publicConfig ||
            !id.endsWith('/app-testing/dist/src/client/render.js')
          )
            return;
          const empty = 'rawPublicConfig: {}';
          if (!source.includes(empty))
            throw Error('Check the test client public config adapter');
          return source.replace(
            empty,
            'rawPublicConfig: ' + JSON.stringify(publicConfig),
          );
        },
        resolveId(id, importer) {
          // Record navigation reads history.state.idx. Use React Router's actual browser history only for that fixture.
          if (
            browserHistory &&
            id === 'react-router' &&
            importer?.endsWith('/app-testing/dist/src/client/render.js')
          )
            return process.cwd() + '/tests/playwright/test-router.browser.js';
          if (Object.hasOwn(mocks, id))
            return process.cwd() + '/tests/playwright/' + id + '.browser.js';
        },
        load(id) {
          if (id.endsWith('/test-router.browser.js'))
            return "export {BrowserRouter as MemoryRouter} from 'react-router'";
          for (const [k, v] of Object.entries(mocks))
            if (id.endsWith('/' + k + '.browser.js')) return v;
        },
      },
    ],
    esbuild: { jsx: 'automatic' },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      target: 'esnext',
      write: false,
      minify: false,
      rollupOptions: {
        input,
      },
    },
  });
  if (Array.isArray(output) || !('output' in output)) throw Error();
  const files = output.output;
  // Reloadable documents must boot the same entry without another test-side mount.
  const boot =
    browserHistory === 'reload'
      ? files
          .map((file) =>
            file.type === 'chunk' && file.isEntry
              ? '<script type="module" src="/' + file.fileName + '"></script>'
              : file.type === 'asset' && file.fileName.endsWith('.css')
                ? '<link rel="stylesheet" href="/' + file.fileName + '">'
                : '',
          )
          .join('')
      : '';
  const browser = await chromium.launch({
  executablePath: process.env.C_ACCESS_CHROMIUM,
});
  try {
    for (const width of widths) {
      const page = await browser.newPage({
        viewport: { width, height: 820 },
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      });
      const faults: string[] = [];
      page.on('pageerror', (e) => {
        console.log(e.stack);
        faults.push(e.message);
      });
      await page.route('**/*', (r) => {
        const url = new URL(r.request().url());
        const file = files.find((f) => '/' + f.fileName === url.pathname);
        if (
          url.origin === 'http://localhost' &&
          r.request().method() === 'GET' &&
          file?.type === 'chunk'
        )
          return r.fulfill({ contentType: 'text/javascript', body: file.code });
        // Lazy page loaders can request the in-memory stylesheet again.
        if (
          url.origin === 'http://localhost' &&
          r.request().method() === 'GET' &&
          file?.type === 'asset' &&
          file.fileName.endsWith('.css')
        )
          return r.fulfill({
            contentType: 'text/css',
            body: String(file.source),
          });
        if (
          url.origin === 'http://localhost' &&
          r.request().method() === 'GET' &&
          file?.type === 'asset' &&
          file.fileName.endsWith('.png')
        )
          return r.fulfill({
            contentType: 'image/png',
            body: Buffer.from(file.source),
          });
        if (
          r.request().isNavigationRequest() &&
          new URL(r.request().url()).origin === 'http://localhost' &&
          r.request().method() === 'GET'
        )
          return r.fulfill({
            contentType: 'text/html',
            body:
              '<!doctype html><html lang="en"><main></main>' + boot + '</html>',
          });
        faults.push(r.request().url());
        return r.abort();
      });
      page.setDefaultTimeout(5000);
      const mount = async (path: string) => {
        await page.goto('http://localhost' + path);
        if (boot) return;
        for (const file of output.output) {
          if (file.type === 'asset' && file.fileName.endsWith('.css'))
            await page.addStyleTag({ content: String(file.source) });
          if (file.type === 'chunk' && file.isEntry)
            await page.addScriptTag({
              url: '/' + file.fileName,
              type: 'module',
            });
        }
      };
      await inspect(page, width, mount);
      expect(faults).toEqual([]);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
