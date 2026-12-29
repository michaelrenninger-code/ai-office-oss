import { z } from 'zod';

const identity = z.string().min(1);
const chat = z.strictObject({
  id: identity,
  kind: z.enum(['general', 'specialist']),
  name: identity,
  profile: z.string(),
  textAttachment: z.boolean().optional(),
  projectId: z.uuid().optional(),
  projectName: identity.optional(),
  workspaceRevision: z.int().positive().optional(),
});
const message = z.strictObject({
  id: identity,
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  attachmentName: identity.optional(),
});
const chats = z.strictObject({ chats: z.array(chat) });
const messages = z.strictObject({ messages: z.array(message) });

export type Chat = z.infer<typeof chat>;
export type ChatMessage = z.infer<typeof message>;
export type ChatApi = ReturnType<typeof createChatApi>;

export function sameChats(a: Chat[], b: Chat[]) {
  const byId = new Map(a.map((item) => [item.id, item]));
  return (
    byId.size === a.length &&
    b.length === a.length &&
    new Set(b.map((item) => item.id)).size === b.length &&
    b.every((item) => {
      const first = byId.get(item.id);
      return (
        first?.kind === item.kind &&
        first.profile === item.profile &&
        first.name === item.name &&
        first.projectId === item.projectId &&
        first.workspaceRevision === item.workspaceRevision &&
        first.textAttachment === item.textAttachment
      );
    })
  );
}
export function workspaceChat(
  chats: Chat[],
  projectId: string,
  revision: number,
) {
  const candidates = chats.filter(
    (chat) =>
      chat.kind === 'specialist' &&
      chat.projectId === projectId &&
      chat.workspaceRevision === revision,
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

export class ChatTemporarilyUnavailable extends Error {}
export class ChatAccessChanged extends Error {}

export function createChatApi(base: string) {
  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    signal: AbortSignal,
    body?: Record<string, unknown>,
  ) {
    const response = await fetch(base + '/officeChat' + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
      mode: 'same-origin',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if ([401, 403, 404, 409].includes(response.status))
      throw new ChatAccessChanged();
    if ([429, 502, 503, 504].includes(response.status))
      throw new ChatTemporarilyUnavailable();
    if (!response.ok) throw new Error('Chat unavailable');
    return schema.parse(
      z.object({ data: z.unknown() }).parse(await response.json()).data,
    );
  }
  return {
    list: async (signal: AbortSignal) =>
      (await request('', chats, signal)).chats,
    history: async (id: string, signal: AbortSignal) =>
      (await request('/history', messages, signal, { id })).messages,
    send: async (
      id: string,
      text: string,
      requestId: string,
      signal: AbortSignal,
      attachment?: { name: string; text: string; confirmed: true },
    ) =>
      (
        await request('/message', messages, signal, {
          id,
          text,
          requestId,
          attachment,
        })
      ).messages,
  };
}
