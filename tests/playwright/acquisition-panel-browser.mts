import { build } from 'vite';
import type { Page } from '@playwright/test';
import tailwind from '@tailwindcss/vite';
const output = await build({
  configFile: false,
  envFile: false,
  logLevel: 'error',
  plugins: [
    tailwind(),
    {
      name: 'acquisition-panel-test',
      enforce: 'pre',
      resolveId(id, importer) {
        if (
          importer &&
          /acquisition-(import-panel|review)\.tsx$/.test(importer) &&
          ['@nocobase/app-client', '#components/crm/api'].includes(id)
        )
          return (
            process.cwd() + '/tests/playwright/acquisition-panel-adapters.ts'
          );
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    rollupOptions: {
      input: 'tests/playwright/acquisition-panel-fixture.tsx',
      output: { inlineDynamicImports: true },
    },
  },
});
if (Array.isArray(output) || !('output' in output))
  throw Error('Expected single build');
const builtFiles = output.output;
export const origin = 'http://localhost';
export const shell = {
  contentType: 'text/html',
  body: '<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div>',
};
export async function open(page: Page, user?: string) {
  await page.goto(
    user ? origin + '/?user=' + encodeURIComponent(user) : origin,
  );
  for (const file of builtFiles) {
    if (file.type === 'asset' && file.fileName.endsWith('.css'))
      await page.addStyleTag({ content: String(file.source) });
    if (file.type === 'chunk')
      await page.addScriptTag({ content: file.code, type: 'module' });
  }
}
