import { Paperclip, X, FileText } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Input } from '#components/ui/input';
import { Button } from '#components/ui/button';
import type { ChatText } from '../locales/office-chat.js';
import {
  ChatAccessChanged,
  sameChats,
  type Chat,
  type ChatApi,
} from './transport.js';

export type LocalText = { name: string; text: string; confirmed: boolean };

const unsafe = /[\p{Cc}\p{Cf}\uFFFD]/u;
async function readLocalText(file: File) {
  if (
    !file.size ||
    file.size > 8192 ||
    file.name.length > 100 ||
    file.name.trim() !== file.name ||
    !/^[^<>:"/\\|?*]+\.txt$/iu.test(file.name) ||
    unsafe.test(file.name) ||
    (file.type !== '' && file.type !== 'text/plain')
  )
    throw Error('Invalid text');
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength !== file.size) throw Error('Invalid length');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!text.trim() || unsafe.test(text.replace(/[\t\n\r]/gu, '')))
    throw Error('Invalid text');
  return { name: file.name, text, confirmed: false };
}

type Props = {
  t: ChatText;
  api: ChatApi;
  chats: Chat[];
  disabled: boolean;
  revoke: () => void;
  setReading: (value: boolean) => void;
  onChoose: (value: LocalText) => void;
};
export function PickText({
  t,
  api,
  chats,
  disabled,
  revoke,
  setReading,
  onChoose,
}: Props) {
  const [failed, setFailed] = useState(false);

  const request = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  async function load(file: File) {
    if (request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    setReading(true);
    setFailed(false);
    try {
      const allowed = await api.list(controller.signal);
      if (controller.signal.aborted) return;
      if (!sameChats(chats, allowed)) throw new ChatAccessChanged();
      const text = await readLocalText(file);
      if (!controller.signal.aborted) onChoose(text);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ChatAccessChanged) revoke();
        else setFailed(true);
      }
    } finally {
      if (!controller.signal.aborted) setReading(false);
      request.current = null;
    }
  }
  return (
    <>
      <Input
        ref={field}
        type='file'
        className='hidden'
        tabIndex={-1}
        aria-label={t('pick')}
        accept='.txt,text/plain'
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void load(file);
        }}
      />
      <Button
        size='icon'
        className='size-11 rounded-full'
        variant='ghost'
        type='button'
        title={t('pick')}
        aria-label={t('pick')}
        disabled={disabled}
        onClick={() => field.current?.click()}
      >
        <Paperclip aria-hidden />
      </Button>
      {failed && (
        <p
          role='alert'
          className='order-last basis-full px-3 text-sm text-destructive'
        >
          {t('wrongFile')}
        </p>
      )}
    </>
  );
}

export function ReviewText({
  t,
  attachment,
  disabled,
  change,
}: {
  t: ChatText;
  attachment: LocalText;
  disabled: boolean;
  change: (value?: LocalText) => void;
}) {
  const text = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!attachment.confirmed) text.current?.focus({ preventScroll: true });
  }, [attachment.confirmed]);
  return (
    <section
      className='mb-2 max-h-[48cqh] overflow-auto rounded-xl border bg-card px-3 py-1 text-sm'
      aria-label={t('preview')}
    >
      <div className='flex items-center gap-2'>
        <FileText aria-hidden className='size-4 shrink-0 text-primary' />
        <p className='min-w-0 grow font-medium' title={attachment.name}>
          <bdi className='block truncate'>{attachment.name}</bdi>
        </p>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='size-11'
          aria-label={t('remove')}
          disabled={disabled}
          onClick={() => change()}
        >
          <X aria-hidden />
        </Button>
      </div>
      {!attachment.confirmed && (
        <>
          <div
            ref={text}
            role='region'
            tabIndex={0}
            aria-label={t('content')}
            className='mb-2 max-h-[13cqh] overflow-auto rounded-lg bg-muted px-3 py-2 whitespace-pre-wrap'
            dir='auto'
          >
            {attachment.text}
          </div>
          <p className='text-muted-foreground'>{t('notice')}</p>
          <Button
            type='button'
            variant='outline'
            className='my-2 h-auto min-h-11 w-full whitespace-normal'
            disabled={disabled}
            onClick={() => change({ ...attachment, confirmed: true })}
          >
            {t('confirmText')}
          </Button>
        </>
      )}
    </section>
  );
}
