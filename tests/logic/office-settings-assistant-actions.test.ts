// @vitest-environment node
import type { CallerIdentity } from '@nocobase/app-plugin-agents/server/tokens';
import { CONVERSATION_SUBJECT } from '@nocobase/app-plugin-agents/shared/conversations';
import { describe, expect, it } from 'vitest';
import {
  AI_WORK_ACTION,
  PLAN_ACTION,
  recordAction,
} from '../../server/providers/crm-agents/actions.js';
import { settingsAssistantPage } from '../../server/providers/crm-agents/assistant-settings-pages.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { setupSettingsAssistant } from '../playwright/assistant-dock-settings-backend.mjs';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';

describe('W6.3 settings assistant native CRM action boundary', () => {
  it('uses the saved context and current grants at the tool and runner gates', async () => {
    const fixture = await setupSettingsAssistant();
    try {
      const { first, agents } = fixture;
      const container = fixture.app.application.container;
      const service = container.resolve(crmToken);
      const model = await fixture.offerModel();
      const conversationPath = '/agents/conversations';
      const source = (path: string) => {
        const binding = settingsAssistantPage(path);
        if (!binding) throw new Error('Unbound settings path: ' + path);
        return binding.source;
      };
      const create = (sourceKey: string) =>
        mutate(first, conversationPath, {
          source: sourceKey,
          agentId: 'online',
          config: { scope: ['crm'] },
          selectedModel: {
            modelService: model.name,
            model: 'local-settings-model',
          },
        });
      async function created(response: Response): Promise<string> {
        const body = (await response.json()) as { data: { id: string } };
        expect({ status: response.status, body }).toMatchObject({
          status: 201,
          body: { data: { id: expect.any(String) } },
        });
        return body.data.id;
      }
      async function refused(
        response: Response,
        status: number,
        reason: string,
      ) {
        expect({
          status: response.status,
          body: await response.json(),
        }).toMatchObject({
          status,
          body: { error: { reason } },
        });
      }

      const general = await created(await create(source('/settings/general')));
      const ordinary = await created(await create('crm'));
      const personal = await created(await create(source('/me/preferences')));
      const mailSource = source('/me/mail');
      expect(mailSource).not.toBe(source('/me/preferences'));
      const mail = await created(await create(mailSource));

      const tool = agents.onlineAgent.configurator.toolDefinition('crm');
      if (!tool) throw new Error('Missing native CRM tool');
      const runTool = tool.execute;
      const principal = { type: 'user', id: first.user.id };
      const authorization = service.authz.for({ principal });
      const read = { line: 'crm leads list' };
      const propose = {
        line: 'crm plan create',
        body: {
          title: 'Synthetic lead proposal',
          steps: [
            {
              op: 'record.create',
              params: {
                entity: 'leads',
                values: { name: 'Synthetic lead for a proposed plan' },
              },
            },
          ],
        },
      };
      const direct = {
        line: 'crm leads request-follow-up missing-synthetic-lead',
      };
      async function execute(
        conversationId: string,
        commands: (typeof read | typeof propose)[],
      ) {
        const signal = AbortSignal.timeout(10_000);
        return runTool(
          { commands },
          {
            toolCallId: 'settings-action-test',
            messages: [],
            abortSignal: signal,
            context: {
              sessionId: conversationId,
              user: { id: first.user.id },
              authorization,
              credentials: undefined,
              business: { route: '/workspace' },
              signal,
              execution: {
                id: 'settings-action-test',
                getSandbox: () => Promise.reject(new Error('Sandbox not used')),
                readSkill: () => Promise.reject(new Error('Skills not used')),
              },
            },
          },
        );
      }

      const readonly = {
        ok: false,
        error: { code: 'SETTINGS_CHAT_READ_ONLY' },
      };
      expect(await execute(general, [read, propose, direct])).toMatchObject({
        results: [{ ok: true }, readonly, readonly],
      });
      const mismatchedScope = await mutate(
        first,
        conversationPath + '/' + general + '/config',
        { config: { scope: [] } },
        'PATCH',
      );
      await refused(mismatchedScope, 400, 'SETTINGS_CHAT_SCOPE_REQUIRED');

      const view = recordAction('leads', 'view');
      const runnerActions = (conversationId: string) =>
        agents.gate.allowed({
          kind: 'run',
          userId: first.user.id,
          displayName: 'Synthetic CRM runner',
          agent: {
            actions: [view, PLAN_ACTION, AI_WORK_ACTION],
          } as CallerIdentity['agent'],
          run: {
            run: {
              subjectKind: CONVERSATION_SUBJECT,
              subjectId: conversationId,
            },
          } as CallerIdentity['run'],
        });
      const settingsRunner = await runnerActions(general);
      const ordinaryRunner = await runnerActions(ordinary);
      for (const action of [view, PLAN_ACTION, AI_WORK_ACTION]) {
        expect(settingsRunner.has(action)).toBe(false);
        expect(ordinaryRunner.has(action)).toBe(true);
      }
      expect(await execute(ordinary, [read, propose])).toMatchObject({
        results: [{ ok: true }, { ok: true }],
      });

      await fixture.setSettingsAccess(first.user.id, false);
      expect(await execute(general, [read])).toMatchObject({
        results: [
          { ok: false, error: { code: 'SETTINGS_CHAT_PAGE_FORBIDDEN' } },
        ],
      });
      expect(await execute(ordinary, [read])).toMatchObject({
        results: [{ ok: true }],
      });
      expect(await execute(mail, [read])).toMatchObject({
        results: [{ ok: true }],
      });

      for (const path of ['/settings/crm', '/settings/approval-flow'])
        expect(source(path)).toBe(source('/settings/general'));
      const navigationGrant = {
        resource: { type: 'settings', id: 'crm' },
        actions: [{ action: 'manage' }],
      };
      const apiGrant = {
        resource: { type: 'crm', id: 'settings' },
        actions: [{ action: 'manage' }],
      };
      const generalSet = await service.authz.permissionSets.create({
        key: 'synthetic-assistant-general',
        title: 'Synthetic assistant general access',
        grants: [navigationGrant],
      });
      await service.authz.permissionSets.assign({
        permissionSet: generalSet.key,
        subject: principal,
      });
      await refused(
        await create(source('/settings/general')),
        403,
        'SETTINGS_CHAT_PAGE_FORBIDDEN',
      );
      await service.authz.permissionSets.update(generalSet.key, {
        ...generalSet,
        grants: [apiGrant],
      });
      await refused(
        await create(source('/settings/general')),
        403,
        'SETTINGS_CHAT_PAGE_FORBIDDEN',
      );
      await service.authz.permissionSets.update(generalSet.key, {
        ...generalSet,
        grants: [navigationGrant, apiGrant],
      });
      await created(await create(source('/settings/general')));
      expect(await execute(general, [read])).toMatchObject({
        results: [{ ok: true }],
      });

      const permissionSet = await service.authz.permissionSets.get(
        'crm-sales-representative',
      );
      if (!permissionSet) throw new Error('Missing synthetic sales role');
      await service.authz.permissionSets.update(permissionSet.key, {
        ...permissionSet,
        grants: permissionSet.grants.filter(
          ({ resource }) =>
            resource.type !== 'page' || resource.id !== 'mail.workspace',
        ),
      });
      await refused(
        await create(mailSource),
        403,
        'SETTINGS_CHAT_PAGE_FORBIDDEN',
      );
      const input = {
        message: {
          role: 'user',
          id: 'settings-mail-context-test',
          parts: [{ type: 'text', text: 'Synthetic mail settings question' }],
        },
        context: { route: '/me/mail', items: [] },
      };
      await refused(
        await mutate(first, conversationPath + '/' + mail + '/messages', input),
        403,
        'SETTINGS_CHAT_PAGE_FORBIDDEN',
      );
      await refused(
        await mutate(
          first,
          conversationPath + '/' + personal + '/messages',
          input,
        ),
        403,
        'SETTINGS_CHAT_PAGE_FORBIDDEN',
      );
      expect(await execute(mail, [read])).toMatchObject({
        results: [
          { ok: false, error: { code: 'SETTINGS_CHAT_PAGE_FORBIDDEN' } },
        ],
      });
      expect(await execute(personal, [read])).toMatchObject({
        results: [{ ok: true }],
      });
      expect(fixture.calls).toEqual([]);
    } finally {
      await fixture.close();
    }
  }, 45_000);
});
