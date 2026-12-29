import { AsyncLocalStorage } from 'node:async_hooks';
import {
  authenticationToken,
  type AuthSession,
} from '@nocobase/app-plugin-authentication';
import type { Agents } from '@nocobase/app-plugin-agents/server/tokens';
import type { Application } from '@nocobase/app-server/application';
import { ApiError, declaredRouteActionOf } from '@nocobase/app-server/router';
import { routePath } from 'hono/route';
import { assistantSwitchedOn } from '../crm/agents.js';
import type { CrmService } from '../crm/service.js';
import {
  SETTINGS_ASSISTANT_PAGES,
  settingsAssistantPage,
  settingsAssistantSource,
  type SettingsAssistantPage,
} from './assistant-settings-pages.js';
import { isSettingsReadCommand } from './actions.js';
import { assistantActor, assistantIdentityOf } from './assistant.js';
import { agentConversation } from './gate.js';

const base = '/agents/conversations';
export const SETTINGS_CRM_TOOL = 'crm_settings_read';

// Only admission can set this when the caller and the registered source have
// been verified. In particular, HTTP variables do not select the tool set.
export const settingsAssistantConfiguration = new AsyncLocalStorage<{
  userId: string;
  refreshing?: true;
}>();
type AssistantConfig = { scope?: string[]; agentId?: string };

function requireNativeScope(
  crmScope: string,
  config: AssistantConfig | undefined,
  { agentId, creating }: { agentId?: string; creating?: boolean } = {},
): void {
  if (
    ((creating || config?.scope !== undefined) &&
      (config?.scope?.length !== 1 || config.scope[0] !== crmScope)) ||
    (agentId !== undefined && agentId !== 'online') ||
    (config?.agentId !== undefined && config.agentId !== 'online')
  )
    throw new ApiError({
      status: 'INVALID_ARGUMENT',
      reason: 'SETTINGS_CHAT_SCOPE_REQUIRED',
      domain: 'crm',
      message: 'Settings conversations require the native CRM assistant.',
    });
}

function conversationNotFound() {
  return new ApiError({
    status: 'NOT_FOUND',
    reason: 'SETTINGS_CHAT_NOT_FOUND',
    domain: 'crm',
    message: 'The conversation does not exist.',
  });
}

function unauthorized() {
  return new ApiError({
    status: 'UNAUTHENTICATED',
    reason: 'SETTINGS_CHAT_SESSION_REQUIRED',
    domain: 'crm',
    message:
      'A current browser session is required for a settings conversation.',
  });
}

export async function admitSettingsAssistant(
  service: CrmService,
  binding: SettingsAssistantPage,
  userId: string,
) {
  const principal = { type: 'user', id: userId };
  const authz = service.authz.for({
    principal,
    subjects: [
      { type: 'authenticated', id: '*' },
      ...(await service.authz.subjects.resolveFor(principal)),
    ],
  });
  const checks = await Promise.all(
    binding.checks.map(async (check) =>
      check === 'unrestricted'
        ? (await authz.snapshot()).unrestricted
        : authz.can(check),
    ),
  );
  if (checks.includes(false))
    throw new ApiError({
      status: 'PERMISSION_DENIED',
      reason: 'SETTINGS_CHAT_PAGE_FORBIDDEN',
      domain: 'crm',
      message: 'The current account cannot open this settings page.',
    });
  if (
    !(await assistantSwitchedOn(service)) ||
    (await service.settings()).assistantDock === false
  )
    throw new ApiError({
      status: 'FAILED_PRECONDITION',
      reason: 'SETTINGS_CHAT_DISABLED',
      domain: 'crm',
      message: 'The settings assistant is switched off.',
    });
}

