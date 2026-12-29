import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import type { CheckId } from './office-check-contract.js';
import type { CrmService } from './service.js';

const key = z.string().min(1).max(255);
const mail = z.strictObject({ accountId: key, messageId: key });
export const anchorFields = {
  projectId: z.uuid().optional(),
  calendar: z
    .strictObject({ taskId: z.uuid(), start: z.iso.datetime({ offset: true }) })
    .optional(),
  mail: mail.optional(),
  context: z
    .strictObject({ entity: z.enum(['companies', 'contacts']), id: z.uuid() })
    .optional(),
};
const anchor = z.strictObject(anchorFields);
export type OriginalContext = z.infer<typeof anchor> & {
  db: DatabaseManager;
  actor: Actor;
  profileId: string;
  check: CheckId;
  service?: CrmService;
  attachments?: boolean;
  mailText?: boolean;
};
export const originalView = z.strictObject({
  context: anchorFields.context,
  calendar: anchorFields.calendar,
  kind: z.enum(['mail', 'crm', 'calendar', 'document']),
  id: z.string().min(1),
  version: z.string().min(1),
  label: z.string().min(1),
  refs: z.array(z.string().min(1)).min(1),
  mail: mail
    .extend({
      attachmentId: key.optional(),
      excerpt: z.string().max(2000).optional(),
    })
    .optional(),
  token: z.string().regex(/^[a-f0-9]{64}$/u),
  source: z.string().min(2),
});
export type OriginalCandidate = Omit<
  z.infer<typeof originalView>,
  'source' | 'token'
> & { fields: Record<string, unknown> };
