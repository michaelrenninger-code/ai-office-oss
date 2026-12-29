import { choiceLabels } from './choice-labels.js';
import { useTranscriptPosition } from './viewport.js';
import { useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { Transcript } from './transcript.js';
import { Choices } from './choices.js';
import { MessagesSquare, LoaderCircle } from 'lucide-react';
import { Button } from '#components/ui/button';
import { officeChatText } from '../locales/office-chat.js';
import { Composer, type Draft } from './composer.js';
import { ChatLayout } from './layout.js';
import {
  ChatAccessChanged,
  sameChats,
  type Chat,
  type ChatApi,
  type ChatMessage,
} from './transport.js';

export type { ChatApi } from './transport.js';

type Props = { language: string; api: ChatApi; logout: () => void };

export default function OfficeChat(props: Props) {
  const [generation, setGeneration] = useState(0);
  const [held, setHeld] = useState(false);
  const t = officeChatText(props.language);
  useLayoutEffect(() => {
    function hide() {
      setHeld(true);
      setGeneration((n) => n + 1);
    }
    function show() {
      setHeld(false);
    }
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);
  const revoke = useCallback(() => {
    setHeld(true);
    setGeneration((n) => n + 1);
  }, []);
  if (held)
    return (
      <main className='grid min-h-dvh place-content-center gap-3 p-4'>
        <p role='alert'>{t('unavailable')}</p>
        <Button onClick={() => setHeld(false)}>{t('retry')}</Button>
        <Button variant='ghost' onClick={props.logout}>
          {t('logout')}
        </Button>
      </main>
    );
  return <ChatSession key={generation} {...props} revoke={revoke} />;
}

function ChatSession({
  language,
  api,
  logout,
  revoke,
}: Props & { revoke: () => void }) {
  const t = officeChatText(language);
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const [reload, setReload] = useState(0);
  const [announcement, setAnnouncement] = useState<ChatMessage>();
  const [selection, setSelection] = useState(0);
  const [chats, setChats] = useState<Chat[]>();
  const [current, setCurrent] = useState<Chat>();
  const [choosing, setChoosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>();
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    void api
      .list(signal)
      .then((items) => {
        if (signal.aborted) return;
        if (!sameChats(items, items)) throw new ChatAccessChanged();
        setChats(items);
        setCurrent(items.find((c) => c.kind === 'general') ?? items[0]);
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof ChatAccessChanged) revoke();
        else setFailed(true);
      });
    return () => request.abort();
  }, [api, reload, revoke]);
  useLayoutEffect(() => {
    if (!current || !chats) return;
    const request = new AbortController();
    const { signal } = request;
    void api
      .history(current.id, signal)
      .then(async (rows) => {
        if (signal.aborted) return;
        const fresh = await api.list(signal);
        if (signal.aborted) return;
        if (!sameChats(chats, fresh)) throw new ChatAccessChanged();
        const names = new Map(
          chats.map(({ id, projectName }) => [id, projectName]),
        );
        if (fresh.some(({ id, projectName }) => names.get(id) !== projectName))
          setChats(fresh);
        setMessages(rows);
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        if (error instanceof ChatAccessChanged) revoke();
        else setFailed(true);
      });
    return () => request.abort();
  }, [api, current, revoke, chats, selection]);
  const pane = useTranscriptPosition(current?.id, messages, choosing);
  function select(item: Chat) {
    if (item.id !== current?.id || choosing || failed) {
      if (current)
        setDrafts((prior) => {
          const draft = prior.get(current.id);
          return draft?.state === 'sending'
            ? new Map(prior).set(current.id, {
                ...draft,
                state: 'uncertain',
              })
            : prior;
        });
      setAnnouncement(undefined);
      setMessages(undefined);
      setFailed(false);
      setCurrent(item);
      setSelection((n) => n + 1);
    }
    setChoosing(false);
  }
  const labels = choiceLabels(chats ?? [], t);
  const chooser = chats?.length ? (
    <Choices
      labels={labels}
      t={t}
      current={current}
      chats={chats}
      select={select}
    />
  ) : null;
  return (
    <ChatLayout
      t={t}
      chooser={chooser}
      title={current?.name}
      profile={current && labels.get(current.id)}
      choosing={choosing}
      back={() => {
        if (current && !choosing) setChoosing(true);
      }}
      logout={() => {
        revoke();
        logout();
      }}
    >
      <div
        ref={pane}
        tabIndex={0}
        role='region'
        aria-label={t('history')}
        className='office-talk-scroll min-h-0 overflow-auto overscroll-contain p-4'
      >
        {failed || chats?.length === 0 ? (
          <div className='grid min-h-full content-center justify-items-center gap-3 text-center'>
            <MessagesSquare
              aria-hidden
              className='size-7 text-muted-foreground'
            />
            <p role='alert'>
              {t(chats?.length === 0 ? 'empty' : 'unavailable')}
            </p>
            <Button
              className='min-h-11'
              variant='outline'
              onClick={() => {
                setFailed(false);
                setAnnouncement(undefined);
                setMessages(undefined);
                setCurrent(undefined);
                setChats(undefined);
                setReload((n) => n + 1);
              }}
            >
              {t('retry')}
            </Button>
          </div>
        ) : !messages || !current ? (
          <p
            role='status'
            className='flex min-h-full items-center justify-center gap-2 text-sm text-muted-foreground'
          >
            <LoaderCircle
              aria-hidden
              className='size-4 motion-safe:animate-spin'
            />
            {t('loading')}
          </p>
        ) : (
          <Transcript current={current} t={t} messages={messages} />
        )}
      </div>
      <div aria-live='polite' aria-atomic='true' className='sr-only'>
        {announcement && <span key={announcement.id}>{announcement.text}</span>}
      </div>
      {current && messages && chats && !failed && (
        <Composer
          t={t}
          key={current.id}
          chats={chats}
          api={api}
          id={current.id}
          draft={drafts.get(current.id) ?? { text: '' }}
          update={(draft) =>
            setDrafts((prior) => new Map(prior).set(current.id, draft))
          }
          revoke={revoke}
          commit={(rows) => {
            const last = rows.at(-1);
            if (
              last?.role === 'assistant' &&
              !messages.some((item) => item.id === last.id)
            )
              setAnnouncement(last);
            setMessages(rows);
          }}
        />
      )}
    </ChatLayout>
  );
}
