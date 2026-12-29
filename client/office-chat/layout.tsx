import { useChatViewport } from './viewport.js';
import { ArrowLeft, LogOut, MessagesSquare } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from '#components/ui/button';
import type { ChatText } from '../locales/office-chat.js';
import './layout.css';

type LayoutProps = {
  t: ChatText;
  chooser: ReactNode;
  title?: string;
  profile?: string;
  children: ReactNode;
  choosing: boolean;
  back: () => void;
  logout: () => void;
};

export function ChatLayout({
  t,
  chooser,
  title,
  profile,
  children,
  choosing,
  back,
  logout,
}: LayoutProps) {
  const shell = useChatViewport();
  const heading = useRef<HTMLHeadingElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    if (choosing) {
      returning.current = true;
      const selected =
        shell.current?.querySelector<HTMLButtonElement>(
          '[aria-pressed=true]',
        ) ?? shell.current?.querySelector<HTMLInputElement>('nav input');
      selected?.focus({ preventScroll: true });
      selected?.scrollIntoView?.({ block: 'nearest' });
    } else if (returning.current) {
      returning.current = false;
      heading.current?.focus({ preventScroll: true });
    }
  }, [choosing, shell]);

  return (
    <main
      ref={shell}
      data-office-desk=''
      className='office-talk bg-background text-foreground'
      data-choosing={choosing}
    >
      <nav
        className='office-talk-list min-h-0 min-w-0 border-border bg-muted/40'
        aria-label={t('chats')}
      >
        <div className='flex min-h-14 items-center gap-3 border-b px-4'>
          <MessagesSquare className='size-5 text-primary' aria-hidden />
          <h1 className='grow text-base font-semibold'>{t('chats')}</h1>
          <Button
            className='office-talk-compact size-11'
            size='icon'
            variant='ghost'
            aria-label={t('logout')}
            title={t('logout')}
            onClick={logout}
          >
            <LogOut aria-hidden />
          </Button>
        </div>
        <div className='flex min-h-0 min-w-0 flex-col'>{chooser}</div>
      </nav>
      <section
        className='office-talk-thread min-h-0 min-w-0'
        aria-label={title || t('home')}
        onKeyDown={(event) => {
          if (
            event.key !== 'Escape' ||
            event.defaultPrevented ||
            event.nativeEvent.isComposing
          )
            return;
          event.preventDefault();
          back();
        }}
      >
        <header className='flex min-h-14 min-w-0 items-center gap-2 border-b px-3'>
          <Button
            className='office-talk-compact size-11'
            size='icon'
            variant='ghost'
            aria-label={t('back')}
            disabled={!title}
            onClick={back}
          >
            <ArrowLeft aria-hidden />
          </Button>
          <div className='min-w-0 grow'>
            <h2
              ref={heading}
              tabIndex={-1}
              className='truncate text-base leading-tight font-semibold'
              title={title}
            >
              {title || t('home')}
            </h2>
            {profile && (
              <p
                className='mt-0.5 truncate text-xs text-muted-foreground'
                title={profile}
              >
                {profile}
              </p>
            )}
          </div>
          <Button
            className='size-11'
            size='icon'
            variant='ghost'
            aria-label={t('logout')}
            title={t('logout')}
            onClick={logout}
          >
            <LogOut aria-hidden />
          </Button>
        </header>
        {children}
      </section>
    </main>
  );
}
