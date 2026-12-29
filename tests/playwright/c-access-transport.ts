const params = new URLSearchParams(location.search);
const language = params.get('language') === 'en' ? 'en-US' : 'de-DE';
export const useCrmText = () => ({ language });
export const useLocale = () => ({ locale: language });
export const useTranslation = () => ({ t: (key: string) => key });

const send = async (
  path: string,
  method: string,
  body: unknown,
  key?: string,
  signal?: AbortSignal,
) => {
  const response = await fetch('/api/' + path, {
    method,
    signal,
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
