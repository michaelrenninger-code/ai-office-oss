// The submission controller retains its own operation key and input digest.
// Save only opaque identifiers needed to reconstruct the same command after
// a reload. No draft text, selected fields, company values or answers.
export type CompanyRetry =
  | { step: 'start'; operationId: string }
  | { step: 'cancel'; operationId: string; expectedRevision: number }
  | {
      step: 'charge';
      operationId: string;
      expectedRevision: number;
      runId: string;
      reviewId: string;
      includeKnowledge?: true;
    };
const digest = /^[a-f0-9]{64}$/;
export function companyRecovery(scope: string) {
  const key = 'office:manual:' + scope;
  return {
    save(value: CompanyRetry) {
      try {
        sessionStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* In-memory recovery still works. */
      }
    },
    clear() {
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* A stale pointer cannot authorize recovery. */
      }
    },
    read(): CompanyRetry | undefined {
      try {
        const v = JSON.parse(
          sessionStorage.getItem(key) ?? 'null',
        ) as CompanyRetry | null;
        if (
          !v ||
          typeof v.operationId !== 'string' ||
          !/^[a-f0-9-]{36}$/i.test(v.operationId)
        )
          return;
        if (v.step === 'start') return v;
        if (!Number.isSafeInteger(v.expectedRevision) || v.expectedRevision < 1)
          return;
        if (v.step === 'cancel') return v;
        if (
          v.step === 'charge' &&
          digest.test(v.runId) &&
          digest.test(v.reviewId) &&
          (v.includeKnowledge === undefined || v.includeKnowledge === true)
        )
          return v;
      } catch {
        /* Block when a saved opaque identifier is unavailable. */
      }
    },
  };
}
