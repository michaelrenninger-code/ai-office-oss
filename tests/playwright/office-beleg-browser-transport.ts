import { createContext } from 'react';

// The isolated fixture has no CRM shell to provide a read-access scope.
export const CrmReadAccess = createContext(undefined);

export const useCrmText = () => ({
  language: 'de-DE',
  text: (key: string) => key,
});
// Only the HTTP transport and locale are supplied by the fixture.
export const useCrmApi =
  () =>
  async <T>(
    path: string,
    method = 'GET',
    body?: unknown,
    _operation?: string,
    signal?: AbortSignal,
  ): Promise<T> => {
    const response = await fetch('/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw Error('Fixture HTTP ' + response.status);
    return response.json() as Promise<T>;
  };
// Purchasing and forwarding have no role in this acceptance.
export const useCrmQuery = () => ({ data: undefined });
