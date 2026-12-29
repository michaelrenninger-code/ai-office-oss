import { officeBrowser } from './office-browser.js';
import { resolveAppBase } from '@nocobase/app-client';
import { createRoot } from 'react-dom/client';
import { Button } from '#components/ui/button';
import { entryText } from './locales/office-entry.js';
import './styles.css';

// B01.11: resolve scope before importing the application, its router or plugins.
const container = document.getElementById('root');
if (!container) throw Error('Missing application root element.');
const root = createRoot(container);
const base = resolveAppBase();
const api = base + 'api';
const text = entryText(navigator.language);
async function surface() {
  const browser = await officeBrowser().catch(() => undefined);
  const url = api + '/officeSurface';
  let response = await fetch(url, {
    ...(browser
      ? { headers: { 'X-Office-Device-Id': browser.fingerprint } }
      : {}),
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
  });
  if (!response.ok) throw Error('Scope unavailable');
  const challenge = response.headers.get('X-Office-Challenge');
  if (browser && challenge) {
    response = await browser.prove(url, challenge);
    if (!response.ok) return 'chat';
  }
  const data: unknown = await response.json();
  if (
    typeof data !== 'object' ||
    !data ||
    !('data' in data) ||
    !data.data ||
    typeof data.data !== 'object' ||
    !('surface' in data.data)
  )
    throw Error('Invalid scope');
  const scope = data.data.surface;
  if (scope !== 'desktop' && scope !== 'chat') throw Error('Unknown scope');
  return scope;
}
async function start() {
  try {
    if (location.search === '?office-device') {
      const device = await officeBrowser(true);
      if (!device) throw Error('Device unavailable');
      root.render(
        <main className='grid min-h-dvh place-content-center p-6'>
          <section className='grid max-w-md gap-4 rounded-xl border bg-card p-6 text-card-foreground'>
            <h1 className='text-lg font-semibold'>{text('device')}</h1>
            <p>{text('verify')}</p>
            <code className='select-all break-all rounded-lg bg-muted p-3'>
              {device.fingerprint}
            </code>
            <Button
              onClick={() => {
                history.replaceState(null, '', base);
                location.reload();
              }}
            >
              {text('continue')}
            </Button>
          </section>
        </main>,
      );
      return;
    }
    const scope = await surface();
    if (scope === 'desktop') {
      let sequence = 0;
      const recheck = async () => {
        const request = ++sequence;
        try {
          if ((await surface()) !== 'desktop') throw Error('Scope changed');
          if (request === sequence && !document.hidden)
            document.documentElement.style.visibility = '';
        } catch {
          if (request === sequence) {
            document.documentElement.style.visibility = 'hidden';
            location.replace(base);
          }
        }
      };
      document.addEventListener('visibilitychange', () => {
        document.documentElement.style.visibility = 'hidden';
        if (!document.hidden) void recheck();
      });
      window.addEventListener('pagehide', () => {
        document.documentElement.style.visibility = 'hidden';
      });
      window.addEventListener('pageshow', (e) => {
        if (e.persisted) void recheck();
      });
      window.setInterval(() => {
        if (!document.hidden) void recheck();
      }, 30000);
      const { startDesktop } = await import('./office-desktop.js');
      await startDesktop(root);
    } else {
      const reset = () => history.replaceState(null, '', base);
      reset();
      window.addEventListener('popstate', reset);
      window.addEventListener('hashchange', reset);
      const { ChatEntry } = await import('./office-entry.js');
      root.render(<ChatEntry api={api} />);
    }
  } catch {
    root.render(
      <main className='grid min-h-dvh place-content-center gap-4 p-6'>
        <p role='alert'>{text('offline')}</p>
        <Button onClick={() => location.reload()}>{text('retry')}</Button>
      </main>,
    );
  }
}
void start();
