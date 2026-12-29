import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { NotificationTransportUnavailableError } from '@nocobase/app-plugin-notification/server';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { toText } from './schema.js';
import { jsonValue } from './values.js';
import { taskNotice } from './office-notice-policy.js';

export const deferredAdoption = Symbol('deferredTaskAdoption');

const deferredHandoff = new AsyncLocalStorage<boolean>();

// The delivery adapter can propagate a definite failure before the native
// service has accepted the notification, only during a deferred handoff.
export function isUnavailableDeferredNotice(error: unknown): boolean {
  return (
    deferredHandoff.getStore() === true &&
    error instanceof NotificationTransportUnavailableError
  );
}

const deferred = z.strictObject({
  taskId: z.string().min(1),
  dueAt: z.string().min(1),
  recipientId: z.string().min(1),
  adoption: z.number().int().positive().optional(),
});
const partitionId = createHash('sha256')
  .update('office-deferred-task-reminders')
  .digest('hex');
const table = 'officeEvidenceEvents';

export async function deferNotice(
  q: QueryAdapter,
  taskId: string,
  dueAt: string,
  recipientId: string,
  adoption?: number,
) {
  const data = JSON.stringify(
    deferred.parse({ taskId, dueAt, recipientId, adoption }),
  );
  const id = createHash('sha256')
    .update(partitionId + data)
    .digest('hex');
  const read = () =>
    q.selectFrom(table).select('id').where('id', '=', id).executeTakeFirst();
  if (await read()) return;
  try {
    await q
      .insertInto(table)
      .values({ id, partitionId, revision: 1, data })
      .execute();
  } catch (error) {
    if (!(await read())) throw error;
  }
}

export async function resumeNotices(
  q: QueryAdapter,
  now: number,
  send: (task: Record<string, unknown>, recipient: string) => Promise<boolean>,
) {
  const pending = await q
    .selectFrom(table)
    .select(['id', 'data'])
    .where('partitionId', '=', partitionId)
    .execute();
  let count = 0;
  for (const row of pending) {
    const { taskId, dueAt, recipientId, adoption } = deferred.parse(
      jsonValue(row.data),
    );
    const adoptionFence = adoption ? { generation: adoption } : undefined;
    const check = (at: number) =>
      taskNotice(q, taskId, dueAt, recipientId, at, adoptionFence);
    const { decision } = await check(now);
    if (decision === 'defer') continue;
    if (decision === 'deliver') {
      const task = await q
        .selectFrom('crmTasks')
        .selectAll()
        .where('id', '=', taskId)
        .executeTakeFirst();
      // The scheduler checks grants again before handing off to native
      // notifications. Preserve the deferred identity across that boundary.
      if (task && toText(task.dueAt) === dueAt) {
        try {
          const delivered = await deferredHandoff.run(true, () =>
            send(
              adoption ? { ...task, [deferredAdoption]: adoption } : task,
              recipientId,
            ),
          );
          if (delivered) count++;
          // The handoff can defer the same entry again after rechecking quiet
          // hours. Keep it when the live policy still defers this reminder.
          else if ((await check(Date.now())).decision === 'defer') continue;
        } catch (error) {
          if (!(error instanceof NotificationTransportUnavailableError))
            throw error;
          // The required channel accepted nothing. Keep this identity and
          // recheck live eligibility at the next existing reminder pass.
          continue;
        }
      }
    }
    await q
      .deleteFrom(table)
      .where('id', '=', row.id)
      .where('partitionId', '=', partitionId)
      .execute();
  }
  return count;
}
