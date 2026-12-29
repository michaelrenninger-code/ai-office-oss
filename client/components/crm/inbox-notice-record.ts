import type { InboxEntry } from '@nocobase/app-plugin-notification-in-app/client';
import { useCan } from '@nocobase/app-plugin-authorization/client';
import { useCrmQuery, type Detail, type Entity } from './api.js';

// The record a CRM notification is about, apart from the components that
// show it (inbox-notice-detail.tsx) so the renderer (inbox-notices.ts) asks
// it too without importing a component file's helpers.
const ENTITIES = new Set<string>([
  'leads',
  'opportunities',
  'companies',
  'contacts',
  'tasks',
  'approvals',
]);

// What a notice says of its record, when it names one the body can show.
export function noticeRecordOf(entry: InboxEntry):
  | {
      entity: Entity;
      recordId: string;
      comment?: { id?: string; thread?: string } | null;
    }
  | undefined {
  const data = (entry.notice?.data ?? {}) as {
    entity?: string;
    recordId?: string;
    comment?: { id?: string; thread?: string } | null;
  };
  const { item, notice } = entry;
  if (
    notice?.source !== 'crm' ||
    notice.notificationId !== item.notificationId ||
    typeof data.recordId !== 'string' ||
    !data.recordId ||
    !ENTITIES.has(data.entity ?? '') ||
    notice.subject?.type !== data.entity ||
    notice.subject?.id !== data.recordId
  )
    return undefined;
  return { ...data, entity: data.entity as Entity, recordId: data.recordId };
}

// Whether the detail pane shows the notice's record under its header, whose
// own heading then names the record (crmNoticeRenderer leaves out the
// header's sentence, the record's name).
export const showsRecord = (entry: InboxEntry): boolean =>
  noticeRecordOf(entry) !== undefined;

// A page grant alone does not establish access to a particular record.
export function useInboxRecord(
  entity: Entity | undefined,
  id: string | undefined,
) {
  const { can, isPending } = useCan(
    {
      resource: { type: 'page', id: 'crm-record' },
      action: 'access',
    },
    { enabled: Boolean(entity && id) },
  );
  const query = useCrmQuery<Detail>(
    entity && id ? `${entity}/${encodeURIComponent(id)}` : '',
    can && Boolean(entity && id),
  );
  return {
    query,
    visible: can && !query.error && query.data?.record?.id === id,
    pending: isPending || (can && query.isPending),
  };
}
