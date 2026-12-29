import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { authorizationToken } from '@nocobase/app-plugin-authorization';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { entityResourceName } from '../../server/providers/crm/resources.js';
import type {
  Catalog,
  MailPage,
  MailRow,
  Profile,
} from '../../client/c-contract.js';

export const origin = 'http://localhost';
export const mandate = 'e'.repeat(64);
export const deskPath = '/workspace/profileDesk';

export async function setup(
  salesRole:
    'crm-sales-manager' | 'crm-sales-representative' = 'crm-sales-manager',
) {
  const app = await createTestApp({
    createServer: createStandaloneServer,
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' },
    },
    config: {
      app: { publicOrigin: origin },
      auth: {
        secret: 'isolated-local-profile-access-test-only',
        trustedOrigins: [origin],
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
            auth: { user: 'unused@example.test', pass: 'unused' },
            from: 'unused@example.test',
          },
        },
      },
    },
  });
  const q = app.database.query();
  const post = (
    session: Awaited<ReturnType<typeof signIn>>,
    body: unknown,
    path = deskPath,
    operation = Date.now() + '.' + randomUUID(),
  ) =>
    session.fetch(path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': operation,
      },
      body: JSON.stringify(body),
    });

  try {
    const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
    await q
      .insertInto('officeAcqMandates')
      .values({
        id: mandate,
        slug: 'browser',
        label: 'Synthetisches Mandat',
        ownerId: admin.user.id,
        programIndustries: '[]',
      })
      .execute();

    const credentials = {
      email: 'browser@example.test',
      password: randomUUID(),
    };
    const created = await post(
      admin,
      {
        ...credentials,
        name: 'Browser operator',
        roleScopes: {
          app: [salesRole, 'office-acq-import-' + mandate],
        },
      },
      '/users',
    );
    expect(created.status).toBe(201);
    const actor = await signIn(app, credentials);
    const at = '2026-03-29T01:30:00.000Z';
    const accounts = [randomUUID(), randomUUID()];
    for (const [index, accountId] of accounts.entries()) {
      await q
        .insertInto('mailAccounts')
        .values({
          id: accountId,
          userId: actor.user.id,
          address: 'browser-' + index + '@example.test',
          providerType: 'imap-smtp',
          providerName: 'fixture',
          credentialReference: 'no-credential',
          scopes: '[]',
          status: 'active',
          createdAt: at,
          updatedAt: at,
        })
        .execute();
      await q
        .insertInto('mailFolders')
        .values({
          id: randomUUID(),
          accountId,
          providerFolderId: 'INBOX',
          type: 'inbox',
          name: 'Inbox',
          kind: 'folder',
        })
        .execute();
    }

    async function addMail(subject: string, accountIndex: number, when = at) {
      const accountId = accounts[accountIndex];
      const id = randomUUID();
      await q
        .insertInto('mailMessages')
        .values({
          id,
          accountId,
          providerMessageId: id,
          internetMessageId: '<' + id + '@example.test>',
          subject,
          text: 'Nur synthetischer Nachrichteninhalt',
          sender: JSON.stringify({
            address: 'buyer@example.test',
            name: 'Testperson',
          }),
          recipients: JSON.stringify({
            to: [{ address: 'browser-' + accountIndex + '@example.test' }],
            cc: [],
            bcc: [],
          }),
          replyTo: '[]',
          attachments: '[]',
          references: '[]',
          sortAt: when,
          receivedAt: when,
          createdAt: when,
          updatedAt: when,
        })
        .execute();
      await q
        .insertInto('mailMessageFolders')
        .values({
          accountId,
          messageId: id,
          providerFolderId: 'INBOX',
        })
        .execute();
      return id;
    }

    async function call<T>(action: string, input: object = {}) {
      const response = await post(actor, { action, ...input });
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      return result.data as T;
    }

    return {
      app,
      addMail,
      accounts,
      call,
      actor,
      catalog: () => call<Catalog>('catalog'),
      list: (input?: object) => call<MailPage>('list', input),
      history: (profile: Profile) =>
        call<MailRow[]>('history', { profileId: profile.id }),
      withdrawTasksGrant: async () => {
        const auth = app.application.container.resolve(authorizationToken);
        const role = await auth.permissionSets.get(salesRole);
        if (!role) throw Error('Missing fixture role');
        const tasks = new Set([
          'crm-tasks',
          entityResourceName('tasks'),
          'crmTasks',
        ]);
        await auth.permissionSets.update(role.key, {
          ...role,
          grants: role.grants.filter(({ resource }) => !tasks.has(resource.id)),
        });
      },
      effects: async () => ({
        targets: await q
          .selectFrom('officeMessageTargets')
          .selectAll()
          .execute(),
        log: await q.selectFrom('officeAssignmentLog').selectAll().execute(),
      }),
      close: () => app.close(),
    };
  } catch (error) {
    await app.close();
    throw error;
  }
}
