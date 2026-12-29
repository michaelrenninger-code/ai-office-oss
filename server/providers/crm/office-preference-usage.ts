import { createHash } from 'node:crypto';
import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { grantSnapshot } from './grant-snapshot.js';
import {
  explainPersonalNotice,
  noticeProvenance,
} from './office-notice-policy.js';
import { toText } from './schema.js';
import { jsonValue } from './values.js';

const digest = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const ownerDigest = (ownerId: string) => digest('reminder-rule-owner', ownerId);
const native = digest('no-office-reminder-rule');
const kind = 'crm.task-starting';

type Policy = NonNullable<ReturnType<typeof noticeProvenance>>;

async function usageScope(q: QueryAdapter, ownerId: string, policy: Policy) {
  const account = await q
    .selectFrom('user')
    .selectAll()
    .where('id', '=', ownerId)
    .where('disabledAt', 'is', null)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  const generation = toText(account?.updatedAt);
  if (!generation) return;
  const settings = await q
    .selectFrom('crmSettings')
    .selectAll()
    .where('id', '=', 'business')
    .executeTakeFirst();
  const value = jsonValue(settings?.value) as
    { notifyTaskReminders?: unknown } | undefined;
  if (
    (value?.notifyTaskReminders !== undefined &&
      value.notifyTaskReminders !== true) ||
    (settings && !toText(settings.updatedAt))
  )
    return;
  return digest(
    policy.stamp,
    generation,
    toText(settings?.updatedAt),
    await grantSnapshot(q, ownerId),
  );
}

// The native API acknowledges queueing, while its worker confirms delivery
// later. Link only an unambiguous handoff to the native dispatch. Concurrent
// attempts observing different rule generations make this dispatch ineligible
// for evidence without affecting normal notification deduplication.
export async function beginPreferenceUsage(
  q: QueryAdapter,
  ownerId: string,
  reminderKey: string,
  policy?: Policy,
) {
  const idempotencyKey = 'crm:' + reminderKey;
  const id = digest('reminder-usage', idempotencyKey);
  const scopeDigest = policy
    ? await usageScope(q, ownerId, policy).catch(() => undefined)
    : native;
  const dispatch = () =>
    q
      .selectFrom('notificationDispatches')
      .select('id')
      .where('idempotencyKey', '=', idempotencyKey)
      .where('kind', '=', kind)
      .where('sourceType', '=', 'crm.tasks')
      .executeTakeFirst();
  if (await dispatch()) return;
  try {
    await q
      .insertInto('officePreferenceUsage')
      .values({
        id,
        ownerDigest: ownerDigest(ownerId),
        scopeDigest: scopeDigest ?? null,
      })
      .execute();
  } catch (error) {
    if (!isUniqueConstraintViolation(error)) throw error;
    const different = q
      .updateTable('officePreferenceUsage')
      .set({ scopeDigest: null, notificationId: null })
      .where('id', '=', id);
    await (
      scopeDigest
        ? different.where('scopeDigest', '!=', scopeDigest)
        : different
    ).execute();
  }
  if (await dispatch()) return;
  return async (effective?: Policy) => {
    const receipt = await dispatch();
    if (!receipt || typeof receipt.id !== 'string') return;
    if (!policy) {
      // A completed native handoff need not retain its no-rule marker.
      await q
        .deleteFrom('officePreferenceUsage')
        .where('id', '=', id)
        .where('scopeDigest', '=', native)
        .execute();
      return;
    }
    if (
      !scopeDigest ||
      !effective ||
      (await usageScope(q, ownerId, effective)) !== scopeDigest
    ) {
      await q
        .updateTable('officePreferenceUsage')
        .set({ scopeDigest: null, notificationId: null })
        .where('id', '=', id)
        .execute();
      return;
    }
    await q
      .updateTable('officePreferenceUsage')
      .set({ notificationId: receipt.id })
      .where('id', '=', id)
      .where('scopeDigest', '=', scopeDigest)
      .execute();
  };
}

export async function readPreferenceUsage(
  q: QueryAdapter,
  ownerId: string,
  key: string,
): Promise<string | null> {
  const current = async () => {
    const policy = noticeProvenance(
      await explainPersonalNotice(q, ownerId, Date.now()),
    );
    if (!policy?.keys.includes(key)) return;
    const scope = await usageScope(q, ownerId, policy);
    const latest = noticeProvenance(
      await explainPersonalNotice(q, ownerId, Date.now()),
    );
    if (latest?.stamp === policy.stamp) return scope;
  };
  try {
    const scope = await current();
    if (!scope) return null;
    const accepted = await q
      .selectFrom('officePreferenceUsage as usage')
      .innerJoin(
        'notificationDeliveries as delivery',
        'delivery.notificationId',
        'usage.notificationId',
      )
      .innerJoin(
        'notificationDeliveryAttempts as attempt',
        'attempt.deliveryId',
        'delivery.id',
      )
      .select('attempt.finishedAt as at')
      .where('usage.ownerDigest', '=', ownerDigest(ownerId))
      .where('usage.scopeDigest', '=', scope)
      .where('delivery.channelType', '=', 'in-app')
      .where('delivery.recipientKey', '=', ownerId)
      .where('delivery.status', '=', 'accepted')
      .where('attempt.status', '=', 'accepted')
      .where('attempt.finishedAt', 'is not', null)
      .orderBy('attempt.finishedAt', 'desc')
      .executeTakeFirst();
    if (!accepted || (await current()) !== scope) return null;
    const at = Date.parse(toText(accepted.at));
    return Number.isFinite(at) ? new Date(at).toISOString() : null;
  } catch {
    // Older installations or an unavailable evidence store supply no proof.
    return null;
  }
}
