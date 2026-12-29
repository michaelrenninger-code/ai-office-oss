// A stand-in for the Agents plugin's model gateway in server tests: the CRM's
// background AI (server/providers/crm/ai-model.ts) asks its language model,
// through `agentsToken`, for the reply to each turn. `reply` gives a turn's answer:
// a value is answered as its JSON, `{ asText }` as that text, and a function
// is called with the turn's prompt (the latest question alone) and the
// call. The container also gets a logger whose warnings are kept.
import { randomUUID } from 'node:crypto';
import {
  agentsToken,
  type ModelGateway,
} from '@nocobase/app-plugin-agents/server/tokens';
import { createAgents } from '@nocobase/app-plugin-agents/testing';
import { loggingToken } from '@nocobase/app-server/logging';
import { createLogging } from '@nocobase/logging';
import type { ServiceContainer } from '@nocobase/service-provider';
import type { LanguageModel } from 'ai';

export interface ModelCall {
  // The model asked, as the gateway was given it.
  readonly model: unknown;
  // The whole prompt the model was given (earlier turns as a transcript).
  readonly prompt: string;
  readonly system?: string;
  readonly signal?: AbortSignal;
  // The reasoning setting the call asked for ('none': turned off).
  readonly reasoning?: string;
}

type TestLanguageModel = Extract<LanguageModel, { specificationVersion: 'v4' }>;

// A language model as the gateway hands one out (AI SDK's v4 model), whose
// every call is answered by `answer` with the call as the gateway's own
// `generate` would have been given it.
export function languageModelOf(
  model: unknown,
  answer: (call: ModelCall) => Promise<string>,
): TestLanguageModel {
  const modelId =
    model && typeof model === 'object'
      ? 'model' in model
        ? model.model
        : 'modelId' in model
          ? model.modelId
          : undefined
      : undefined;
  if (typeof modelId !== 'string' || !modelId.trim())
    throw new Error('The test language model needs an exact model ID.');
  return {
    specificationVersion: 'v4',
    provider: 'test',
    modelId,
    supportedUrls: {},
    doGenerate: async (options) => {
      const system = options.prompt.find((m) => m.role === 'system');
      const user = options.prompt.filter((m) => m.role === 'user').at(-1);
      const text = await answer({
        model,
        prompt:
          user?.content
            .flatMap((part) => (part.type === 'text' ? [part.text] : []))
            .join('') ?? '',
        ...(system ? { system: system.content } : {}),
        ...(options.abortSignal ? { signal: options.abortSignal } : {}),
        ...(options.reasoning ? { reasoning: options.reasoning } : {}),
      });
      return {
        content: [{ type: 'text', text }],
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
        warnings: [],
      };
    },
    doStream: () => Promise.reject(new Error('not streamed')),
  };
}

type Reply =
  unknown | ((prompt: string, call: ModelCall) => unknown | Promise<unknown>);

// The latest question of a prompt that carries earlier turns.
function latest(prompt: string): string {
  const at = prompt.lastIndexOf('\n\nUser:\n');
  return at === -1 ? prompt : prompt.slice(at + '\n\nUser:\n'.length);
}

function asText(answer: unknown): string {
  if (typeof answer === 'string') return answer;
  if (answer && typeof answer === 'object' && 'asText' in answer)
    return String(answer.asText);
  return JSON.stringify(answer);
}

// Keep the full plugin contracts and fail on unexpected storage access. Only
// the two gateway operations exercised by these fixtures get test responses.
export function testAgents(
  gateway: Pick<ModelGateway, 'catalog' | 'languageModel'>,
) {
  const unsupported = (): never => {
    throw new Error('Unexpected database access from the model test fixture.');
  };
  const agents = createAgents({
    modelServices: false,
    database: { transaction: unsupported, connection: unsupported },
    idGenerator: { generateString: randomUUID },
  });
  return {
    ...agents,
    models: {
      ...agents.models,
      gateway: { ...agents.models.gateway, ...gateway },
    },
  };
}

export function fakeModel(
  container: ServiceContainer,
  reply: Reply,
): { prompts: string[]; calls: ModelCall[]; warnings: unknown[] } {
  const prompts: string[] = [];
  const calls: ModelCall[] = [];
  const warnings: unknown[] = [];
  const ref = { modelService: 'test', model: 'test-model' };
  container.instance(
    agentsToken,
    testAgents({
      catalog: async (kind = 'chat') => ({
        services:
          kind === 'chat'
            ? [
                {
                  name: ref.modelService,
                  title: 'Test',
                  provider: 'test',
                  models: [
                    {
                      value: ref.model,
                      label: 'Test model',
                      kind: 'chat',
                      dimensions: null,
                    },
                  ],
                },
              ]
            : [],
        ...(kind === 'chat' ? { defaultModel: ref } : {}),
      }),
      async languageModel(model) {
        if (
          model?.modelService !== ref.modelService ||
          model.model !== ref.model
        )
          throw Object.assign(
            new Error('The selected test chat model is not offered.'),
            {
              name: 'ModelError',
              code: 'config',
            },
          );
        return languageModelOf(model, async (call) => {
          if (call.signal?.aborted) throw new Error('aborted');
          calls.push(call);
          const prompt = latest(call.prompt);
          prompts.push(prompt);
          const answer =
            typeof reply === 'function' ? await reply(prompt, call) : reply;
          return asText(answer);
        });
      },
    }),
  );
  container.instance(
    loggingToken,
    createLogging({
      console: { enabled: false },
      file: { enabled: false },
      hooks: {
        logMethod(args, _method, level) {
          if (level === 40) warnings.push(args[0]);
        },
      },
    }),
  );
  return { prompts, calls, warnings };
}
