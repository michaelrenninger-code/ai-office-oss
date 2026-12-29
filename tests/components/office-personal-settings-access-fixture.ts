import { randomUUID } from 'node:crypto';
import { signIn } from '@nocobase/app-plugin-authentication/testing';
import {
  userManagementServiceToken,
  userPreferencesServiceToken,
} from '@nocobase/app-plugin-users/server';
import { createTestApp } from '@nocobase/app-testing/server';
import { register } from 'tsx/esm/api';
import { onTestFinished } from 'vitest';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';

export const origin = 'http://localhost';
export const profileId = 'c2132936-578b-4e8d-a5a2-f147caa39536';
export const senderKey = 'office.r14.' + profileId + '.3.0';
export const personalKey = 'office.r14.personal';
export const preferencesPath = '/users/me/preferences';
export const writePath = '/officePreferences/write';

type Fields = Record<string, string>;
type WriteCommand = {
  expectedUserId: string;
  key: string;
  expected: Fields | null;
  value: Fields;
};

function pause() {
  return {
    stored: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>(),
    completed: Promise.withResolvers<void>(),
  };
}

export async function fixture() {
  const unregister = register();
  onTestFinished(unregister);
  const app = await createTestApp({
    createServer: createStandaloneServer,
    connections: ['main'],
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: {
        APP_SAMPLE_DATA: 'false',
        OFFICE_ACQUISITION_IMPORT: '0',
        OFFICE_SAMPLE_ROUND: '0',
        AI_OFFICE_PREVIEW_AUTOLOGIN: 'false',
        AI_OFFICE_RAILWAY_CLEAR_SAMPLES: '0',
      },
    },
    config: {
      app: { publicOrigin: origin },
      auth: {
        secret: 'synthetic-personal-settings-session-test-secret',
        trustedOrigins: [origin],
      },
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
  onTestFinished(() => app.close());
  const users = app.application.container.resolve(userManagementServiceToken);
  const preferences = app.application.container.resolve(
    userPreferencesServiceToken,
  );
  const writes: {
    method: string;
    path: string;
    idempotencyKey: string | null;
    command: unknown;
    status: number;
    cacheControl: string | null;
    result: unknown;
  }[] = [];
  let held: { key: string; gate: ReturnType<typeof pause> } | undefined;

  const server = {
    publicBasePath: '',
    async fetch(request: Request) {
      const url = new URL(request.url);
      const path = url.pathname;
      // These reads provide an isolated Office profile; session, preference
      // reads, and writes all go through the running application's routes.
      if (request.method === 'GET') {
        if (path === '/api/systemSettings/officeDirectory')
          return Response.json({
            data: [{ profileId, name: 'Synthetisches Profil', revision: 1 }],
          });
        if (path === '/api/systemSettings/officeFlows')
          return Response.json({ data: [] });
        if (path === '/api/systemSettings/officeProfile')
          return Response.json({
            data: {
              profileId,
              revision: 1,
              model: { tables: [], receipts: [] },
            },
          });
        if (path === '/api/workspace/accessRevision')
          return Response.json({ data: 'test' });
      }

      const headers = new Headers(request.headers);
      if (!headers.has('origin')) headers.set('origin', origin);
      const isOfficeWrite =
        request.method === 'POST' && path === '/api' + writePath;
      const isGenericWrite =
        request.method !== 'GET' && path.startsWith('/api' + preferencesPath);
      const command: unknown = isOfficeWrite
        ? await request
            .clone()
            .json()
            .catch(() => undefined)
        : undefined;
      url.pathname = app.publicBasePath.replace(/\/$/u, '') + path;
      const response = await app.fetch(
        new Request(url.href, {
          method: request.method,
          headers,
          body: request.body ? await request.arrayBuffer() : null,
        }),
      );
      if (isOfficeWrite || isGenericWrite) {
        writes.push({
          method: request.method,
          path,
          idempotencyKey: headers.get('idempotency-key'),
          command,
          status: response.status,
          cacheControl: response.headers.get('cache-control'),
          result: await response
            .clone()
            .json()
            .catch(() => undefined),
        });
        if (
          held &&
          (command as Partial<WriteCommand> | undefined)?.key === held.key
        ) {
          const { gate } = held;
          held = undefined;
          gate.stored.resolve();
          await gate.release.promise;
          gate.completed.resolve();
        }
      }
      return response;
    },
  };
  const makeUser = async (label: string, language: string, color = 'Hell') => {
    const credentials = {
      email: label + '@example.test',
      password: 'synthetic-settings-password-123!',
    };
    const owner = await users.create({
      name: label,
      ...credentials,
      roleScopes: { app: [] },
    });
    await preferences.set(owner.id, senderKey, { Sprache: language });
    await preferences.set(owner.id, personalKey, {
      Farbschema: color,
      Sprache: 'Französisch',
    });
    return { credentials, session: await signIn(server, credentials) };
  };
  return {
    server,
    makeUser,
    writes,
    holdPersonalWrite(key = personalKey) {
      const gate = pause();
      held = { key, gate };
      return gate;
    },
  };
}

type Session = Awaited<ReturnType<typeof signIn>>;

export function writePreference(session: Session, command: WriteCommand) {
  return session.fetch(writePath, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': Date.now() + '.' + randomUUID(),
    },
    body: JSON.stringify(command),
  });
}
