import { useRef, useState } from 'react';
import { MessageCircle, MessagesSquare, Search, X } from 'lucide-react';
import { Button } from '#components/ui/button';
import { Input } from '#components/ui/input';
import type { Chat } from './transport.js';
import type { ChatText } from '../locales/office-chat.js';

type Props = {
  t: ChatText;
  chats: Chat[];
  current?: Chat;
  labels: Map<string, string>;
  select: (chat: Chat) => void;
};
export function Choices({ t, chats, current, select, labels }: Props) {
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase();
  const matches = chats.filter((item) =>
    [item.name, labels.get(item.id)]
      .join(' ')
      .toLocaleLowerCase()
      .includes(term),
  );
  const groups = ['general', 'specialist'] as const;
  return (
    <>
      {chats.length > 6 && (
        <div className='mx-3 mt-3 mb-1 flex min-w-0 items-center gap-1 rounded-xl border bg-card px-2'>
          <Search
            className='size-4 shrink-0 text-muted-foreground'
            aria-hidden
          />
          <Input
            ref={search}
            value={query}
            aria-label={t('search')}
            placeholder={t('search')}
            className='h-11 min-w-0 flex-1 border-0 bg-transparent text-base shadow-none md:text-base'
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
            }}
          />
          {query && (
            <Button
              variant='ghost'
              className='size-11'
              size='icon'
              onClick={() => {
                setQuery('');
                search.current?.focus();
              }}
              aria-label={t('clear')}
            >
              <X aria-hidden />
            </Button>
          )}
        </div>
      )}
      <div className='min-h-0 flex-1 overflow-auto overscroll-contain p-3'>
        {!matches.length && query && (
          <p role='status' className='px-2 text-sm text-muted-foreground'>
            {t('noMatch')}
          </p>
        )}
        {groups.map((kind) => {
          const items = matches.filter((item) => item.kind === kind);
          if (!items.length) return null;
          const Icon = kind === 'general' ? MessagesSquare : MessageCircle;
          return (
            <div key={kind} className='mb-4 min-w-0'>
              {kind === 'specialist' && (
                <h2 className='mx-2 mb-2 text-xs font-semibold tracking-wide text-muted-foreground'>
                  {t('team')}
                </h2>
              )}
              {items.map((item) => {
                const active = item.id === current?.id;
                const label = [item.name, labels.get(item.id)]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <Button
                    key={item.id}
                    variant={active ? 'secondary' : 'ghost'}
                    className='h-auto min-h-14 w-full justify-start gap-3 text-left whitespace-normal'
                    title={label}
                    aria-label={label}
                    aria-pressed={active}
                    onClick={() => {
                      setQuery('');
                      select(item);
                    }}
                  >
                    <Icon aria-hidden className='shrink-0 text-primary' />
                    <span className='min-w-0'>
                      <span className='line-clamp-2 font-semibold [overflow-wrap:anywhere]'>
                        {item.name}
                      </span>
                      {labels.get(item.id) && (
                        <span className='block truncate text-sm text-muted-foreground'>
                          {labels.get(item.id)}
                        </span>
                      )}
                    </span>
                  </Button>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}