export function registerSettingsAssistantAdmission(
  app: Application,
  agents: Agents,
  service: CrmService,
  crmScope: string,
): void {
  const authentication = app.container.resolve(authenticationToken);
  for (const { source } of SETTINGS_ASSISTANT_PAGES)
    agents.conversations.sources.register({
      key: source,
      title: { key: 'crm.agentConversationSource', ns: 'crm' },
    });

  async function browserSession(
    request: Request,
    credentials?: unknown,
  ): Promise<NonNullable<AuthSession>> {
    const cookie = request.headers.get('cookie');
    if (!cookie) throw unauthorized();
    const options = { disableCookieCache: true, disableRefresh: true };
    const session = await authentication.getSession(
      new Headers({ cookie }),
      options,
    );
    const effective = (credentials ??
      (await authentication.getSession(
        request.headers,
        options,
      ))) as AuthSession;
    if (
      !session ||
      !effective ||
      session.session.id !== effective.session.id ||
      session.user.id !== effective.user.id ||
      (await authentication.isScopedSession(effective, request))
    )
      throw unauthorized();
    return session;
  }

  // Both conversation requests and CRM tool calls reach this hook after
  // authenticating, before the route can execute a command.
  service.authz.use(async ({ http }, next) => {
    const credential = assistantIdentityOf(
      http.var.auth as AuthSession | undefined,
    );
    if (credential) {
      const row = await agentConversation(service, credential.conversationId);
      if (!row || String(row.userId) !== credential.userId)
        throw conversationNotFound();
      const binding = settingsAssistantSource(row.source);
      if (!binding) return next();

      await admitSettingsAssistant(service, binding, credential.userId);
      const action = declaredRouteActionOf(http);
      if (!isSettingsReadCommand(http.req.method, action))
        throw new ApiError({
          status: 'PERMISSION_DENIED',
          reason: 'SETTINGS_CHAT_READ_ONLY',
          domain: 'crm',
          message: 'The settings assistant only reads CRM data.',
        });
      return next();
    }

    const method = http.req.method;
    const path = routePath(http);
    if (method === 'POST' && path.endsWith(base)) {
      const input = await http.req
        .json<{
          source?: string;
          config?: AssistantConfig;
          agentId?: string;
        }>()
        .catch(() => undefined);
      const binding = settingsAssistantSource(input?.source);
      if (!input || !binding) return next();
      requireNativeScope(crmScope, input.config, {
        agentId: input.agentId,
        creating: true,
      });
      const session = await browserSession(http.req.raw, http.var.auth);
      await admitSettingsAssistant(service, binding, session.user.id);
      return settingsAssistantConfiguration.run(
        { userId: session.user.id },
        next,
      );
    }

    const action = path.slice(path.lastIndexOf('/') + 1);
    const changingConfig = method === 'PATCH' && action === 'config';
    const executing =
      method === 'POST' &&
      [
        'messages',
        'resend',
        'approval',
        'finalize',
        'queue',
        'switchAgent',
        'switchRunner',
      ].includes(action);
    if (
      (!changingConfig && !executing) ||
      !path.endsWith(`${base}/:conversationId/${action}`)
    )
      return next();
    const conversationId = http.req.param('conversationId');
    if (!conversationId) throw conversationNotFound();
    const row = await agentConversation(service, conversationId);
    const binding = settingsAssistantSource(row?.source);
    if (!binding || !row) return next();
    const session = await browserSession(http.req.raw, http.var.auth);
    if (String(row.userId) !== session.user.id) throw conversationNotFound();

    await admitSettingsAssistant(service, binding, session.user.id);
    if (changingConfig) {
      const input = await http.req
        .json<{ config?: AssistantConfig }>()
        .catch(() => undefined);
      requireNativeScope(crmScope, input?.config);
    } else if (action === 'messages' || action === 'resend') {
      // A conversation created before mail gained its own source can still
      // request mail page context. Check the current grant for that source too.
      const input = await http.req
        .json<{ context?: { route?: string } }>()
        .catch(() => undefined);
      const route = input?.context?.route;
      if (route === '/me/mail' && !binding.paths.includes(route)) {
        const mail = settingsAssistantPage(route);
        if (mail) await admitSettingsAssistant(service, mail, session.user.id);
      }
    }
    if (
      action === 'queue' ||
      action === 'switchAgent' ||
      action === 'switchRunner'
    )
      throw new ApiError({
        status: 'FAILED_PRECONDITION',
        reason: 'SETTINGS_CHAT_IMMEDIATE_ONLY',
        domain: 'crm',
        message:
          'Settings conversations use the native CRM assistant in the current session.',
      });
    const userId = session.user.id;
    if (action === 'messages' || action === 'resend' || action === 'approval') {
      // Old conversations saved the general CRM prompt and tools. Upgrade
      // their configuration before the native runtime can use that snapshot.
      const actor = assistantActor(service, userId);
      const current = await agents.onlineAgent.configuration(
        actor,
        conversationId,
      );
      if (current.tool.length !== 1 || current.tool[0] !== SETTINGS_CRM_TOOL)
        await settingsAssistantConfiguration.run(
          { userId, refreshing: true },
          () =>
            agents.onlineAgent.configure(actor, conversationId, {
              scope: [crmScope],
            }),
        );
    }
    await settingsAssistantConfiguration.run({ userId }, next);
  });
}
