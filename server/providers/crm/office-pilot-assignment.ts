import { isDeepStrictEqual } from 'node:util';
import type { DatabaseManager, QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import type { Actor } from './authorization.js';
import type { Profile } from '../../../client/c-contract.js';
import { digest, profile } from './c-profile.js';
import { officeRun, type OfficeRun } from './office-b-contract.js';
import { officeEffectIdentity } from './office-b-identity.js';
import { isolatedOfficeStep, type OfficeTestPort } from './office-b-runtime.js';
import { recordEditorRevision } from './office-editor-ledger.js';
import { ledgerHead } from './office-editor-store.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

export const assignmentAction = 'reviewAssignedReferences';
const field = z.enum([
  'companyId',
  'contactId',
  'roleId',
  'companyType',
  'contactType',
]);
export const assignmentChecks = z
  .array(field)
  .min(1)
  .max(field.options.length)
  .refine((keys) => new Set(keys).size === keys.length);
type Checks = z.infer<typeof assignmentChecks>;
const selectionSchema = z.object({
  companyId: z.string().optional(),
  contactId: z.string().optional(),
  roleId: z.string().optional(),
  companyType: z.string().optional(),
  contactType: z.string().optional(),
});
function referenceStatus(
  key: Checks[number],
  selected: z.infer<typeof selectionSchema>,
  profile: Profile,
) {
  const id = selected[key];
  if (!id) return 'missing';
  if (key === 'companyId')
    return profile.companies.includes(id) ? 'available' : 'unavailable';
  if (key === 'contactId')
    return profile.contacts.includes(id) ? 'available' : 'unavailable';
  const kinds = {
    roleId: 'role',
    companyType: 'company',
    contactType: 'contact',
  } as const;
  const match = profile.labels.some(
    (label) => label.id === id && label.active && label.kind === kinds[key],
  );
  return match ? 'available' : 'unavailable';
}
const resultKind = 'office-pilot-assignment-review';
const review = z.strictObject({
  requestId: z.string(),
  verdict: z.enum(['complete', 'needsReview']),
  fields: z.array(
    z.strictObject({
      field,
      status: z.enum(['available', 'missing', 'unavailable']),
    }),
  ),
});
export function assignmentReviewRequest(run: OfficeRun, checks: Checks) {
  return digest(
    resultKind,
    officeRun.parse(run),
    assignmentChecks.parse(checks),
  );
}
function conflict(): never {
  throw new CrmError('conflict', 409);
}
function deny(): never {
  throw new CrmError('forbidden', 403);
}

export async function readAssignmentReview(
  q: QueryAdapter,
  run: OfficeRun,
  requestId: string,
  receipt: string,
) {
  const key = digest(resultKind, officeEffectIdentity(run), requestId);
  const head = await ledgerHead(q, key);
  if (head?.revision !== 1 || head.kind !== resultKind) conflict();
  const result = review.parse(head.entry);
  if (result.requestId !== requestId || receipt !== digest(key, result))
    conflict();
  return result;
}

// The reviewed configuration selects reference checks, never arbitrary columns
// or a destination. Only the local report shares the runtime receipt transaction.
export async function runAssignmentReview(
  db: DatabaseManager,
  actor: Actor,
  run: OfficeRun,
  checks: Checks,
  port: OfficeTestPort,
) {
  const requestId = assignmentReviewRequest(run, checks);
  const step = isolatedOfficeStep(db, actor, run, port, {
    via: 'event',
    event: run.event,
  });
  const lease = await step.reserve(requestId);
  if (!lease) {
    const prior = await step.inspect();
    return prior.status === 'completed' && prior.receipt
      ? { status: 'completed' as const, receipt: prior.receipt }
      : { status: 'running' as const };
  }
  const receipt = await step.local(lease, async (q, effectKey) => {
    const { binding, event } = run;
    const target = await q
      .selectFrom('officeMessageTargets')
      .select('selection')
      .where('id', '=', digest(actor.id, event.accountId, event.eventId))
      .where('profileId', '=', binding.profileId)
      .where('ownerId', '=', actor.id)
      .where('accountId', '=', event.accountId)
      .where('messageId', '=', event.eventId)
      .executeTakeFirst();
    const bound = await q
      .selectFrom('officeProfileBindings')
      .select('config')
      .where('id', '=', binding.profileId)
      .where('ownerId', '=', actor.id)
      .where('scope', '=', binding.mandateId)
      .executeTakeFirst();
    if (!target || !bound) deny();
    const current = profile.parse(jsonValue(bound.config));
    const selected = selectionSchema.parse(jsonValue(target.selection));
    const fields = checks.map((field) => ({
      field,
      status: referenceStatus(field, selected, current),
    }));
    const output = review.parse({
      fields,
      requestId,
      verdict: fields.every((f) => f.status === 'available')
        ? 'complete'
        : 'needsReview',
    });
    const key = digest(resultKind, effectKey, requestId);
    await recordEditorRevision(q, key, 1, resultKind, output);
    const receipt = digest(key, output);
    if (
      !isDeepStrictEqual(
        output,
        await readAssignmentReview(q, run, requestId, receipt),
      )
    )
      conflict();
    return receipt;
  });
  return { status: 'completed' as const, receipt };
}
