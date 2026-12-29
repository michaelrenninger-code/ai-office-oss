import { isUniqueConstraintViolation, type QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { returnDigest } from './office-return-store.js';
import { CrmError } from './schema.js';
import { jsonValue } from './values.js';

const operation = z.strictObject({
  input: z.string(),
  startedAt: z.iso.datetime(),
  completed: z.boolean(),
  planId: z.uuid().nullable(),
  excluded: z.array(z.strictObject({ id: z.uuid(), reason: z.string() })),
});
type Operation = z.infer<typeof operation>;

export async function beginRecipientPreview(
  query: QueryAdapter,
  actorId: string,
  requestId: string,
  input: unknown,
) {
  const id = 'recipient:' + returnDigest(actorId, requestId).slice(0, 54);
  const startedAt = new Date().toISOString();
  const fresh: Operation = {
    input: returnDigest(input),
    startedAt,
    completed: false,
    planId: null,
    excluded: [],
  };
  try {
    await query
      .insertInto('crmSettings')
      .values({
        id,
        value: JSON.stringify(fresh),
        updatedAt: startedAt,
      })
      .execute();
    return { id, fresh: true, operation: fresh };
  } catch (error) {
    if (!isUniqueConstraintViolation(error)) throw error;
  }
  const row = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', id)
    .executeTakeFirst();
  const prior = operation.safeParse(jsonValue(row?.value));
  if (!prior.success || prior.data.input !== fresh.input)
    throw new CrmError('conflict', 409);
  return { id, fresh: false, operation: prior.data };
}

export async function finishRecipientPreview(
  query: QueryAdapter,
  id: string,
  prior: Operation,
  planId: string | null,
  excluded: Operation['excluded'],
) {
  const next = { ...prior, completed: true, planId, excluded };
  await query
    .updateTable('crmSettings')
    .set({
      value: JSON.stringify(next),
      updatedAt: new Date().toISOString(),
    })
    .where('id', '=', id)
    .execute();
}

function receiptKey(planId: string) {
  return 'recipient-receipt:' + planId;
}

export async function recipientExclusions(query: QueryAdapter, planId: string) {
  const row = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', receiptKey(planId))
    .executeTakeFirst();
  return jsonValue(row?.value);
}

export async function saveRecipientExclusions(
  query: QueryAdapter,
  planId: string,
  excluded: Operation['excluded'],
) {
  if (!excluded.length) return;
  await query
    .insertInto('crmSettings')
    .values({
      id: receiptKey(planId),
      value: JSON.stringify(excluded),
      updatedAt: new Date().toISOString(),
    })
    .execute();
}
