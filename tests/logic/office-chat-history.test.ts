import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  chatHistoryRequest,
  chatMessageRequest,
  chatStream,
  readChatRows,
} from '../../server/providers/crm/office-chat-history.js';
import type { ChatTarget } from '../../server/providers/crm/office-chat.js';
const room = 'a'.repeat(64);
const requestId = randomUUID();
const turn = { room, requestId, question: 'Was fehlt?', answer: 'Das Datum.' };
const row = { revision: 1, entry: JSON.stringify(turn) };
const target: ChatTarget = {
  choice: { id: room, profile: 'Nord', kind: 'general', name: 'AI Office' },
  profileId: randomUUID(),
  mandateId: 'A',
  instruction: '',
};
it('separates personal history by mandate, owner, profile, kind and version', () => {
  const keys = [
    chatStream('1', target),
    chatStream('2', target),
    chatStream('1', { ...target, mandateId: 'B' }),
    chatStream('1', { ...target, profileId: randomUUID() }),
    chatStream('1', {
      ...target,
      choice: { ...target.choice, kind: 'specialist' },
    }),
    chatStream('1', {
      ...target,
      choice: { ...target.choice, id: 'b'.repeat(64) },
    }),
  ];
  expect(new Set(keys).size).toBe(keys.length);
  expect(readChatRows([], room)).toEqual({ messages: [] });
  expect(readChatRows([row], room)).toEqual({
    messages: [
      { id: requestId + '-user', role: 'user', text: 'Was fehlt?' },
      { id: requestId + '-assistant', role: 'assistant', text: 'Das Datum.' },
    ],
  });
});
it('refuses foreign, mixed, repeated and noncontiguous turns and delegated reads', () => {
  for (const patch of [
    { room: 'b'.repeat(64) },
    { execution: 'audit' },
    { role: 'system' },
    { question: '' },
  ])
    expect(() =>
      readChatRows([{ revision: 1, entry: { ...turn, ...patch } }], room),
    ).toThrow();
  expect(() => readChatRows([row, { ...row, revision: 2 }], room)).toThrow();
  expect(() => readChatRows([{ ...row, revision: 2 }], room)).toThrow();
  for (const patch of [
    { agent: 'developer' },
    { profileId: target.profileId },
    { commands: [] },
    { tools: ['open'] },
  ]) {
    expect(chatHistoryRequest.safeParse({ id: room, ...patch }).success).toBe(
      false,
    );
    expect(
      chatMessageRequest.safeParse({ id: room, text: 'x', requestId, ...patch })
        .success,
    ).toBe(false);
  }
});

it('hides turns containing withdrawn project evidence without exposing proof or breaking sequence', () => {
  const evidence = 'b'.repeat(64);
  const contextual = { ...row, entry: { ...turn, projectEvidence: evidence } };
  const neutral = {
    revision: 2,
    entry: { ...turn, requestId: randomUUID(), question: 'Weiter?' },
  };
  expect(
    readChatRows([contextual, neutral], room).messages.map(({ text }) => text),
  ).toEqual(['Weiter?', turn.answer]);
  expect(
    readChatRows([contextual, neutral], room, undefined, evidence).messages,
  ).toHaveLength(4);
  expect(() => readChatRows([contextual], room, { requestId })).toThrow();
});
