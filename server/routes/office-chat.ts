import { chatProjectSnapshot } from '../providers/crm/office-chat-project.js';
import { bindGrants } from '../providers/crm/grant-snapshot.js';
import { chatDestination } from '../providers/crm/office-chat-destination.js';
import { agentsToken } from '@nocobase/app-plugin-agents/server/tokens';
import { isDemoMode } from '@nocobase/app-plugin-demo-mode/server';
import { CrmError } from '../providers/crm/schema.js';
import { sendChatMessage } from '../providers/crm/office-chat-message.js';
import {
  allowedChat,
  chatHistory,
  chatHistoryRequest,
  chatMessageRequest,
  readChatHistory,
} from '../providers/crm/office-chat-history.js';
import type { Application } from '@nocobase/app-server/application';
import {
  apiErrorResponses,
  apiValidator,
  invalidApiInputError,
  dataResponse,
  describeRoute,
} from '@nocobase/app-server/router';
import { describeAudit } from '@nocobase/audit';
import type { Hono } from 'hono';
import { crmToken } from '../providers/crm/index.js';
import { chatList, chatTargets } from '../providers/crm/office-chat.js';
import {
  type CrmEnv,
  crmGuard,
  agentReadOptOut,
  personalSession,
  verifyPersonalSession,
} from './context.js';
export function registerOfficeChatRoutes(
  app: Application,
  router: Hono<CrmEnv>,
): void {
  const service = app.container.resolve(crmToken);
  const db = service.database;
  router.get(
    '/officeChat',
    describeRoute({
      tags: ['Office Chat'],
      operationId: 'listPersonalOfficeChats',
      summary: 'List currently authorized text-only conversations',
      security: [{ cookieAuth: [] }],
      ...agentReadOptOut('Personal conversations are never exposed to agents.'),
      responses: { '200': dataResponse(chatList), ...apiErrorResponses },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const actor = c.get('actor');
      const grants = await bindGrants(db.query(), actor.id);
      const agents =
        app.container.has(agentsToken) && !isDemoMode(app.container)
          ? app.container.resolve(agentsToken)
          : undefined;
      const chats = [];
      const grant = new Map<string, boolean>();
      const targets = await chatTargets(db, actor);
      for (const target of targets) {
        if (!grant.has(target.profileId))
          grant.set(
            target.profileId,
            !!agents &&
              !!(await chatDestination(db, agents, actor.id, target, true)),
          );
        chats.push({
          ...target.choice,
          textAttachment:
            !target.projectId && grant.get(target.profileId) === true,
        });
      }
      await verifyPersonalSession(app, c);
      await grants(db.query());
      if (
        JSON.stringify(targets) !== JSON.stringify(await chatTargets(db, actor))
      )
        throw new CrmError('conflict', 409);
      return c.json({ data: chatList.parse({ chats }) });
    },
  );

  router.post(
    '/officeChat/history',
    describeRoute({
      tags: ['Office Chat'],
      operationId: 'readPersonalOfficeChat',
      summary: 'Read messages in the current personal conversation',
      security: [{ cookieAuth: [] }],
      responses: { '200': dataResponse(chatHistory), ...apiErrorResponses },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    async (c, next) => {
      const raw: unknown = await c.req.json().catch(() => undefined);
      if (!chatHistoryRequest.safeParse(raw).success)
        throw invalidApiInputError([]);
      await next();
    },
    apiValidator('json', chatHistoryRequest),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const actor = c.get('actor');
      const grants = await bindGrants(db.query(), actor.id);
      const { id } = c.req.valid('json');
      const target = await allowedChat(db, actor, id);
      const snapshot = await chatProjectSnapshot(
        db.query(),
        actor,
        target,
        service,
      );
      const data = await readChatHistory(
        db.query(),
        actor.id,
        target,
        async () => {
          if (
            !app.container.has(agentsToken) ||
            isDemoMode(app.container) ||
            !(await chatDestination(
              db,
              app.container.resolve(agentsToken),
              actor.id,
              target,
              true,
            ))
          )
            throw new CrmError('forbidden', 403);
        },
        undefined,
        snapshot?.proof,
      );
      const person = await verifyPersonalSession(app, c);
      const current = await allowedChat(db, person, id);
      if (
        (await chatProjectSnapshot(db.query(), person, current, service))
          ?.proof !== snapshot?.proof
      )
        throw new CrmError('conflict', 409);
      await grants(db.query());
      return c.json({ data });
    },
  );
  router.post(
    '/officeChat/message',
    describeRoute({
      tags: ['Office Chat'],
      operationId: 'sendPersonalOfficeChat',
      summary: 'Send text to the authorized conversation without tools',
      security: [{ cookieAuth: [] }],
      responses: { '200': dataResponse(chatHistory), ...apiErrorResponses },
    }),
    describeAudit(false),
    ...crmGuard(app),
    personalSession(app),
    async (c, next) => {
      const raw: unknown = await c.req.json().catch(() => undefined);
      if (!chatMessageRequest.safeParse(raw).success)
        throw invalidApiInputError([]);
      await next();
    },
    apiValidator('json', chatMessageRequest),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const current = async () => {
        if (isDemoMode(app.container)) throw new CrmError('forbidden', 403);
        return verifyPersonalSession(app, c);
      };
      const agents = app.container.has(agentsToken)
        ? app.container.resolve(agentsToken)
        : undefined;
      const data = await sendChatMessage(
        db,
        agents,
        current,
        c.req.valid('json'),
        c.req.raw.signal,
        c.get('auth')?.session?.id ?? '',
        service,
      );
      return c.json({ data });
    },
  );
}
