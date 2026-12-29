import { useSubmission } from '@nocobase/app-client';
import { useId, useLayoutEffect, useRef } from 'react';
import { toText, useCrmApi, useLiveSessionUserId, type Entity } from './api.js';

// Only the upload endpoint can compare the actual bytes and recover a receipt.
// Keep file objects out of the submission snapshot and browser storage.
export function useAttachmentUpload(
  entity: Entity,
  target: string,
  recordId?: string,
) {
  const owner = useLiveSessionUserId();
  const instance = useId();
  const api = useCrmApi();
  const path =
    'attachments/upload?entity=' +
    toText(entity) +
    (recordId ? '&recordId=' + encodeURIComponent(recordId) : '');
  const scope = JSON.stringify([
    'crm-attachment',
    owner,
    path,
    target,
    instance,
  ]);
  const submission = useSubmission({ scope });
  const active = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    active.current = lifetime;
    return () => lifetime.abort();
  }, [scope]);
  return async (
    files: File[],
    apply: (ids: string[]) => void | Promise<void>,
  ) => {
    const lifetime = active.current;
    if (!owner || !lifetime || lifetime.signal.aborted)
      throw Error('Missing upload owner');
    const manifest = files.map((f) => [f.name, f.type, f.size]);
    await submission.run(
      { owner, path, manifest },
      async (operation, signal) => {
        const body = new FormData();
        body.append('expectedUserId', owner);
        files.forEach((f) => body.append('file', f));
        const { data } = await api<{ data: { id: string }[] }>(
          path,
          'POST',
          body,
          operation,
          AbortSignal.any([signal, lifetime.signal]),
        );
        if (signal.aborted || lifetime.signal.aborted)
          throw Error('Upload context changed');
        const ids = data.map((item) => item.id);
        if (
          ids.length !== files.length ||
          ids.some((id) => typeof id !== 'string' || !id.trim()) ||
          new Set(ids).size !== ids.length
        )
          throw Error('Incomplete file receipt');
        try {
          await apply(ids);
        } catch (cause) {
          // A rejected record update does not undo the already accepted files.
          throw new Error('Attachment not linked', { cause });
        }
        return true;
      },
    );
  };
}
