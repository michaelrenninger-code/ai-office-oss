import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { userManagementServiceToken } from '@nocobase/app-plugin-users/server';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

export const people = {
  first: {
    email: 'settings-first@example.test',
    password: 'Local-fixture-2027!',
  },
  second: {
    email: 'settings-second@example.test',
    password: 'Local-fixture-2027!',
  },
};
const seller = 'crm-sales-representative';
export const responseText = 'Synthetic settings explanation.';
export const question = 'Where are the CRM defaults configured?';

export async function setupSettingsAssistant() {
  const app = await createTestApp({
    createServer: createStandaloneServer,
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' },
    },
    config: {
      app: { publicOrigin: 'http://localhost' },
      auth: {
        secret: 'isolated-local-auth-for-r12-at-least-32-characters',
        trustedOrigins: ['http://localhost'],
      },
      users: { initialAdmin: DEFAULT_ADMIN_CREDENTIALS },
      ai: { llmServices: {} },
      notification: {
        channels: {
          'system-email': {
            type: 'smtp',
            host: '127.0.0.1',
            port: 1,
            secure: true,
            auth: { user: 'never@example.test', pass: 'unused' },
            from: 'never@example.test',
          },
        },
      },
    },
  });
  const agents = app.application.container.resolve(agentsToken);
  const calls: unknown[] = [];
  const createModel = () =>
    new MockLanguageModelV4({
      doStream: async (options) => {
        calls.push(options.prompt);
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'stream-start', warnings: [] },
              { type: 'text-start', id: 'reply' },
              { type: 'text-delta', id: 'reply', delta: responseText },
              { type: 'text-end', id: 'reply' },
              {
                type: 'finish',
                finishReason: { unified: 'stop', raw: 'stop' },
                usage: {
                  inputTokens: {
                    total: 1,
                    noCache: 1,
                    cacheRead: 0,
                    cacheWrite: 0,
                  },
                  outputTokens: { total: 1, text: 1, reasoning: 0 },
                },
              },
            ],
          }),
        };
      },
    });
  const unregister = agents.models.providers.register({
    type: 'settings-test',
    title: 'Settings test provider',
    kinds: ['chat'],
    create: () => ({ language: createModel }),
  });
  const close = async () => {
    try {
      await app.close();
    } finally {
      unregister();
    }
  };
  try {
    const users = app.application.container.resolve(userManagementServiceToken);
    for (const [name, credentials] of Object.entries(people)) {
      await users.create({
        name,
        ...credentials,
        roleScopes: { app: ['root', seller] },
      });
    }
    const [admin, first, second] = await Promise.all([
      signIn(app, DEFAULT_ADMIN_CREDENTIALS),
      signIn(app, people.first),
      signIn(app, people.second),
    ]);
    async function setSettingsAccess(userId: string, allowed: boolean) {
      const response = await admin.fetch('/users/' + userId, {
        method: 'PATCH',
        headers: {
          origin: 'http://localhost',
          'content-type': 'application/json',
          'idempotency-key': `${Date.now()}.${randomUUID()}`,
        },
        body: JSON.stringify({
          roleScopes: { app: allowed ? ['root', seller] : [seller] },
        }),
      });
      expect(response.status, await response.clone().text()).toBe(200);
      const principal = userId === first.user.id ? first : second;
      const snapshot = await principal
        .fetch('/authorization/permissions')
        .then((r) => r.json());
      expect(snapshot.data.unrestricted).toBe(allowed);
    }
    return {
      app,
      calls,
      close,
      setSettingsAccess,
      first,
      second,
      agents,
      offerModel: () =>
        agents.models.services.create({
          title: 'Settings Test',
          provider: 'settings-test',
          baseUrl: 'http://localhost:1',
          models: [{ value: 'local-settings-model', kind: 'chat' }],
        }),
      conversations: async (userId: string) =>
        (await agents.conversations.list(userId, {})).items,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
