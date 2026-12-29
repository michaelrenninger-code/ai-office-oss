import { useMetadata, useEvidenceQuery } from './api.js';
import type {
  Directory,
  DirectoryContact,
} from '../../../server/providers/crm/next-directory.js';
export function useDirectory(enabled = true) {
  const { data: meta } = useMetadata();
  return useEvidenceQuery<Directory>(
    'workspace/next/directory',
    Boolean(enabled && meta?.demometalDirectory),
  );
}
export function reachText(c?: DirectoryContact) {
  return c
    ? [
        c.original,
        c.candidate,
        c.proof,
        c.email,
        c.phone,
        c.responsibility,
        c.job,
        c.sourceKey,
      ].join(' ')
    : '';
}
