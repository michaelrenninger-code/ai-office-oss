import { useLayoutEffect, useRef } from 'react';

// File reads cannot be cancelled. Capture this signal before reading and
// check it before sending any data. Confirmed writes use useSubmission.
export function useImportLifetime(scope: string) {
  const active = useRef<AbortSignal | undefined>(undefined);
  useLayoutEffect(() => {
    const controller = new AbortController();
    active.current = controller.signal;
    return () => controller.abort();
  }, [scope]);
  return active;
}
