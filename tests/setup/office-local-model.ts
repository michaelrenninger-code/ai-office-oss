import type { LanguageModel } from 'ai';
import { request } from 'node:http';
import { z } from 'zod';

const reply = z.object({
  model: z.literal('qwen3-8b-test'),
  choices: z
    .array(
      z.object({
        finish_reason: z.literal('stop'),
        message: z.object({ content: z.string().min(1) }),
      }),
    )
    .length(1),
  usage: z.object({
    prompt_tokens: z.int().positive(),
    completion_tokens: z.int().positive(),
  }),
});

// Test-only transport for a separately authorized offline model. Fixed loopback,
// no redirects or ambient credentials. Call only with the synthetic test app.
export function localDeveloperModel(): Extract<
  LanguageModel,
  { specificationVersion: 'v4' }
> {
  if (process.env.OFFICE_SYNTHETIC_QWEN !== '1')
    throw Error('Local model test disabled');
  return {
    specificationVersion: 'v4',
    provider: 'local',
    modelId: 'qwen3-8b-test',
    supportedUrls: {},
    doStream: async () => {
      throw Error('Streaming not enabled');
    },
    doGenerate: async (options) => {
      if (options.tools?.length) throw Error('Tools not enabled');
      const messages = options.prompt.map((m) => {
        if (m.role === 'system') return { role: m.role, content: m.content };
        if (m.role !== 'user') throw Error('Only one text request');
        return {
          role: m.role,
          content: m.content
            .map((p) => {
              if (p.type !== 'text') throw Error('Text only');
              return p.text;
            })
            .join(''),
        };
      });
      const body = JSON.stringify({
        model: 'qwen3-8b-test',
        messages,
        max_tokens: Math.min(options.maxOutputTokens ?? 1200, 1800),
        temperature: 0,
        seed: 27,
        response_format: { type: 'json_object' },
      });
      const response = await new Promise<string>((resolve, reject) => {
        const call = request(
          {
            hostname: '127.0.0.1',
            port: 39627,
            path: '/v1/chat/completions',
            method: 'POST',
            agent: false,
            signal: options.abortSignal,
            headers: { 'Content-Type': 'application/json' },
          },
          (res) => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              data += chunk;
              if (data.length > 100000)
                res.destroy(Error('Response too large'));
            });
            res.on('error', reject);
            res.on('end', () =>
              res.statusCode === 200
                ? resolve(data)
                : reject(Error('Local model status ' + res.statusCode)),
            );
          },
        );
        call.on('error', reject);
        call.end(body);
      });
      const { choices, usage } = reply.parse(JSON.parse(response));
      console.info('Offline synthetic model usage', usage);
      return {
        content: [{ type: 'text', text: choices[0].message.content }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: {
            total: usage.prompt_tokens,
            noCache: usage.prompt_tokens,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: {
            total: usage.completion_tokens,
            text: usage.completion_tokens,
            reasoning: 0,
          },
        },
        warnings: [],
      };
    },
  };
}
