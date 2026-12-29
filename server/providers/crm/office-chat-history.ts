import { createHash } from 'node:crypto';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { type Actor } from './authorization.js';
import { chatId, chatTargets, type ChatTarget } from './office-chat.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const filename = z
  .string()
  .min(5)
  .max(100)
  .refine(
    (name) =>
      name === name.trim() &&
      /\.txt$/iu.test(name) &&
      !/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Cs}\uFFFD]/u.test(name) &&
      !!name.slice(0, -4).trim(),
  );
export const textAttachment = z.strictObject({
  name: filename,
  confirmed: z.literal(true),
  text: z
    .string()
    .min(1)
    .max(8192)
    .refine(
      (text) =>
        !!text.trim() &&
        Buffer.byteLength(text, 'utf8') <= 8192 &&
        !/[\p{Cc}\p{Cs}\uFFFD]/u.test(text.replace(/[\t\n\r]/gu, '')),
    ),
});
const proof = z.strictObject({ name: filename, digest: chatId });
type Replay = { requestId: string; proof?: z.infer<typeof proof> };
export const chatHistoryRequest = z.strictObject({ id: chatId });
export const chatMessageRequest = chatHistoryRequest.extend({
  text: z.string().trim().min(1).max(4000),
  requestId: z.uuid(),
  attachment: textAttachment.optional(),
});
export const chatTurn = z.strictObject({
  room: chatId,
  attachment: proof.optional(),
  projectEvidence: chatId.optional(),
  requestId: z.uuid(),
  question: chatMessageRequest.shape.text,
  answer: z.string().trim().min(1).max(16000),
});
export const chatHistory = z.strictObject({
  messages: z.array(
    z.strictObject({
      id: z.string(),
      role: z.enum(['user', 'assistant']),
      text: z.string(),
      attachmentName: filename.optional(),
    }),
  ),
});
export const documentTurnKind = 'officeChatAttachment';
export const turnKind = 'officeChatTurn';
export function chatStream(owner: string, target: ChatTarget) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'officeChat.v1',
        owner,
        target.mandateId,
        target.profileId,
        target.choice.kind,
        target.choice.id,
      ]),
    )
    .digest('hex');
}
export async function allowedChat(
  db: Pick<DatabaseManager, 'query'>,
  actor: Actor,
  id: string,
) {
  const choices = (await chatTargets(db, actor)).filter(
    (t) => t.choice.id === id,
  );
  if (choices.length !== 1) throw new CrmError('forbidden', 403);
  return choices[0];
}

// A stored pair is never parsed as agent history or executable content.
// Reject an ambiguous sequence instead of mixing partial histories.
export function readChatRows(
  rows: Array<{ revision: unknown; entry: unknown; kind?: unknown }>,
  room: string,
  replay?: Replay,
  projectEvidence?: string,
) {
  const seen = new Set<string>();
  let expected = 1;
  return chatHistory.parse({
    messages: rows.flatMap((row) => {
      const data = chatTurn.safeParse(jsonValue(row.entry)).data;
      if (
        !data ||
        data.room !== room ||
        (row.kind !== undefined &&
          row.kind !== (data.attachment ? documentTurnKind : turnKind)) ||
        (data.requestId === replay?.requestId &&
          data.attachment?.digest !== replay.proof?.digest) ||
        Number(row.revision) !== expected++ ||
        seen.has(data.requestId)
      )
        throw new CrmError('conflict', 409);
      seen.add(data.requestId);
      if (data.projectEvidence && data.projectEvidence !== projectEvidence) {
        if (data.requestId === replay?.requestId)
          throw new CrmError('conflict', 409);
        return [];
      }
      return [
        {
          id: data.requestId + '-user',
          role: 'user',
          text: data.question,
          ...(data.attachment ? { attachmentName: data.attachment.name } : {}),
        },
        {
          id: data.requestId + '-assistant',
          role: 'assistant',
          text: data.answer,
        },
      ];
    }),
  });
}
export async function readChatHistory(
  q: QueryAdapter,
  owner: string,
  target: ChatTarget,
  checkDocuments: () => Promise<void>,
  replay?: Replay,
  projectEvidence?: string,
  revision?: number,
) {
  const stream = chatStream(owner, target);
  const entries = q
    .selectFrom('officeEditorLedger')
    .where('stream', '=', stream);
  const latest =
    revision ??
    Number(
      (
        await entries
          .select('revision')
          .orderBy('revision', 'desc')
          .executeTakeFirst()
      )?.revision ?? 0,
    );
  if (!latest) return { messages: [] };
  // Resolve the grant before opening any attachment-derived reply. Concurrent
  // additions cannot enter the already checked revision range.
  const snapshot = entries.where('revision', '<=', latest);
  const documents = await snapshot
    .select('revision')
    .where('kind', '=', documentTurnKind)
    .executeTakeFirst();
  if (documents) await checkDocuments();
  const rows = await snapshot
    .select(['revision', 'kind', 'entry'])
    .orderBy('revision')
    .execute();
  if (rows.length !== latest) throw new CrmError('conflict', 409);
  const history = readChatRows(
    rows.map(({ revision, entry, kind }) => ({ revision, entry, kind })),
    target.choice.id,
    replay,
    projectEvidence,
  );
  if (documents) await checkDocuments();
  return history;
}
