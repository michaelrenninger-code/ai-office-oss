import { apiDocsToken } from '@nocobase/app-server/router';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { createAppTest } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { expect, vi } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');
const origin = 'http://localhost';
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: origin },
    auth: {
      secret: 'mail-reconcile-test-only-at-least-32-characters',
      trustedOrigins: [origin],
    },
    users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
    notification: {
      channels: {
        'system-email': {
          type: 'smtp',
          host: 'localhost',
          port: 465,
          secure: true,
          auth: { user: 'test@example.test', pass: 'test-password' },
          from: 'test@example.test',
        },
      },
    },
  },
});

test('M0 native contract and guard', async ({ testApp, app, request }) => {
  const doc = await app.container.resolve(apiDocsToken).getDocument();
  const paths = Object.keys(doc.paths ?? {}).filter((x) =>
    /officeDirectory|officeProfile|mail\/messages$|acquisition$|mail\/accounts$/.test(
      x,
    ),
  );

  expect(paths.length).toBeGreaterThan(3);
  expect(app.container.has(mailServiceToken)).toBe(true);
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  expect((await admin.fetch('/mail/accounts')).status).toBe(200);
  expect((await request('/mail/accounts')).status).toBe(401);
});
