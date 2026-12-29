import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { authenticationToken } from '@nocobase/app-plugin-authentication';
import {
  createAuthentication,
  createUserAdministrationService,
} from '@nocobase/app-plugin-authentication/server';
import {
  authorizationToken,
  createAppAuthorization,
} from '@nocobase/app-plugin-authorization/server';
import type { Application } from '@nocobase/app-server/application';
import {
  createDatabaseManager,
  createMigrator,
  InMemoryCollectionMetadataStore,
} from '@nocobase/db';
import { sqlite } from '@nocobase/db-sqlite';
import { ServiceContainer } from '@nocobase/service-provider';
import { Hono } from 'hono';
import { registerCrmResources } from '../../server/providers/crm/authorization.js';
import { registerSecurityProofRoutes } from '../../server/providers/crm/office-security-routes.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  crmErrorHandler,
  crmGuard,
  type CrmEnv,
} from '../../server/routes/context.js';
import { registerWorkspaceRoutes } from '../../server/routes/workspace.js';

const resolve = createRequire(import.meta.url).resolve;
const origin = 'http://localhost';
const path = '/systemSettings/officeSecurityProof';
const credentials = {
  email: 'office-operator@example.test',
  password: 'Synthetic-operator-password-123!',
};

export async function officeSecurityFixture() {
  const database = createDatabaseManager({
    default: 'main',
    connections: { main: sqlite({ filename: ':memory:' }) },
    metadataStore: new InMemoryCollectionMetadataStore(),
  });
  const connection = database.connection();
  const auth = createAuthentication({
    connection,
    secret: 'synthetic-office-authentication-test-secret',
    baseURL: origin,
    emailAndPassword: { enabled: true, disableSignUp: true },
    session: {
      storeSessionInDatabase: true,
      expiresIn: 120,
      cookieCache: { enabled: true, maxAge: 60 },
    },
  });
  const close = async () => {
    try {
      await auth.close();
    } finally {
      await database.destroy();
    }
  };

  try {
    await database.connect();
    await createMigrator({
      database,
      sources: [
        '@nocobase/app-plugin-authentication',
        '@nocobase/app-plugin-authorization',
      ].map((packageName) => ({
        packageName,
        directory: join(
          dirname(resolve(packageName + '/package.json')),
          'dist/database/migrations',
        ),
      })),
    }).latest();

    const users = createUserAdministrationService({ auth, connection });
    const operator = await users.create({
      name: 'Synthetic operator',
      ...credentials,
    });
    const authorization = createAppAuthorization({ connection });
    registerCrmResources(authorization);
    await authorization.permissionSets.create({
      key: 'synthetic-security-operator',
      title: 'Synthetic security operator',
      grants: [
        {
          resource: { type: 'crm', id: 'settings' },
          actions: [{ action: 'manage' }],
        },
      ],
    });
    const grant = await authorization.permissionSets.assign({
      permissionSet: 'synthetic-security-operator',
      subject: { type: 'user', id: operator.id },
    });
    const container = new ServiceContainer();
    container.instance(authenticationToken, auth);
    container.instance(authorizationToken, authorization);
    const router = new Hono<CrmEnv>().onError(crmErrorHandler);
    container.instance(crmToken, {} as never);
    const config = new Map<string, unknown>([
      ['auth.emailAndPassword.enabled', true],
      ['auth.session.storeSessionInDatabase', true],
      ['logging.file.enabled', true],
      ['logging.file.retentionDays', 7],
      [
        'audit',
        {
          transports: {
            synthetic: {
              driver: 'file',
              options: { path: 'private-config-canary', retentionDays: 11 },
            },
          },
        },
      ],
    ]);
    const app = {
      container,
      config,
      publicBasePath: '',
    } as unknown as Application;
    registerSecurityProofRoutes(app, router);
    router.use('/systemSettings/officeSecurity', ...crmGuard(app));
    registerWorkspaceRoutes(app, router);

    const signIn = () =>
      auth.handler(
        new Request(origin + '/api/auth/sign-in/email', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(credentials),
        }),
      );
    async function signInCookie() {
      const response = await signIn();
      if (!response.ok) throw new Error('Synthetic sign-in failed');
      const cookie = response.headers
        .getSetCookie()
        .map((entry) => entry.split(';', 1)[0])
        .join('; ');
      if (!(await auth.getSession(new Headers({ cookie }))))
        throw new Error('Synthetic session is missing');
      return cookie;
    }
    const request = (cookie: string, key?: string) =>
      router.request(
        origin + path,
        key
          ? {
              method: 'POST',
              headers: {
                cookie,
                origin,
                'content-type': 'application/json',
                'Idempotency-Key': key,
              },
              body: JSON.stringify({ confirm: true }),
            }
          : { headers: { cookie } },
      );

    return {
      auth,
      close,
      fetch: (request: Request) => router.fetch(request),
      grant,
      operator,
      request,
      signIn,
      signInCookie,
      users,
      authorization,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
