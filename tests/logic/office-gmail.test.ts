// @vitest-environment node

import { register } from 'tsx/esm/api';

import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';

// The real migrator loads historical TS migrations with .js specifiers.
// Use the project's existing TS loader convention rather than editing history.
register();
vi.stubEnv('APP_SAMPLE_DATA', 'false');

vi.stubEnv('OFFICE_GMAIL_CLIENT_ID', 'stub-client');
vi.stubEnv('OFFICE_GMAIL_CLIENT_SECRET', 'stub-secret-value');
vi.stubEnv('OFFICE_GMAIL_ADDRESS', 'user@example.org');
vi.stubEnv('OFFICE_GMAIL_BLOCKED', 'blocked.example');
vi.stubEnv('OFFICE_GMAIL_SINCE', '2026-12-18T00:00:00Z');
const { createStandaloneServer } = await import('../helpers/office-desktop-server.js');
const test = createAppTest({
  createServer: createStandaloneServer,
  connections: ['main'],
  config: {
    app: { publicOrigin: 'http://localhost' },
    auth: {
      secret: 'test-auth-secret-at-least-32-characters',
      trustedOrigins: ['http://localhost'],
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

test('offers a filtered provider without revealing the OAuth secret', async ({
  testApp,
}) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const path = '/workspace/next/companyIcon?id=synthetic';
  const guest=await testApp.fetch(new Request('http://localhost'+testApp.publicBasePath+'/api'+path));
  expect(guest.status).toBe(401);
  expect((await admin.fetch(path)).status).toBe(403);
  const response = await admin.fetch('/mail/providers');
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).not.toContain('stub-secret-value');
  expect(body).toContain('office-gmail');
  const auth = await admin.fetch('/mail/authorizations', {
    method: 'POST',
    headers: {
      Origin: 'http://localhost',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'gmail-test-auth-' + crypto.randomUUID(),
    },
    body: JSON.stringify({
      name: 'office-gmail',
      type: 'office-gmail',
      initialSyncReceivedAfter: '2026-12-18T00:00:00.000Z',
    }),
  });
  expect(auth.status).toBe(201);
  const result = (await auth.json()) as { data: { authorizationUrl: string } };
  const url = new URL(result.data.authorizationUrl);
  expect(url.hostname).toBe('accounts.google.com');
  expect(url.searchParams.get('scope')).toBe(
    'https://www.googleapis.com/auth/gmail.readonly',
  );
  expect(url.searchParams.get('redirect_uri')).toMatch(
    /\/mail\/oauth\/callback$/,
  );
});
