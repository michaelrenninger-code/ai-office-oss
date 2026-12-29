import { build } from 'vite';
import tailwind from '@tailwindcss/vite';
import path from 'node:path';
export async function buildEditorFixture() {
  const bundle = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [tailwind({ optimize: false })],
    // Match the browser's production React runtime even when the host uses NODE_ENV=test.
    esbuild: { jsx: 'automatic', jsxDev: false },
    build: {
      target: 'esnext',
      write: false,
      minify: false,
      rollupOptions: {
        input: path.resolve(
          'tests/playwright/office-developer-preparation-fixture.tsx',
        ),
        output: { inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(bundle) || !('output' in bundle))
    throw new Error('Expected one editor fixture bundle');
  const script = bundle.output.find((file) => file.type === 'chunk');
  const style = bundle.output.find(
    (file) => file.type === 'asset' && file.fileName.endsWith('.css'),
  );
  if (!script || style?.type !== 'asset')
    throw new Error('Missing editor browser assets');
  const sprites = new Map<string, Buffer>();
  for (const asset of bundle.output) {
    if (asset.type === 'asset' && asset.fileName.endsWith('.png')) {
      sprites.set('/' + asset.fileName, Buffer.from(asset.source));
    }
  }
  return { script: script.code, style: String(style.source), sprites };
}
