// Replace the session and HTTP boundary only. Use the actual submission controller.
export const useTranslation = () => ({ i18n: { language: 'de-DE' } });
export const useMetadata = () => ({
  data: { settingsAccess: true, userId: 'owner' },
});
export const useLiveSessionUserId = () => 'owner';
export const useCrmApi = () => api;
const api = async (
  path: string,
  method: string,
  body: unknown,
  key?: string,
  signal?: AbortSignal,
) => {
  const response = await fetch('/' + path, {
    method,
    signal,
    headers: key ? { 'Idempotency-Key': key } : {},
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error('Unknown outcome');
  return response.json();
};

export const useCrmQuery = (path: string, enabled: boolean) => ({
  data:
    enabled && path.endsWith('/filterCountryOptions')
      ? ['DE', 'AT', 'CH', 'JP', 'FR']
      : undefined,
});
