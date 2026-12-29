import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { MockLanguageModelV4 } from 'ai/test';
import { createTestApp } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { userManagementServiceToken } from '@nocobase/app-plugin-users/server';
import { mailServiceToken } from '@nocobase/app-plugin-mail/server';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { createStandaloneServer } from '../helpers/office-desktop-server.js';
import { crmActor } from '../../server/providers/crm/authorization.js';
import { crmToken } from '../../server/providers/crm/index.js';
import {
  DEMO_MAIL_NAME,
  DEMO_MAIL_SECRET,
  DEMO_MAIL_TYPE,
} from '../../server/providers/crm/demo-mail.js';
import { assistantActor } from '../../server/providers/crm-agents/assistant.js';
import type { PlanView } from '../../server/providers/crm/plans/engine.js';

export const customer = 'Synthetic reply recipient';
export const task = 'Prepare the requested quote';
export const recipient = 'buyer@reply.example';
export const subject = 'Requested quote';
export const replyBody =
  'Thank you for your request. I will prepare the quote.';
export const instruction =
  'For the synthetic customer reply, propose exactly one task and save one personal draft. Do not send it.';
const credentials = {
  username: 'operator',
  email: 'operator@reply.example',
  password: 'Local-fixture-2027!',
};
const seller = 'crm-sales-representative';
const mandateId = 'e'.repeat(64);
const mandateRole = 'office-acq-read-' + mandateId;

