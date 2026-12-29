import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { resolveAppBase } from '@nocobase/app-client';
import { MessageCircle } from 'lucide-react';
import { Link, type To } from 'react-router';
import { Button } from '#components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '#components/ui/popover';
import { officeChatText } from '../../locales/office-chat.js';
import { Composer, type Draft } from '../../office-chat/composer.js';
import { Transcript } from '../../office-chat/transcript.js';
import {
  ChatAccessChanged,
  createChatApi,
  sameChats,
  workspaceChat,
  type Chat,
  type ChatApi,
  type ChatMessage,
} from '../../office-chat/transport.js';
import { useTranscriptPosition } from '../../office-chat/viewport.js';

type Props = {
  projectId: string;
  revision: number;
  accessScope: string;
  language: string;
  setup?: To;
};

export function AcquisitionProjectChat({
  projectId,
  revision,
  accessScope,
  language,
  setup,
}: Props) {
  const t = officeChatText(language);
  const api = useMemo(() => {
    const raw = createChatApi(resolveAppBase() + 'api');
    return {
      ...raw,
      list: async (signal: AbortSignal) => {
        const room = workspaceChat(await raw.list(signal), projectId, revision);
        return room ? [room] : [];
      },
    };
  }, [projectId, revision]);
  const [open, setOpen] = useState(false);
  const key = ['office-chat-workspace', accessScope, projectId, revision];
  const choices = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.list(signal),
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always',
  });
  const room = choices.isSuccess ? choices.data[0] : undefined;
  if (!room)
    return choices.isError ? (
      <Button
        variant='outline'
        type='button'
        onClick={() => void choices.refetch()}
      >
        {t('retry')}
      </Button>
    ) : choices.isSuccess && setup ? (
      <Link to={setup} className='acq-link'>
        {t('setup')}
      </Link>
    ) : null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant='outline'
            type='button'
            className='max-w-[13rem] min-w-0 justify-start'
            aria-label={t('specialistLabel') + ' · ' + room.name}
            title={room.name}
          />
        }
      >
        <MessageCircle aria-hidden='true' />
        <span className='truncate'>{room.name}</span>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-[min(28rem,90vw)]'>
        <PopoverTitle>
          {room.name} · {room.profile}
        </PopoverTitle>
        {open && (
          <ProjectThread
            key={room.id}
            api={api}
            room={room}
            scope={accessScope}
            t={t}
            revoke={() => {
              setOpen(false);
              void choices.refetch();
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ProjectThread({
  api,
  room,
  scope,
  t,
  revoke,
}: {
  api: ChatApi;
  room: Chat;
  scope: string;
  t: ReturnType<typeof officeChatText>;
  revoke: () => void;
}) {
  const client = useQueryClient();
  const key = ['office-chat-workspace-thread', scope, room.id];
  const [draft, setDraft] = useState<Draft>({ text: '' });
  const [announcement, setAnnouncement] = useState<ChatMessage>();
  const history = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const messages = await api.history(room.id, signal);
      if (!sameChats([room], await api.list(signal)))
        throw new ChatAccessChanged();
      return messages;
    },
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: 'always',
  });
  const messages = history.isError ? undefined : history.data;
  const pane = useTranscriptPosition(room.id, messages, false);
  return (
    <>
      <div
        ref={pane}
        role='region'
        tabIndex={0}
        aria-label={t('history')}
        className='max-h-[min(25rem,45dvh)] min-h-32 overflow-auto overscroll-contain px-3 [overflow-wrap:anywhere]'
      >
        {messages ? (
          <Transcript current={room} messages={messages} t={t} />
        ) : history.isError ? (
          <p role='alert'>{t('unavailable')}</p>
        ) : (
          <p role='status'>{t('loading')}</p>
        )}
      </div>
      {history.isError && (
        <Button
          type='button'
          variant='outline'
          onClick={() => void history.refetch()}
        >
          {t('retry')}
        </Button>
      )}
      <div aria-live='polite' aria-atomic='true' className='sr-only'>
        {announcement && messages?.some(({ id }) => id === announcement.id) && (
          <span key={announcement.id}>{announcement.text}</span>
        )}
      </div>
      {messages && (
        <Composer
          t={t}
          api={api}
          id={room.id}
          chats={[room]}
          draft={draft}
          update={setDraft}
          revoke={revoke}
          commit={(rows) => {
            void client.cancelQueries({ queryKey: key, exact: true });
            setAnnouncement(rows.at(-1));
            client.setQueryData(key, rows);
          }}
        />
      )}
    </>
  );
}
