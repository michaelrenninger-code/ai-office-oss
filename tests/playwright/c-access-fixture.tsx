import '../../client/styles.css';
import { WorkspaceToolbarContext } from '../../client/layouts/components/workspace-toolbar.js';
import { createRoot } from 'react-dom/client';
import Assignment from '../../client/pages/assignment-preview/index.js';
import Profiles from '../../client/pages/profile-preview/index.js';

const params = new URLSearchParams(location.search);
const language = params.get('language') === 'en' ? 'en-US' : 'de-DE';
document.documentElement.lang = language;
document.documentElement.classList.toggle('dark', params.has('dark'));

export const useCrmText = () => ({ language });
export const useLocale = () => ({ locale: language });
export const useTranslation = () => ({ t: (key: string) => key });
export const createUuid = () => crypto.randomUUID();

const send = async (
  path: string,
  method: string,
  body: unknown,
  key?: string,
) => {
  const response = await fetch('/api/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(JSON.stringify(result)), {
      status: response.status,
    });
  return result;
};

export const useCrmApi = () => send;
const session = { user: 'synthetic', stamp: { scope: 'synthetic' } };
export const useCrmAccessRevision = () => session;
export const useLiveSessionUserId = () => session.user;
export function useSubmission() {
  return {
    run: <T, R>(
      input: T,
      work: (key: string, signal: AbortSignal, input: T) => Promise<R>,
    ) =>
      work(
        Date.now() + '.' + createUuid(),
        new AbortController().signal,
        input,
      ),
  };
}

const host = document.createElement('div');
if (params.has('layout')) {
  const header = document.createElement('header');
  header.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;padding-inline:20px;height:56px;width:calc(100% - 220px)';
  header.textContent =
    params.get('view') === 'profiles'
      ? 'Meine Arbeitsprofile'
      : 'Noch zuordnen';
  host.style.cssText =
    'display:flex;justify-content:flex-end;align-items:center;width:600px;height:100%';
  header.append(host);
  document.getElementById('root')!.before(header);
}
createRoot(document.getElementById('root')!).render(
  <WorkspaceToolbarContext.Provider value={params.has('layout') ? host : null}>
    {params.get('view') === 'profiles' ? <Profiles /> : <Assignment />}
  </WorkspaceToolbarContext.Provider>,
);
