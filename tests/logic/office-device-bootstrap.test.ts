// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

const entry = vi.hoisted(() => ({
  desktopImport: vi.fn(),
  startDesktop: vi.fn(),
  render: vi.fn(),
  ChatEntry: vi.fn(),
}));

vi.mock('@nocobase/app-client', () => ({ resolveAppBase: () => '/office/' }));
vi.mock('react-dom/client', () => ({
  createRoot: () => ({ render: entry.render }),
}));
vi.mock('#components/ui/button', () => ({ Button: 'button' }));
vi.mock('../../client/office-entry.js', () => ({ ChatEntry: entry.ChatEntry }));
vi.mock('../../client/office-desktop.js', () => {
  entry.desktopImport();
  return { startDesktop: entry.startDesktop };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

function environment() {
  const win = new EventTarget();
  const visibility = { visibility: '' };
  const doc = Object.assign(new EventTarget(), {
    getElementById: () => ({}),
    documentElement: { style: visibility },
    hidden: false,
  });
  const reset = vi.fn();
  const replace = vi.fn();
  const request = vi.fn();
  vi.stubGlobal('navigator', { language: 'de' });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', Object.assign(win, { setInterval: vi.fn() }));
  vi.stubGlobal('history', { replaceState: reset });
  vi.stubGlobal('location', { replace });
  vi.stubGlobal('fetch', request);
  return { win, visibility, reset, replace, request };
}

it('B01.11 resolves the server scope before loading a client and removes old chat deep links', async () => {
  const { request, reset, win } = environment();
  const scope = Promise.withResolvers<Response>();
  request.mockReturnValue(scope.promise);
  await import('../../client/index.js');
  expect(request).toHaveBeenCalledWith('/office/api/officeSurface', {
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
  });
  expect(entry.desktopImport).not.toHaveBeenCalled();
  expect(entry.render).not.toHaveBeenCalled();
  scope.resolve(Response.json({ data: { surface: 'chat' } }));
  await vi.waitFor(() => expect(entry.render).toHaveBeenCalledOnce());
  expect(entry.render.mock.calls[0][0]).toMatchObject({
    type: entry.ChatEntry,
    props: { api: '/office/api' },
  });
  for (const name of ['popstate', 'hashchange'])
    win.dispatchEvent(new Event(name));
  expect(reset.mock.calls).toEqual(Array(3).fill([null, '', '/office/']));
  expect(entry.desktopImport).not.toHaveBeenCalled();
});

it('B01.11 holds an unknown scope before any application code is loaded', async () => {
  const { request } = environment();
  request.mockResolvedValue(Response.json({ data: { surface: 'other' } }));
  await import('../../client/index.js');
  await vi.waitFor(() => expect(entry.render).toHaveBeenCalledOnce());
  expect(entry.render.mock.calls[0][0]).toMatchObject({ type: 'main' });
  expect(entry.desktopImport).not.toHaveBeenCalled();
});

it('B01.11 conceals a restored desktop until its workstation grant is rechecked', async () => {
  const { request, win, visibility, replace } = environment();
  request
    .mockResolvedValueOnce(Response.json({ data: { surface: 'desktop' } }))
    .mockResolvedValueOnce(Response.json({ data: { surface: 'chat' } }));
  await import('../../client/index.js');
  await vi.waitFor(() => expect(entry.startDesktop).toHaveBeenCalledOnce());
  win.dispatchEvent(new Event('pagehide'));
  expect(visibility.visibility).toBe('hidden');
  win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/office/'));
  expect(visibility.visibility).toBe('hidden');
  expect(request).toHaveBeenCalledTimes(2);
});
