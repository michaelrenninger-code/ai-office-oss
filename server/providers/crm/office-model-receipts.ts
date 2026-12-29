import type { AppAuthorization } from '@nocobase/app-plugin-authorization/server';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { mandateAccess, mandateOptions } from './acquisition-access.js';
import { crmActor, requireCapability } from './authorization.js';
import { bindGrants, grantSnapshot } from './grant-snapshot.js';
import { OfficeCostError, readOfficeCost } from './office-cost-reservation.js';
import { ledgerHead } from './office-editor-store.js';
import { manualReceipt } from './office-manual-context.js';
import { CrmError } from './schema.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const officeModelReceiptTarget = z.strictObject({
  personId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u),
  mandateId: digest,
  profileId: z.uuid(),
  runId: digest,
});
const manualEntry = manualReceipt.extend({ requestHash: digest });

type Receipt = NonNullable<Awaited<ReturnType<typeof readOfficeCost>>>;
export type OfficeModelReceiptResult =
  | { status: 'no-open-receipt' }
  | {
      status: 'reserved' | 'pending';
      day: string;
      maximum: string;
      reason?: Receipt['reason'];
      providerUsage: 'unverified';
    };

export async function inspectOfficeModelReceipt(
  db: DatabaseManager,
  authz: Pick<AppAuthorization, 'for'>,
  input: z.infer<typeof officeModelReceiptTarget>,
): Promise<OfficeModelReceiptResult> {
  const target = officeModelReceiptTarget.parse(input);
  const q = db.query();
  const verifyGrants = await bindGrants(q, target.personId);
  const actor = crmActor(authz, { id: target.personId });
  await requireCapability(actor, 'manage', 'settings');

  async function verifyScope() {
    await verifyGrants(q);
    const profile = await q
      .selectFrom('officeProfileData')
      .select('profileId')
      .where('ownerId', '=', target.personId)
      .where('profileId', '=', target.profileId)
      .executeTakeFirst();
    const access = await mandateAccess(q, actor);
    const mandate = access.read.find(({ id }) => id === target.mandateId);
    if (
      !profile ||
      !mandate ||
      typeof mandate.ownerId !== 'string' ||
      !mandate.ownerId
    )
      throw new CrmError('forbidden', 403);
    const [read, write, cover] = mandateOptions(mandate).map(
      ({ value }) =>
        access.assignments.filter(
          ({ permissionSetKey }) => permissionSetKey === value,
        ).length,
    );
    if (
      [read, write, cover].some((count) => count > 1) ||
      (cover && (read || write || mandate.ownerId === actor.id))
    )
      throw new CrmError('forbidden', 403);
    if (mandate.ownerId !== actor.id) await grantSnapshot(q, mandate.ownerId);
  }

  await verifyScope();
  let receipt: Receipt | undefined;
  try {
    // The manual text path keys its reservation by the run, for both IDs.
    receipt = await readOfficeCost(db, {
      ...target,
      operationId: target.runId,
    });
  } catch (error) {
    if (!(error instanceof OfficeCostError) || error.code !== 'conflict')
      throw error;
  }
  if (!receipt || receipt.status === 'settled')
    return { status: 'no-open-receipt' };

  const head = await ledgerHead(q, target.runId);
  const run = manualEntry.safeParse(head?.entry);
  if (
    !head ||
    !run.success ||
    run.data.runId !== target.runId ||
    run.data.status !== head.kind ||
    run.data.revision !== head.revision
  )
    return { status: 'no-open-receipt' };

  await verifyScope();
  return {
    status: receipt.status,
    day: receipt.day,
    maximum: receipt.maximum,
    ...(receipt.reason && { reason: receipt.reason }),
    providerUsage: 'unverified',
  };
}
