import { createHash } from 'node:crypto';
import type { QueryAdapter } from '@nocobase/db';
import { z } from 'zod';
import { jsonValue } from './values.js';

export function returnDigest(...parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

type Suppression = 'optOut' | 'permanentFailure';

function suppressionKey(
  reason: Suppression | 'addressOptOut',
  subject: string,
) {
  return returnDigest('office-campaign-suppression', reason, subject);
}

export async function campaignSuppression(
  query: QueryAdapter,
  contact: string | undefined,
  address: string,
): Promise<Suppression | undefined> {
  const personal = contact && suppressionKey('optOut', contact);
  const optedOutAddress = suppressionKey('addressOptOut', address);
  const mailbox = suppressionKey('permanentFailure', address);
  const ids = personal
    ? [personal, optedOutAddress, mailbox]
    : [optedOutAddress, mailbox];
  const rows = await query
    .selectFrom('crmSettings')
    .select('id')
    .where('id', 'in', ids)
    .execute();
  return rows.some(({ id }) => id === personal || id === optedOutAddress)
    ? 'optOut'
    : rows.length
      ? 'permanentFailure'
      : undefined;
}

async function insertMarker(
  query: QueryAdapter,
  id: string,
  value: string,
  at: string,
) {
  const row = await query
    .selectFrom('crmSettings')
    .select('id')
    .where('id', '=', id)
    .executeTakeFirst();
  if (!row)
    await query
      .insertInto('crmSettings')
      .values({
        id,
        value: JSON.stringify({ reason: value }),
        updatedAt: at,
      })
      .execute();
}

export async function persistCampaignSuppression(
  query: QueryAdapter,
  reason: Suppression,
  contact: string,
  address: string,
  at: string,
) {
  if (reason === 'optOut') {
    await insertMarker(query, suppressionKey(reason, contact), reason, at);
    await insertMarker(
      query,
      suppressionKey('addressOptOut', address),
      reason,
      at,
    );
  } else {
    await insertMarker(query, suppressionKey(reason, address), reason, at);
  }
}

const recipientRecord = z.strictObject({
  last: z.strictObject({ at: z.number(), gap: z.number() }).optional(),
  awayUntil: z.number().optional(),
  // Serialize approvals with every verified update to this recipient.
  revision: z.number().int().nonnegative(),
});
type RecipientRecord = z.infer<typeof recipientRecord>;
const recipientId = (address: string) =>
  returnDigest('office-campaign-recipient', address);

export async function campaignRecipient(
  query: QueryAdapter,
  address: string,
  lock: boolean,
) {
  const id = recipientId(address);
  if (lock)
    await query
      .updateTable('crmSettings')
      .set({ id })
      .where('id', '=', id)
      .execute();
  const row = await query
    .selectFrom('crmSettings')
    .select('value')
    .where('id', '=', id)
    .executeTakeFirst();
  return row ? recipientRecord.parse(jsonValue(row.value)) : undefined;
}

export async function updateCampaignRecipient(
  query: QueryAdapter,
  address: string,
  state: RecipientRecord,
  at: number,
) {
  const id = recipientId(address);
  const fields = {
    value: JSON.stringify({ ...state, revision: state.revision + 1 }),
    updatedAt: new Date(at).toISOString(),
  };
  if (state.revision === 0) {
    // The existing settings primary key serializes concurrent first writers.
    // A losing insert rolls back its feedback or receipt in the same transaction.
    await query
      .insertInto('crmSettings')
      .values({ id, ...fields })
      .execute();
  } else {
    await query
      .updateTable('crmSettings')
      .set(fields)
      .where('id', '=', id)
      .execute();
  }
}

const absenceId = (address: string, message: string) =>
  returnDigest('office-campaign-reviewed-absence', address, message);

export async function markCampaignAbsence(
  query: QueryAdapter,
  address: string,
  message: string,
  at: string,
) {
  await insertMarker(query, absenceId(address, message), 'away', at);
}

export async function campaignAbsences(
  query: QueryAdapter,
  address: string,
  messages: readonly string[],
) {
  const keys = new Map(
    messages.map((message) => [absenceId(address, message), message]),
  );
  const ids = [...keys.keys()];
  const acknowledged = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += 400) {
    const rows = await query
      .selectFrom('crmSettings')
      .select('id')
      .where('id', 'in', ids.slice(offset, offset + 400))
      .execute();
    for (const { id } of rows) {
      const message = keys.get(String(id));
      if (message) acknowledged.add(message);
    }
  }
  return acknowledged;
}

const originalReceiptId = (original: string) =>
  returnDigest('office-campaign-original-receipt', original);

export async function hasCampaignOriginalReceipt(
  query: QueryAdapter,
  original: string,
) {
  return !!(await query
    .selectFrom('crmSettings')
    .select('id')
    .where('id', '=', originalReceiptId(original))
    .executeTakeFirst());
}

export async function markCampaignOriginalReceipt(
  query: QueryAdapter,
  original: string,
  at: string,
) {
  await insertMarker(query, originalReceiptId(original), 'prepared', at);
}
