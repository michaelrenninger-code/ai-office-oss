import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button } from '#components/ui/button';
import { FieldError } from '#components/ui/field';
import { Input } from '#components/ui/input';
import { Label } from '#components/ui/label';
import { entryText } from './locales/office-entry.js';
import OfficeChat from './office-chat/index.js';
import { createChatApi } from './office-chat/transport.js';
import { z } from 'zod';

const session = z
  .object({
    user: z.object({ id: z.string().min(1) }),
    session: z.object({ id: z.string().min(1) }),
  })
  .nullable();
export function ChatEntry({ api }: { api: string }) {
  const [state, setState] = useState<
    'wait' | 'login' | 'chat' | 'error' | 'logout'
  >('wait');
  const [identity, setIdentity] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const epoch = useRef(0);
  const transport = useMemo(() => createChatApi(api), [api]);
  const t = entryText(navigator.language);
  useEffect(() => {
    let disposed = false;
    async function check() {
      const ticket = ++epoch.current;
      try {
        const res = await fetch(api + '/auth/get-session', {
          cache: 'no-store',
          mode: 'same-origin',
          redirect: 'error',
        });
        if (!res.ok) throw Error('Session');
        const info = session.parse(await res.json());
        if (disposed || ticket !== epoch.current) return;
        setIdentity(
          info ? JSON.stringify([info.user.id, info.session.id]) : '',
        );
        setState(info ? 'chat' : 'login');
      } catch {
        if (!disposed && ticket === epoch.current) setState('error');
      }
    }
    const hide = () => {
      ++epoch.current;
      document.documentElement.style.visibility = 'hidden';
    };
    const show = async () => {
      await check();
      if (!document.hidden) document.documentElement.style.visibility = '';
    };
    const resume = () => {
      if (document.hidden) hide();
      else void show();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void show();
    };
    void check();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', resume);
      document.documentElement.style.visibility = '';
    };
  }, [api]);
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy) return;
    ++epoch.current;
    const fields = event && new FormData(event.currentTarget);
    const account = fields?.get('account');
    const name = typeof account === 'string' ? account.trim() : '';
    if (fields && (!name || !fields.get('password'))) {
      setFailed(true);
      return;
    }
    const key = name.includes('@') ? 'email' : 'username';
    setBusy(true);
    setFailed(false);
    if (!fields) setState('wait');
    try {
      const response = await fetch(
        api + '/auth/' + (fields ? 'sign-in/' + key : 'sign-out'),
        {
          method: 'POST',
          mode: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            fields ? { [key]: name, password: fields.get('password') } : {},
          ),
        },
      );
      if (!response.ok) throw Error('Authentication');
      location.reload();
    } catch {
      setBusy(false);
      if (fields) setFailed(true);
      else setState('logout');
    }
  }
  if (state === 'chat')
    return (
      <OfficeChat
        key={identity}
        api={transport}
        language={navigator.language}
        logout={() => void submit()}
      />
    );
  return (
    <main className='grid min-h-dvh place-content-center gap-5 bg-background p-6 text-foreground'>
      <h1 className='text-xl font-semibold'>AI OFFICE</h1>
      {state === 'login' && (
        <form
          className='grid w-[min(21rem,82vw)] gap-3'
          onSubmit={(e) => void submit(e)}
        >
          <Label htmlFor='account'>{t('account')}</Label>
          <Input
            autoComplete='username'
            aria-required='true'
            id='account'
            name='account'
          />
          <Label htmlFor='password'>{t('password')}</Label>
          <Input
            autoComplete='current-password'
            aria-required='true'
            type='password'
            id='password'
            name='password'
          />
          {failed && <FieldError>{t('denied')}</FieldError>}
          <Button disabled={busy} type='submit'>
            {t('login')}
          </Button>
        </form>
      )}
      {state === 'error' && (
        <>
          <p role='alert'>{t('offline')}</p>
          <Button onClick={() => location.reload()}>{t('retry')}</Button>
        </>
      )}
      {state === 'logout' && (
        <Button onClick={() => void submit()}>{t('logout')}</Button>
      )}
    </main>
  );
}
