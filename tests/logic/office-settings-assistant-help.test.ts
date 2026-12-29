// @vitest-environment node
import { expect, it } from 'vitest';
import { assistantActor } from '../../server/providers/crm-agents/assistant.js';
import { SETTINGS_CRM_TOOL } from '../../server/providers/crm-agents/assistant-settings-admission.js';
import { crmToken } from '../../server/providers/crm/index.js';
import { setupSettingsAssistant } from '../playwright/assistant-dock-settings-backend.mjs';
import { mutate } from '../playwright/office-editor-lifecycle-api.js';

it('W6.3 exposes the saved conversation’s commands and instructions to the native model', async () => {
  const fixture = await setupSettingsAssistant();
  try {
    const { agents, first } = fixture;
    const service = fixture.app.application.container.resolve(crmToken);
    const actor = assistantActor(service, first.user.id);
    const model = await fixture.offerModel();
    const selectedModel = {
      modelService: model.name,
      model: 'local-settings-model',
    };
    const source = 'crm-settings-general';
    const base = '/agents/conversations';
    const created = await mutate(first, base, {
      source,
      agentId: 'online',
      config: { scope: ['crm'] },
      selectedModel,
    });
    const newSettings = (await created.json()) as { data: { id: string } };
    expect({ status: created.status, body: newSettings }).toMatchObject({
      status: 201,
      body: { data: { id: expect.any(String) } },
    });

    const ordinary = await agents.onlineAgent.realtime(actor, {
      source: 'crm',
      scope: ['crm'],
      selectedModel,
    });
    // Model configuration persisted by a build predating settings-only tools.
    const legacy = await agents.onlineAgent.realtime(actor, {
      source,
      scope: ['crm'],
      selectedModel,
    });
    async function configuration(id: string) {
      return agents.onlineAgent.configuration(actor, id);
    }
    const savedSettings = await configuration(newSettings.data.id);
    expect(savedSettings).toMatchObject({
      scope: ['crm'],
      tool: [SETTINGS_CRM_TOOL],
      selectedModel,
    });
    expect(savedSettings.systemPrompt).not.toMatch(
      /plan create|crm_skill|request-follow-up|mail\.send/u,
    );
    const normalConfig = await configuration(ordinary.sessionId);
    expect(normalConfig.tool).toEqual(['crm', 'crm_skill']);
    expect(normalConfig.systemPrompt).toContain('crm plan create');
    expect((await configuration(legacy.sessionId)).tool).toEqual(
      normalConfig.tool,
    );

    async function help(name: string, sessionId: string, lines: string[]) {
      const tool = agents.onlineAgent.configurator.toolDefinition(name);
      if (!tool) throw new Error('Missing tool ' + name);
      const signal = AbortSignal.timeout(10_000);
      const answer = await tool.execute(
        { commands: lines.map((line) => ({ line })) },
        {
          toolCallId: 'settings-help',
          messages: [],
          abortSignal: signal,
          context: {
            ...actor,
            business: { route: '/workspace', source: 'crm' },
            sessionId,
            signal,
            execution: {
              id: 'settings-help',
              getSandbox: () => Promise.reject(new Error('Sandbox not used')),
              readSkill: () => Promise.reject(new Error('Skills not used')),
            },
          },
        },
      );
      return answer as {
        results: { ok: boolean; help?: string; error?: { code: string } }[];
      };
    }

    const settingsHelp = await help(SETTINGS_CRM_TOOL, newSettings.data.id, [
      'crm --help',
      'crm leads --help',
      'crm docs leads list',
      'crm docs plan create',
      'crm docs leads request-follow-up',
    ]);
    const [root, leads, readDocs, planDocs, workDocs] = settingsHelp.results;
    expect(root.help).toContain('leads');
    expect(leads.help).toContain('list');
    expect(readDocs).toMatchObject({
      ok: true,
      help: expect.stringContaining('leads list'),
    });
    expect([root.help, leads.help, readDocs.help].join('\n')).not.toMatch(
      /\bplan\b|request-follow-up|look-up|check-signals|leads create/iu,
    );
    expect([planDocs, workDocs]).toMatchObject([
      { ok: false, error: { code: 'COMMAND_UNKNOWN' } },
      { ok: false, error: { code: 'COMMAND_UNKNOWN' } },
    ]);
    expect(
      await help('crm', ordinary.sessionId, ['crm docs plan create']),
    ).toMatchObject({
      results: [{ ok: true, help: expect.stringContaining('plan create') }],
    });
    expect(
      await help('crm', legacy.sessionId, ['crm docs plan create']),
    ).toMatchObject({
      results: [{ ok: false, error: { code: 'COMMAND_UNKNOWN' } }],
    });

    const sent = await mutate(
      first,
      base + '/' + legacy.sessionId + '/messages',
      {
        message: {
          role: 'user',
          id: 'settings-help-message',
          parts: [{ type: 'text', text: 'Which settings are on this page?' }],
        },
      },
    );
    expect(sent.status).toBe(200);
    await sent.text();
    expect(fixture.calls).toHaveLength(1);
    const modelInput = JSON.stringify(fixture.calls[0]);
    expect(modelInput).toContain(
      'Help the person understand the settings page',
    );
    expect(modelInput).not.toMatch(
      /plan create|crm_skill|request-follow-up|mail\.send/u,
    );
    expect(await configuration(legacy.sessionId)).toMatchObject({
      tool: [SETTINGS_CRM_TOOL],
      selectedModel,
    });
    expect(await configuration(ordinary.sessionId)).toEqual(normalConfig);

    await fixture.setSettingsAccess(first.user.id, false);
    expect(
      await help(SETTINGS_CRM_TOOL, legacy.sessionId, ['crm --help']),
    ).toMatchObject({
      results: [{ ok: false, error: { code: 'SETTINGS_CHAT_PAGE_FORBIDDEN' } }],
    });
  } finally {
    await fixture.close();
  }
}, 30_000);
