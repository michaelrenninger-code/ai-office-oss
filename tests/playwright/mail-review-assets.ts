import { build } from 'vite';
import tailwind from '@tailwindcss/vite';

export async function buildMailReview(stub: string, profileId?: string) {
  const output = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    plugins: [
      tailwind(),
      {
        name: 'mail-review-synthetic',
        enforce: 'pre',
        resolveId(id, importer) {
          if (
            profileId &&
            importer?.endsWith('/settings/office-preference-write.ts') &&
            id === '../../components/crm/api.js'
          )
            return '\0stubs';
          if (
            profileId &&
            id === '../../pages/settings/office-preference-write.js'
          )
            return;
          if (
            importer?.endsWith('/crm/local-mail-decisions.tsx') &&
            [
              '@nocobase/i18n/client',
              './api.js',
              '@nocobase/app-client',
            ].includes(id)
          )
            return '\0decisions';
          if (id === 'mail-review-demo') return '\0demo';
          if (
            importer?.endsWith('/crm/mail-review.tsx') &&
            [
              '@nocobase/app-plugin-authorization/client',
              '@nocobase/app-plugin-mail/client',
              '@nocobase/i18n/client',
              './api.js',
              './mail-session-client.js',
              '../../pages/settings/office-preference-write.js',
            ].includes(id)
          )
            return '\0stubs';
        },
        load(id) {
          if (id === '\0decisions')
            return (
              stub +
              '\nexport const useRefresh=()=>()=>{},useSubmission=()=>({submitting:false});'
            );
          if (id === '\0stubs') return stub;
          if (id === '\0demo')
            return `import '/client/styles.css';import {createRoot} from 'react-dom/client';import {createElement} from 'react';import {MailReview} from '/client/components/crm/mail-review.tsx';const root=createRoot(document.getElementById('root'));root.render(createElement(MailReview));window.openSenderWorkflow=()=>root.render(createElement(MailReview,${JSON.stringify({ profileId })}));`;
        },
      },
    ],
    esbuild: { jsx: 'automatic', jsxDev: false },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: 'mail-review-demo',
        output: { inlineDynamicImports: true },
      },
    },
  });
  if (Array.isArray(output) || !('output' in output))
    throw Error('Expected single build');
  return output.output;
}
