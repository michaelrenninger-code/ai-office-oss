import { PickText, ReviewText, type LocalText } from './attachment.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Textarea } from '#components/ui/textarea';
import type { ChatText } from '../locales/office-chat.js';
import {
  ChatAccessChanged,
  ChatTemporarilyUnavailable,
  sameChats,
  type Chat,
  type ChatApi,
  type ChatMessage,
} from './transport.js';

// The application client barrel also loads personal settings and routing.
// Keep the isolated entry independent, including for non-HTTPS local tests.
function createUuid() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (byte, index) =>
      ([4, 6, 8, 10].includes(index) ? '-' : '') +
      byte.toString(16).padStart(2, '0'),
  ).join('');
}

export type Draft = {
  text: string;
  attachment?: LocalText;
  requestId?: string;
  state?: 'sending' | 'uncertain' | 'unavailable';
};
type Props = {
  t: ChatText;
  api: ChatApi;
  chats: Chat[];
  id: string;
  draft: Draft;
  update: (draft: Draft) => void;
  revoke: () => void;
  commit: (messages: ChatMessage[]) => void;
};

export function Composer({
  t,
  api,
  chats,
  id,
  draft,
  update,
  revoke,
  commit,
}: Props) {
  const sending = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(
    () => () => {
      sending.current?.abort();
    },
    [],
  );
  const [reading, setReading] = useState(false);
  const pending = draft.state === 'sending';
  const allowedFile = chats.some(
    (chat) => chat.id === id && chat.textAttachment === true,
  );
  const canSend =
    !reading &&
    (!draft.attachment || (allowedFile && draft.attachment.confirmed)) &&
    draft.text.trim().length > 0 &&
    draft.text.length <= 4000;
  async function send() {
    if (!canSend || pending || sending.current) return;
    const request = new AbortController();
    sending.current = request;
    const requestId = draft.requestId ?? createUuid();
    update({ ...draft, requestId, state: 'sending' });
    try {
      if (draft.attachment) {
        const fresh = await api.list(request.signal);
        if (request.signal.aborted) return;
        if (!sameChats(chats, fresh)) throw new ChatAccessChanged();
      }
      const result = await api.send(
        id,
        draft.text.trim(),
        requestId,
        request.signal,
        ...(draft.attachment
          ? [{ ...draft.attachment, confirmed: true as const }]
          : []),
      );
      if (request.signal.aborted) return;
      const allowed = await api.list(request.signal);
      if (request.signal.aborted) return;
      if (!sameChats(chats, allowed)) throw new ChatAccessChanged();
      update({ text: '' });
      commit(result);
      input.current?.focus({ preventScroll: true });
    } catch (error) {
      if (!request.signal.aborted && error instanceof ChatAccessChanged) {
        revoke();
        return;
      }
      if (!request.signal.aborted)
        update({
          ...draft,
          requestId,
          state:
            error instanceof ChatTemporarilyUnavailable
              ? 'unavailable'
              : 'uncertain',
        });
    } finally {
      if (sending.current === request) sending.current = null;
    }
  }
  function stop() {
    sending.current?.abort();
    sending.current = null;
    update({ ...draft, state: 'uncertain' });
    input.current?.focus({ preventScroll: true });
  }
  return (
    <footer className='mx-auto w-full max-w-2xl px-3 pb-3'>
      {(draft.state === 'uncertain' || draft.state === 'unavailable') && (
        <p className='px-1 pb-2 text-sm text-muted-foreground' role='alert'>
          {t(draft.state === 'unavailable' ? 'offline' : 'uncertain')}
        </p>
      )}
      {pending && (
        <p className='sr-only' role='status'>
          {t('sending')}
        </p>
      )}
      {allowedFile && draft.attachment && (
        <ReviewText
          t={t}
          attachment={draft.attachment}
          disabled={pending}
          change={(attachment) => {
            update({ text: draft.text, attachment });
            input.current?.focus({ preventScroll: true });
          }}
        />
      )}
      <form
        className='flex flex-wrap items-end gap-2 rounded-3xl border bg-card p-1.5 shadow-sm'
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {allowedFile && !draft.attachment && (
          <PickText
            t={t}
            api={api}
            chats={chats}
            revoke={revoke}
            setReading={setReading}
            disabled={pending || reading}
            onChoose={(attachment) =>
              update({ text: input.current?.value ?? draft.text, attachment })
            }
          />
        )}
        <Textarea
          ref={input}
          aria-label={t('write')}
          placeholder={t('write')}
          rows={1}
          className='min-h-11 flex-1 max-h-[28dvh] resize-none border-0 py-2.5 text-base shadow-none md:text-base'
          value={draft.text}
          readOnly={pending}
          autoComplete='off'
          aria-keyshortcuts='Control+Enter Meta+Enter'
          maxLength={4000}
          onChange={(event) =>
            update({ text: event.target.value, attachment: draft.attachment })
          }
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {pending ? (
          <Button
            key='stop'
            type='button'
            className='size-11 rounded-full'
            size='icon'
            variant='secondary'
            onClick={stop}
            aria-label={t('stop')}
          >
            <Square aria-hidden />
          </Button>
        ) : (
          <Button
            key='send'
            type='submit'
            className='size-11 rounded-full'
            size='icon'
            disabled={!canSend}
            aria-label={draft.requestId ? t('retry') : t('send')}
          >
            <ArrowUp aria-hidden className='size-5' />
          </Button>
        )}
      </form>
    </footer>
  );
}
