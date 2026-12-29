import { ApiClientError } from '@nocobase/app-client';
import { crmDeDE } from '../../client/locales/crm/de-DE.js';

// Only the transport and translation adapters are replaced in this fixture.
// Use the application's own submission controller, parser and review UI.
export {
  ApiClientError,
  PendingSubmissionError,
  useSubmission,
} from '@nocobase/app-client';
export function useApiClient() {
  return {
    async request({
      json,
      headers,
      signal,
    }: {
      json: unknown;
      headers?: Record<string, string>;
      signal: AbortSignal;
    }) {
      const response = await fetch('/preview-test', {
        method: 'POST',
        body: JSON.stringify(json),
        headers,
        signal,
      });
      const payload = await response.json();
      if (!response.ok)
        throw new ApiClientError('Synthetic API rejection', {
          status: response.status,
          method: 'POST',
          url: response.url,
          reason: payload.error?.reason,
          domain: payload.error?.domain,
          payload,
        });
      return payload;
    },
  };
}
export function useCrmText() {
  return {
    text: (key: string, values: Record<string, unknown> = {}) =>
      String(
        key === 'errors.forbidden'
          ? crmDeDE.errors.forbidden
          : (crmDeDE[key as keyof typeof crmDeDE] ?? key),
      ).replace(/{{(\w+)}}/g, (_, field: string) =>
        String(values[field] ?? ''),
      ),
  };
}
export function fieldLabelKey(_entity: string, field: string) {
  return field;
}
