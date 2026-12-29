import { MessageCircle, Monitor, Sparkles, Paperclip } from 'lucide-react';
import type { ChatText } from '../locales/office-chat.js';
import type { Chat, ChatMessage } from './transport.js';

function PlainText({ text }: { text: string }) {
  // Plain text only. Never invoke the desktop Markdown renderer, a preview
  // service or a browser navigation based on a line of conversation.
  const paragraphs = Array.from(
    text.trim().matchAll(/([\s\S]+?)(?:\r?\n(?:[ \t]*\r?\n)+|$)/gu),
  );
  return (
    <div
      dir='auto'
      className='grid min-w-0 gap-3 text-base leading-relaxed whitespace-pre-wrap [unicode-bidi:plaintext]'
    >
      {paragraphs.map((paragraph) => (
        <p key={paragraph.index} dir='auto' className='min-w-0'>
          {paragraph[1]}
        </p>
      ))}
    </div>
  );
}

export function Transcript({
  t,
  current,
  messages,
}: {
  t: ChatText;
  current: Chat;
  messages: ChatMessage[];
}) {
  const hasLinks = messages.some((row) =>
    /(?:https?:\/\/|www\.|\/(?:settings|systemSettings|me)\b)/iu.test(row.text),
  );
  const Icon = current.kind === 'general' ? Sparkles : MessageCircle;
  return (
    <div
      className='mx-auto flex min-h-full w-full max-w-[65ch] flex-col gap-6 py-2'
      role='log'
      aria-label={current.name}
      aria-live='off'
      aria-relevant='additions'
    >
      {!messages.length && (
        <div className='m-auto grid max-w-sm justify-items-center gap-3 py-3 text-center'>
          <span className='grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary'>
            <Icon className='size-6' aria-hidden />
          </span>
          <h3 className='text-2xl font-semibold tracking-tight text-balance'>
            {t('question')}
          </h3>
          <p className='text-sm text-balance text-muted-foreground'>
            {current.kind === 'general' ? t('welcome') : t('specialist')}
          </p>
        </div>
      )}
      {messages.map((row) => {
        const self = row.role === 'user';
        return (
          <article
            key={row.id}
            data-chat-message={row.id}
            data-self={self}
            className={
              self
                ? 'min-w-0 max-w-[90%] self-end rounded-2xl rounded-br-sm bg-muted px-4 py-3'
                : 'min-w-0'
            }
          >
            <div
              className={
                self
                  ? 'sr-only'
                  : 'mb-2 flex items-center gap-2 text-sm font-semibold text-primary'
              }
            >
              {!self && <Icon aria-hidden className='size-4 shrink-0' />}
              <bdi
                className='min-w-0 truncate'
                title={self ? undefined : current.name}
              >
                {self
                  ? t('you')
                  : current.name.length > 28
                    ? t(current.kind === 'general' ? 'home' : 'specialistLabel')
                    : current.name}
              </bdi>
            </div>
            <PlainText text={row.text} />
            {self && row.attachmentName && (
              <p className='mt-2 flex items-center gap-2 text-sm text-muted-foreground'>
                <Paperclip aria-hidden className='size-4 shrink-0' />
                <bdi>{row.attachmentName}</bdi>
              </p>
            )}
          </article>
        );
      })}
      {hasLinks && (
        <p className='flex items-start gap-2 border-t pt-3 text-sm text-muted-foreground'>
          <Monitor aria-hidden className='mt-0.5 size-4 shrink-0' />
          {t('links')}
        </p>
      )}
    </div>
  );
}