export async function setupReplyHandoff(entry: 'direct' | 'assistant') {
  const app = await createTestApp({
    createServer: createStandaloneServer,
    env: { NOCOBASE_TEST_DB_DIALECT: 'sqlite' },
    server: {
      env: { APP_SAMPLE_DATA: 'false', OFFICE_ACQUISITION_IMPORT: '0' },
    },
    config: {
      app: { publicOrigin: 'http://localhost' },
      auth: {
        secret: 'isolated-local-auth-for-e1-at-least-32-characters',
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
  let unregisterModel: (() => void) | undefined;
  async function close() {
    try {
      await app.close();
    } finally {
      unregisterModel?.();
    }
  }
  try {
    const { container } = app.application;
    await container.resolve(userManagementServiceToken).create({
      ...credentials,
      name: 'Synthetic operator',
      roleScopes: { app: ['member', seller] },
    });
    const session = await signIn(app, credentials);
    const headers = {
      origin: 'http://localhost',
      'content-type': 'application/json',
    };
    const admin = await signIn(app, DEFAULT_ADMIN_CREDENTIALS);
    const query = app.database.query();
    await query
      .insertInto('officeAcqMandates')
      .values({
        id: mandateId,
        slug: 'synthetic-e1',
        label: 'Synthetic E1 mandate',
        ownerId: admin.user.id,
        programIndustries: '[]',
      })
      .execute();
    async function grantMandateRead() {
      const changed = await admin.fetch('/users/' + session.user.id, {
        method: 'PATCH',
        headers: {
          ...headers,
          'Idempotency-Key': Date.now() + '.' + randomUUID(),
        },
        body: JSON.stringify({
          roleScopes: {
            app: ['member', seller, mandateRole],
          },
        }),
      });
      expect(changed.status, await changed.clone().text()).toBe(200);
      const visible = await session.fetch(
        '/workspace/acquisition?mandate=synthetic-e1',
      );
      expect(visible.status, await visible.clone().text()).toBe(200);
    }

    const crm = container.resolve(crmToken);
    const operator = crmActor(crm.authz, session.user);
    const company = await crm.save(operator, 'companies', { name: customer });
    const buyer = await crm.save(operator, 'contacts', {
      name: customer,
      companyId: company.id,
      email: recipient,
      employed: true,
    });
    await query
      .insertInto('officeAcqMembers')
      .values({
        id: randomUUID(),
        mandateId,
        companyId: String(company.id),
        externalId: String(company.id),
        industry: 'synthetic',
      })
      .execute();
    await query
      .insertInto('officeAcqPeople')
      .values({
        id: randomUUID(),
        mandateId,
        companyId: String(company.id),
        externalId: String(buyer.id),
        contactId: String(buyer.id),
      })
      .execute();
    const mail = container.resolve(mailServiceToken);
    const context = { actorId: session.user.id };
    // This is the application's built-in synthetic provider. Draft storage
    // and mailbox and identity checks still belong to the native Mail service.
    const account = await mail.connectAccount(context, {
      provider: { type: DEMO_MAIL_TYPE, name: DEMO_MAIL_NAME },
      address: credentials.email,
      password: DEMO_MAIL_SECRET,
      initialSyncReceivedAfter: '2027-01-01T00:00:00.000Z',
      syncFolderIds: [],
    });
    const identity = (await mail.listIdentities(context, account.id)).find(
      (candidate) => candidate.accountId === account.id && candidate.isPrimary,
    );
    if (!identity)
      throw Error('Synthetic native mailbox has no primary identity');
    const payload = {
      title: 'Customer reply handoff',
      steps: [
        {
          op: 'record.create',
          params: {
            entity: 'tasks',
            values: {
              name: task,
              companyId: company.id,
              dueAt: '2027-01-08T10:00:00.000Z',
            },
            followUp: false,
          },
        },
        {
          op: 'mail.draft',
          params: {
            entity: 'contacts',
            recordId: buyer.id,
            accountId: account.id,
            identityId: identity.id,
            to: [recipient],
            subject,
            text: replyBody,
          },
        },
      ],
    };
    const agents = container.resolve(agentsToken);
    const tool = agents.onlineAgent.configurator.toolDefinition(
      'crm',
      container,
    );
    if (!tool) throw Error('Native assistant CRM tool is missing');
    const actor = assistantActor(crm, session.user.id);
    let conversationId: string | undefined;
    if (entry === 'assistant') {
      const modelName = 'local-e1-model';
      unregisterModel = agents.models.providers.register({
        type: 'reply-fixture',
        title: 'E1 fixture',
        kinds: ['chat'],
        create: () => ({ language: () => new MockLanguageModelV4() }),
      });
      const service = await agents.models.services.create({
        title: 'E1 fixture',
        provider: 'reply-fixture',
        baseUrl: 'http://localhost:1',
        models: [{ value: modelName, kind: 'chat' }],
      });
      const created = await session.fetch('/agents/conversations', {
        method: 'POST',
        headers: {
          ...headers,
          'Idempotency-Key': Date.now() + '.' + randomUUID(),
        },
        body: JSON.stringify({
          source: 'crm',
          agentId: 'online',
          config: { scope: ['crm'] },
          selectedModel: { modelService: service.name, model: modelName },
        }),
      });
      expect(created.status, await created.clone().text()).toBe(201);
      conversationId = ((await created.json()).data as { id: string }).id;
    }
    // Stand in only for the model's decision to invoke a tool. The CLI
    // manifest, credential, policy, rehearsal and execution stay native.
    const assistant = (line: string, body?: unknown) => {
      if (!conversationId)
        throw Error('The assistant fixture needs a native conversation');
      return tool.execute(
        { commands: [{ line, ...(body ? { body } : {}) }] },
        {
          toolCallId: 'offline-tool-call',
          messages: [],
          context: {
            ...actor,
            sessionId: conversationId,
            signal: new AbortController().signal,
            execution: {
              id: 'offline-execution',
              async getSandbox() {
                throw Error('No sandbox in the isolated reply fixture');
              },
              async readSkill() {
                throw Error('No skill reads in the isolated reply fixture');
              },
            },
          },
        },
      );
    };
    const proposeDirect = () =>
      session.fetch('/plans', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
    const verify = async (id?: string) => {
      const tasks = await app.database
        .query()
        .selectFrom('crmTasks')
        .select(['id', 'companyId', 'name'])
        .where('name', '=', task)
        .execute();
      // Use the standard virtual folders accepted by the Mail message list.
      const folders = (folderId: string) =>
        mail.listMessages(context, {
          accountIds: [account.id],
          folderIds: [folderId],
          limit: 20,
        });
      const [{ items: drafts }, { items: sent }, submissions] =
        await Promise.all([
          folders('__nocobase_default_drafts__'),
          folders('__nocobase_default_sent__'),
          mail.listSubmissions(context),
        ]);
      expect(sent).toEqual([]);
      expect(submissions).toEqual([]);
      if (!id) {
        expect(tasks).toEqual([]);
        expect(drafts).toEqual([]);
        return;
      }
      const response = await session.fetch('/plans/' + id);
      expect(response.status).toBe(200);
      const saved = (await response.json()).data as PlanView;
      const [, draftStep] = saved.steps;
      expect(saved).toMatchObject({
        status: 'executed',
        deciderUserId: session.user.id,
        steps: [{ status: 'done' }, { status: 'done', op: 'mail.draft' }],
      });
      expect(tasks).toEqual([
        { id: expect.any(String), companyId: company.id, name: task },
      ]);
      expect(drafts).toEqual([
        expect.objectContaining({
          id: draftStep.result?.draftId,
          draft: true,
          subject,
        }),
      ]);
      const draft = await mail.getMessage(
        context,
        account.id,
        String(draftStep.result?.draftId),
      );
      expect(draft).toMatchObject({
        accountId: account.id,
        draft: true,
        to: [{ address: recipient }],
        subject,
        text: replyBody,
      });
      return { plan: saved, task: tasks[0], draft };
    };
    return {
      close,
      session,
      conversationId,
      buyer,
      company,
      grantMandateRead,
      proposeDirect,
      account,
      identity,
      payload,
      assistant,
      verify,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
