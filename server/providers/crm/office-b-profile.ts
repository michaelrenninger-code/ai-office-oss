import { z } from 'zod';
import type { QueryAdapter } from '@nocobase/db';
import type { OfficeRun } from './office-b-contract.js';
import { profile, digest } from './c-profile.js';
import { jsonValue } from './values.js';

// A mailbox grant is necessary in addition to this check. Do not infer a
// destination from an address, a display name or an unconfirmed suggestion.
export async function assignedOfficeMessage(q: QueryAdapter, run: OfficeRun) {
  const { binding: b, event: e } = run;
  const row = await q
    .selectFrom('officeProfileBindings')
    .select(['config', 'revision'])
    .where('id', '=', b.profileId)
    .where('ownerId', '=', b.actorId)
    .where('scope', '=', b.mandateId)
    .executeTakeFirst();
  if (!row) return;
  const p = profile.parse(jsonValue(row.config));
  if (
    p.draft ||
    p.id !== b.profileId ||
    p.scope !== b.mandateId ||
    !p.accounts.includes(e.accountId)
  )
    return;
  // The C2 plan records proposed replacements only. No entry in that
  // plan redirects a previously accepted message or authorizes a new job.
  const transfer = await q
    .selectFrom('officeProfileTransferPlans')
    .select(['revision', 'excludedAccounts'])
    .where('profileId', '=', b.profileId)
    .where('ownerId', '=', b.actorId)
    .executeTakeFirst();
  if (
    transfer &&
    z
      .array(z.string())
      .parse(jsonValue(transfer.excludedAccounts))
      .includes(e.accountId)
  )
    return;
  const decision = await q
    .selectFrom('officeMessageTargets')
    .select(['revision', 'operationId', 'selection', 'at'])
    .where('id', '=', digest(b.actorId, e.accountId, e.eventId))
    .where('ownerId', '=', b.actorId)
    .where('messageId', '=', e.eventId)
    .where('accountId', '=', e.accountId)
    .where('profileId', '=', b.profileId)
    .executeTakeFirst();
  if (!decision) return;
  const link = z
    .object({
      companyId: z.string().optional(),
      contactId: z.string().optional(),
    })
    .parse(jsonValue(decision.selection));
  if (
    (link.companyId && !p.companies.includes(link.companyId)) ||
    (link.contactId && !p.contacts.includes(link.contactId))
  )
    return;
  const at = Date.parse(String(decision.at));
  if (!Number.isFinite(at)) return;
  return {
    transferRevision: Number(transfer?.revision ?? 0),
    profileRevision: Number(row.revision),
    assignmentRevision: Number(decision.revision),
    operationId: String(decision.operationId),
    at,
  };
}
