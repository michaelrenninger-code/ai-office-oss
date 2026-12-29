import { ApiClientError, useSubmission } from '@nocobase/app-client';
import { useCrmApi } from '../../components/crm/api.js';

type Values = Record<string, string>;
type Saved = { key: string; saved: true };

export function preferenceConflict(error: unknown) {
  return error instanceof ApiClientError && error.status === 409;
}

// One controller per owner and preference. A retry must reproduce the
// reviewed base as well as the new value to reuse the original receipt.
export function usePreferenceWrite(owner: string | undefined, key: string) {
  const api = useCrmApi();
  const submission = useSubmission({
    scope: JSON.stringify(['office-preference', owner, key]),
  });
  return async (
    expected: Values | null,
    value: Values,
    reviewedImpact?: string,
    expectedEntry?: Values,
  ) => {
    if (!owner || !key) throw Error('Missing personal preference context');
    const saved = await submission.run(
      {
        expectedUserId: owner,
        key,
        expected,
        value,
        ...(expectedEntry ? { expectedEntry } : {}),
        ...(reviewedImpact ? { reviewedImpact } : {}),
      },
      async (operation, signal, input) => {
        const response = await api<{ data: Saved }>(
          'officePreferences/write',
          'POST',
          input,
          operation,
          signal,
        );
        if (
          signal.aborted ||
          response.data?.key !== input.key ||
          response.data.saved !== true
        )
          throw Error('Unconfirmed preference write');
        return input.value;
      },
    );
    if (!saved) throw Error('A save is already pending');
    return saved;
  };
}
