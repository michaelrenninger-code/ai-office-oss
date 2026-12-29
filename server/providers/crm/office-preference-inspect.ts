import { explainPersonalNotice } from './office-notice-policy.js';
import { readPreferenceUsage } from './office-preference-usage.js';
import {
  preferenceReview,
  preferenceImpact,
} from './office-preference-review.js';
import type { DatabaseManager } from '@nocobase/db';
import { z } from 'zod';
import { requireCapability, type Actor } from './authorization.js';
import { bindGrants } from './grant-snapshot.js';
import { CrmError } from './schema.js';

export const officePreferenceInspectInput = z.strictObject({
  expectedUserId: z.string().min(1),
  key: z.string().min(1).max(100),
});
const reminderState = z.enum([
  'notSelected',
  'archived',
  'otherEvent',
  'invalidRule',
  'channelConflict',
  'channelDenied',
  'quiet',
  'allowed',
]);
export const officePreferenceInspectResult = z.strictObject({
  key: z.string(),
  updatedAt: z.iso.datetime().nullable(),
  usedAt: z.iso.datetime().nullable(),
  reminder: reminderState.optional(),
  impact: preferenceImpact.optional(),
});

const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const profile = '(?:personal|' + uuid + ')';
const topic = '[1-8]\\.[01]';
const agentTopic = /^(?:1\.0|archive\.1\.0)$/u;
const profileKey = new RegExp(
  '^office\\.r14\\.' +
    profile +
    '\\.(' +
    topic +
    '(?:\\.[0-9a-f]{12})?|archive\\.' +
    topic +
    '|knowledge|preview)$',
  'u',
);
const sampleKey = new RegExp(
  '^office\\.(?:example\\.' + uuid + '|r14\\.' + uuid + '\\.sample)$',
  'u',
);

function personalInspection(key: string) {
  if (key === 'office.r14.personal') return true;
  if (
    key === 'office.r14.default' ||
    key === 'office.r14.mail7' ||
    sampleKey.exec(key)?.[0] === key
  )
    return false;
  const match = profileKey.exec(key);
  const entry = match?.[1];
  // The write route reserves agent edits. Only concrete slots are available
  // here, with the same two settings grants as other managed preferences.
  if (!entry || match[0] !== key || agentTopic.test(entry))
    throw new CrmError('forbidden', 403);
  return entry === '3.0';
}

function updatedAtIso(value: unknown): string | null {
  if (value instanceof Date)
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (typeof value !== 'string') return null;
  // datetimeTz values are stored as instants. SQL drivers may return UTC
  // timestamps with a space separator and without an explicit offset.
  const utc = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/u;
  const iso = value.replace(' ', 'T') + (utc.test(value) ? 'Z' : '');
  if (!z.iso.datetime({ offset: true }).safeParse(iso).success) return null;
  const timestamp = new Date(iso);
  return Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : null;
}

export async function inspectOfficePreference(
  database: DatabaseManager,
  actor: Actor,
  key: string,
): Promise<z.infer<typeof officePreferenceInspectResult>> {
  const personal = personalInspection(key);
  const q = database.query();
  const checkGrants = personal ? undefined : await bindGrants(q, actor.id);
  if (!personal) {
    await requireCapability(actor, 'manage', 'settings');
    if (
      !(await actor.scope.can({
        resource: { type: 'settings', id: 'crm' },
        action: 'manage',
      }))
    )
      throw new CrmError('forbidden', 403);
  }
  const row = await q
    .selectFrom('userPreferences')
    .select('updatedAt')
    .where('userId', '=', actor.id)
    .where('key', '=', key)
    .executeTakeFirst();
  const impact = personal ? undefined : await preferenceReview(q, actor, key);
  // The reminder service records a successful use of an exact revision.
  // Never substitute a read, a preview, or the time of the last save.
  let reminder: z.infer<typeof reminderState> | undefined;
  let usedAt: string | null = null;
  if (row && /\.[a-f0-9-]{36}\.4\.1(?:\.[a-f0-9]{12})?$/u.test(key)) {
    const report = await explainPersonalNotice(q, actor.id, Date.now());
    const rule = report.rules.find((r) => r.key === key);
    if (
      report.reason === 'invalidArchive' ||
      report.reason === 'invalidProfile'
    )
      reminder = 'invalidRule';
    else if (!rule) reminder = 'notSelected';
    else if (rule.reason === 'archived' || rule.reason === 'otherEvent')
      reminder = rule.reason;
    else if (
      report.reason === 'allowed' ||
      report.reason === 'quiet' ||
      report.reason === 'channelDenied' ||
      report.reason === 'channelConflict'
    )
      reminder = report.reason;
    else reminder = 'invalidRule';
    if (reminder === 'allowed' || reminder === 'quiet')
      usedAt = await readPreferenceUsage(q, actor.id, key);
  }
  await checkGrants?.(q);
  return {
    key,
    updatedAt: updatedAtIso(row?.updatedAt),
    usedAt,
    ...(reminder ? { reminder } : {}),
    ...(impact ? { impact } : {}),
  };
}
